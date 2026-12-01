import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Stack } from 'expo-router/stack';
import { useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SongCard } from '@/components/SongCard';
import { Button, ErrorBanner, Input, Loading, TabRow, Txt } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { useSession } from '@/lib/session';
import { answerLyrics, lyricsAsked } from '@/lib/songPicker';
import { MAX_LYRIC_CHARS, MAX_LYRIC_LINES, lyricsFit, trackLyrics, withLyrics } from '@/lib/songs';
import { colors } from '@/lib/theme';
import type { SongResult } from '@/lib/types';

/** The index range of `wanted` in `all` (compared loosely), when they are there. */
function locate(all: string[], wanted: string[]) {
	const norm = (s: string) => s.trim().toLowerCase();
	const target = wanted.map(norm);
	const flat = all.map((l, index) => ({ index, text: norm(l) })).filter((l) => l.text);
	for (let at = 0; at + target.length <= flat.length; at++)
		if (target.every((t, k) => flat[at + k].text === t))
			return { s: flat[at].index, e: flat[at + target.length - 1].index };
	return null;
}

/** Full-screen lyrics picker modal, answering whoever opened it via `chooseLyrics()`. */
export default function LyricsPickerScreen() {
	const insets = useSafeAreaInsets();
	const { instance } = useSession();
	const [song] = useState(() => lyricsAsked());
	const lookup = instance?.music?.lyrics ?? false;
	const initial = song?.lyrics?.lines ?? null;

	const [plain, setPlain] = useState<string[] | null>(null);
	const [loading, setLoading] = useState(lookup);
	const [error, setError] = useState<string | null>(null);
	const [mode, setMode] = useState<'pick' | 'type'>(lookup ? 'pick' : 'type');
	const [sel, setSel] = useState<{ s: number; e: number } | null>(null);
	const [typed, setTyped] = useState(initial?.join('\n') ?? '');
	const [hint, setHint] = useState<string | null>(null);
	const hintTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

	useEffect(() => {
		if (!song && router.canGoBack()) router.back();
		return () => {
			clearTimeout(hintTimer.current);
			answerLyrics(undefined);
		};
	}, [song]);

	useEffect(() => {
		if (!song || !lookup) {
			setLoading(false);
			return;
		}
		let gone = false;
		setLoading(true);
		trackLyrics(song.id)
			.then((res) => {
				if (gone) return;
				const nextPlain = res.plain?.some((l) => l.trim()) ? res.plain : null;
				setPlain(nextPlain);
				if (!nextPlain) {
					setMode('type');
					return;
				}
				const found = initial ? locate(nextPlain, initial) : null;
				if (found) setSel(found);
				else if (initial) setMode('type');
			})
			.catch((e) => {
				if (gone) return;
				setError(errorMessage(e));
				setMode('type');
			})
			.finally(() => {
				if (!gone) setLoading(false);
			});
		return () => {
			gone = true;
		};
	}, [song, lookup]);

	const isLine = (i: number) => !!plain && (plain[i] ?? '').trim() !== '';
	const textOf = (i: number) => (plain?.[i] ?? '').trim();

	function linesBetween(s: number, e: number) {
		const out: string[] = [];
		for (let i = s; i <= e; i++) if (isLine(i)) out.push(textOf(i));
		return out;
	}

	function nextLine(from: number, step: 1 | -1) {
		for (let i = from + step; plain && i >= 0 && i < plain.length; i += step)
			if (isLine(i)) return i;
		return -1;
	}

	function tell(message: string) {
		setHint(message);
		clearTimeout(hintTimer.current);
		hintTimer.current = setTimeout(() => setHint(null), 3000);
	}

	function tap(i: number) {
		if (!isLine(i)) return;
		Haptics.selectionAsync().catch(() => {});
		if (!sel || i < sel.s || i > sel.e) {
			const next =
				sel && i === nextLine(sel.e, 1)
					? { s: sel.s, e: i }
					: sel && i === nextLine(sel.s, -1)
					? { s: i, e: sel.e }
					: { s: i, e: i };
			if (!lyricsFit(linesBetween(next.s, next.e))) {
				Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
				tell(`Up to ${MAX_LYRIC_LINES} lines and ${MAX_LYRIC_CHARS} characters.`);
				if (sel && lyricsFit([textOf(i)])) setSel({ s: i, e: i });
				return;
			}
			setSel(next);
		} else if (sel.s === sel.e) setSel(null);
		else if (i === sel.s) setSel({ s: nextLine(i, 1), e: sel.e });
		else if (i === sel.e) setSel({ s: sel.s, e: nextLine(i, -1) });
		else setSel({ s: i, e: i });
	}

	const picked = useMemo(() => (sel && plain ? linesBetween(sel.s, sel.e) : []), [sel, plain]);
	const typedLines = useMemo(
		() =>
			typed
				.split('\n')
				.map((l) => l.trim())
				.filter(Boolean),
		[typed]
	);
	const lines = mode === 'pick' ? picked : typedLines;
	const chars = lines.join('').length;
	const over = lines.length > MAX_LYRIC_LINES || chars > MAX_LYRIC_CHARS;
	const valid = lines.length > 0 && !over;

	if (!song) return null;

	function save(result: string[] | null | undefined) {
		if (result !== undefined) Haptics.selectionAsync().catch(() => {});
		answerLyrics(result);
		router.back();
	}

	return (
		<KeyboardAvoidingView
			behavior="padding"
			keyboardVerticalOffset={90}
			style={{ flex: 1, backgroundColor: colors.background }}
		>
			<Stack.Screen options={{ title: 'Lyrics' }} />
			<ScrollView
				keyboardShouldPersistTaps="handled"
				contentContainerStyle={{ padding: 20, gap: 12, paddingBottom: 20 }}
			>
				<Txt size={14} muted numberOfLines={1}>
					{song.title} — {song.artist}
				</Txt>
				{lookup && !loading && plain ? (
					<TabRow
						tabs={[
							{ value: 'pick', label: 'From the song' },
							{ value: 'type', label: 'Type them yourself' }
						]}
						value={mode}
						onChange={setMode}
					/>
				) : null}
				<ErrorBanner message={error} />
				{loading ? (
					<Loading />
				) : mode === 'pick' && plain ? (
					<>
						<Txt size={13} muted>
							Tap up to {MAX_LYRIC_LINES} lines in a row to show on the song.
						</Txt>
						<View
							style={{
								borderWidth: 1,
								borderColor: colors.line,
								borderRadius: 5,
								paddingVertical: 5,
								maxHeight: 280
							}}
						>
							<ScrollView nestedScrollEnabled>
								{plain.map((line, i) =>
									line.trim() ? (
										(() => {
											const on = !!sel && i >= sel.s && i <= sel.e;
											return (
												<Pressable
													key={i}
													accessibilityRole="button"
													accessibilityState={{ selected: on }}
													onPress={() => tap(i)}
													style={({ pressed }) => ({
														paddingHorizontal: 12,
														paddingVertical: 6,
														backgroundColor: on
															? 'rgba(121,154,116,0.25)'
															: pressed
															? colors.hover
															: 'transparent'
													})}
												>
													<Txt bold={on}>{line}</Txt>
												</Pressable>
											);
										})()
									) : (
										<View key={i} style={{ height: 10 }} />
									)
								)}
							</ScrollView>
						</View>
					</>
				) : (
					<View style={{ gap: 5 }}>
						<Txt size={13} dim={0.8}>
							{lookup && !error && !plain
								? 'No lyrics found for this song. Type the lines to show.'
								: 'Type the lines to show on the song.'}
						</Txt>
						<Input
							value={typed}
							onChangeText={setTyped}
							placeholder="One line per row"
							multiline
							autoCapitalize="sentences"
							style={{ minHeight: 100, textAlignVertical: 'top' }}
						/>
					</View>
				)}
				{!loading ? (
					<Txt size={13} style={{ color: over ? colors.danger : colors.muted }}>
						{lines.length} of {MAX_LYRIC_LINES} lines · {chars} of {MAX_LYRIC_CHARS} characters
					</Txt>
				) : null}
				<ErrorBanner message={hint} />
				{lines.length > 0 && !over ? (
					<SongCard
						song={withLyrics(song, lines)}
						link={false}
						hasPreview={(song as SongResult).has_preview ?? true}
					/>
				) : null}
			</ScrollView>
			<View
				style={{
					flexDirection: 'row',
					flexWrap: 'wrap',
					alignItems: 'center',
					justifyContent: 'flex-end',
					gap: 10,
					paddingHorizontal: 20,
					paddingTop: 10,
					paddingBottom: insets.bottom + 10,
					borderTopWidth: 1,
					borderTopColor: colors.line
				}}
			>
				{initial ? (
					<Button
						size="sm"
						variant="danger"
						label="Remove lyrics"
						style={{ marginRight: 'auto' }}
						onPress={() => save(null)}
					/>
				) : null}
				<Button size="sm" label="Cancel" onPress={() => save(undefined)} />
				<Button
					size="sm"
					variant="primary"
					label="Use these lines"
					disabled={!valid}
					onPress={() => save(lines)}
				/>
			</View>
		</KeyboardAvoidingView>
	);
}
