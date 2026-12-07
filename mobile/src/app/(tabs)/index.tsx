import { router, useFocusEffect, useNavigation } from 'expo-router';
import { Plus } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { PostCard } from '@/components/PostCard';
import { PostList } from '@/components/PostList';
import { HomePager } from '@/components/HomePager';
import { Inbox } from '@/components/Inbox';
import { NotificationsPage } from '@/components/NotificationsPage';
import { ProfileView } from '@/components/ProfileView';
import { SearchPage } from '@/components/SearchPage';
import { Notice, TabRow } from '@/components/ui';
import { api } from '@/lib/api';
import { useBus } from '@/lib/bus';
import { PAGE_TITLES, setHomeFocused, useHomePageNumber } from '@/lib/homePage';
import { usePostSync } from '@/lib/posts';
import { useSession } from '@/lib/session';
import { colors } from '@/lib/theme';
import type { Page, Post } from '@/lib/types';
import { withOffline } from '@/lib/offline';
import { usePaged } from '@/lib/usePaged';
import * as SecureStore from 'expo-secure-store';

type Feed = 'all' | 'following';

// the feed, and a swipe to the left away (like Instagram) the messages, then search, the
// notifications and your profile: every section of the tab bar
export default function Home() {
	const page = useHomePageNumber();
	const navigation = useNavigation();
	const { me } = useSession();
	const username = me?.user.username;
	useEffect(() => {
		navigation.setOptions({
			title: page === 4 && username ? `@${username}` : PAGE_TITLES[page]
		});
	}, [navigation, page, username]);
	// the tab bar lights up the icon of the page shown here
	useFocusEffect(
		useCallback(() => {
			setHomeFocused(true);
			return () => setHomeFocused(false);
		}, [])
	);
	// made once: the same elements each render, so turning the page doesn't re-render either list
	const pages = useMemo(
		() => [
			<Feed key="feed" />,
			<Inbox key="inbox" />,
			<SearchPage key="search" />,
			<NotificationsPage key="notifications" />,
			<OwnProfile key="profile" />
		],
		[]
	);
	return <HomePager pages={pages} />;
}

/** the profile in use, as the pager's last page: a switch of profile shows the new one afresh */
function OwnProfile() {
	const { me } = useSession();
	const username = me?.user.username;
	return username ? <ProfileView key={username} username={username} embedded /> : null;
}

function Feed() {
	const { me, profileKey } = useSession();
	const [feed, setFeedState] = useState<Feed>('all');
	const [pinned, setPinned] = useState<Post[]>([]);
	const list = usePaged<Post>(`timeline?feed=${feed}`, (p) => p.id, undefined, undefined, {
		offline: true
	});
	usePostSync(setPinned);
	// who the profile follows, to tell which new posts belong in the following feed
	const following = useRef(new Set<string>());

	// the chosen feed is remembered, like the web app's feed cookie
	useEffect(() => {
		SecureStore.getItemAsync('feed').then((saved) => {
			if (saved === 'following') setFeedState('following');
		});
	}, []);
	const setFeed = (next: Feed) => {
		setFeedState(next);
		SecureStore.setItemAsync('feed', next).catch(() => {});
	};

	const loadPinned = useCallback(() => {
		withOffline('timeline/pinned', () => api<Page<Post>>('timeline/pinned'))
			.then(({ data }) => setPinned(data.items))
			.catch(() => {});
	}, []);
	useEffect(loadPinned, [loadPinned, profileKey]);
	useBus('pins_changed', loadPinned);
	useBus('stream_open', loadPinned);

	useEffect(() => {
		if (feed !== 'following') return;
		api<{ items: string[] }>('me/following')
			.then((res) => (following.current = new Set(res.items)))
			.catch(() => {});
	}, [feed, profileKey]);

	// new top-level posts show up at the top as they are written
	const add = (post: Post) => {
		if (post.reply_to) return;
		const own = post.user.username === me?.user.username;
		if (feed === 'following' && !own && !following.current.has(post.user.username)) return;
		list.setItems((posts) => (posts.some((p) => p.id === post.id) ? posts : [post, ...posts]));
	};
	useBus('post', add);
	useBus('post_created', add);

	const pinnedIds = new Set(pinned.map((p) => p.id));
	const header = (
		<View>
			<TabRow
				tabs={[
					{ value: 'all', label: 'All' },
					{ value: 'following', label: 'Following' }
				]}
				value={feed}
				onChange={setFeed}
			/>
			{me?.muted ? (
				<View style={{ padding: 20, paddingBottom: 0 }}>
					<Notice>
						Your account is muted{me.mute_reason ? `: ${me.mute_reason}` : ''}. You can read, but
						not post or send messages.
					</Notice>
				</View>
			) : null}
			{pinned.map((post) => (
				<PostCard key={post.id} post={post} />
			))}
		</View>
	);

	return (
		<View style={{ flex: 1 }}>
			<PostList
				path={`timeline?feed=${feed}`}
				list={{ ...list, items: list.items.filter((p) => !pinnedIds.has(p.id)) }}
				header={header}
				onRefresh={loadPinned}
				empty={
					feed === 'following'
						? 'Nothing here yet: follow someone to see their posts.'
						: 'No posts yet.'
				}
			/>
			<Pressable
				accessibilityRole="button"
				accessibilityLabel="New post"
				onPress={() => router.push('/compose')}
				style={({ pressed }) => ({
					position: 'absolute',
					right: 20,
					bottom: 20,
					width: 56,
					height: 56,
					borderRadius: 28,
					backgroundColor: colors.accent,
					alignItems: 'center',
					justifyContent: 'center',
					opacity: pressed ? 0.8 : 1
				})}
			>
				<Plus size={28} strokeWidth={2.5} color={colors.background} />
			</Pressable>
		</View>
	);
}
