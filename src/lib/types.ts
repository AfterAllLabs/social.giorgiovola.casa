export type User = {
	id: number;
	/** null for identities */
	email: string | null;
	name: string;
	username: string;
	avatar: string | null;
	bot?: boolean;
	created_at: Date;
	/** the account owning this identity, null for regular accounts */
	owner_id: number | null;
};

/** An entry of the account switcher. */
export type SwitcherProfile = Pick<User, 'id' | 'name' | 'username' | 'avatar'> & {
	/** unread notifications */
	unread: number;
	/** unread messages (direct and group), muted chats excluded */
	unreadMessages: number;
	/** unread reactions to the profile's messages, muted chats excluded */
	unreadReactions: number;
	active: boolean;
	/** username of the account that shared this identity, null when it is not shared with you */
	sharedBy: string | null;
};

export type SwitcherAccount = SwitcherProfile & {
	identities: SwitcherProfile[];
};

export type PublicUser = {
	name: string;
	username: string;
	avatar: string | null;
	bot?: boolean;
	created_at: Date;
};

/** The profile hover card (see src/lib/components/ProfileCard.svelte). */
export type ProfileCard = Pick<User, 'username' | 'name' | 'avatar' | 'bot'> & {
	bio: string;
	/** an http(s) URL, may be empty */
	website: string;
	followers: number;
	following: number;
	/** the viewer follows this profile */
	followed: boolean;
	/** this profile follows the viewer */
	followsYou: boolean;
	self: boolean;
	followedBy: FollowedBy;
	/** the song pinned to the profile, null when there is none */
	profile_song?: Song | null;
};

/** Profiles the viewer follows that follow a profile: the first few, and how many in all. */
export type FollowedBy = { users: Pick<User, 'username' | 'name' | 'avatar'>[]; total: number };

/** An entry of a followers / following list. */
export type FollowListEntry = Pick<User, 'username' | 'name' | 'avatar'> & {
	bio: string;
	/** the viewer follows this profile */
	followed: boolean;
	/** this profile follows the viewer */
	followsYou: boolean;
	self: boolean;
};

/**
 * A GIF from KLIPY attached to a post or message. The URLs are KLIPY's, kept exactly as its API
 * gave them: KLIPY doesn't allow copying its media, so clients load them from KLIPY directly.
 */
export type Gif = {
	provider: 'klipy';
	/** KLIPY's id of the GIF */
	slug: string;
	/** a short description, may be empty */
	title: string;
	/** the looping MP4 video to show */
	video: string;
	/** a still JPEG frame, shown before the video plays */
	poster: string;
	width: number;
	height: number;
};

/** The lines of a song the author picked to show on its card (a "lyric card"). */
export type SongLyrics = {
	/** at most 4 lines and 300 characters in all */
	lines: string[];
	/** lrclib: the lines are in LRCLIB's lyrics of the track; author: typed or edited by the author */
	source: 'lrclib' | 'author';
};

/**
 * A song from Deezer attached to a post or message, or pinned to a profile. A snapshot taken when
 * it was attached (src/lib/server/music.ts), so it never changes afterwards. There is no preview
 * URL in it: those expire, clients ask GET /api/v1/music/tracks/:id/preview when they play it.
 */
export type Song = {
	provider: 'deezer';
	/** Deezer's track id */
	id: string;
	title: string;
	artist: string;
	album: string | null;
	duration_ms: number;
	explicit: boolean;
	/**
	 * the cover on Deezer's image CDN (https://cdn-images.dzcdn.net/images/cover/<md5>/<size>.jpg),
	 * hotlinked, null when the track has none. Songs attached before covers were hotlinked have a
	 * path on this instance (/previews/<hash>.webp) instead.
	 */
	cover: string | null;
	/** the track on deezer.com */
	url: string;
	/** lets clients look the track up on other services */
	isrc: string | null;
	/** the excerpt the author chose, missing when they chose none */
	lyrics?: SongLyrics;
};

/**
 * The size of an uploaded image in pixels, as stored (after EXIF rotation and scaling down), so
 * clients can reserve its space before it loads.
 */
export type ImageSize = { width: number; height: number };

/**
 * A voice note attached to a post or message: AAC in an M4A file, transcoded by the server
 * (src/lib/server/audio.ts), so it plays everywhere.
 */
export type VoiceNote = {
	/** /uploads/<uuid>.m4a (posts) or /dm-uploads/<uuid>.m4a (messages, private) */
	url: string;
	duration_ms: number;
	/** 64 peaks, 0–255, to draw without downloading the file */
	waveform: number[];
	/** of the file, in bytes */
	size: number;
};

/** The post a quote regiorg quotes, as shown inside the quote. */
export type QuotedPost = {
	id: number;
	user: Pick<User, 'username' | 'name' | 'avatar'>;
	content: string;
	images: string[];
	/** the size of each image, in the order of `images`; null when unknown (older uploads) */
	image_sizes?: ImageSize[] | null;
	/** a GIF instead of images; null or missing when there is none */
	gif?: Gif | null;
	/** a voice note (the content is its caption); null or missing when there is none */
	audio?: VoiceNote | null;
	/** a song; null or missing when there is none */
	song?: Song | null;
	created_at: Date;
	/** it quotes another post itself (that one isn't shown) */
	is_quote: boolean;
};

/** The Open Graph preview of the first external link in a post. */
export type LinkPreview = {
	/** the link, without its #fragment */
	url: string;
	title: string;
	description: string | null;
	/** an absolute https URL on the linked site, or null */
	image: string | null;
	/** og:site_name, or the host name */
	site_name: string;
};

/** A poll attached to a post. */
export type Poll = {
	options: string[];
	/** how many votes each option got, in the same order */
	votes: number[];
	/** when voting closes */
	ends_at: Date | string;
	/** voting has closed */
	closed: boolean;
	/** the index of the option the viewer voted for, null when they haven't voted */
	voted: number | null;
};

export type Post = {
	id: number;
	user: User | PublicUser;
	content: string;
	/** URL paths of uploaded images */
	images: string[];
	/** the size of each image, in the order of `images`; null when unknown (older uploads) */
	image_sizes?: ImageSize[] | null;
	/** a GIF instead of images, null when there is none */
	gif: Gif | null;
	/** a voice note (the content is its caption), null when there is none */
	audio?: VoiceNote | null;
	/** a song, null when there is none */
	song?: Song | null;
	created_at: Date;
	edited_at: Date | null;
	likes: number;
	liked?: boolean;
	regiorgs: number;
	/** the viewer regiorged it */
	regiorged?: boolean;
	/** pinned to its author's profile */
	pinned?: boolean;
	/** pinned by staff to the home timeline for everyone */
	timeline_pinned?: boolean;
	/**
	 * in a timeline: the profile whose (latest) regiorg put the post there, and how many other
	 * profiles of that timeline regiorged it too. In the "all" feed: its latest regiorger and how
	 * many others regiorged it. In a profile's regiorgs tab: that profile.
	 */
	regiorged_by?: { username: string; name: string; others?: number } | null;
	/** quote regiorgs of this post */
	quotes: number;
	/** a quote regiorg: the quoted post, `{ deleted: true }` once it is gone; null otherwise */
	quote: QuotedPost | { deleted: true } | null;
	/** the first post on this instance linked in the content, shown like a quote */
	linked_post?: QuotedPost | null;
	/** the preview of the first external link in the content, null when there's none (yet) */
	link_preview?: LinkPreview | null;
	/** the song of the first external link when it is a Deezer track and the post has no song */
	link_song?: Song | null;
	/** a poll attached to the post, null when it has none */
	poll: Poll | null;
	replies_count: number;
	reply_to: {
		username: string;
		id: number;
		/** the parent's like count, to tell whether this reply ratios it */
		likes: number;
	} | null;
};

export type NotificationType =
	| 'like'
	| 'reply'
	| 'mention'
	| 'ratio'
	| 'ratioed_by_you'
	| 'follow'
	| 'regiorg'
	| 'quote'
	| 'invites';

export type Notification = {
	id: number;
	user_id: number;
	sender: Pick<User, 'id' | 'username' | 'name' | 'avatar'>;
	/** null for follows and invites */
	post: Pick<Post, 'id' | 'content'> | null;
	type: NotificationType;
	/** invites: how many the sender (an admin) gave, null for the other types */
	invites: number | null;
	created_at: Date;
	read_at: Date | null;
};

/**
 * Notifications shown as one entry: likes or regiorgs of the same post, or follows, from the same
 * (UTC) day. Every other notification is a group of one.
 */
export type NotificationGroup = {
	/** stable while the group grows; pass it to POST /notifications/groups/:key/read */
	key: string;
	type: NotificationType;
	/** the most recent senders first, at most 3 */
	senders: Pick<User, 'id' | 'username' | 'name' | 'avatar'>[];
	/** how many notifications (senders) the group has */
	count: number;
	unread: number;
	/** null for follows and invites */
	post: Pick<Post, 'id' | 'content'> | null;
	/** invites: how many the sender (an admin) gave, null for the other types */
	invites: number | null;
	/** of the newest notification */
	created_at: Date;
	/** null while any of them is unread */
	read_at: Date | null;
	/**
	 * only with ?profiles=: the profiles it reached (the one in use first, if it is among them);
	 * a post that reaches several of them is one group
	 */
	recipients?: Pick<User, 'id' | 'username' | 'name' | 'avatar'>[];
};

/** A direct message. Sender and recipient are usernames: ids of other profiles stay private. */
/** What a reply shows of the message it answers. */
export type MessageReplyTo = {
	id: number;
	sender: { username: string; name: string };
	/** clipped */
	content: string;
	/** how many images it has */
	images: number;
	/** it is a GIF */
	gif: boolean;
	/** the length of its voice note in ms, null or missing when it has none */
	audio_ms?: number | null;
	/** its song, null or missing when it has none */
	song?: Pick<Song, 'title' | 'artist'> | null;
};

export type MessageReaction = {
	emoji: string;
	username: string;
	name: string;
	avatar: string | null;
};

export type ChatMessage = {
	id: number;
	sender: string;
	recipient: string;
	content: string;
	/** URL paths of uploaded images */
	images: string[];
	/** the size of each image, in the order of `images`; null when unknown (older uploads) */
	image_sizes?: ImageSize[] | null;
	/** a GIF instead of images, null when there is none */
	gif: Gif | null;
	/** a voice note (the content is its caption), null when there is none */
	audio?: VoiceNote | null;
	/** a song, null when there is none */
	song?: Song | null;
	/** when the recipient first played the voice note, null until then */
	audio_played_at?: Date | null;
	created_at: Date;
	/** when the sender last changed the text, null if never */
	edited_at: Date | null;
	/** the first post on this instance linked in the content, shown like a quote */
	linked_post: QuotedPost | null;
	/** the song of the Deezer track the text links to first, when the message has no song */
	link_song?: Song | null;
	/** the message this one answers, null when it isn't a reply or that message was deleted */
	reply_to: MessageReplyTo | null;
	/** oldest first, one per profile */
	reactions: MessageReaction[];
};

export type ChatPeer = Pick<User, 'username' | 'name' | 'avatar'>;

/** An entry of the conversation list. */
export type Conversation = {
	peer: ChatPeer;
	/** the latest message, clipped */
	preview: string;
	mine: boolean;
	created_at: Date;
	unread: number;
	/** unread reactions to your messages; /api/v1 only */
	unread_reactions?: number;
	/** the emoji when the latest activity is a reaction (then `preview` describes it); /api/v1 only */
	reaction?: string | null;
};

/** A group chat, as its members see it. */
export type GroupChat = {
	id: number;
	name: string;
	/** username of the member who can remove others */
	owner: string | null;
	/** longest standing first */
	members: ChatPeer[];
};

/**
 * message: written by the sender. The others are events shown in the chat (see
 * src/lib/groupEvents.ts): created and renamed carry the name as content, added and removed
 * have a target, owner means the sender became the owner.
 */
export type GroupMessageKind =
	| 'message'
	| 'created'
	| 'added'
	| 'removed'
	| 'left'
	| 'renamed'
	| 'owner';

/** A message of a group chat. */
export type GroupMessage = {
	id: number;
	group_id: number;
	kind: GroupMessageKind;
	sender: ChatPeer;
	/** who an added / removed event is about, null otherwise */
	target: ChatPeer | null;
	content: string;
	/** URL paths of uploaded images */
	images: string[];
	/** the size of each image, in the order of `images`; null when unknown (older uploads) */
	image_sizes?: ImageSize[] | null;
	/** a GIF instead of images, null when there is none */
	gif: Gif | null;
	/** a voice note (the content is its caption), null when there is none */
	audio?: VoiceNote | null;
	/** a song, null when there is none */
	song?: Song | null;
	created_at: Date;
	/** when the sender last changed the text, null if never */
	edited_at: Date | null;
	/** the first post on this instance linked in the content, shown like a quote */
	linked_post: QuotedPost | null;
	/** the song of the Deezer track the text links to first, when the message has no song */
	link_song?: Song | null;
	/** the message this one answers, null when it isn't a reply or that message was deleted */
	reply_to: MessageReplyTo | null;
	/** oldest first, one per profile */
	reactions: MessageReaction[];
};

/** An entry of the conversation list for a group chat. */
export type GroupConversation = {
	group: { id: number; name: string; members: ChatPeer[]; size: number };
	/** the latest message, clipped; empty when nothing was sent yet */
	preview: string;
	/** the latest message is an event ("Alice added Bob"): `preview` is its whole line */
	event: boolean;
	/** display name of who sent the latest message, null when nothing was sent yet */
	sender: string | null;
	mine: boolean;
	/** of the latest message, or of the group when nothing was sent yet */
	created_at: Date;
	unread: number;
	/** unread reactions to your messages; /api/v1 only */
	unread_reactions?: number;
	/**
	 * the emoji when the latest activity is a reaction you made or one to your message: then
	 * `event` is true and `preview` is the whole line; /api/v1 only
	 */
	reaction?: string | null;
	/** the viewer muted it: no push, and its unread messages stay out of the badge */
	muted: boolean;
};

/** Someone or a group a post can be shared with, in the share dialog. */
export type ShareRecipient =
	| { kind: 'user'; peer: ChatPeer }
	| { kind: 'group'; group: GroupConversation['group'] };

/** A profile in search results. */
export type UserResult = Pick<User, 'username' | 'name' | 'avatar'>;

/** A hashtag in search results, with how many posts use it. */
export type HashtagResult = { tag: string; posts: number };
