import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
	cancelAnimation,
	Easing,
	useAnimatedStyle,
	useSharedValue,
	withSpring,
	withTiming
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import {
	getHomePage,
	HOME_PAGES,
	setHomePage,
	subscribeHomePage,
	useHomePage,
	type HomePage
} from '@/lib/homePage';

// a swipe that ends past this share of the screen, or is flicked this fast, turns the page
const TURN_SHARE = 0.5;
const FLICK_VELOCITY = 500;
// a tap on the tab bar slides over in this long
const PAGE_MS = 250;
// a page has stopped moving by then, whether tapped or swiped to: work that re-renders a page
// waits for it, so it can't cost a frame of the slide
export const SETTLE_MS = 350;

const LAST = (HOME_PAGES - 1) as HomePage;

// a plain function the swipe's worklet can call back: the Keyboard object itself can't be copied
// to the UI thread
function dismissKeyboard() {
	Keyboard.dismiss();
}

/** the page and its neighbours, the ones a swipe can show next */
function around(page: HomePage) {
	return [page - 1, page, page + 1].filter((p) => p >= 0 && p <= LAST);
}

/**
 * The sections side by side (feed, messages, search, notifications): a plain horizontal swipe
 * moves to the neighbouring one, the pages follow the finger and the release carries its speed
 * into the slide. Only mostly sideways moves count, so the lists still scroll.
 *
 * Everything moving runs on the UI thread. React hears about it once the page has turned (header
 * title, tab bar icons), and `pages` must be elements that don't change (made once), so turning
 * a page never re-renders the lists while they slide. A page is only mounted once it or a
 * neighbour has been shown, so opening the app doesn't load every section at once.
 */
export function HomePager({ pages }: { pages: readonly React.ReactNode[] }) {
	const { width } = useWindowDimensions();
	const { page, animate } = useHomePage();
	const x = useSharedValue(-page * width);
	const start = useSharedValue(0);
	// the page the pager is on, or heading to
	const target = useSharedValue<number>(page);
	// the page a swipe started from: one swipe turns one page at most
	const from = useSharedValue<number>(page);
	const [mounted, setMounted] = useState(() => new Set(around(page)));

	// a page chosen elsewhere (tab bar, a route): slide over to it, or just be there
	useEffect(() => {
		setMounted((was) =>
			around(page).every((p) => was.has(p)) ? was : new Set([...was, ...around(page)])
		);
		if (target.value === page) return;
		target.value = page;
		cancelAnimation(x);
		x.value = animate
			? withTiming(-page * width, { duration: PAGE_MS, easing: Easing.out(Easing.cubic) })
			: -page * width;
	}, [page, animate, width, target, x]);
	// rotated or resized: stay on the page
	useEffect(() => {
		cancelAnimation(x);
		x.value = -target.value * width;
	}, [width, target, x]);

	const pan = usePanGesture({
		// only towards a page there is, and mostly sideways: anything else is scrolling
		activeOffsetX: page === 0 ? -15 : page === LAST ? 15 : [-15, 15],
		failOffsetY: [-15, 15],
		onActivate: (e) => {
			'worklet';
			cancelAnimation(x);
			// the search box's keyboard doesn't follow it to the other pages
			scheduleOnRN(dismissKeyboard);
			from.value = target.value;
			// from where the finger is now, not where it touched down, so the page doesn't jump by the
			// distance it took to tell a swipe from a scroll
			start.value = x.value - e.translationX;
		},
		onUpdate: (e) => {
			'worklet';
			const min = -Math.min(LAST, from.value + 1) * width;
			const max = -Math.max(0, from.value - 1) * width;
			x.value = Math.min(max, Math.max(min, start.value + e.translationX));
		},
		onDeactivate: (e) => {
			'worklet';
			// how far past the page it started from, in pages
			const moved = -x.value / width - from.value;
			let to = from.value;
			if (moved > TURN_SHARE) to = from.value + 1;
			else if (moved < -TURN_SHARE) to = from.value - 1;
			if (!e.canceled && e.velocityX < -FLICK_VELOCITY) to = from.value + 1;
			else if (!e.canceled && e.velocityX > FLICK_VELOCITY) to = from.value - 1;
			to = Math.min(LAST, Math.max(0, to));
			// critically damped (damping = 2√stiffness), so it carries on at the finger's speed and
			// settles in about 200ms without bouncing past the edge
			x.value = withSpring(-to * width, {
				velocity: e.velocityX,
				stiffness: 500,
				damping: 45,
				mass: 1,
				overshootClamping: true
			});
			if (to !== target.value) {
				target.value = to;
				scheduleOnRN(setHomePage, to as HomePage, false);
			}
		}
	});

	const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));

	return (
		<GestureDetector gesture={pan}>
			<View style={{ flex: 1, overflow: 'hidden' }}>
				<Animated.View
					style={[{ flex: 1, flexDirection: 'row', width: width * pages.length }, style]}
				>
					{pages.map((content, index) => (
						<View key={index} style={{ width }}>
							{mounted.has(index) ? content : null}
						</View>
					))}
				</Animated.View>
			</View>
		</GestureDetector>
	);
}

/**
 * Calls `onShow` each time the pager shows `page` while the home tab is focused: at once the
 * first time (`first`), after the slide otherwise, so the work doesn't cost a frame of it.
 * Watched without state, so turning the page doesn't re-render the caller.
 */
export function usePageShown(page: HomePage, onShow: (first: boolean) => void) {
	const latest = useRef(onShow);
	useEffect(() => {
		latest.current = onShow;
	});
	const seen = useRef(false);
	useFocusEffect(
		useCallback(() => {
			let later: ReturnType<typeof setTimeout> | undefined;
			let shown = false;
			const update = () => {
				const now = getHomePage().page === page;
				if (now === shown) return;
				shown = now;
				clearTimeout(later);
				if (!now) return;
				if (!seen.current) {
					seen.current = true;
					latest.current(true);
					return;
				}
				later = setTimeout(() => latest.current(false), SETTLE_MS);
			};
			update();
			const unsubscribe = subscribeHomePage(update);
			return () => {
				unsubscribe();
				clearTimeout(later);
			};
		}, [page])
	);
}
