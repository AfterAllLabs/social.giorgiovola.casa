import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams, usePreventRemove } from 'expo-router';
import { Stack } from 'expo-router/stack';
import {
	Camera,
	ChartNoAxesColumn,
	ChevronDown,
	ClipboardPaste,
	ImagePlay,
	ImagePlus,
	Mic,
	Music,
	Plus
} from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import {
	AppState,
	KeyboardAvoidingView,
	Pressable,
	ScrollView,
	TextInput,
	View
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AttachmentFrame } from '@/components/AttachmentFrame';
import { AttachSheet, type AttachItem } from '@/components/AttachSheet';
import {
	AttachmentStrip,
	pickImages,
	takePhoto,
	useClipboardImage,
	type Picked
} from '@/components/attachments';
import { GifPicker } from '@/components/GifPicker';
import { MentionSuggestions, useMentionSuggestions } from '@/components/mentions';
import { QuoteCard } from '@/components/media';
import { pickProfile } from '@/components/overlays';
import { SongCard } from '@/components/SongCard';
import { SongLinkOffer } from '@/components/SongLinkOffer';
import { Avatar, Button, ErrorBanner, IconButton, Input, Loading, Txt } from '@/components/ui';
import { ComposerRecorder } from '@/components/VoiceRecorder';
import { useAsParam } from '@/lib/actAs';
import { api, auth, errorMessage } from '@/lib/api';
import { emit, useBus } from '@/lib/bus';
import { songLabel, voicePreview } from '@/lib/format';
import {
	isEmptyDraft,
	loadDraft,
	saveDraft,
	type ComposerDraft,
	type DraftOwner
} from '@/lib/drafts';
import { isSending, startPost } from '@/lib/posting';
import { useKnownProfiles } from '@/lib/profilesStore';
import { useVoiceRecorder } from '@/lib/recorder';
import { useSession } from '@/lib/session';
import { chooseLyrics, chooseSong } from '@/lib/songPicker';
import { addedDeezerLink, withLyrics } from '@/lib/songs';
import { colors, fonts } from '@/lib/theme';
import type { Gif, Post, Song } from '@/lib/types';
import { startVoiceUpload } from '@/lib/voiceUpload';

const DURATIONS = [
	{ label: '1 hour', minutes: 60 },
	{ label: '1 day', minutes: 1440 },
	{ label: '3 days', minutes: 4320 },
	{ label: '7 days', minutes: 10080 }
];

/** how long typing pauses before the draft is saved */
const SAVE_DELAY_MS = 800;
const VOICE_ONLY = 'A voice note can’t have images, a GIF, a poll or a song: only a caption.';
const SONG_ONLY = 'A post with a song can only have text.';

const postIdParam = (value: string | undefined) =>
	value && /^\d{1,15}$/.test(value) ? value : undefined;

/** Writing a post, a reply (?reply=id), a quote (?quote=id) or editing one (?edit=id). */
export default function Compose() {
	const raw = useLocalSearchParams<{ reply?: string; quote?: string; edit?: string }>();
	// post ids, which go into API paths: anything else is ignored
	const params = {
		reply: postIdParam(raw.reply),
		quote: postIdParam(raw.quote),
		edit: postIdParam(raw.edit)
	};
	const { me, instance, server } = useSession();
	const profiles = useKnownProfiles();
	const insets = useSafeAreaInsets();
	const limits = instance?.limits ?? {};
	const maxLength = limits.postContent ?? 2000;
	const maxImages = limits.postImages ?? 5;

	// the post replied to, quoted or edited
	const targetId = params.reply ?? params.quote ?? params.edit;
	const [target, setTarget] = useState<Post | null>(null);
	const [text, setText] = useState('');
	const [cursor, setCursor] = useState(0);
	const [images, setImages] = useState<Picked[]>([]);
	const [gif, setGif] = useState<{ gif: Gif; sent: () => void } | null>(null);
	const [picking, setPicking] = useState(false);
	const [poll, setPoll] = useState<{ options: string[]; minutes: number } | null>(null);
	const [song, setSong] = useState<(Song & { has_preview?: boolean }) | null>(null);
	const [songLink, setSongLink] = useState<string | null>(null);
	const [attachOpen, setAttachOpen] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	// who posts: the screen the composer was opened from (?as=), else the profile in use, or any
	// other profile of the account picked from the avatar. Drafts stay the profile in use's
	const contextAs = useAsParam();
	const [picked, setPicked] = useState<string | null | undefined>(undefined);
	const wanted = picked === undefined ? contextAs : picked;
	const postingAs =
		wanted && wanted !== me?.user.username && profiles.some((p) => p.username === wanted)
			? wanted
			: null;
	const poster = profiles.find((p) => p.username === postingAs) ?? me?.user;
	const mention = useMentionSuggestions(text, cursor);
	const clipboard = useClipboardImage();
	const input = useRef<ComponentRef<typeof TextInput>>(null);

	useEffect(() => {
		if (!targetId) return;
		api<Post>(`posts/${targetId}`, { as: contextAs })
			.then((post) => {
				setTarget(post);
				if (params.edit) {
					setText(post.content);
					setCursor(post.content.length);
				}
			})
			.catch((e) => setError(errorMessage(e)));
	}, [targetId, params.edit, contextAs]);

	const editing = !!params.edit;

	// drafts: kept per profile and composer, never for edits
	const composer = editing
		? null
		: params.reply
		? `reply:${params.reply}`
		: params.quote
		? `quote:${params.quote}`
		: 'post';
	const userId = me?.user.id;
	const owner = useRef<DraftOwner | null>(null);
	owner.current = userId === undefined ? null : { server, id: userId };

	// a voice note, recorded here hands-free; the text is its caption
	const rec = useVoiceRecorder({
		maxMs: instance?.voice_notes?.max_duration_ms,
		onReview: (voice) => {
			// uploading starts below, once it's in review. also when the screen goes away while recording: kept with the draft
			if (composer && owner.current && loaded.current && !submitted.current)
				saveDraft(owner.current, composer, { ...latest.current, voice });
		}
	});
	const recPhase = rec.state.phase;
	const reviewVoice = recPhase === 'review' ? rec.state.voice : null;
	const recording = recPhase === 'recording' || recPhase === 'paused';
	const voiceAttached = recPhase !== 'idle';
	const { restore: restoreVoice } = rec;

	const current: ComposerDraft = {
		content: text,
		images,
		gif: gif?.gif ?? null,
		poll,
		voice: reviewVoice,
		song: song ?? null,
		as: postingAs
	};
	const latest = useRef(current);
	latest.current = current;
	/** the profile a recorded voice note's staged upload belongs to */
	const uploadedAs = useRef<string | null>(null);
	/** false until the saved draft was looked at: saving before would overwrite it */
	const loaded = useRef(false);
	/** the profile whose draft the form holds */
	const loadedFor = useRef<number | null>(null);
	/** sent: the saved draft is exactly what went out, and must stay so */
	const submitted = useRef(false);

	const persist = useCallback(() => {
		if (!composer || !owner.current || !loaded.current || submitted.current) return;
		// another profile meanwhile: what's written isn't its draft
		if (owner.current.id !== loadedFor.current) return;
		const draft = latest.current;
		// a post from this composer on its way keeps its saved draft until it lands
		if (isEmptyDraft(draft) && isSending(owner.current, composer)) return;
		saveDraft(owner.current, composer, draft);
	}, [composer]);

	const restore = useCallback(async () => {
		if (!composer || !owner.current) return;
		const who = owner.current;
		// the saved draft is the post on its way: it would be sent twice
		const draft = isSending(who, composer) ? null : await loadDraft(who, composer);
		if (owner.current?.id !== who.id) return;
		loaded.current = true;
		loadedFor.current = who.id;
		if (!draft || !isEmptyDraft(latest.current)) return;
		setText(draft.content);
		setCursor(draft.content.length);
		setImages(draft.images);
		setGif(draft.gif ? { gif: draft.gif, sent: () => {} } : null);
		setPoll(draft.poll);
		setSong(draft.song ?? null);
		setError(draft.error ?? null);
		if (draft.as) setPicked(draft.as);
		if (draft.voice) {
			// its staged upload is the profile's it was written as
			uploadedAs.current = draft.as ?? null;
			restoreVoice(draft.voice);
		}
	}, [composer, restoreVoice]);

	useEffect(() => {
		restore();
		// the app may be killed in the background without unmounting anything
		const sub = AppState.addEventListener('change', (state) => state !== 'active' && persist());
		return () => {
			sub.remove();
			persist();
		};
	}, [restore, persist, userId]);

	// a voice note is uploaded as the profile that posts it: another one starts over
	const reviewUri = reviewVoice?.uri;
	useEffect(() => {
		if (!reviewVoice) return;
		if (uploadedAs.current !== postingAs) reviewVoice.upload = null;
		uploadedAs.current = postingAs;
		startVoiceUpload(reviewVoice.uri, { ...auth, as: postingAs });
	}, [reviewUri, postingAs]);

	// saved as it's typed
	useEffect(() => {
		if (!loaded.current) return;
		const timer = setTimeout(persist, SAVE_DELAY_MS);
		return () => clearTimeout(timer);
	}, [text, images, gif, poll, song, reviewVoice, postingAs, persist]);

	// closing while recording: stop into review first, so the recording is whole in the draft
	const allowLeave = usePreventRemove(recording, ({ repeat }) => {
		rec.stop().then(() => {
			allowLeave();
			repeat();
		});
	});

	// a post from this composer failed while it's open: it comes back here if nothing new is written
	useBus('draft_returned', (e: { owner: DraftOwner; composer: string }) => {
		const who = owner.current;
		if (e.composer === composer && who && e.owner.id === who.id && e.owner.server === who.server)
			restore();
	});

	// what can be attached now: incompatible tools are hidden instead of disabled
	const canImages = !gif && !song && !voiceAttached && images.length < maxImages;
	const canGif = !!instance?.gifs && images.length === 0 && !song && !voiceAttached;
	const canPoll = !poll && !song && !voiceAttached;
	const canSong =
		!!instance?.music && !song && images.length === 0 && !gif && !poll && !voiceAttached;
	const canVoice =
		!!instance?.voice_notes && !voiceAttached && images.length === 0 && !gif && !poll && !song;
	const canPasteImage = clipboard.available && canImages;

	// the offer of a pasted Deezer link goes when the link does (or a song can no longer attach)
	useEffect(() => {
		if (songLink && (!text.includes(songLink) || !canSong || editing)) setSongLink(null);
	}, [songLink, text, canSong, editing]);

	function onChangeText(next: string) {
		if (!editing && canSong) {
			const added = addedDeezerLink(text, next);
			if (added) setSongLink(added);
		}
		setText(next);
	}

	async function pickSong() {
		const pickedSong = await chooseSong();
		if (pickedSong) setSong(pickedSong);
	}

	const menuItems: AttachItem[] = [
		...(canPoll
			? [
					{
						id: 'poll',
						label: 'Poll',
						hint: 'Ask a question, up to 4 options',
						icon: ChartNoAxesColumn,
						onSelect: () => setPoll({ options: ['', ''], minutes: 1440 })
					}
			  ]
			: []),
		...(canSong
			? [
					{
						id: 'song',
						label: 'Song',
						hint: 'Share a song, with its lyrics',
						icon: Music,
						onSelect: pickSong
					}
			  ]
			: []),
		...(canGif
			? [
					{
						id: 'gif',
						label: 'GIF',
						hint: 'Search for a GIF',
						icon: ImagePlay,
						onSelect: () => setPicking(true)
					}
			  ]
			: []),
		...(canPasteImage
			? [
					{
						id: 'paste',
						label: 'Paste image',
						hint: 'From your clipboard',
						icon: ClipboardPaste,
						onSelect: async () => {
							const pasted = await clipboard.paste();
							if (pasted) setImages((now) => [...now, pasted].slice(0, maxImages));
						}
					}
			  ]
			: [])
	];

	const title = editing
		? 'Edit post'
		: params.reply
		? 'Reply'
		: params.quote
		? 'Quote'
		: 'New post';
	const hasMedia = images.length > 0 || !!gif;
	const hasVoice = !!reviewVoice || (recording && rec.state.started);
	const canSend =
		!busy &&
		recPhase !== 'requesting' &&
		text.length <= maxLength &&
		(text.trim().length > 0 ||
			(hasMedia && !poll) ||
			(hasVoice && !hasMedia && !poll && !song) ||
			(!!song && !hasMedia && !poll && !hasVoice) ||
			(editing && !!target)) &&
		(!poll || poll.options.filter((o) => o.trim()).length >= (limits.pollOptionsMin ?? 2));

	async function submit() {
		setError(null);
		if (editing) {
			setBusy(true);
			try {
				const post = await api<Post>(`posts/${params.edit}`, {
					method: 'PATCH',
					as: contextAs,
					body: { content: text }
				});
				emit('post_patch', post);
				router.back();
			} catch (e) {
				setError(errorMessage(e));
			} finally {
				setBusy(false);
			}
			return;
		}
		if (!composer || !owner.current) return;
		// still recording: what's recorded so far is the note
		const voice = recording ? await rec.take() : reviewVoice;
		if (voice && (hasMedia || poll || song)) return setError(VOICE_ONLY);
		if (song && (hasMedia || poll)) return setError(SONG_ONLY);
		// the saved draft is exactly what's sent, and stays until the post lands
		const draft: ComposerDraft = { ...current, voice, error: null };
		submitted.current = true;
		const savedAt = await saveDraft(owner.current, composer, draft);
		// sent in the background (src/lib/posting.ts): the composer closes at once
		// the composer closes: the recording now belongs to the post on its way
		rec.reset();
		startPost({
			composer,
			owner: owner.current,
			draft,
			savedAt,
			token: auth.token,
			as: postingAs,
			onSent: gif?.sent
		});
		router.back();
	}

	if (!me) return null;
	const iconColor = colors.accent;
	const submitButton = (
		<Button
			size="sm"
			variant="primary"
			label={editing ? 'Save' : params.reply ? 'Reply' : 'Post'}
			onPress={submit}
			disabled={!canSend}
			loading={busy}
		/>
	);
	return (
		<KeyboardAvoidingView behavior="padding" style={{ flex: 1 }} keyboardVerticalOffset={90}>
			<Stack.Screen
				options={{
					title,
					headerRight: () => submitButton,
					// iOS 26 wraps header items in a glass bubble: hide it, the button has its own look
					unstable_headerRightItems: () => [
						{ type: 'custom', hidesSharedBackground: true, element: submitButton }
					]
				}}
			/>
			<ScrollView
				keyboardShouldPersistTaps="handled"
				contentContainerStyle={{ padding: 20, gap: 12 }}
			>
				<ErrorBanner message={error} />
				{targetId && !target && !error ? <Loading /> : null}
				{params.reply && target ? (
					<Txt size={14} muted>
						Replying to{' '}
						<Txt size={14} accent>
							@{target.user.username}
						</Txt>
						{target.content
							? `: ${target.content.slice(0, 140)}`
							: target.audio
							? `: ${voicePreview(target.audio.duration_ms)}`
							: target.song
							? `: ${songLabel(target.song)}`
							: ''}
					</Txt>
				) : null}
				{postingAs && !editing ? (
					<Txt size={14} muted>
						Posting as{' '}
						<Txt size={14} bold>
							@{postingAs}
						</Txt>
					</Txt>
				) : null}
				<View style={{ flexDirection: 'row', gap: 10 }}>
					{profiles.length > 1 && !editing ? (
						<Pressable
							accessibilityRole="button"
							accessibilityLabel="Choose who posts"
							onPress={async () => {
								const username = await pickProfile({
									title: 'Posting as',
									profiles,
									current: postingAs ?? me.user.username
								});
								if (username) setPicked(username === me.user.username ? null : username);
							}}
							style={{ alignSelf: 'flex-start' }}
						>
							<Avatar user={poster ?? me.user} size={45} />
							<View
								style={{
									position: 'absolute',
									right: -3,
									bottom: -3,
									borderRadius: 9,
									backgroundColor: colors.background,
									borderWidth: 1,
									borderColor: colors.line
								}}
							>
								<ChevronDown size={14} color={colors.accent} />
							</View>
						</Pressable>
					) : (
						<Avatar user={me.user} size={45} />
					)}
					<TextInput
						ref={input}
						autoFocus
						multiline
						value={text}
						onChangeText={onChangeText}
						onSelectionChange={(e) => setCursor(e.nativeEvent.selection.end)}
						placeholder={
							poll ? 'Ask a question' : params.reply ? 'Giorgia un commento' : instance?.motd ?? ''
						}
						placeholderTextColor={colors.muted}
						selectionColor={colors.accent}
						style={{
							flex: 1,
							minHeight: 100,
							fontFamily: fonts.medium,
							fontSize: 18,
							color: colors.foreground,
							textAlignVertical: 'top',
							padding: 0
						}}
					/>
				</View>
				<MentionSuggestions
					users={mention.users}
					onPick={(user) => {
						const next = mention.apply(user);
						setText(next.text);
						setCursor(next.cursor);
						input.current?.setSelection(next.cursor, next.cursor);
					}}
				/>
				{songLink && !editing && canSong ? (
					<SongLinkOffer
						url={songLink}
						onAttach={(pickedSong) => {
							setText((t) => {
								const next = t.replace(songLink, '').trim();
								setCursor(next.length);
								return next;
							});
							setSongLink(null);
							setSong(pickedSong);
						}}
						onDismiss={() => setSongLink(null)}
					/>
				) : null}
				<AttachmentStrip
					images={images}
					gif={gif?.gif ?? null}
					onRemoveImage={(index) => setImages((now) => now.filter((_, i) => i !== index))}
					onRemoveGif={() => setGif(null)}
					onReplaceImage={(old, edited) =>
						setImages((now) => now.map((image) => (image === old ? edited : image)))
					}
				/>
				<ComposerRecorder rec={rec} />
				{song ? (
					<AttachmentFrame label="Remove song" onRemove={() => setSong(null)}>
						<View style={{ padding: 10, paddingRight: 30, gap: 10 }}>
							<SongCard song={song} link={false} bare hasPreview={song.has_preview ?? true} />
							<Button
								size="sm"
								style={{ alignSelf: 'flex-start' }}
								label={song.lyrics ? 'Edit lyrics' : 'Add lyrics'}
								onPress={async () => {
									const lines = await chooseLyrics(song);
									if (lines !== undefined) setSong((now) => (now ? withLyrics(now, lines) : null));
								}}
							/>
						</View>
					</AttachmentFrame>
				) : null}
				{poll ? (
					<AttachmentFrame label="Remove poll" onRemove={() => setPoll(null)}>
						<View style={{ padding: 10, gap: 10 }}>
							<Txt bold style={{ paddingRight: 28 }}>
								Poll
							</Txt>
							{poll.options.map((option, index) => (
								<Input
									key={index}
									value={option}
									maxLength={limits.pollOption ?? 80}
									autoCapitalize="sentences"
									placeholder={`Option ${index + 1}`}
									onChangeText={(value) =>
										setPoll({
											...poll,
											options: poll.options.map((o, i) => (i === index ? value : o))
										})
									}
								/>
							))}
							{poll.options.length < (limits.pollOptionsMax ?? 4) ? (
								<Button
									size="sm"
									label="Add option"
									style={{ alignSelf: 'flex-start' }}
									onPress={() => setPoll({ ...poll, options: [...poll.options, ''] })}
								/>
							) : null}
							<View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5 }}>
								{DURATIONS.map((duration) => (
									<Button
										key={duration.minutes}
										size="sm"
										variant={poll.minutes === duration.minutes ? 'primary' : 'default'}
										label={duration.label}
										onPress={() => setPoll({ ...poll, minutes: duration.minutes })}
									/>
								))}
							</View>
						</View>
					</AttachmentFrame>
				) : null}
				{params.quote && target ? (
					<QuoteCard quote={{ ...target, is_quote: !!target.quote }} />
				) : null}
			</ScrollView>
			{editing ? null : (
				<View
					style={{
						flexDirection: 'row',
						alignItems: 'center',
						gap: 20,
						paddingHorizontal: 20,
						paddingTop: 10,
						paddingBottom: insets.bottom + 10,
						borderTopWidth: 1,
						borderTopColor: colors.line
					}}
				>
					{canImages ? (
						<>
							<IconButton
								label="Take a photo"
								onPress={async () => {
									const photo = await takePhoto();
									if (photo) setImages((now) => [...now, photo].slice(0, maxImages));
								}}
							>
								<Camera size={22} color={iconColor} />
							</IconButton>
							<IconButton
								label="Attach images"
								onPress={async () => {
									const pickedImages = await pickImages(maxImages - images.length);
									setImages((now) => [...now, ...pickedImages].slice(0, maxImages));
								}}
							>
								<ImagePlus size={22} color={iconColor} />
							</IconButton>
						</>
					) : null}
					{canVoice ? (
						<IconButton
							label="Record a voice note"
							onPress={() => {
								setError(null);
								rec.startLocked();
							}}
						>
							<Mic size={22} color={iconColor} />
						</IconButton>
					) : null}
					{menuItems.length > 0 ? (
						<IconButton
							label="Add to your post"
							onPress={() => {
								Haptics.selectionAsync().catch(() => {});
								setAttachOpen(true);
							}}
						>
							<Plus size={24} color={iconColor} />
						</IconButton>
					) : null}
					<View style={{ flex: 1 }} />
					<Txt
						size={13}
						muted
						style={text.length > maxLength ? { color: colors.danger } : undefined}
					>
						{text.length}/{maxLength}
					</Txt>
				</View>
			)}
			<AttachSheet
				visible={attachOpen}
				items={menuItems}
				onClose={() => setAttachOpen(false)}
				title="Add to your post"
			/>
			{instance?.gifs ? (
				<GifPicker
					config={instance.gifs}
					visible={picking}
					onClose={() => setPicking(false)}
					onPick={(pickedGif, sent) => setGif({ gif: pickedGif, sent })}
				/>
			) : null}
		</KeyboardAvoidingView>
	);
}
