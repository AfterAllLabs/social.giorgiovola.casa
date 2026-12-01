import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Stack } from 'expo-router/stack';
import { X } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, Keyboard, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ExplicitBadge, PlayIcon, SongCover, useSongPlayback } from '@/components/SongCard';
import { ErrorBanner, IconButton, Input, Loading, Txt } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { duration } from '@/lib/format';
import { answerSong, songAsked } from '@/lib/songPicker';
import { searchSongs } from '@/lib/songs';
import { colors } from '@/lib/theme';
import type { SongResult } from '@/lib/types';

const DEBOUNCE_MS = 350;

function SongRow({ song, onPick }: { song: SongResult; onPick: (song: SongResult) => void }) {
	const { active, playing, loading, canPlay, onPlay } = useSongPlayback(song, {}, song.has_preview);
	const length = duration(song.duration_ms / 1000);
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={`${song.title} by ${song.artist}, ${length}${
				song.explicit ? ', explicit' : ''
			}`}
			onPress={() => {
				Haptics.selectionAsync().catch(() => {});
				onPick(song);
			}}
			style={({ pressed }) => ({
				flexDirection: 'row',
				alignItems: 'center',
				gap: 12,
				paddingVertical: 10,
				paddingHorizontal: 20,
				backgroundColor: pressed ? colors.hover : 'transparent'
			})}
		>
			<SongCover song={song} size={44} />
			<View style={{ flex: 1, gap: 2 }}>
				<View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
					<Txt bold numberOfLines={1} style={{ flexShrink: 1 }}>
						{song.title}
					</Txt>
					{song.explicit ? <ExplicitBadge /> : null}
				</View>
				<Txt size={13} muted numberOfLines={1}>
					{song.artist}
				</Txt>
			</View>
			<Txt size={13} muted style={{ fontVariant: ['tabular-nums'] }}>
				{length}
			</Txt>
			{canPlay ? (
				<Pressable
					accessibilityRole="button"
					accessibilityLabel={
						playing || loading ? `Pause ${song.title}` : `Play a preview of ${song.title}`
					}
					hitSlop={6}
					onPress={(e) => {
						e.stopPropagation();
						onPlay();
					}}
					style={({ pressed }) => ({
						width: 36,
						height: 36,
						borderRadius: 18,
						borderWidth: 1,
						borderColor: active ? colors.accent : colors.line,
						backgroundColor: active ? 'rgba(121,154,116,0.15)' : 'transparent',
						alignItems: 'center',
						justifyContent: 'center',
						opacity: pressed ? 0.6 : 1
					})}
				>
					<PlayIcon
						playing={playing}
						loading={loading}
						size={15}
						color={active ? colors.accent : colors.foreground}
					/>
				</Pressable>
			) : null}
		</Pressable>
	);
}

/** Full-screen song search modal, answering whoever opened it via `chooseSong()`. */
export default function SongPickerScreen() {
	const insets = useSafeAreaInsets();
	const [query, setQuery] = useState('');
	const [shownQuery, setShownQuery] = useState('');
	const [items, setItems] = useState<SongResult[]>([]);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const cursorRef = useRef<string | null>(null);
	const hasNextRef = useRef(false);
	const loadingRef = useRef(false);
	const controllerRef = useRef<AbortController | null>(null);
	const debounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

	useEffect(() => {
		if (!songAsked() && router.canGoBack()) router.back();
		return () => {
			clearTimeout(debounceRef.current);
			controllerRef.current?.abort();
			answerSong(null);
		};
	}, []);

	const load = useCallback(async (q: string, fresh: boolean) => {
		if (fresh) {
			controllerRef.current?.abort();
			setItems([]);
			cursorRef.current = null;
			hasNextRef.current = false;
			setError(null);
			if (!q) {
				loadingRef.current = false;
				setLoading(false);
				return;
			}
		} else if (loadingRef.current || !hasNextRef.current) return;

		const ctrl = new AbortController();
		controllerRef.current = ctrl;
		loadingRef.current = true;
		setLoading(true);
		try {
			const res = await searchSongs(q, fresh ? null : cursorRef.current, ctrl.signal);
			if (ctrl.signal.aborted) return;
			setItems((now) => (fresh ? res.items : [...now, ...res.items]));
			cursorRef.current = res.next_cursor;
			hasNextRef.current = !!res.next_cursor && res.items.length > 0;
		} catch (e) {
			if (ctrl.signal.aborted) return;
			setError(errorMessage(e));
			hasNextRef.current = false;
		} finally {
			if (controllerRef.current === ctrl) {
				loadingRef.current = false;
				setLoading(false);
			}
		}
	}, []);

	function commitSearch(raw: string) {
		clearTimeout(debounceRef.current);
		const trimmed = raw.trim();
		if (trimmed === shownQuery) return;
		setShownQuery(trimmed);
		load(trimmed, true);
	}

	function onChangeQuery(next: string) {
		setQuery(next);
		clearTimeout(debounceRef.current);
		debounceRef.current = setTimeout(() => {
			const trimmed = next.trim();
			setShownQuery((prev) => {
				if (prev !== trimmed) load(trimmed, true);
				return trimmed;
			});
		}, DEBOUNCE_MS);
	}

	function pick(song: SongResult) {
		answerSong(song);
		router.back();
	}

	return (
		<View style={{ flex: 1, backgroundColor: colors.background }}>
			<Stack.Screen options={{ title: 'Choose a song' }} />
			<View
				style={{
					flexDirection: 'row',
					alignItems: 'center',
					gap: 10,
					paddingHorizontal: 20,
					paddingTop: 10,
					paddingBottom: 10
				}}
			>
				<Input
					autoFocus
					value={query}
					onChangeText={onChangeQuery}
					onSubmitEditing={() => {
						commitSearch(query);
						Keyboard.dismiss();
					}}
					placeholder="Search for a song or artist"
					returnKeyType="search"
					autoCorrect={false}
					maxLength={100}
					style={{ flex: 1 }}
				/>
				{query ? (
					<IconButton
						label="Clear search"
						onPress={() => {
							setQuery('');
							commitSearch('');
						}}
					>
						<X size={20} color={colors.muted} />
					</IconButton>
				) : null}
			</View>
			{error && items.length === 0 ? (
				<View style={{ paddingHorizontal: 20, paddingVertical: 10 }}>
					<ErrorBanner message={error} />
				</View>
			) : null}
			<FlatList
				data={items}
				keyExtractor={(song, index) => `${song.id}:${index}`}
				renderItem={({ item }) => <SongRow song={item} onPick={pick} />}
				onEndReached={() => shownQuery && load(shownQuery, false)}
				onEndReachedThreshold={0.4}
				keyboardShouldPersistTaps="handled"
				keyboardDismissMode="on-drag"
				ListEmptyComponent={
					loading ? (
						<Loading />
					) : !error ? (
						<Txt muted style={{ textAlign: 'center', padding: 40 }}>
							{shownQuery ? 'No songs found.' : 'Search for the song you want to share.'}
						</Txt>
					) : undefined
				}
				ListFooterComponent={loading && items.length > 0 ? <Loading /> : undefined}
			/>
			<View
				style={{
					paddingHorizontal: 20,
					paddingTop: 6,
					paddingBottom: insets.bottom + 8,
					borderTopWidth: 1,
					borderTopColor: colors.line
				}}
			>
				<Txt size={12} muted style={{ textAlign: 'right' }}>
					Powered by Deezer
				</Txt>
			</View>
		</View>
	);
}
