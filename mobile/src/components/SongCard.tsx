import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import * as Linking from 'expo-linking';
import { Music, Pause, Play } from 'lucide-react-native';
import { memo, useEffect } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import Animated, {
	Easing,
	useAnimatedStyle,
	useSharedValue,
	withTiming
} from 'react-native-reanimated';
import { instanceImage } from '@/lib/api';
import { duration, songLabel } from '@/lib/format';
import { useSession } from '@/lib/session';
import { colors } from '@/lib/theme';
import type { Song, User } from '@/lib/types';
import {
	isCurrent,
	positionOf,
	previewLength,
	songKey,
	toggle,
	useVoice,
	type SongTrack
} from '@/lib/voicePlayer';
import { openLink } from './RichText';
import { Txt } from './ui';

// a song attached to a post or message (docs/songs-plan.md, section 5): a card with the cover,
// title, artist and album, a play button for the 30 second preview in the app's one player
// (src/lib/voicePlayer.tsx) and "Deezer" linking to the track. with an excerpt of its lyrics it
// is a lyric card: the lines first, a compact song row under them

/** the height of a song card (cover + padding), fixed so lists don't jump */
export const SONG_CARD_HEIGHT = 76;
const COVER = 56;

/** a song's cover, or a note where it has none */
export function SongCover({
	song,
	size,
	radius = 5
}: {
	song: Song;
	size: number;
	radius?: number;
}) {
	if (!song.cover)
		return (
			<View
				style={{
					width: size,
					height: size,
					borderRadius: radius,
					backgroundColor: '#111',
					alignItems: 'center',
					justifyContent: 'center'
				}}
			>
				<Music size={size * 0.45} color={colors.muted} />
			</View>
		);
	return (
		<Image
			source={instanceImage(song.cover)}
			style={{ width: size, height: size, borderRadius: radius, backgroundColor: '#111' }}
			contentFit="cover"
			transition={100}
			accessibilityIgnoresInvertColors
		/>
	);
}

/** A song in one line (`🎵 Title — Artist`), for quotes and other small places. */
export function SongLine({
	song,
	size = 14
}: {
	song: Pick<Song, 'title' | 'artist'>;
	size?: number;
}) {
	return (
		<Txt size={size} muted numberOfLines={1}>
			{songLabel(song)}
		</Txt>
	);
}

/** what a card knows about where it is, for the player's now playing bar */
type Where = {
	/** the post or chat it is in: what the now playing bar opens */
	href?: string;
	/** who posted or sent it */
	user?: Pick<User, 'username' | 'avatar'>;
};

/** Everything a card needs of the player: whether it plays, how far, and what its button does. */
export function useSongPlayback(song: Song, where: Where, hasPreview = true) {
	const key = songKey(song);
	const { instance } = useSession();
	const active = useVoice((s) => isCurrent(s, key));
	const playing = useVoice((s) => isCurrent(s, key) && s.playing);
	const loading = useVoice((s) => isCurrent(s, key) && s.loading);
	const failed = useVoice((s) => isCurrent(s, key) && !!s.error);
	// a track the server has no preview of shows no button, and neither does a server without
	const noPreview = useVoice((s) => s.noPreview.has(key));
	const canPlay = hasPreview && !noPreview && !(instance && !instance.music?.previews);
	const onPlay = () => {
		if (!playing && !loading) Haptics.selectionAsync().catch(() => {});
		const track: SongTrack = {
			song,
			title: song.title,
			subtitle: song.artist,
			user: where.user,
			href: where.href
		};
		toggle(track);
	};
	return { key, active, playing, loading, failed, canPlay, onPlay };
}

// a song's link comes from a post: only web links, never another app's scheme
const open = (url: string) => {
	if (!/^https?:\/\//i.test(url)) return;
	Linking.openURL(url).catch(() => openLink(url));
};

/** A thin bar over the bottom edge of the card that fills as the preview plays. */
function PreviewProgress({ song, playing }: { song: Song; playing: boolean }) {
	const key = songKey(song);
	const total = previewLength(song) || 30;
	const position = useVoice((s) => positionOf(s, key));
	const progress = useSharedValue(position / total);
	useEffect(() => {
		// between two updates (every 250 ms) it glides to where the player will be
		progress.value = playing
			? withTiming(Math.min(1, (position + 0.25) / total), { duration: 250, easing: Easing.linear })
			: withTiming(Math.min(1, position / total), { duration: 120 });
	}, [position, playing, total, progress]);
	const style = useAnimatedStyle(() => ({ width: `${progress.value * 100}%` }));
	return (
		<Animated.View
			pointerEvents="none"
			style={[
				{ position: 'absolute', left: 0, bottom: 0, height: 2, backgroundColor: colors.accent },
				style
			]}
		/>
	);
}

/** the play / pause / loading icon of a preview button */
export function PlayIcon({
	playing,
	loading,
	size,
	color
}: {
	playing: boolean;
	loading: boolean;
	size: number;
	color: string;
}) {
	if (loading) return <ActivityIndicator size="small" color={color} />;
	return playing ? (
		<Pause size={size} color={color} fill={color} />
	) : (
		<Play size={size} color={color} fill={color} style={{ marginLeft: size * 0.12 }} />
	);
}

export function ExplicitBadge() {
	return (
		<View
			accessibilityLabel="Explicit"
			style={{
				width: 14,
				height: 14,
				borderRadius: 2,
				backgroundColor: colors.muted,
				alignItems: 'center',
				justifyContent: 'center'
			}}
		>
			<Txt size={10} bold style={{ color: colors.background, lineHeight: 12 }}>
				E
			</Txt>
		</View>
	);
}

const panel = {
	borderRadius: 10,
	borderWidth: 1,
	borderColor: colors.line,
	backgroundColor: colors.panel,
	overflow: 'hidden'
} as const;

type Props = Where & {
	song: Song;
	/** false in a composer (the card is a preview there): tapping it opens nothing */
	link?: boolean;
	/** a track from search that has no preview: no play button */
	hasPreview?: boolean;
	/** without its own frame, inside an AttachmentFrame (the composer) */
	bare?: boolean;
	/** a chat bubble's long press (its menu), which the card would otherwise take */
	onLongPress?: () => void;
};

/**
 * A song: its cover (play / pause on it, when there's a preview), title, artist and album. With
 * lyrics it is a lyric card. Tapping it opens the track on Deezer, in its app if installed.
 */
export const SongCard = memo(function SongCard({
	song,
	onLongPress,
	link = true,
	hasPreview = true,
	bare = false,
	...where
}: Props) {
	const { active, playing, loading, failed, canPlay, onPlay } = useSongPlayback(
		song,
		where,
		hasPreview
	);
	const label = `${song.title} by ${song.artist}`;
	const lines = song.lyrics?.lines.filter((line) => line.trim());

	if (lines?.length)
		return (
			<Pressable
				accessibilityRole={link ? 'link' : undefined}
				accessibilityLabel={`${label}. Lyrics: ${lines.join(', ')}`}
				accessibilityHint={link ? 'Opens the song on Deezer' : undefined}
				onPress={link ? () => open(song.url) : undefined}
				onLongPress={onLongPress}
				delayLongPress={450}
				style={({ pressed }) => [
					bare ? { overflow: 'hidden' } : panel,
					{ padding: bare ? 0 : 12, gap: 10, opacity: link && pressed ? 0.8 : 1 }
				]}
			>
				<View style={{ borderLeftWidth: 2, borderLeftColor: colors.accent, paddingLeft: 10 }}>
					{lines.map((line, index) => (
						<Txt key={index} bold size={18} numberOfLines={3} style={{ lineHeight: 25 }}>
							{line}
						</Txt>
					))}
				</View>
				<View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, height: 28 }}>
					<SongCover song={song} size={24} radius={3} />
					<Txt size={13} numberOfLines={1} style={{ flex: 1 }}>
						<Txt size={13} bold>
							{song.title}
						</Txt>
						<Txt size={13} muted>
							{' — '}
							{song.artist}
						</Txt>
					</Txt>
					{failed ? (
						<Txt size={12} style={{ color: colors.danger }}>
							Couldn’t play
						</Txt>
					) : (
						<Txt size={11} muted>
							Deezer
						</Txt>
					)}
					{canPlay ? (
						<Pressable
							accessibilityRole="button"
							accessibilityLabel={playing || loading ? 'Pause preview' : 'Play preview'}
							hitSlop={6}
							onPress={onPlay}
							style={({ pressed }) => ({
								width: 28,
								height: 28,
								borderRadius: 14,
								backgroundColor: colors.accent,
								alignItems: 'center',
								justifyContent: 'center',
								opacity: pressed ? 0.7 : 1
							})}
						>
							<PlayIcon playing={playing} loading={loading} size={13} color={colors.background} />
						</Pressable>
					) : null}
				</View>
				{active ? <PreviewProgress song={song} playing={playing} /> : null}
			</Pressable>
		);

	return (
		<Pressable
			accessibilityRole={link ? 'link' : undefined}
			accessibilityLabel={label}
			accessibilityHint={link ? 'Opens the song on Deezer' : undefined}
			onPress={link ? () => open(song.url) : undefined}
			onLongPress={onLongPress}
			delayLongPress={450}
			style={({ pressed }) => [
				bare ? { overflow: 'hidden' } : panel,
				{
					height: bare ? COVER : SONG_CARD_HEIGHT,
					padding: bare ? 0 : 10,
					flexDirection: 'row',
					gap: 10,
					opacity: link && pressed ? 0.8 : 1
				}
			]}
		>
			<View style={{ width: COVER, height: COVER }}>
				<SongCover song={song} size={COVER} />
				{canPlay ? (
					<Pressable
						accessibilityRole="button"
						accessibilityLabel={playing || loading ? 'Pause preview' : 'Play preview'}
						onPress={onPlay}
						style={{
							position: 'absolute',
							left: 0,
							top: 0,
							width: COVER,
							height: COVER,
							alignItems: 'center',
							justifyContent: 'center'
						}}
					>
						<View
							style={{
								width: 30,
								height: 30,
								borderRadius: 15,
								backgroundColor: 'rgba(0,0,0,0.6)',
								alignItems: 'center',
								justifyContent: 'center'
							}}
						>
							<PlayIcon playing={playing} loading={loading} size={14} color={colors.foreground} />
						</View>
					</Pressable>
				) : null}
			</View>
			<View style={{ flex: 1, height: COVER, justifyContent: 'space-between' }}>
				<Txt bold size={15} numberOfLines={1}>
					{song.title}
				</Txt>
				<View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
					{song.explicit ? <ExplicitBadge /> : null}
					<Txt size={13} muted numberOfLines={1} style={{ flexShrink: 1 }}>
						{song.artist}
						{song.album ? ` · ${song.album}` : ''}
					</Txt>
				</View>
				<View
					style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
				>
					{failed ? (
						<Txt size={12} style={{ color: colors.danger }}>
							Couldn’t play
						</Txt>
					) : (
						<ElapsedText song={song} active={active} />
					)}
					<Txt size={11} muted>
						Deezer
					</Txt>
				</View>
			</View>
			{active ? <PreviewProgress song={song} playing={playing} /> : null}
		</Pressable>
	);
});

/** the song's length, or how far its preview is while it plays */
function ElapsedText({ song, active }: { song: Song; active: boolean }) {
	const key = songKey(song);
	// whole seconds: the text changes once a second, not four times
	const position = useVoice((s) => (isCurrent(s, key) ? Math.floor(s.position) : 0));
	const total = previewLength(song);
	return (
		<Txt size={12} muted style={{ fontVariant: ['tabular-nums'] }}>
			{active ? `${duration(position)} / ${duration(total)}` : duration(song.duration_ms / 1000)}
		</Txt>
	);
}
