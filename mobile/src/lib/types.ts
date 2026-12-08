// the objects of /api/v1 (see "Objects" in /api.txt). dates are ISO strings

export type User = { username: string; name: string; avatar: string | null };

export type Gif = {
	provider?: 'klipy';
	slug: string;
	title: string;
	video: string;
	poster: string;
	width: number;
	height: number;
};

/** an uploaded image's size in pixels, as stored, so it can be laid out before it loads */
export type ImageSize = { width: number; height: number };

/**
 * A voice note: AAC in an M4A file. `url` is /uploads/… for posts (public) or /dm-uploads/… for
 * messages (private: load it with the token, like message images)
 */
export type VoiceNote = {
	url: string;
	duration_ms: number;
	/** 64 peaks, 0–255, to draw it before it loads */
	waveform: number[];
	/** of the file, in bytes */
	size: number;
};

/** the excerpt of a song's lyrics the author chose to show on its card (a "lyric card") */
export type SongLyrics = {
	/** at most 4 lines and 300 characters in all */
	lines: string[];
	/** lrclib: from LRCLIB's lyrics of the track; author: typed or changed by the author */
	source: 'lrclib' | 'author';
};

/**
 * A song from Deezer attached to a post or message: a snapshot from when it was attached. No
 * preview URL (they expire): ask GET /music/tracks/:id/preview when it is played.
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
	/** the server's copy of the cover (/previews/<hash>.webp), null when the track has none */
	cover: string | null;
	/** the track on deezer.com */
	url: string;
	isrc: string | null;
	/** missing when the author chose none */
	lyrics?: SongLyrics;
};

/** a track from GET /music/search or /music/tracks/…: a Song plus whether it has a preview */
export type SongResult = Song & { has_preview: boolean };

export type QuotedPost = {
	id: number;
	user: User;
	content: string;
	images: string[];
	/** the size of each image, in the order of `images`; null or missing for older uploads */
	image_sizes?: ImageSize[] | null;
	gif?: Gif | null;
	/** a voice note (the content is its caption); missing on older servers */
	audio?: VoiceNote | null;
	/** a song; null or missing when there is none */
	song?: Song | null;
	created_at: string;
	is_quote: boolean;
};

export type LinkPreview = {
	url: string;
	title: string;
	description: string | null;
	image: string | null;
	site_name: string;
};

export type Poll = {
	options: string[];
	votes: number[];
	ends_at: string;
	closed: boolean;
	voted: number | null;
};

export type Post = {
	id: number;
	user: User & { id: number; bot?: boolean; created_at: string };
	content: string;
	images: string[];
	/** the size of each image, in the order of `images`; null or missing for older uploads */
	image_sizes?: ImageSize[] | null;
	gif: Gif | null;
	/** a voice note (the content is its caption); missing on older servers */
	audio?: VoiceNote | null;
	/** a song; null or missing when there is none */
	song?: Song | null;
	created_at: string;
	edited_at: string | null;
	likes: number;
	liked?: boolean;
	regiorgs: number;
	regiorged?: boolean;
	quotes: number;
	quote: QuotedPost | { deleted: true } | null;
	linked_post?: QuotedPost | null;
	link_preview?: LinkPreview | null;
	poll: Poll | null;
	replies_count: number;
	reply_to: { id: number; username: string; likes: number } | null;
	pinned?: boolean;
	timeline_pinned?: boolean;
	regiorged_by?: { username: string; name: string; others?: number } | null;
};

export type FollowedBy = { users: User[]; total: number };

export type Moderation = {
	banned: boolean;
	muted: boolean;
	ban_reason: string | null;
	mute_reason: string | null;
	/** null when for good (or not banned) */
	banned_until?: string | null;
	muted_until?: string | null;
	identity: boolean;
};

export type Profile = User & {
	bot?: boolean;
	bio: string;
	website: string;
	created_at: string;
	followers: number;
	following: number;
	followed: boolean;
	followsYou: boolean;
	self: boolean;
	followedBy: FollowedBy;
	pinned_post_id: number | null;
	/** the song pinned to the profile; null or missing when there is none */
	profile_song?: Song | null;
	blocked: boolean;
	blocks_you: boolean;
	moderation: Moderation | null;
};

export type FollowEntry = User & {
	bio: string;
	followed: boolean;
	followsYou: boolean;
	self: boolean;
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

export type NotificationGroup = {
	key: string;
	type: NotificationType;
	senders: (User & { id: number })[];
	count: number;
	unread: number;
	post: { id: number; content: string } | null;
	/** invites: how many the sender (an admin) gave, null for the other types */
	invites?: number | null;
	created_at: string;
	read_at: string | null;
	/** the profiles it is for: only in the inbox of several profiles (?profiles=) */
	recipients?: (User & { id: number })[];
};

export type Me = {
	user: User & {
		id: number;
		bio: string;
		website: string;
		email: string | null;
		bot: boolean;
		identity: boolean;
		/** the song pinned to the profile; null or missing when there is none */
		profile_song?: Song | null;
		created_at: string;
	};
	account: { id: number; username: string } | null;
	role: 'user' | 'mod' | 'admin';
	muted: boolean;
	mute_reason: string | null;
	unread: { notifications: number; messages: number; reactions: number };
	auth: 'token' | 'bot' | 'cookie';
	/** staff only: reports waiting for them (null for everyone else, missing on older servers) */
	open_reports?: number | null;
	/** the account's invites (null for bots, missing on servers from before invites) */
	invites?: InviteBalance | null;
};

export type LoginResult = { token: string; expires_at: string; me: Me };

export type GifConfig = { provider: 'klipy'; app_key: string; content_filter: string };

export type Instance = {
	api_version: number;
	version: string;
	motd: string;
	registration_open: boolean;
	/** everything but signing in needs the token (images too) */
	members_only?: boolean;
	/** false only before the instance's first account; missing on servers from before invites */
	invite_required?: boolean;
	limits: Record<string, number>;
	gifs: GifConfig | null;
	/** null (or missing, older servers) when the server can't take voice notes: no microphone */
	voice_notes?: VoiceNoteLimits | null;
	/** null (or missing, older servers) when songs are off */
	music?: { provider: 'deezer'; previews: boolean; lyrics: boolean } | null;
};

export type VoiceNoteLimits = {
	max_duration_ms: number;
	max_upload_bytes: number;
	max_chunk_bytes: number;
	max_chunks: number;
};

/** A staged voice note (POST /uploads/audio and its sessions). */
export type AudioUpload = {
	id: string;
	status: 'receiving' | 'processing' | 'ready' | 'failed' | 'sent';
	duration_ms: number | null;
	waveform: number[] | null;
	size: number | null;
	error: string | null;
	/** while receiving: the chunks the server has */
	chunks?: number[];
	sent?: { type: 'post' | 'message' | 'group_message'; id: number };
};

export type MessageReplyTo = {
	id: number;
	sender: { username: string; name: string };
	content: string;
	images: number;
	gif: boolean;
	/** its voice note's length, if it has one */
	audio_ms?: number | null;
	/** its song, if it has one */
	song?: Pick<Song, 'title' | 'artist'> | null;
};

export type Reaction = { emoji: string; username: string; name: string; avatar: string | null };

/** A direct message. */
export type Message = {
	id: number;
	sender: string;
	recipient: string;
	content: string;
	images: string[];
	/** the size of each image, in the order of `images`; null or missing for older uploads */
	image_sizes?: ImageSize[] | null;
	gif: Gif | null;
	/** a voice note (the content is its caption); missing on older servers */
	audio?: VoiceNote | null;
	/** a song; null or missing when there is none */
	song?: Song | null;
	/** direct messages: when the recipient first played the voice note, null until then */
	audio_played_at?: string | null;
	created_at: string;
	edited_at: string | null;
	reply_to: MessageReplyTo | null;
	reactions: Reaction[];
	linked_post: QuotedPost | null;
};

export type GroupMessageKind =
	| 'message'
	| 'created'
	| 'added'
	| 'removed'
	| 'left'
	| 'renamed'
	| 'owner';

export type GroupMessage = Omit<Message, 'sender' | 'recipient'> & {
	group_id: number;
	kind: GroupMessageKind;
	sender: User;
	target: User | null;
};

export type Group = {
	id: number;
	name: string;
	owner: string | null;
	members: User[];
	muted: boolean;
	first_unread_id: number | null;
};

type ConversationBase = {
	preview: string;
	mine: boolean;
	created_at: string;
	unread: number;
	unread_reactions?: number;
	reaction?: string | null;
	muted?: boolean;
};

export type DirectConversation = ConversationBase & { peer: User };

export type GroupSummary = { id: number; name: string; members: User[]; size: number };

export type GroupConversation = ConversationBase & {
	group: GroupSummary;
	event: boolean;
	sender: string | null;
};

export type ShareTarget = { kind: 'user'; peer: User } | { kind: 'group'; group: GroupSummary };

export type Page<T> = { items: T[]; next_cursor: string | null };

export type SwitcherProfile = User & {
	id: number;
	unread: number;
	unreadMessages: number;
	unreadReactions: number;
	active: boolean;
	sharedBy: string | null;
};

export type SwitcherAccount = SwitcherProfile & { identities: SwitcherProfile[] };

export type Session = {
	id: number;
	kind: 'cookie' | 'token' | 'personal';
	name: string | null;
	user_agent: string | null;
	created_at: string;
	expires_at: string | null;
	last_used_at: string | null;
	current: boolean;
};

export type Passkey = {
	id: string;
	name: string;
	backed_up: boolean;
	created_at: string;
	last_used_at: string | null;
};

export type Bot = User & {
	id: number;
	bio: string;
	website: string;
	/** the song pinned to the profile; null or missing when there is none */
	profile_song?: Song | null;
	created_at: string;
	last_used_at: string | null;
};

export type Identities = {
	max_identities: number;
	max_members: number;
	owned: (User & { created_at: string; members: User[] })[];
	shared_with_me: (User & { created_at: string; owner: string })[];
};

export type Role = 'user' | 'mod' | 'admin';

/** The state every account row and case page shows (GET /admin/users). */
export type AccountState = User & {
	role: Role;
	banned_at: string | null;
	ban_reason: string | null;
	banned_until?: string | null;
	muted_at: string | null;
	mute_reason: string | null;
	muted_until?: string | null;
	created_at: string;
	identities: (User & { bot: boolean; members: string[] })[];
	shared_with: (User & { owner_username: string })[];
	self: boolean;
	can_moderate: boolean;
	can_manage: boolean;
};

/** GET /admin/users */
export type AdminUser = AccountState & { open_reports?: number };

/** GET /admin/users/:username: a case page */
export type AdminAccount = AccountState & {
	email: string | null;
	/** the identity that was asked for, when it isn't the account itself */
	via: string | null;
	stats: {
		posts: number;
		followers: number;
		open_reports: number;
		reports: number;
		reports_made: number;
		log_entries: number;
	};
	/** missing on servers from before invites */
	invites?: InviteBalance & { used: number; invited_by: User | null };
	/** missing on servers from before identity limits */
	identity_limit?: {
		/** what applies: its own limit, or the instance's */
		limit: number;
		/** its own limit, null when it follows the instance's */
		custom: number | null;
		global: number;
		/** identities it owns (bots aside) */
		owned: number;
		can_edit: boolean;
	};
};

/** GET /admin/identity-limit: how many identities accounts without their own limit may own */
export type IdentityLimitSettings = {
	limit: number;
	custom: boolean;
	default: number;
	max: number;
};

export type InviteStatus = 'pending' | 'used' | 'expired' | 'revoked';

/** An invite code as GET /me/invites and GET /admin/invites list it. */
export type Invite = {
	id: number;
	code: string;
	/** the link to share; absolute, but resolved against the server in case it isn't */
	url: string;
	note: string;
	status: InviteStatus;
	by_staff: boolean;
	created_at: string;
	expires_at: string | null;
	used_at: string | null;
	used_by: User | null;
	/** only in the admin list */
	inviter?: User | null;
};

/** How many invites an account holds (codes out included), has out as codes, and can still give. */
export type InviteBalance = { invites: number; pending: number; available: number };

/** GET /admin/invites/summary */
export type InviteSummary = {
	held: number;
	available: number;
	pending: number;
	pending_staff: number;
	used: number;
	accounts: (User & InviteBalance)[];
};

export type ReportStatus = 'open' | 'resolved' | 'dismissed';

/** GET /admin/reports */
export type Report = {
	id: number;
	kind: 'post' | 'profile';
	category: string;
	details: string;
	status: ReportStatus;
	created_at: string;
	resolved_at: string | null;
	resolution_note: string | null;
	resolved_by: string | null;
	reporter: User;
	target: User;
	post: {
		id: number | null;
		content: string;
		images: string[];
		deleted: boolean;
		edited: boolean;
	} | null;
	account: { username: string; role: Role; banned: boolean; muted: boolean };
	related_open: number;
	can_moderate: boolean;
	/** may resolve, dismiss or reopen it; missing from older servers, which allowed it */
	can_review?: boolean;
};

/** GET /admin/log */
export type LogEntry = {
	id: number;
	action: string;
	actor: string | null;
	target: string | null;
	target_profile: User | null;
	reason: string | null;
	expires_at: string | null;
	details: Record<string, unknown> | null;
	created_at: string;
	system: boolean;
};

/** GET /admin/overview */
export type Overview = {
	open_reports: number;
	accounts: number;
	new_accounts: number;
	banned: number;
	muted: number;
	staff: number;
	posts_today: number;
	actions_week: number;
};

/** GET /admin/groups/:id */
export type AdminGroup = {
	id: number;
	name: string;
	owner: string | null;
	members: User[];
	messages: number;
	created_at: string;
};
