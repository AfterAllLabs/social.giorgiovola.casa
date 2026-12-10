import { MAX_BOTS } from './bots.js';
import { MAX_IDENTITIES, MAX_MEMBERS } from './accounts.js';
import { MAX_PASSKEYS } from './passkeys.js';
import { MAX_PERSONAL_TOKENS, SESSION_DAYS, TOKEN_DAYS } from './session.js';
import { GIF_FAVORITE_WRITES_PER_MINUTE, MAX_GIF_FAVORITES } from './gifs.js';
import { LIMITS } from './validation.js';

/**
 * Part 1 of /api.txt: the whole /api/v1 API, written for an LLM (or a person) building a client
 * from scratch. Every v1 endpoint belongs here, in the same change that adds or changes it.
 */
export const v1Guide = (origin: string) => `# API guide (v1)

This is the HTTP API of the social network at ${origin}. Everything the website can do is
available here, so you can build any client on it: a mobile app, a CLI, another web UI, a
script or an AI agent. The official website is itself a client of this API.

This file has two parts:
  Part 1 (this one): the v1 API, under ${origin}/api/v1, for people's accounts, apps and bots.
  Part 2: the older bot API, under ${origin}/api/bot, kept unchanged for existing bots.

Read all of Part 1 before making requests.

## Basics

- Base URL: ${origin}/api/v1
- Bodies are JSON (\`Content-Type: application/json\`), except image and voice note uploads,
  which send the raw bytes with an image or audio Content-Type (see "Uploads" and "Voice
  notes").
- IMPORTANT: send a Content-Type header on EVERY POST, PUT, PATCH and DELETE, even when there
  is no body (use \`Content-Type: application/json\`; an empty body counts as \`{}\`). The server
  refuses writes without a Content-Type, and form-encoded or multipart writes from non-browser
  clients, with a plain-text 403 "Cross-site … form submissions are forbidden". This is its
  protection against cross-site requests and can't be turned off.
- Responses are JSON. Dates are ISO 8601 strings in UTC. Ids are positive integers.
  Usernames are 1-${LIMITS.username} characters: a-z, 0-9 and _ (paths accept a leading @ and
  any case).
- 204 No Content means success with no body.
- The API is versioned: within v1 changes are only additive (new endpoints, new fields).
  Ignore fields you don't know. A breaking change would come as /api/v2.

### Errors

Every error is JSON with a 4xx or 5xx status:

  { "error": "A human readable message" }

  400 bad input (the message says what)      401 not signed in, or a bad or expired token
  403 not allowed (muted, banned, not yours, staff only, bots can't do this)
  404 not found (also for things you may not see) 405 wrong method   409 conflict
  410 an uploaded image expired: upload it again   413 too big   429 rate limited
  500 server error

Some errors add fields; they are listed with their endpoint. The only non-JSON errors are
the plain-text 403 described in Basics, which comes before the API is reached.

### Pagination

Every list answers the same shape:

  { "items": [ ... ], "next_cursor": "40" | null }

Pass \`?limit=\` (default 20 unless stated, maximum 100 unless stated) and, for the next
page, \`?cursor=<next_cursor>\` with the same other parameters. \`next_cursor\` is null on the
last page. Cursors are opaque strings: don't build or change them. Lists of posts, people
and notifications are newest first; chat threads are oldest first and their cursor moves
to OLDER messages (see "Direct messages").

### CORS

Every /api/v1 response has \`Access-Control-Allow-Origin: *\`, and preflight (OPTIONS)
requests are answered, so a web app on any origin can call the API with a bearer token.
Cookies are never accepted from other origins.

### Acting as another of your profiles (X-Act-As)

An account can use several profiles: itself, the identities it owns and the identities shared
with it. A session or token acts as one of them at a time (POST /auth/switch changes it).
X-Act-As: <username> (an optional leading @ is ignored) makes ONE request act as another of
those profiles without switching: every endpoint then sees that profile as the caller (likes,
posts, follows, "liked"/"following" flags, rate limits, mute state).

  X-Act-As: alice_art

- Who may use it: cookie sessions and human tokens (sgu_). A bot token (sgc_) is refused with
  400, bots only act as themselves. An empty or absent header changes nothing.
- Which profiles: exactly those the account could switch to: the account itself, an identity it
  owns, an identity shared with it (not while its owner is banned). A shared identity is muted
  when its owner is, like when switching. Anything else, including an unknown username, answers
  403 { "error": "Can't act as @name" }.
- The session or token is not changed: the profile in use stays the one it was
  (nothing is written), and other requests without the header keep acting as it.
- With several accounts signed in on one browser only the account in use is considered.
- Cross-origin: the header is allowed in CORS preflights; cookies are still never accepted from
  other origins and credentials are never allowed.
- GET /stream: applies like anywhere else if the header is sent (the stream opens as that
  profile), but the browser's EventSource can't set headers, so web clients don't use it there.
- Responses carry Vary: X-Act-As.

### Client features (voice notes, songs)

Declare what your client supports with a header on every request, a comma-separated list
(case-insensitive, unknown names are ignored):

  X-Client-Features: voice-notes, songs

Where headers can't be set (the browser's EventSource), pass the same list as a query
parameter instead: \`?features=voice-notes,songs\` (GET /stream, /stream/bot and /api/bot/stream
take it; any endpoint does).

Two features so far: "voice-notes" and "songs". Each is a promise that your client shows a
kind of attachment, in exchange for the plain text fallback going away.

"voice-notes": your client reads "audio" (see VoiceNote) and plays it. Without it, every post, message and replied message that has a voice note comes with a
line in its "content" saying what it is, so clients that don't know voice notes don't show an
empty post or message. A caption keeps its text, followed by a blank line and the line:

  posts:     🎤 Voice message (0:42). Update the app to listen: ${origin}/@<username>/<post id>
  messages:  🎤 Voice message (0:42). Update the app to listen.

(the length as m:ss). This applies everywhere posts and messages appear: lists, single
objects, quoted and linked posts, the "reply_to" of messages, write responses and realtime
events (each stream gets the variant matching its own features). Nothing is stored: "audio"
is still in the object and the real caption is unchanged. An edit (PATCH of a post or
message) whose content ends with that line has it removed again, so editing what you were
shown edits only the caption. If you read "audio", send the header: you then get the caption
alone in "content", which may be empty.

"songs": your client reads "song" (see Song) and shows it. Without it, every post and message
that has a song (also quoted and linked posts, realtime events, write responses) gets a line
after its caption (or alone when there is none), with the title, the artist and the track on
Deezer, so clients that don't know songs don't show an empty post:

  🎵 Title — Artist https://www.deezer.com/track/<id>

and the "reply_to" of a message that answers a message with a song gets "🎵 Title — Artist"
(no link) in its "content". The same rules as above apply: nothing is stored, "song" is still
in the object, and an edit whose content ends with the line has it removed again. The
"profile_song" of a profile has no text to put it in and is left as it is.

## Authentication

Send a token in every request:

  Authorization: Bearer <token>

Three kinds of token exist:
  sgu_…  a person's token: from POST /auth/login (or /auth/register, or the passkey login)
         or a personal access token made in the website's settings or with POST /auth/tokens.
  sgc_…  a bot token (see Part 2 for what bots are). Bots can use v1 too: they act as their
         own profile. Account endpoints (sessions, tokens, passkeys, password, identities,
         bots, admin, push) answer 403 for bots. Bots keep the bot API's limits in v1: they
         can't create, rename or add people to groups, remove others from one, upload
         images or attach them to posts and messages (403), post at most 20 a minute and
         send at most 70 messages a minute (these limits are shared with the bot API, not
         added to it), and get 10 profile edits an hour (name, username, bio, website,
         picture); 429 beyond that.
Without a token you are anonymous: public reads work (posts, profiles, timelines), the rest
answers 401. On a members-only instance (GET /instance says "members_only": true) even the
public reads answer 401: only /instance and signing in work anonymously. The website uses a session cookie instead; cookies only work on the website's
own origin and never from other sites.

Only a hash of each token is stored. Tokens are shown once: keep them secret, like a
password. A login token expires after ${TOKEN_DAYS} days without use: each request made with
it pushes "expires_at" back to ${TOKEN_DAYS} days from then (updated every few minutes at
most), so a client in regular use stays signed in. Once it expires, requests answer 401 and
you sign in again. Personal access tokens expire on the date chosen when they were created
(or never) however much they are used. Bot tokens (sgc_) never expire. Any token stops
working when it is revoked (POST /auth/logout, DELETE /auth/sessions/:id), when the
account's password changes (every session but the one that changed it), when an admin
resets the password, or when the account is banned. An event stream (GET /stream) opened
with it is closed at the same moment.

### Profiles and identities

A token belongs to an ACCOUNT (a person with an email and a password). An account can own
identities: extra profiles with their own name, posts, follows, messages and notifications,
but no email or password (${MAX_IDENTITIES} per account by default; staff can change the
limit for the instance or one account, GET /me/identities says yours). An identity can be shared
with up to ${MAX_MEMBERS} other accounts, which can then act as it too. A token acts as ONE
profile at a time: the account, or one of its identities. Everything you do (post, like,
message, read notifications) is done as that profile. Switch with POST /auth/switch;
GET /me says which profile is in use (\`user\`) and the account behind it (\`account\`).
Moderation (bans, mutes, roles) belongs to the account, whatever profile is in use.

### Muted and banned accounts

A muted account can still read everything, but can't post, reply, quote, regiorgio (repost),
edit posts, upload images or send messages: those answer 403 with the reason. GET /me has
\`muted\` and \`mute_reason\`. A banned account is signed out everywhere and can't sign in.
Bans and mutes are either for good or temporary: a temporary one is lifted by itself within a
minute of its end (signing in works as soon as the ban has ended).

## Objects

User (in lists, posts and messages): { "username", "name", "avatar" }
  "avatar" is a path on ${origin} (prefix it with ${origin}) or null; null means "show the
  generated avatar", which is ${origin}/avatar/<username>.svg (or .png).

Post:
  {
    "id": 123,
    "user": { "id", "username", "name", "avatar", "bot": false, "created_at" },
    "content": "text, may contain @mentions, #hashtags, links and line breaks (\\n)",
    "images": ["/uploads/….webp"],      // paths on ${origin}, at most ${LIMITS.postImages}
    "image_sizes": [<ImageSize>] | null,  // same order as images, see ImageSize
    "gif": <Gif> | null,                  // a GIF instead of images, see GIFs
    "audio": <VoiceNote> | null,          // a voice note; "content" is then its caption
    "song": <Song> | null,                // a song from Deezer, see Songs
    "created_at": "…", "edited_at": "…" | null,
    "likes": 3, "liked": true,           // liked, regiorged: by you (only when signed in)
    "regiorgs": 1, "regiorged": false,   // a regiorg ("regiorgio") is a repost
    "quotes": 0,                          // posts quoting this one
    "quote": <QuotedPost> | { "deleted": true } | null,   // this post quotes another one
    "linked_post": <QuotedPost> | null,   // first post of ${origin} linked in the text
    "link_preview": <LinkPreview> | null, // first link to another site in the text
    "link_song": <Song> | null,           // first external link when it is a Deezer track and "song" is null
    "poll": <Poll> | null,
    "replies_count": 2,
    "reply_to": { "id": 120, "username": "…", "likes": 4 } | null,
    "pinned": false,                      // pinned to its author's profile
    "timeline_pinned": false,             // pinned by staff above the home timeline
    "regiorged_by": { "username", "name", "others": 2 } | null
                                          // only in timelines: who regiorged it (see
                                          // GET /timeline and GET /users/:username/posts)
  }
  A reply "ratios" its parent when it has more likes than the parent (and at least 3).

QuotedPost: { "id", "user": User, "content", "images", "image_sizes": [<ImageSize>] | null,
              "gif": <Gif> | null, "audio": <VoiceNote> | null, "song": <Song> | null,
              "created_at", "is_quote" }
VoiceNote: { "url": "/uploads/<uuid>.m4a", "duration_ms": 42000,
             "waveform": [0-255, … 64 values], "size": 254810 }
  A recorded voice message, transcoded by the server to AAC (mono, 48 kHz, 48 kbps) in an
  M4A file (Content-Type audio/mp4), which every browser and phone plays. "url" is a path on
  ${origin}: /uploads/… for posts (public), /dm-uploads/… for direct and group messages
  (private, see Message images). Both answer HTTP Range requests, so a player can start and
  seek without downloading the whole file. "duration_ms" is the real length (trailing
  silence trimmed), "waveform" 64 peaks from 0 (silent) to 255 (loudest, relative to the
  note's own loudest part, square-root scaled) to draw the note before loading it, "size"
  the file size in bytes. Missing "audio" fields (older servers) mean null. Send
  X-Client-Features: voice-notes, or "content" also carries a text fallback for the note
  (see "Client features").
ImageSize: { "width": 1600, "height": 1200 }
  The size in px of an uploaded image as served (EXIF rotation applied, scaled down to fit
  2048px), so you can reserve its space (aspect ratio) before it loads. "image_sizes" in a
  Post, QuotedPost, Message or GroupMessage has one entry per path of "images", in the same
  order. It is null when the sizes aren't known (images uploaded before sizes were saved, and
  no images): then measure the image once it has loaded. A missing "image_sizes" field (older
  servers) means the same as null.
Song: { "provider": "deezer", "id": "3135556" (Deezer's track id), "title", "artist",
        "album": "…" | null, "duration_ms": 226000, "explicit": false,
        "cover": "https://cdn-images.dzcdn.net/images/cover/<md5>/500x500-000000-80-0-0.jpg" | null,
        "url": "https://www.deezer.com/track/3135556",
        "isrc": "GBDUW0000059" | null,
        "lyrics"?: { "lines": ["Work it", "Make it"], "source": "lrclib" | "author" } }
  A song attached to a post, message or profile: a snapshot of the track taken when it was
  attached, so it never changes. "cover" is the album cover as an absolute https URL on
  Deezer's own image CDN (cdn-images.dzcdn.net, a 500x500 JPEG, public and stable): load it
  from there as it is, the server doesn't copy or proxy covers, so your clients' addresses
  reach Deezer. null when the track has none. The "500x500" part of the path is the size:
  Deezer's CDN also serves smaller squares (for example 250x250 or 120x120) when you replace
  just that segment, which is lighter for a 56px card. Songs attached before covers were
  hotlinked have a relative path "/previews/<hash>.webp" (a copy on ${origin}) instead: resolve
  it against the instance's address. "url" is the track on deezer.com: link to it, and show
  "Deezer" on the card. "lyrics" is the excerpt the author picked (at most 4 lines and 300
  characters), missing when they picked none; "source" says whether every line is a line of
  the lyrics LRCLIB has for the track ("lrclib") or was typed or changed by the author
  ("author"). There is no preview URL in it, those expire: play the 30 second preview with
  GET /music/tracks/:id/preview. See Songs.
Gif: { "provider": "klipy", "slug", "title", "video": "https://static.klipy.com/….mp4",
       "poster": "https://static.klipy.com/….jpg", "width", "height" }
  A GIF from KLIPY: "video" is a short looping MP4 (play it muted, looped, inline),
  "poster" a still frame, width and height its size in px. Load both straight from KLIPY,
  as they are (see GIFs).
LinkPreview: { "url", "title", "description": "…" | null, "image": "https://…" | null, "site_name" }
  The Open Graph card of a link, fetched by the server. null while it is still being
  fetched (it shows up on later reads), and for pages without a title. "image" is the
  server's own copy of the page's og:image (a small WebP, ${origin}/previews/<hash>.webp,
  public and cacheable forever), never the site's URL, so loading it doesn't contact the
  linked site. null when the page has none or it couldn't be used (cards fetched before
  images were stored also have none until they're refreshed, within 7 days).

Poll:
  { "options": ["Tea", "Coffee"], "votes": [3, 5], "ends_at": "…", "closed": false,
    "voted": 1 | null }                   // voted: index of your choice, null if none

Profile (GET /users/:username):
  { "username", "name", "avatar", "bot", "bio", "website", "created_at",
    "followers": 10, "following": 4,
    "followed": true,       // you follow them
    "followsYou": false,    // they follow you
    "self": false,          // it is the profile you are using
    "followedBy": { "users": [User, … up to 3], "total": 7 },
                            // profiles you follow that follow them ("followers you know")
    "pinned_post_id": 99 | null,
    "profile_song": <Song> | null,   // the song pinned to the profile, see Songs
    "blocked": false,       // you blocked them (no direct messages either way)
    "blocks_you": false,    // they blocked you
    "moderation": null | { "banned", "muted", "ban_reason", "mute_reason", "banned_until",
                           "muted_until", "identity" }   // *_until: null when for good
                            // only for staff allowed to act on this account
  }
  Relationship fields are false/empty when anonymous.

FollowEntry (followers / following lists):
  { "username", "name", "avatar", "bio", "followed", "followsYou", "self" }

Notification:
  { "id", "type", "sender": { "id", "username", "name", "avatar" },
    "post": { "id", "content" } | null, "invites": 3 | null, "created_at",
    "read_at": "…" | null }
  Types: "like", "reply", "mention", "quote", "regiorg", "follow" (post is null),
  "ratio" (the sender's reply to your post ratioed it), "ratioed_by_you" (your reply
  ratioed the sender's post), "invites" (an admin, the sender, gave your account
  "invites" more invites to hand out, see GET /me/invites; post is null). For like,
  regiorg and ratioed_by_you the post is YOURS; for the others it is the sender's.
  "invites" is null for every type but "invites". Grants that arrive while an invites
  notification is still unread add to it (its sender becomes the latest admin, its
  created_at moves to now) instead of making a new one. More types may be added: skip
  ones you don't know.
  When they are created:
  - A reply notifies the parent post's author ("reply"), a quote the quoted post's author
    ("quote"). Everyone else a post @mentions gets a "mention", replies and quotes included;
    the parent's or quoted author mentioned in it gets only the reply or quote.
  - Mentions are case-insensitive: usernames are lowercase, and "@Alice" mentions alice. A
    mention is "@" + username anywhere, also next to punctuation ("(@alice)", "@alice,"), but
    not right after a letter, digit, "_", "@" or "/" (emails and post links aren't mentions).
  - Editing a post (PATCH /posts/:id) notifies the profiles it now mentions that the previous
    text didn't. Removing a mention by editing doesn't remove its notification.
  - Nobody is notified of their own actions, nor of actions of another profile of the same
    account (an identity and its owner, or two identities of one owner); bots still notify their
    owner. No notification is created between two profiles when either has blocked the other. Notifications from before the block stay.
  - Unliking, undoing a regiorg and unfollowing delete the "like", "regiorg" or "follow"
    notification they created (ratio notifications stay). Doing it again within a day
    brings it back as it was (read if it had been read) and sends no second push.
  - Acting on a post reads what you were told about it: replying to, quoting, liking or
    regiorging a post marks the unread mention, reply, quote and ratio notifications about it
    read, and following a profile marks its unread "follow" notification read. This covers
    every profile of your account (your own, the identities you own, the ones shared with
    you), not only the one that acted.
  Every change to your notifications sends a realtime "notifications" event with the new
  unread count.

Seen means read, across profiles: the inbox belongs to the account, so reading something as one
profile reads it for all the profiles your account can use (your own, the identities you own and
the ones shared with you; a bot token only has the bot's own profile).

NotificationGroup (GET /notifications/grouped):
  { "key": "like-123-20261109", "type", "senders": [ { "id", "username", "name",
    "avatar" } ], "count": 5, "unread": 2, "post": { "id", "content" } | null,
    "invites": 3 | null,   // as in Notification
    "created_at", "read_at": "…" | null,
    "recipients": [ { "id", "username", "name", "avatar" } ] }   // only with ?profiles=
  Likes and regiorgs of the same post, and follows, that arrived on the same UTC day are
  one group; every other notification is a group of one ("count": 1). "senders" are the
  latest, at most 3; "count" is how many notifications (people) the group has, "unread"
  how many of them are unread. "created_at" is the newest one's; "read_at" is null while
  any is unread. "key" is opaque and stays the same while the group grows.
  With ?profiles= (see GET /notifications/grouped) "recipients" lists the profiles of your
  account the group reached (the profile in use first, if it is one of them), and a post that
  notified several of them is one group: its keys, count and unread are described there.

Me (GET /me):
  { "user": { "id", "username", "name", "avatar", "bio", "website", "email" (null for
              identities and bots), "bot", "identity", "profile_song": <Song> | null,
              "created_at" },
    "account": { "id", "username" } | null,   // null for bots
    "role": "user" | "mod" | "admin", "muted", "mute_reason",
    "unread": { "notifications": 2, "messages": 5, "reactions": 1 },
    "auth": "token" | "bot" | "cookie",
    "open_reports": 3 | null,   // staff only: reports waiting (null for everyone else)
    "invites": { "invites": 3, "pending": 1, "available": 2 } | null }
      // the account's invites, as in GET /me/invites (also while an identity is in use):
      // held, out as codes, still to give. null for bots

Message (direct message):
  { "id", "sender": "alice", "recipient": "bob",   // usernames
    "content", "images": ["/dm-uploads/….webp"], "created_at",   // private, see Message images
    "image_sizes": [<ImageSize>] | null,          // same order as images, see ImageSize
    "gif": <Gif> | null,                          // a GIF instead of images, see GIFs
    "audio": <VoiceNote> | null,                  // a voice note; "content" is its caption
    "song": <Song> | null,                        // a song from Deezer, see Songs
    "audio_played_at": null | when the recipient first played the voice note,
    "edited_at": null | when the sender last changed the text,
    "reply_to": { "id", "sender": { "username", "name" }, "content" (cut to 200),
                  "images": 2, "gif": false,      // gif: it is a GIF
                  "audio_ms": 42000 | null,       // its voice note's length, if any
                  "song": { "title", "artist" } | null } | null,   // its song, if any
    "reactions": [ { "emoji", "username", "name", "avatar" } ],
    "linked_post": <QuotedPost> | null,
    "link_song": <Song> | null }          // first external link when it is a Deezer track and "song" is null

GroupMessage (message or event of a group chat):
  { "id", "group_id", "kind": "message" | "created" | "added" | "removed" | "left" |
    "renamed" | "owner", "sender": User, "target": User | null, "content", "images", "image_sizes",
    "gif", "audio", "song" (like Message; no "audio_played_at": groups have no listened receipts),
    "created_at", "edited_at", "reply_to", "reactions", "linked_post", "link_song" }
  Anything but "message" is an event line ("Alice added Bob"): never unread, can't be
  replied or reacted to. "target" is who was added or removed; for "created" and
  "renamed" the content is the group's name.

Group: { "id", "name", "owner": "alice" | null, "members": [User], "muted": false,
  "first_unread_id": 123 | null } (the oldest message from someone else you haven't read,
  events aside; null when all is read)
  Members longest standing first. Any member can rename it and add people; only the owner
  removes others. When the owner leaves the longest standing member takes over; the last
  member to leave deletes the group.

Conversation (in GET /conversations):
  direct: { "peer": User, "preview", "mine" (you sent the last message), "created_at",
            "unread": 2, "unread_reactions": 1, "reaction": "❤️" | null, "muted": false }
  group:  { "group": { "id", "name", "members": [first 3 others], "size" }, "preview",
            "event", "sender" (display name) | null, "mine", "created_at", "unread",
            "unread_reactions", "reaction", "muted" }
  Sorted by "created_at", newest first. A reaction counts as activity: when the latest one is
  newer than the last message, "reaction" is its emoji, "created_at" its time, "mine" whether
  you made it and "preview" its whole line ("Alice reacted ❤️ to “hi”"; groups also get
  "event": true and "sender": who reacted). In groups only reactions you made or that are to
  your messages count, not others reacting among themselves. Otherwise "reaction" is null.
  "unread_reactions": reactions others made to your messages since you last read the chat.
  They mark the chat unread but never move first_unread_id: open the chat as usual.

## Endpoints

Signed in means any token (or the website's cookie). "Account" means a person's token (not
a bot). Rate limits are per profile per minute unless stated.

### Instance

GET /instance                                                  public
  { "api_version": 1, "version": "<build>", "motd": "message of the day",
    "registration_open": true, "invite_required": true, "members_only": false, "limits": { "postContent": ${LIMITS.postContent},
    "messageContent": ${LIMITS.messageContent}, "name": ${LIMITS.name}, "bio": ${LIMITS.bio},
    "username": ${LIMITS.username}, "postImages": ${LIMITS.postImages}, "messageImages": ${LIMITS.messageImages}, "imageBytes": ${LIMITS.imageBytes},
    "pollOptionsMin": ${LIMITS.pollOptionsMin}, "pollOptionsMax": ${LIMITS.pollOptionsMax},
    "pollOption": ${LIMITS.pollOption}, "pollMinutesMin": ${LIMITS.pollMinutesMin},
    "pollMinutesMax": ${LIMITS.pollMinutesMax}, "pollMinutesDefault": ${LIMITS.pollMinutesDefault},
    "groupName": ${LIMITS.groupName}, "groupMembers": ${LIMITS.groupMembers}, … },
    "gifs": { "provider": "klipy", "app_key": "…", "content_filter": "medium" } | null,
    "voice_notes": { "max_duration_ms": 3600000, "max_upload_bytes": 157286400,
                     "max_chunk_bytes": 5242880, "max_chunks": 2000 } | null,
    "music": { "provider": "deezer", "previews": true, "lyrics": true } | null }
  "gifs" is null when GIFs are off on this instance; otherwise what you need to search KLIPY
  yourself (see GIFs).
  "music" is null when songs are off on this instance (hide your song button: a "song" is
  then refused with 403); otherwise songs work as described in Songs. "lyrics" is false when
  the lyrics lookup is off (GET /music/tracks/:id/lyrics answers 403), songs still work and
  authors can type their own lines. "previews" is true whenever songs are on.
  "voice_notes" is null when this server can't process audio (no ffmpeg): hide the
  microphone, uploads answer 503. Otherwise the limits of Voice notes.
  "invite_required": signing up needs an invite code (see POST /auth/register). Only the very
  first account of an instance signs up without one. "registration_open" is always true:
  anyone with an invite can sign up.
  "members_only": true when the instance is closed to signed-out readers. Then every
  endpoint except GET /instance and the sign-in ones below (/auth/login, /auth/register,
  GET /invites/:code and /invites/:code/avatar, /auth/passkeys/options, /auth/passkeys/login,
  /auth/logout) answers 401 { "error": "This
  instance is members only: sign in first" } without a token or the session cookie, and so
  do images, avatars and social cards outside the API. Load those with the same
  \`Authorization: Bearer …\` header: on a members-only instance it is read on /uploads/,
  /avatar/, /avatars/ and /previews/ too. "motd" is "" for signed-out callers there. Bot
  tokens count as signed in.

### Signing in

POST /auth/login                                               public
  Body: { "username": "alice" (or the email), "password": "…",
          "client_name": "My app" (optional, shown in the session list, max 64) }
  200: { "session": "token", "token": "sgu_…", "token_type": "Bearer",
         "expires_at": "…", "me": <Me> }
  Errors: 400 missing fields, 401 "Wrong username or password." (the same for unknown
  users), 403 banned (with the reason), 429 after 10 failures for one account or 30 for
  one IP in 15 minutes, or after 30 successful sign-ins (login, passkey or register) of
  one account in an hour: reuse your token instead of signing in again.
  (The website sends "session": "cookie" to get a cookie instead of a token.)

POST /auth/register                                            public
  Body: { "invite_code": "the code someone gave you", "email", "name",
          "username", "password" (${LIMITS.passwordMin}-${LIMITS.passwordMax} characters), "client_name"? }
  Signing up needs an invite: a single use code from someone already here (an invite link is
  ${origin}/register?invite=<code>; the whole link is accepted as the code too, and so are
  upper case letters, spaces and dashes). Not needed when GET /instance says
  "invite_required": false (the instance has no account yet). "signup_password" is accepted
  as an old name of "invite_code".
  201: like /auth/login. 400 "You need an invite code to sign up." when it is missing; 403
  "This invite code is not valid: …" when it is wrong, used, revoked or expired, or the
  person who made it was banned or no longer has the invite; 429 after 10 wrong codes from
  one IP, or 50 overall, in 15 minutes (shared with GET /invites/:code); 400 with every
  validation problem in one message ("Email already in use. Username already in use.").
  The code is only used up when the account is created.

GET /invites/:code                                             public
  Checks an invite code before signing up (the sign up page shows who invited you). The code
  is accepted in any case, with spaces or dashes.
  200: { "code": "normalized code",
         "inviter": { "username", "name", "avatar", "bio", "avatar_url" } | null,
         "expires_at": "…" | null }
  "inviter" is who made the code (null if that account is gone). "avatar_url" is the link of
  GET /invites/:code/avatar: use it rather than "avatar", which on a members-only instance
  needs a sign in the person signing up doesn't have yet.
  404 { "error": "This invite code is not valid: …" } when it can't be used. Wrong codes
  count against the same limits as POST /auth/register (429).
GET /invites/:code/avatar?size=128                             public
  The inviter's profile picture as an image (their upload, or the generated SVG; "size"
  32-1024 only applies to the generated one), served while the code can be used, members-only
  instances included. Cache-Control private. 404 / 429 JSON errors like GET /invites/:code.

POST /auth/passkeys/options                                    public
  Starts a passkey (WebAuthn) sign-in. 200: the WebAuthn PublicKeyCredentialRequestOptions
  JSON plus "challenge_id". Pass the options to the platform's WebAuthn API (in a browser:
  @simplewebauthn/browser startAuthentication). Passkeys are bound to the hostname of
  ${origin}, so only clients allowed to use passkeys for that domain can do this: browsers,
  and the mobile apps listed in /.well-known/apple-app-site-association and
  /.well-known/assetlinks.json (the instance's APPLE_APP_IDS / ANDROID_APP_FINGERPRINTS).
POST /auth/passkeys/login                                      public
  Body: { "challenge_id": "…", "response": <the assertion JSON>, "client_name"? }
  200: like /auth/login. 400 when it can't be verified or the challenge expired (5
  minutes, single use); 400 with "unknown": true when the passkey was deleted here.

POST /auth/logout                                              signed in
  Revokes the token used. 204. (Website: { "all": true } signs out every account.)

GET /auth/sessions                                             account
  Every place the account is signed in: { "items": [ { "id", "kind": "cookie" (browser) |
  "token" (an app's login) | "personal" (personal access token), "name", "user_agent",
  "created_at", "expires_at" | null, "last_used_at" | null, "current": true } ] }
DELETE /auth/sessions/:id                                      account
  Revokes one: it is signed out right away. 204, 404 when it isn't yours.
POST /auth/tokens                                              account
  Creates a personal access token: { "name": "my script" (1-64), "current_password"
  (required: the account's password, asked again so a stolen token can't mint lasting
  access), "expires_in_days": 1-3650 | null (never; default 90) }. At most
  ${MAX_PERSONAL_TOKENS} per account, 10 a minute. 201: { "id", "name", "token": "sgu_…",
  "token_type": "Bearer", "expires_at" }. The token is never shown again. 400 when
  current_password is missing, 403 when it is wrong (10 tries per 15 minutes).

GET /auth/accounts                                             account
  The account (website: every account signed in on the browser; a token: its own account)
  with its identities:
  { "items": [ { "id", "username", "name", "avatar", "unread", "unreadMessages", "unreadReactions",
  "active", "sharedBy": null, "identities": [ same fields, "sharedBy": "owner" | null ] } ] }
POST /auth/switch                                              account
  { "username": "the account, or one of its identities, or one shared with it" }
  Every later request with this token acts as that profile, and its open /stream is closed
  (reconnect). 200: <Me>. 403 when you can't
  use that profile, 404 unknown username. 30 switches a minute.

### You

GET /me                                                        signed in
  <Me>.
PATCH /me                                                      signed in
  Edits the profile in use. Any of: "name" (1-${LIMITS.name}), "username" (must be free;
  the profile URL changes), "bio" (up to ${LIMITS.bio}, "" clears), "website" (http(s);
  https:// is added; "" clears), "email" (accounts only; a different email also needs
  "current_password", sending the current one unchanged doesn't), "profile_song" ({ "id":
  "<Deezer track id>", "lyrics"?: { "lines": [...] } } pins a song to the profile, built and
  checked like the "song" of a post, see Songs; null removes it; bots may set one too).
  Fields left out are kept. 200: <Me>. 400 when current_password is missing for a new email, 403 when it is
  wrong (10 tries per 15 minutes). 30 edits an hour per profile (bots: 10).
PUT /me/avatar                                                 signed in
  The raw image as the body (PNG, JPEG, GIF, WebP, AVIF, BMP, ICO or SVG, at most 10 MB)
  with its Content-Type, e.g. image/png. Cropped square, re-encoded. 200: { "id", "name",
  "username", "avatar", "bio", "website" }. 10 changes an hour.
DELETE /me/avatar                                              signed in
  Back to the generated avatar. 200: same as PUT.
PUT /me/password                                               account
  { "current_password", "password" }. Signs out every other session and token. 204.
  403 when the current password is wrong (10 tries per 15 minutes).
GET /me/following                                              signed in
  { "items": ["alice", "bob"] }: usernames of everyone the profile follows.

GET /me/passkeys                                               account
  { "items": [ { "id", "name", "backed_up", "created_at", "last_used_at" } ],
    "max": ${MAX_PASSKEYS}, "rp_id", "user_handle" }
POST /me/passkeys/options                                      account
  { "current_password" }. Starts registering a passkey: WebAuthn creation options plus
  "challenge_id". 400 when current_password is missing, 403 when it is wrong (10 tries per
  15 minutes).
POST /me/passkeys                                              account
  { "challenge_id", "name": "My phone" (optional, max 64), "response": <attestation JSON> }
  201: { "id", "name" }.
PATCH /me/passkeys/:id   { "name" } → { "id", "name" }         account
DELETE /me/passkeys/:id  → 204 (the password always keeps working)   account

GET /me/identities                                             account
  max_identities: how many identities you may own (your own limit, set by staff, or the
  instance's). POST answers 400 once you own that many; bots don't count.
  { "max_identities", "max_members",
    "owned": [ { "username", "name", "avatar", "created_at", "members": [User] } ],
    "shared_with_me": [ { "username", "name", "avatar", "created_at", "owner" } ] }
POST /me/identities   { "name", "username" } → 201 { "id", "name", "username", "avatar" }
  Then POST /auth/switch to use it.
DELETE /me/identities/:username                                account (owner)
  Deletes it with its posts. 204. Can't be undone.
POST /me/identities/:username/members   { "username": "an account" }   account (owner)
  Shares it. 201: User. 20 attempts a minute.
DELETE /me/identities/:username/members/:member                account (owner) → 204
POST /me/identities/:username/leave                            account → 204
  Gives back an identity someone shared with you.

GET /me/bots                                                   account
  { "items": [ { "id", "name", "username", "avatar", "bio", "website", "profile_song": <Song> |
    null, "created_at", "last_used_at" } ], "max": ${MAX_BOTS} }
POST /me/bots   { "name", "username" } → 201 { "username", "token": "sgc_…" } (shown once)
PATCH /me/bots/:username   any of name, username, bio, website, profile_song (like PATCH /me)
  → the bot's profile
PUT /me/bots/:username/avatar  (raw image body) / DELETE /me/bots/:username/avatar
POST /me/bots/:username/token  → { "username", "token" }: a new token, the old one stops
DELETE /me/bots/:username      → 204, deletes the bot and its posts
  All bot management: 10 actions a minute.

GET /me/invites                                                account, paginated (default 50)
  Admins give accounts invites; each one becomes a single use code (an invite link) when the
  account creates it. A code only uses up the invite when someone signs up with it, so
  revoking it or letting it expire gives the invite back.
  200: { "invites": 3,     // held, codes out included
         "pending": 1,     // codes out, waiting to be used
         "available": 2,   // invites - pending: codes you can still create
         "items": [Invite], "next_cursor" }   newest first
  Invite: { "id", "code", "url": "${origin}/register?invite=<code>", "note",
            "status": "pending" | "used" | "expired" | "revoked", "by_staff": false,
            "created_at", "expires_at": "…" | null, "used_at": "…" | null,
            "used_by": User | null }   // the account that signed up with it
POST /me/invites   { "note"? (max 100, who it is for; only you and admins see it) }   account
  Creates a code from one of your invites. It expires after 14 days. 201: Invite plus
  "balance": { "invites", "pending", "available" }. 403 when you have no invite left to give
  (none at all, or all out as codes), 429 after 20 in an hour.
DELETE /me/invites/:id → { "message" }                         account
  Revokes one of your pending codes; the invite comes back. 404 not yours, 409 already used,
  revoked or expired.

### Push notifications (web push)

GET /push → { "publicKey": "VAPID key" }                       account
POST /push   { "endpoint", "keys": { "p256dh", "auth" } }  (PushSubscription.toJSON())
  The subscription belongs to the token (or browser session) used: revoking it stops the
  pushes. Only endpoints of the real push services are accepted. 204; 400 invalid.
DELETE /push   { "endpoint" } → 204
  (Also available at /api/push for older website versions.)

### Push notifications (mobile app)

POST /push/devices   { "platform": "android" | "ios", "token" }              account
  Registers a phone of the mobile app for push notifications. "token" is the native device
  token, not an Expo push token: on Android its FCM registration token, on iOS its APNs device
  token in hex (64 or more hex digits). Like a web push subscription, it belongs to the token
  (or session) used: revoking it, or logging out, stops the pushes. A token keeps its 5 newest
  devices. Pushes only go out when the instance has FCM_SERVICE_ACCOUNT set (Android) or
  APNS_KEY and APNS_KEY_ID (iOS, for the app in APPLE_APP_IDS). 204; 400 invalid platform or
  token; 429 after 20 in a minute.
  On Android each push is an FCM data message with the string fields "title", "message" (the
  text), "body" (JSON: { "url": the web path to open, e.g. "/@alice/123", "/messages/bob",
  "/messages/groups/5", "/notifications"; "profile": the username of the profile it is for,
  one of the account's identities or the account itself; "tag" }), "tag" (a newer push with
  the same tag replaces it) and "channelId" ("messages" for chats, "activity" for the rest):
  the format expo-notifications shows on its own.
  On iOS each push is an APNs alert: aps.alert { title, body }, aps.thread-id and the
  apns-collapse-id header set to the tag, and a "body" object with the same url, profile and
  tag (which expo-notifications hands to the app as the notification's data). Production
  APNs first, then the sandbox, so builds from Xcode get them too.
DELETE /push/devices   { "token" } → 204

### Timeline and posts

GET /timeline?feed=all|following                               public / signed in
  "all" (default): every top-level post, newest first, with "regiorged_by" set to its
  latest regiorger ("others": how many more regiorged it) when anyone regiorged it.
  "following" (signed in): posts and regiorgs by the profiles you follow and your own, each
  post once with "regiorged_by" when a regiorg put it there. Paginated. Posts pinned to the timeline are left out:
GET /timeline/pinned                                           public
  The posts staff pinned above the timeline (at most 3), as a page with next_cursor null.

POST /posts                                                    signed in, not muted
  { "content": "text (max ${LIMITS.postContent})",
    "uploads": ["id from POST /uploads", …]   (optional, at most ${LIMITS.postImages}),
    "gif": <Gif> | null,                        (optional, instead of uploads, see GIFs)
    "audio": "id from POST /uploads/audio" | null, (optional, a voice note, see Voice notes)
    "song": { "id": "3135556", "lyrics"?: { "lines": ["Work it"] } } | null,
                                                (optional, a Deezer song, see Songs)
    "reply_to": 120 | null,                     (a reply)
    "quote_of": 118 | null,                     (a quote regiorg; can't also reply)
    "poll": { "options": ["a", "b"] (${LIMITS.pollOptionsMin}-${LIMITS.pollOptionsMax}, distinct, max ${LIMITS.pollOption} chars),
              "duration_minutes": ${LIMITS.pollMinutesMin}-${LIMITS.pollMinutesMax} (default ${LIMITS.pollMinutesDefault}) } | null }
  Content may be empty when there are images, a GIF, a voice note or a song; a poll needs text. Line breaks (\\n; \\r\\n is
  turned into \\n) are kept and shown; the ends are trimmed and more than one blank line in a
  row becomes one. 201: <Post>.
  A song takes text only: with images, a GIF, a poll or a voice note it is 400 "A song can't
  have images, a GIF, a poll or a voice note: only text". Replies and quotes can have songs;
  404 "Song not found", 403 when songs are off, 503 while Deezer can't be reached (see Songs).
  A voice note ("audio") takes a caption ("content") but no uploads, GIF or poll: 400
  "A voice note can't have images, a GIF or a poll: only a caption". Replies and quotes can
  be voice notes. When the voice note is still being processed after about 10 seconds (long
  recordings), the answer is 202 { "status": "processing", "upload": <AudioUpload> } instead:
  the post is created as soon as processing ends, and then shows up like any new post (the
  "post" realtime event); your streams also get "audio_sent" { "upload", "type": "post",
  "id" } (or "audio_failed" { "upload", "error" }), and GET /uploads/audio/:id says
  "status": "sent" with "sent": { "type", "id" }. Don't send it again meanwhile (409).
  410 when an upload expired: upload it again. 409 when the voice note is already sent or
  its chunked upload isn't complete; 400 when it failed to process. 30 posts a minute.
GET /posts/:id                                                 public
GET /posts/:id/image                                           public
  A shareable PNG card of the post with the SGC logo and branding (Content-Type image/png,
  1200px wide, height fitted to the post, Cache-Control public/private max-age=3600). Renders
  attached songs, lyric cards and Deezer link cards (link_song) too, fetching the cover from
  Deezer's CDN in memory only. Rate limited on cache misses (30 a minute per IP, 429; 503 when
  the render queue is full). 404 when the post doesn't exist.
PATCH /posts/:id   { "content" }                                author, not muted
  Edits the text (images and poll stay), with the same line break rules as POST /posts.
  Sets "edited_at", re-reads hashtags, and notifies profiles it newly @mentions (see
  Notification). 200: <Post>.
  400 when the text would be empty on a post without images, GIF, voice note or song, or on a
  poll (its question). A voice note's caption can be edited like any text; a voice note or song
  fallback line at the end (see "Client features") is removed, so only the caption is saved.
  The song of a post can't be changed or removed by an edit.
DELETE /posts/:id                                              author (or staff)
  Deletes it with its replies. 204. When staff delete someone else's post, its open reports
  are resolved and the deletion (with a copy of the text) goes in the moderation log.
GET /posts/:id/replies          replies, ratioing ones first then oldest first; limit up to 200 (default 50)
GET /posts/:id/ancestors        public. The thread above a reply: the post it replies to, the one
  that one replies to, and so on, as <Post>s ordered ROOT FIRST (the direct parent is the last
  item). { "items": [<Post>…], "next_cursor": null }: always one page, there is no cursor.
  ?limit= how many of the nearest ancestors, 1-50 (default 20). The chain is cut from the top when
  longer: if the FIRST item still has a non-null "reply_to", there are more posts above it (ask
  again for that item's id to keep going up). A post that is not a reply gives "items": [].
  Deleting a post deletes its replies, so the chain has no gaps. "liked"/"regiorged" are filled
  for the caller like everywhere else. 404 when the post doesn't exist; 400 for a bad limit.
GET /posts/:id/viewers          Your account's profiles and what each did with the post, the profile
                                in use first: { "items": [{ "username", "name", "avatar",
                                "liked", "regiorged", "following" }] } ("following": it follows the
                                post's author). Cookie or human token only (403 for bots), 401
                                signed out, 404 when the post doesn't exist or you can't see it.
                                For "like as…" pickers; pair with X-Act-As to act.
GET /posts/:id/likes            Users who liked, latest first; limit up to 200 (default 50)
GET /posts/:id/regiorgs         Users who regiorged, latest first; same limits
GET /posts/:id/quotes           { "id", "content", "username", "name", "avatar" } quotes; same limits
PUT /posts/:id/like / DELETE    signed in → { "liked", "likes" }   60 a minute, idempotent
PUT /posts/:id/regiorg / DELETE signed in (PUT not muted) → { "regiorged", "regiorgs" }  30 a minute
  Unliking and un-regiorging remove the "like" / "regiorg" notification it sent (see
  Notification).
PUT /posts/:id/vote   { "option": index }  → { "voted", "votes": [..] }  30 a minute;
  changeable until the poll ends; 400 when it ended.
PUT /posts/:id/pin / DELETE     your own top-level post on your profile → { "pinned" }
PUT /posts/:id/timeline-pin / DELETE   staff only → { "pinned" }; 409 when 3 are pinned
POST /posts/:id/seen            the post was on your screen: its unread mention, reply, quote
  and ratio notifications are marked read, for every profile your account can use → 204
  (same as POST /notifications/seen with "posts": [id])
  The counts in responses are absolute: set them, don't add to them.

### Users

GET /users/:username                  <Profile>                        public
GET /users/:username/card             the hover card: Profile without created_at,
                                      pinned_post_id, blocks and moderation
GET /users/:username/posts?tab=posts|replies|regiorgs   public, paginated Posts. "posts"
  (default): its own top-level posts, newest first, the pinned post left out. "replies": its
  replies. "regiorgs": the posts it regiorged, latest regiorg first, each with "regiorged_by"
  set to the profile. 400 for another tab, 404 unknown user.
GET /users/:username/pinned           { "post": <Post> | null }
GET /users/:username/followers        paginated FollowEntry, newest follow first
GET /users/:username/following        paginated FollowEntry
GET /users/:username/followers/known  signed in: its followers that you follow too
PUT /users/:username/follow / DELETE  signed in → { "followers", "following", "followed" }
  30 a minute, idempotent. Unfollowing removes the "follow" notification.
PUT /users/:username/block / DELETE   signed in → { "blocked", "blocks_you" }
  Blocking stops direct messages both ways, and new notifications between the two
  profiles (existing ones stay). 30 a minute.

### Search and hashtags

GET /search?q=&limit=                 signed in
  { "query", "users": [User], "hashtags": [ { "tag", "posts": 12 } ] }. limit per kind,
  default 5, at most 20. "#tea" searches only hashtags, "@al" only users; an empty q lists
  the trending hashtags of the last 7 days.
GET /search/posts?q=&user=&limit=&cursor=   signed in
  Paginated Posts (replies included) whose text contains q, case insensitive, newest first.
  q is matched literally, 3 to 64 characters; a shorter q (or none) gives an empty page.
  user=<username>
  keeps to that profile's posts and replies (404 "User not found" when there is none).
  limit default 20, at most 100. 60 searches a minute per profile (429).
GET /search/users?q=&limit=           signed in
  Profiles whose username or name starts with q (for @mention pickers), the newest when q
  is empty. Default 6, at most 20. A page with next_cursor null.
GET /hashtags/:tag                    public → { "tag": "tea", "posts": 12 } (normalized)
GET /hashtags/:tag/posts              public, paginated Posts (replies included)

### Notifications

Read notifications are deleted 6 months after they were created and no longer appear in
any of these lists. Unread ones are kept until they are read (then deleted by the next
hourly sweep once they are older than 6 months).

GET /notifications                    signed in, paginated (default 50, at most 200)
  Every notification on its own (Notification objects).
GET /notifications/grouped            signed in, paginated (default 50, at most 200)
  NotificationGroups, newest first: what the website shows. A group that gets a new
  notification moves back to the top. Later pages (?cursor) leave out every group that is
  now above where the previous page ended, so they never repeat or skip a group: fetch the
  first page again to see the ones that moved up, and replace your copy of each by "key".
  Optional ?unread=1 (or true) lists only the groups with at least one unread notification,
  ordered by their newest unread notification; each group is still whole (count, unread,
  senders as always). It combines with ?profiles, ?cursor and ?limit. Use it to find old
  unread notifications buried under newer read ones.
  Optional ?profiles=all (or ?profiles=alice,alice_art: usernames, comma separated) answers
  for the whole inbox of your account instead of only the profile in use: its own profile,
  the identities it owns and the ones shared with it (not bots). A name that isn't one of
  those profiles is a 400 "Unknown profile in profiles". Bot tokens: ?profiles is ignored,
  a bot only has its own profile. Without ?profiles nothing changes (profile in use only, no
  "recipients"). In this mode every group has "recipients", and:
    - mentions, replies, quotes and ratios are grouped by post, across the profiles they
      reached: key "p-<post id>", "count" = how many notifications, "unread" = how many are
      unread, "type" = the strongest present (reply > quote > ratio > mention), "senders" as
      usual. E.g. @bob replies to alice's post and mentions alice_art in it: one group of
      type "reply" with both profiles in "recipients".
    - likes, regiorgs, follows and invites stay one profile's: their key is the usual key
      with the recipient's user id in front, "<user id>.like-123-20261109",
      "<user id>.follow-20261109", "<user id>.n-99"; "recipients" has that one profile.
  These keys only work with ?profiles= on POST /notifications/groups/:key/read, and the
  usual ones only without it. Cursors work
  the same (the cursor of one mode isn't meant for the other).
POST /notifications/groups/:key/read  marks every notification of the group read → 204;
  404 when you have no such group. With ?profiles=all (or a list) takes the keys of that
  mode: "p-<post id>" reads that post's mentions, replies, quotes and ratios for those
  profiles, "<user id>.<key>" one profile's group (404 when the user id isn't one of those
  profiles).
GET /notifications/unread             signed in → { "notifications": 2, "messages": 5,
  "reactions": 1 }   (of the profile in use)
  (messages: unread direct and group messages; reactions: unread reactions others made to
  your messages; muted chats left out of both. The website's messages badge shows the sum.)
  With ?profiles=all (or a list, as above) the same three, plus "total" (unread
  notifications over those profiles) and "profiles": [ { "username", "notifications",
  "messages", "reactions" } ] for each of them, the profile in use first. Bots: ignored.
POST /notifications/read              marks all read → 204. With ?profiles=all (or a list) it
  marks the notifications of all those profiles read, not only the profile in use's.
POST /notifications/seen              signed in (bots too, for their own profile). Tells the server
  what you have shown, so the notifications about it are read for every profile of your account.
  Body (all optional, JSON): { "posts": [12, 15], "engagement": [12], "followers": ["alice"],
  "invites": false }
  - "posts": ids of posts that were on screen (at most 100): reads their unread "mention",
    "reply", "quote" and "ratio" notifications.
  - "engagement": ids of posts whose page or people list was opened (at most 100): reads their
    unread "like", "regiorg" and "ratioed_by_you" notifications.
  - "followers": usernames of your profiles whose followers list was opened (at most 20):
    reads their unread "follow" notifications. Usernames that aren't one of your profiles are
    ignored. "invites": true reads every unread "invites" notification.
  Answers { "read": 3 } (how many notifications were marked read), and sends the new unread
  count of each profile it changed as a "notifications" realtime event. Unknown or foreign
  post ids are ignored. 400 for a non-array, more than 100 ids, an id that isn't a positive
  integer, or "followers" that isn't a list of at most 20 usernames. Rate limit: 120 a minute per account, so batch what you saw and send it every few
  seconds.
POST /notifications/stale             account tokens and browser sessions only (bots: 403).
  Body: { "tags": ["like:12", "message:bob:alice"] } (at most 100 strings of up to 100
  characters, else 400). Answers { "stale": ["like:12"] }: the tags that have nothing unread
  left for the profiles of your account, which a client can take out of its notification
  tray. Tags are those of the pushes: "<type>:<post id>" (like, regiorg, reply, mention,
  quote, ratio, ratioed_by_you), "follow:<username>", "invites:<user id>",
  "message:<sender username>:<recipient username>" and "group:<group id>:<recipient
  username>". Tags in any other format, or for a profile your account can't use, are left out
  of "stale", not an error. Rate limit: 60 a minute.
POST /notifications/:id/read          marks one read → 204

### Direct messages

GET /conversations                    signed in → { "direct": [..], "groups": [..] }
GET /share-targets                    signed in → { "recent": [ { "kind": "user", "peer":
  User } | { "kind": "group", "group": {...} } ], "groups": [...] } (to share a post)
GET /conversations/:username          signed in → { "peer": User, "block": { "me": you
  blocked them, "peer": they blocked you }, "muted": false, "first_unread_id": 123 | null }
  first_unread_id is the oldest message they sent you that you haven't read (null when all is
  read): open the conversation there. Page back with ?cursor until it is loaded.
GET /conversations/:username/messages signed in
  30 messages, OLDEST FIRST: the latest ones. For older history pass
  ?cursor=<next_cursor>; next_cursor is null when there is nothing older. Nothing is
  marked read by reading.
POST /conversations/:username/messages   signed in, not muted
  { "content" (max ${LIMITS.messageContent}), "uploads": [ids] (max ${LIMITS.messageImages}), "gif": <Gif> | null,
    "audio": "id from POST /uploads/audio" | null, "reply_to": message id | null,
    "song": { "id": "3135556", "lyrics"?: { "lines": [...] } } | null (a Deezer song, see Songs) }
  Content may be empty when there are images, a GIF, a voice note or a song; a GIF can't come
  with images (400), a voice note can't come with images or a GIF (400: only a caption), a
  song can't come with images, a GIF or a voice note (400: only text). Bots may attach songs.
  201: <Message>. 403 when either side blocked the other. 70 messages a minute in all
  (direct and group), 5 a minute with images. A voice note still being processed after about
  10 seconds answers 202 like POST /posts: the message is sent when it's ready (both sides
  get the "message" event, your streams "audio_sent" { "upload", "type": "message", "id" }
  or "audio_failed"). Bots may send voice notes (not images).
PATCH /conversations/:username/messages/:id   your own message, not muted
  { "content" (max ${LIMITS.messageContent}) } → <Message> with the new text and "edited_at" set.
  Only the text changes (images, gif, audio and reply_to stay); "" is accepted only when the
  message has images, a GIF, a voice note or a song. Allowed for 60 minutes after sending: later → 403. 404 when it isn't yours or isn't in
  the conversation with :username; 403 when either side blocked the other. Sending the same
  text changes nothing. 30 edits a minute (direct and group). Both sides get message_edited.
  A voice note or song fallback line at the end (see "Client features") is removed: only the
  caption is saved.
DELETE /conversations/:username/messages/:id   your own message → 204 (for both sides); 404 when it
  isn't yours or isn't in the conversation with :username
POST /conversations/:username/messages/:id/played   signed in (the recipient)
  Marks the voice note of a message :username sent you as played ("listened"): call it when
  playback starts. 200 { "id", "audio_played_at" }. Idempotent: only the first time counts,
  later calls answer the same time. The sender (and your other screens) get the realtime
  "message_played" { "id", "audio_played_at" } the first time. 403 on a message you sent
  (only the recipient marks it), 404 when there is no such message with a voice note in
  this conversation. 120 a minute. Group messages have no listened receipts.
PUT /conversations/:username/messages/:id/reaction   { "emoji": "👍" } → { "reactions" }
DELETE /conversations/:username/messages/:id/reaction → { "reactions" }
  One reaction per profile per message; a new one replaces it (choosing the same emoji again
  changes nothing). 60 a minute. A reaction to their message is unread for them until they
  read the conversation (see Conversation); reacting to your own message never is. No push
  notification is sent for reactions.
POST /conversations/:username/read    marks what they sent you, and their reactions to your
  messages, read → 204
PUT /conversations/:username/mute / DELETE   → { "muted" }: no push, not in the badge
POST /conversations/:username/typing  → 204: shows "typing…" to them for a few seconds;
  send every 3-4 seconds while the user types. 40 a minute. Body (optional):
  { "action": "typing" (default) | "recording" }: "recording" shows "recording a voice
  message…" instead; send it every 3-4 seconds while recording. 400 for another action.

### Group chats

GET /groups                           signed in → page of group conversations
POST /groups   { "name" (1-${LIMITS.groupName}), "members": ["alice", "bob"] }   not muted
  201: <Group>. Up to ${LIMITS.groupMembers} members with you. You can't add people who blocked
  you or whom you blocked.
GET /groups/:id                       member → <Group>; 404 when you aren't a member
PATCH /groups/:id   { "name" }        member, not muted → <Group>
GET /groups/:id/messages              member: like a direct conversation, GroupMessages
POST /groups/:id/messages             member, not muted: same body as direct (voice notes and
  their 202 too, "type": "group_message", and "song") → 201 <GroupMessage>
PATCH /groups/:id/messages/:messageId            your own message, not muted: like direct
  messages, { "content" } → <GroupMessage>, 60 minutes after sending at most. Events (kind
  other than "message") can't be edited (404). Members get group_message_edited.
DELETE /groups/:id/messages/:messageId           your own message → 204
PUT /groups/:id/messages/:messageId/reaction / DELETE   like direct messages
POST /groups/:id/read                 → 204 (messages, and reactions to your messages)
PUT /groups/:id/mute / DELETE         → { "muted" }
POST /groups/:id/members   { "usernames": ["carla"] }   member → <Group>
DELETE /groups/:id/members/:username  the owner removes someone, or anyone removes
  themself (leaves) → 204
POST /groups/:id/leave                → 204
POST /groups/:id/typing               → 204; { "action": "recording" } like direct ones
  Managing groups (create, rename, add, remove): limited per minute.

### Message images

Images and voice notes of direct and group messages are private to their conversation.
"images" is still a list of paths on ${origin}; new message images are
/dm-uploads/<uuid>.webp, messages sent before images became private keep
/uploads/<uuid>.webp paths (the same files, protected the same way). Voice notes of messages
are /dm-uploads/<uuid>.m4a ("audio.url"), served under exactly the same rules as the images
below. Post images and voice notes (/uploads/ paths in a Post) stay public.

GET /dm-uploads/<uuid>.webp            (not under /api/v1: prefix the path with ${origin})
  Needs the same sign-in as reading the conversation: the website's cookie, or
  \`Authorization: Bearer sgu_…\` / \`Bearer sgc_…\` (a bot token). Answers the image when a
  profile you are signed in as (the account or any identity it can act as, or the bot) is the
  sender or recipient of the direct message, or a current member of the group of the group
  message. Leaving or being removed from a group ends access to its images.
  200: the image (Content-Type image/webp), \`Cache-Control: private, max-age=3600\`: don't
  share a cache of these between users.
  404: missing, deleted, OR not yours / not signed in: the same answer, so a path doesn't
  tell whether it exists.
  401 (\`{ "error": … }\`, \`Cache-Control: private, no-store\`) when the file is a message
  image and the bearer token is invalid, revoked or expired, as the API answers (a banned or
  rate limited bot gets the API's 403 / 429). Sign in again.
GET /uploads/<uuid>.webp               the same rules for a message image sent before; a post
  image is public: 200 with \`Cache-Control: public, max-age=31536000, immutable\`, whatever
  the Authorization header says (an invalid token is ignored there, never a 401).
  Limitation: anyone who could see an image can keep a copy. Privacy keeps out people who
  were never in the conversation, or no longer are.
Every /uploads/ and /dm-uploads/ file (images and voice notes) supports HTTP Range requests
(RFC 9110): \`Accept-Ranges: bytes\` and a strong \`ETag\` on every answer; \`Range: bytes=a-b\`,
\`bytes=a-\` or \`bytes=-n\` → 206 with \`Content-Range\`; a start past the end → 416 with
\`Content-Range: bytes */<size>\`; several ranges, or an \`If-Range\` that isn't the ETag → 200
with the whole file. \`If-None-Match\` with the ETag → 304. Audio players (iOS especially)
rely on this to play and seek.

### Uploads

POST /uploads                         signed in, not muted
  One image, as the raw request body with its Content-Type (image/png, image/jpeg, …),
  at most 10 MB. It is compressed right away and kept for you for a day: pass its id in
  "uploads" when posting or messaging. 201: { "id": "uuid" }. 30 a minute per account (its
  identities share them). Images above 100 million pixels (all the frames of an animation
  together) are refused with a 400. 429 when 100 of your uploads are already waiting to be
  used: send them or DELETE some first.
  (Browsers on the website send multipart with an "image" field instead.)
DELETE /uploads/:id                   an upload you no longer need → 204
  Also deletes a staged voice note or an open voice note session (see Voice notes). 404 when
  it isn't yours or is already gone.

### Voice notes

A voice note is uploaded first, then sent by passing its id as "audio" in POST /posts (posts,
replies, quotes), POST /conversations/:username/messages or POST /groups/:id/messages. Bots
may upload and send voice notes too (with their sgc_ token). Upload as soon as recording
stops (or while recording, with a session), so sending is instant.

The server accepts what browsers and phones record: WebM/Opus (Chrome, Firefox, Android),
MP4/M4A with AAC (Safari, iOS, expo-audio), Ogg (Opus/Vorbis), WAV and MP3; the file is
recognised from its content, not its Content-Type or name. It transcodes it to AAC in M4A
(see VoiceNote), strips all metadata, evens out loudness, trims trailing silence (never the
start), measures the real duration and computes the waveform. At most 1 hour (a few seconds
over are cut to the hour, more is refused), 150 MB of input. GET /instance → "voice_notes"
gives these limits, or null when the server can't process audio (then every endpoint here
answers 503 "Voice notes aren't available on this server").

AudioUpload (what these endpoints answer):
  { "id": "uuid", "status": "receiving" | "processing" | "ready" | "failed" | "sent",
    "duration_ms": 42000 | null, "waveform": [64 values] | null, "size": 254810 | null,
    "error": "…" | null,
    "chunks": [0, 1, 2],                  // only while "receiving": the chunks received
    "sent": { "type": "post" | "message" | "group_message", "id": 123 } }  // only once sent
  receiving: a session waiting for chunks. processing: being transcoded (long recordings
  take up to a minute or so; you may already send it, see POST /posts). ready: duration,
  waveform and size are known. failed: "error" says why (unsupported file, too long, …);
  upload a fixed file. sent: attached to "sent". Unsent uploads are deleted after a day:
  sending one then answers 410, upload it again.

POST /uploads/audio                   signed in, not muted (bots too)
  The whole recording as the raw request body with its Content-Type (audio/webm,
  audio/mp4, audio/ogg, audio/wav, audio/mpeg, application/octet-stream…); browsers may send
  multipart with an "audio" field instead. At most the server's request body limit (about
  52 MB, enough for most notes); use a session for more. Waits up to 3 seconds for
  processing: 201 <AudioUpload> with "status": "ready" (short notes), or "processing" (poll
  GET /uploads/audio/:id, or just send it). 400 when the file isn't usable (the reason in
  "error": "Unsupported or corrupted audio file", "The file has no audio", "Voice notes can
  be at most 1 hour long", "The recording is empty"…), 413 too big, 429 when 3 of yours are
  already processing, 503 when voice notes are off.
POST /uploads/audio/sessions          signed in, not muted (bots too)
  Opens a chunked upload, for long recordings and recorders that upload while recording.
  201 <AudioUpload> ("status": "receiving", "chunks": []); its id is the voice note's id.
  At most 3 open sessions at once (429).
PUT /uploads/audio/sessions/:id/chunks/:n   the session's owner
  Chunk n (0, 1, 2, … at most 1999) as the raw request body (Content-Type
  application/octet-stream), at most 5 MB, all chunks together at most 150 MB. The chunks
  are the recording's bytes cut in order: chunk 0 is the start of the file. Sending chunk n
  again replaces it, so retrying is safe; they may arrive in any order. 200 { "id", "chunk":
  n, "received": how many chunks the server has }. 404 unknown session, 409 when it was
  already completed, 413 too big. GET /uploads/audio/:id lists the chunks received, to
  resume after an interruption.
POST /uploads/audio/sessions/:id/complete   { "chunks": 27 }   the session's owner
  "chunks": how many were sent (0 to chunks - 1 are joined; others are dropped). 400 "Chunk
  n is missing", 409 when already complete. Then like POST /uploads/audio: 200
  <AudioUpload> ("processing" or "ready"), or 400 when the recording isn't usable.
GET /uploads/audio/:id                signed in, the uploader → <AudioUpload>; 404 otherwise
DELETE /uploads/:id                   discards a voice note or a session → 204

Rate limits (per account, its identities together; per bot for bots): POST /uploads/audio and
POST …/sessions count against the 30 uploads a minute shared with images; whole uploads and
completed sessions also against 20 a minute; chunks against 120 a minute.

### GIFs

GIFs come from KLIPY (https://docs.klipy.com). KLIPY's terms require searches and GIF loads to
come from the user's own device, so this server has no search endpoint and never downloads
GIFs: your client searches KLIPY directly and sends the chosen GIF's URLs in "gif" when
posting or messaging.

1. GET /instance. When "gifs" is null, GIFs are off: hide your GIF button (a "gif" is then
   refused with 403). Otherwise use its "app_key" and "content_filter".
2. Search from the user's device (not from a server of yours):
     GET https://api.klipy.com/api/v1/<app_key>/gifs/search?q=cats&page=1&per_page=24
         &content_filter=<content_filter>&format_filter=webp,jpg,mp4
   or, with no query, …/gifs/trending?page=1&per_page=24&… (the same parameters).
   Answer: { "result": true, "data": { "data": [Item, …], "current_page", "per_page",
   "has_next" } }. Item: { "id", "slug", "title", "type": "gif", "file": { "hd" | "md" |
   "sm" | "xs": { "mp4" | "webp" | "jpg": { "url", "width", "height", "size" } } } }.
   KLIPY's rules for the picker: the search field's placeholder must be "Search KLIPY", and
   results are shown in the order received, in a section of their own. Small previews:
   file.sm.webp.
3. Attach the chosen item as:
     "gif": { "provider": "klipy", "slug": item.slug, "title": item.title,
              "video": item.file.md.mp4.url, "poster": item.file.md.jpg.url,
              "width": item.file.md.mp4.width, "height": item.file.md.mp4.height }
   Copy the URLs exactly as KLIPY gave them (don't rewrite their query strings).
4. Optionally tell KLIPY it was sent (it ranks results by it), from the device:
     POST https://api.klipy.com/api/v1/<app_key>/gifs/share/<slug>   { "q": "the search" }

The server checks "gif" and refuses it with 400 unless: it is an object; "slug" is 1-100 of
A-Z a-z 0-9 _ -; "video" and "poster" are https URLs (at most 500 characters) on
static.klipy.com, static1.klipy.com or static2.klipy.com; "width" and "height" are whole
numbers from 1 to 4096; "title", if given, is a string (cut to 200). "provider" may be
left out. A post or message has either a GIF or images: both → 400 "A post can have a GIF or
images, not both" / "A message can have a GIF or images, not both". Bots may attach GIFs
(JSON). Multipart bodies (browsers) send "gif" as a JSON string field. A GIF can't be added,
changed or removed by an edit. No extra rate limit: GIF posts and messages count like
text ones.

Showing GIFs: play "video" muted and looped (\`<video autoplay muted loop playsinline
poster=…>\`), sized width × height. KLIPY may remove a GIF: then its URLs stop working, so
show a placeholder when the video fails to load.

Favorite GIFs: each profile can save up to ${MAX_GIF_FAVORITES} GIFs to find again in its picker. The
server keeps the Gif object (KLIPY's URLs), never the media. Saved per profile (an identity has
its own; bots may use them too) and the same on every device. Show them in a section of their
own, apart from KLIPY's results.
GET /me/gifs/favorites?limit=&cursor=                          signed in
  { "items": [ <Gif> + "favorited_at" ], "next_cursor" }, newest first. limit 1-100,
  default 50. Works while GIFs are off too (to let people clean up).
POST /me/gifs/favorites   { "gif": <Gif> }                     signed in
  Saves a GIF; "gif" is the object a post takes, checked the same way (400 when invalid,
  403 when GIFs are off). 201: the saved <Gif> + "favorited_at". Saving a slug already
  saved → 200 with it: its URLs are refreshed and it keeps its place. 400 "You can keep at
  most ${MAX_GIF_FAVORITES} favorite GIFs, remove some first" when full.
DELETE /me/gifs/favorites/:slug                                signed in
  Removes it → 204. 404 "Not a favorite GIF" when it isn't saved.
  Saving and removing share a limit of ${GIF_FAVORITE_WRITES_PER_MINUTE} a minute per profile (429). No realtime events:
  other open tabs see the change the next time they load the list.

### Songs

Songs come from Deezer (metadata, album covers, 30 second previews) and lyrics from LRCLIB.
Deezer's terms don't allow keeping its content, so the server stores no catalogue: it looks
tracks up on Deezer when asked (remembering them in memory for a while) and a post only keeps
the small snapshot needed to draw its card (see Song).
A post, reply, quote, direct message, group message or profile can carry one song, shown as a
card with the cover, title, artist and album that links to the track on Deezer, with a play
button for the preview. Search runs through this server (Deezer can't be called from a
browser, and this keeps your users' addresses and searches away from Deezer). GET /instance
"music" is null when songs are off: then hide your song button.

Attaching: search or look up a track, then send only its id; the server reads the track and
builds the snapshot (see Song), so nobody can post a made-up title or cover:
  "song": { "id": "3135556" }                               (a number is fine too)
  "song": { "id": "3135556", "lyrics": { "lines": ["Work it", "Make it"] } }
It goes in POST /posts, POST /conversations/:username/messages and POST /groups/:id/messages
(a multipart body sends "song" as a JSON string field), and as "profile_song" in PATCH /me. A
song is exclusive with images, a GIF, a poll and a voice note (400); the text may be empty.
Bots may attach songs and their own lyric lines. A song can't be added, changed or removed by
an edit of a post or message. Errors: 400 for a malformed song or lyrics, 403 when songs are
off, 404 "Song not found", 429 after 60 attached songs a minute per profile, 503 with a
Retry-After header while Deezer is unreachable or over its quota (try again in a few seconds).

Lyrics ("lyrics.lines"): the excerpt the author chose to show with the song, at most 4 lines
(blank ones are dropped) and 300 characters in all, no control characters (400 otherwise).
The server sets "source" itself: "lrclib" when every line is a line of the lyrics it has for
the track (compared without case or punctuation), else "author". Lyrics are copyrighted, so
only this excerpt is stored with a post: don't show or ask for more than the author picked.

GET /music/search?q=&limit=&cursor=                            signed in (people and bots)
  Searches Deezer for tracks. "q" (up to 100 characters) is required; limit 1-50 (default
  20); cursor as in any list. 200: { "items": [<SongResult>…], "next_cursor": "20" | null }.
  A SongResult is a Song (without "lyrics") plus "has_preview": true | false (whether to show
  the play button). Results are cached in memory for 10 minutes. "cover" is a URL on Deezer's
  image CDN, as in Song.
  30 searches a minute per profile (429), 400 without "q", 403 when songs are off, 503 when
  Deezer is unreachable.
GET /music/tracks/:id                                          signed in (people and bots)
  One track as a <SongResult>. 404 "Song not found" when Deezer has no such track (or :id
  isn't a Deezer track id). 60 lookups a minute per profile, shared with the next endpoint.
GET /music/tracks/resolve?url=                                 signed in (people and bots)
  The track a pasted Deezer link points to: a deezer.com track link
  (https://www.deezer.com/en/track/3135556) or a short link.deezer.com/s/… link, as the
  Deezer apps share them. 200: <SongResult>. 400 without "url", 404 "That is not a link to a
  Deezer track" for anything else (only Deezer's own hosts are ever contacted).
GET /music/tracks/:id/preview                                  anyone who can read the instance
  A 302 redirect to a 30 second MP3 preview on Deezer's CDN (https://cdnt-preview.dzcdn.net/…,
  Content-Type audio/mpeg), so it can be an <audio src> as it is: no token needed. The URL is
  signed and expires after about 15 minutes, so never store it: ask again whenever the
  listener presses play. 404 "No preview" when the track has none ("has_preview": false).
  120 a minute per profile or address (429).
GET /music/tracks/:id/lyrics                                   signed in as a person (not bots)
  The lyrics LRCLIB has for the track, to pick an excerpt from: { "plain": ["line", "", …] |
  null, "synced": [{ "start_ms": 51480, "text": "Work it" }, …] | null }. Blank lines of
  "plain" separate verses; both are null when LRCLIB has nothing (the author may type their
  own lines). Bots get 403 "Bots can't use this endpoint, sign in as a person" (they can still
  send their own lines), 403 when lyrics are off ("music.lyrics" is false in GET /instance),
  404 for an unknown track, 503 when LRCLIB is unreachable. 20 a minute per account (429).
  The lyrics are only for the picker: readers of a post only get the author's excerpt.

Playing: use GET /music/tracks/:id/preview with the id of the Song as the source of an audio
player, and credit Deezer on the card ("Deezer", linking to the Song's "url"). Previews are
30 seconds long; there is no full playback.

Deezer track links in posts and messages: when a post or message has no attached "song" and the
first external link in "content" is a Deezer track (deezer.com/…/track/<id> or
link.deezer.com/s/…), "link_song" is filled with its <Song> (and "link_preview" stays null,
the linked page isn't downloaded). Show "link_song" as a song card instead of a link preview
(except on posts with a poll). Nothing extra is stored: the lookup uses the server's in-memory
track cache and returns null if Deezer is off, unreachable or doesn't answer in time (1.5 s).

### Reports

POST /reports                                                  signed in, not bots
  Reports a post or a profile to the staff. Only staff see reports; the reported person isn't
  told who reported.
  Body: { "post_id": 123 } OR { "username": "bob" } (exactly one), plus
        "category": "spam" | "harassment" | "hate" | "violence" | "sexual" | "self_harm" |
                    "impersonation" | "other",
        "details": "what is wrong" (optional, max 1000)
  201: { "id", "message" }. Reporting the same post (or profile) again while your first
  report is still open answers that report's id instead of a new one.
  Errors: 400 bad category, both or neither of post_id/username, details too long, or your
  own post or profile (any of your account's profiles); 403 bots; 404 unknown post or user;
  429 after 10 reports an hour per account.

### Moderation (staff)

Mods handle reports, ban, mute and delete posts of regular users; admins can also manage
mods, reset passwords and set the message of the day. Actions target the ACCOUNT behind a
username (an identity or bot leads to its owner). You can only act on accounts ranked below
you (and never yourself). 60 actions a minute per staff member (429 above that). Every action
is written to the moderation log. All of these answer 403 for anyone who isn't staff, and
for bots.

GET /admin/overview   staff
  { "open_reports", "accounts", "new_accounts" (last 7 days), "banned", "muted", "staff",
    "posts_today" (last 24 hours), "actions_week" (staff actions, last 7 days) }

GET /admin/reports?status=open|resolved|dismissed|all&username=   staff, paginated (default 25)
  Newest first; status defaults to open. ?username= keeps the reports against that account
  and its identities. Items:
  { "id", "kind": "post" | "profile", "category", "details", "status",
    "created_at", "resolved_at", "resolved_by": "username" | null, "resolution_note",
    "reporter": User, "target": User,          // target: the reported profile
    "post": null | { "id": 123 | null, "content", "images": ["/uploads/…"],
                     "deleted": false,          // true: content is the copy taken when reported
                     "edited": false },         // changed since it was reported
    "account": { "username", "role", "banned", "muted" },   // the account behind target
    "related_open": 2,      // other open reports of the same post (or profile)
    "can_moderate": true,   // you may act on that account (mute, ban, delete the post)
    "can_review": true }    // you may resolve, dismiss or reopen it
PATCH /admin/reports/:id   staff
  Body: { "status": "resolved" | "dismissed" | "open", "note"? (max 500, for the staff),
          "related"?: true }   // also close the other open reports of the same post/profile
  200: { "updated": 2, "message" }. 400 bad status, 404 unknown report, 403 when the report is
  against your own account, or (for mods) against another mod or an admin.

GET /admin/users?q=&filter=all|reported|banned|muted|staff   staff, paginated (default 25)
  Accounts, newest first ("reported": accounts with open reports, most reported first). ?q=
  searches usernames and names, also of identities (which find their owner). Items:
  { "username", "name", "avatar", "role", "banned_at", "ban_reason", "banned_until",
    "muted_at", "mute_reason", "muted_until", "created_at",
    "open_reports",         // open reports against the account and its identities
    "identities": [ { "username", "name", "avatar", "bot", "members": ["usernames"] } ],
    "shared_with": [ { "username", "name", "avatar", "owner_username" } ],
    "self", "can_moderate", "can_manage" }   // can_manage: admin actions allowed
  *_until is null when the ban or mute is for good (or there is none).
GET /admin/users/:username   staff
  The account behind :username: the fields above (without open_reports), plus
  "email" (admins only, null for mods), "via" (the identity you asked for, or null),
  "stats": { "posts", "followers", "open_reports", "reports" (all reports against it),
             "reports_made", "log_entries" },
  "invites": { "invites", "pending", "available" (as in GET /me/invites), "used" (people who
               signed up with its codes), "invited_by": User | null }. 404 unknown user.
  "identity_limit": { "limit" (what applies), "custom" (its own limit, null when it follows
                      the instance's), "global" (the instance's), "owned" (identities it owns,
                      bots aside), "can_edit" (you may change it) }.
PUT /admin/users/:username/ban   staff
  Body: { "reason"? (max 200, shown to them), "duration"? }. duration: seconds, a whole
  number from 60 to 31536000 (a year); null or missing bans for good. Signs the account out
  everywhere and ends its bots' streams. On an account that is already banned it replaces the
  reason and the end (counted from now). 200: { "message", "expires_at": "…" | null }.
DELETE /admin/users/:username/ban → { "message" }                            staff
PUT /admin/users/:username/mute   { "reason"?, "duration"? } like ban → { "message", "expires_at" }   staff
DELETE /admin/users/:username/mute → { "message" }                           staff
PUT /admin/users/:username/role   { "role": "mod" | "user" } → { "message" }   admin
PUT /admin/users/:username/password   { "password" } → { "message" }  admin; signs them out
PUT /admin/users/:username/invites   { "invites": 0-1000 } → { "invites", "message" }   admin
  Sets how many invites the account holds (codes out included). Going below the codes it
  has out revokes the newest of them. Works on any account, staff included. Logged as
  action "invites" with details { "from", "to", "revoked" }. Raising it sends the account
  an "invites" notification (and a web push) with how many it got, unless it is your own.
PUT /admin/users/:username/identity-limit   { "max_identities": 0-100 | null }   staff
  Sets how many identities the account may own; null follows the instance's limit again.
  Mods only on accounts they can moderate, admins on any account (their own too). Below what
  it owns already, it keeps its identities but can't create more. 200: { "max_identities"
  (its own limit or null), "limit" (what now applies), "message" }. 400 bad value, 403, 404.
  Logged as action "identity_limit" with details { "from", "to" } (null: the instance's).
POST /admin/users/:username/notes   { "note" (max 1000) } → 201 { "message" }   staff
  A note for the other staff, kept in the moderation log of the account. Works on any
  account, also ones you can't act on.

GET /admin/log?username=&actor=&action=   staff, paginated (default 30), newest first
  ?username= one account's entries (an identity finds its owner), ?actor= one staff
  member's, ?action= one of: ban, unban, mute, unmute, role, password, delete_post,
  delete_group, note, report_resolved, report_dismissed, report_reopened, invites,
  invites_everyone, identity_limit, identity_limit_global (400 for another).
  Items:
  { "id", "action", "actor": "username" | null, "target": "username" | null,
    "target_profile": User | null,   // null once the account is gone
    "reason",                         // ban/mute reason, the note, the report note
    "expires_at",                     // end of a temporary ban or mute
    "details": null | {…},            // delete_post: { "post_id", "author", "content",
                                      //   "images", "reply", "reports" }; role: { "from",
                                      //   "to" }; report_*: { "reports": [ids], "kind",
                                      //   "post_id" }; delete_group: { "group_id", "name",
                                      //   "owner", "members": [usernames], "messages" }
                                      //   (target null); invites: { "from", "to",
                                      //   "revoked" }; invites_everyone: { "count",
                                      //   "accounts" } (target null);
                                      //   identity_limit: { "from", "to" } (numbers, or
                                      //   null for the instance's); identity_limit_global:
                                      //   { "from", "to" } (target null); expired
                                      //   unban/unmute: { "expired": true }
    "created_at", "system": false }   // system: no staff member (a ban that ran out)

GET /admin/motd → { "motd", "custom", "default", "max" }                     admin
PUT /admin/motd   { "motd": "one line" ("" resets) } → { "motd", "message" }   admin
GET /admin/identity-limit → { "limit", "custom", "default", "max" }        staff
  How many identities an account without its own limit may own. custom is false while the
  default (${MAX_IDENTITIES}) applies; max is the highest value accepted (100).
PUT /admin/identity-limit   { "max_identities": 0-100 | null (back to the default) }   admin
  → { "limit", "message" }. Accounts already over it keep their identities. Logged as
  "identity_limit_global" (target null). 400 bad value, 429 too many moderation actions.

GET /admin/invites?status=all|pending|used|expired|revoked&username=   admin, paginated (default 50)
  Every invite code, newest first: Invite (see GET /me/invites) plus "inviter": User | null
  (who made it; null once deleted). ?username= codes made or used by that account.
POST /admin/invites   admin
  Body: { "note"? (max 100), "count"? (1-50, default 1), "days"? (1-365, default 14; null
  never expires) }. Codes of your own that don't come out of anyone's invites
  ("by_staff": true). 201: { "items": [Invite] }.
DELETE /admin/invites/:id → { "message" }   admin
  Revokes any pending code (one from an account's invites goes back to it). 404, 409 as
  DELETE /me/invites/:id.
GET /admin/invites/summary   admin
  { "held" (invites accounts hold), "available" (still to turn into codes), "pending" (codes
    out from accounts' invites), "pending_staff" (admin codes out), "used" (codes ever used),
    "accounts": [ { "username", "name", "avatar", "invites", "pending", "available" } ] }
  accounts: every account holding invites, most first.
POST /admin/invites/grant   { "count": 1-100 }   admin
  Gives every account that isn't banned count more invites (at most 1000 each). 200:
  { "accounts": number given to, "message" }. Logged as "invites_everyone". Every account
  that got some, except yours, gets an "invites" notification (and a web push).
  Invite admin actions share the moderation rate limit (429 slow down).

GET /admin/groups/:id   admin
  Any group chat by its id (the number in /messages/groups/:id), whether you are in it or
  not: { "id", "name", "owner": "username" | null, "members": [{ "username", "name",
  "avatar" }] (oldest member first), "messages" (count of written messages, not events),
  "created_at" }. 404 { "error" } for an unknown group, 403 for non-admins.
DELETE /admin/groups/:id   admin
  Body (optional): { "reason"? (max 200, kept in the moderation log) }. Deletes the group for
  everyone: its members, messages, reactions and uploaded images. Members get a
  "group_updated" { "id" } event; loading the group then answers 404, so drop it from view.
  Logged as action "delete_group". 200 { "message" }. 404 unknown group, 403 non-admins,
  429 too many moderation actions (slow down).

### Realtime (server-sent events)

GET /stream                           public or signed in
  An event stream (text/event-stream). Send the token in the Authorization header (use an
  SSE client that supports headers; the browser's EventSource can't, which is why the
  website uses its cookie). Add ?features=voice-notes (or the X-Client-Features header) if
  you read "audio": see "Client features". The stream ends when the token or session it was opened with is
  revoked; reconnecting then answers only public events, or 401 for the revoked bearer token.
  Open streams are capped: 30 at once per account (all its tokens and browser tabs
  together), 10 per bot (with its /api/bot/stream and /stream/bot streams), 30 per IP
  address for anonymous ones. One more answers 429 { "error" } with Retry-After: 60; close
  streams you no longer read instead of opening new ones.
  Staying connected:
    - The server sends a "ping" event every 8 seconds to every /stream connection. If
      nothing at all (no event, ping included) arrives for 20 seconds, the connection is
      dead even if your client still thinks it's open (a network change, a phone that slept,
      a NAT that dropped it): close it and open a new one.
    - When it drops, reconnect. The server sends "retry: 3000" (wait 3 s); if the reconnect
      itself fails (an HTTP error while the server restarts), back off: 1 s, 2 s, 4 s, ... up
      to 30 s, and start over from 1 s after a success.
    - Events sent while you were disconnected are not replayed: there are no event ids and
      Last-Event-ID is ignored. After every reconnect, reload what you show from the normal
      endpoints (the first page of the feed, the open post and its replies, the open
      conversation, the notifications). The unread counts ("notifications" and
      "messages_unread") are sent again on connect by themselves.
  Everyone gets:
    ping            {}   the heartbeat above, every 8 seconds: ignore it apart from noting
                         that the stream is alive
    post            <Post> (as an anonymous viewer: no liked/regiorged)
    post_edited     <Post>
    post_deleted    { "id" }
    counts          { "id", "likes"? , "replies_count"?, "regiorgs"?, "quotes"? } absolute
    regiorg         <Post> with "regiorged_by": { "username", "name" }
    poll            { "id": post id, "votes": [..] }
    version         { "version" }   the server's build, sent on connect. It changes when the
                         server is updated (the stream reconnects then); apps can compare it
                         with their own to know they're out of date. Bots can ignore it
  Signed in, also (for the profile in use):
    notifications   { "count" }   unread notifications, sent on connect and on change
    inbox           { "profile": "username", "count", "total" }   a profile of your account
                    (the profile in use, an identity you own or one shared with you) has a
                    new unread count: "count" is that profile's, "total" the unread
                    notifications over all the account's profiles (what ?profiles=all
                    returns). Sent on change, not on connect (use GET /notifications/unread
                    ?profiles=all), to every stream of the account, whichever profile it
                    uses. The "notifications" frame above is unchanged: only the profile in
                    use's own count, for the streams using that profile
    messages_unread { "count", "reactions" }   unread messages, and unread reactions to your
                    messages, sent on connect and on change
    message         <Message> sent or received
    message_deleted { "id" }
    message_edited  <Message> with its new text
    message_reactions        { "id", "reactions" }
    group_message            <GroupMessage> (events included)
    group_message_deleted    { "group_id", "id" }
    group_message_edited     <GroupMessage> with its new text
    group_message_reactions  { "group_id", "id", "reactions" }
    group_updated   { "id" }   renamed or members changed: GET /groups/:id again (404 =
                               you were removed)
    message_played  { "id", "audio_played_at" }   the recipient played the voice note of a
                    direct message (see POST …/messages/:id/played)
    typing          { "group_id": id | null, "user": { "username", "name" },
                      "action": "typing" | "recording" }   recording: a voice note
    audio_sent      { "upload": "uuid", "type": "post" | "message" | "group_message", "id" }
                    a post or message that was waiting for its voice note (202) was sent
    audio_failed    { "upload": "uuid", "error": "…" }   …or couldn't be: send it again
                    (with a new upload when the voice note itself failed)
  The stream follows the profile in use when it opened: reconnect after POST /auth/switch.
  It is closed by the server when that happens, when the session is revoked, and when an
  identity it acts as stops being shared with the account.

GET /stream/bot                       bot tokens only
  The bot stream, same as /api/bot/stream (see Part 2): ready, mention, post, message,
  group_message. At most 10 streams per bot at once (this, /api/bot/stream and /stream
  together), 429 beyond that.

## Example session (curl)

ORIGIN=${origin}
TOKEN=$(curl -s -X POST -H 'Content-Type: application/json' \\
  -d '{"username":"alice","password":"…","client_name":"curl"}' \\
  $ORIGIN/api/v1/auth/login | jq -r .token)
A="Authorization: Bearer $TOKEN"

curl -H "$A" $ORIGIN/api/v1/me
curl -H "$A" "$ORIGIN/api/v1/timeline?feed=following&limit=10"
NEXT=$(curl -s -H "$A" "$ORIGIN/api/v1/timeline?limit=10" | jq -r .next_cursor)
curl -H "$A" "$ORIGIN/api/v1/timeline?limit=10&cursor=$NEXT"

# post with an image: upload it first, then attach its id
ID=$(curl -s -X POST -H "$A" -H 'Content-Type: image/png' --data-binary @photo.png \\
  $ORIGIN/api/v1/uploads | jq -r .id)
curl -X POST -H "$A" -H 'Content-Type: application/json' \\
  -d "{\\"content\\":\\"hello #tea\\",\\"uploads\\":[\\"$ID\\"]}" $ORIGIN/api/v1/posts

# a voice note: upload the recording, then post its id (a caption is optional)
AUDIO=$(curl -s -X POST -H "$A" -H 'Content-Type: audio/webm' --data-binary @note.webm \\
  $ORIGIN/api/v1/uploads/audio | jq -r .id)
curl -X POST -H "$A" -H 'Content-Type: application/json' \\
  -d "{\\"content\\":\\"listen\\",\\"audio\\":\\"$AUDIO\\"}" $ORIGIN/api/v1/posts

curl -X POST -H "$A" -H 'Content-Type: application/json' \\
  -d '{"content":"agreed","reply_to":123}' $ORIGIN/api/v1/posts
curl -X PUT -H "$A" -H 'Content-Type: application/json' $ORIGIN/api/v1/posts/123/like
curl -X PUT -H "$A" -H 'Content-Type: application/json' $ORIGIN/api/v1/users/bob/follow
curl -H "$A" "$ORIGIN/api/v1/notifications?limit=20"
curl -X POST -H "$A" -H 'Content-Type: application/json' \\
  -d '{"content":"hi bob"}' $ORIGIN/api/v1/conversations/bob/messages
curl -H "$A" "$ORIGIN/api/v1/search?q=tea"
curl -N -H "$A" $ORIGIN/api/v1/stream
curl -X POST -H "$A" -H 'Content-Type: application/json' $ORIGIN/api/v1/auth/logout

Browser sessions last until ${SESSION_DAYS} days without use; tokens as described in Authentication.
`;
