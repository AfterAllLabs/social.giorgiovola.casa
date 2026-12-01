# Songs and lyrics: plan

Attach a song to a post, reply, quote or message (direct and group): a card with the cover, title,
artist and album that links out to the song, an optional 30 second preview that plays in the app's
existing audio player, and an optional lyrics excerpt the author picks ("lyric card"). Metadata
comes from Deezer, lyrics from LRCLIB. Adding a fourth/fifth attachment type is the trigger for a
redesign of the post composer and the chat input, which is part of this plan (section 6).

## 1. What exists today (and what it means here)

- **GIFs are the closest precedent** (`src/lib/server/gifs.ts`): an external catalogue, a `gif`
  jsonb column on `posts`, `messages` and `group_messages`, validated by `parseGif`, exclusive with
  images. KLIPY's terms forced searching from the browser; Deezer is different (no CORS on
  `api.deezer.com`, only JSONP), so **search goes through our server**, which also keeps users' IPs
  and queries away from Deezer.
- **Link previews** (`linkPreviews.ts`, `previewImages.ts`) copy a remote image into our
  storage as `/previews/<sha256>.webp`. Song covers did the same in PR 1, **until the decision of
  2026-12-01 (section 10, "Update"): covers are hotlinked from Deezer's CDN, like KLIPY's GIFs,
  and nothing of Deezer's is copied.**
- **A global audio player exists** (`audioPlayer.svelte.ts`, `AudioHost`, `NowPlaying`, built for
  voice notes): one track at a time, a "now playing" pill when its player scrolls away. Song
  previews become a second kind of track in it, so a preview and a voice note never play at once.
- **Text fallback for old clients** (`voiceFallback.ts`, `X-Client-Features`): clients that don't
  declare `voice-notes` get the note described in `content`. Songs do the same with a `songs`
  feature, so older mobile builds and bots show "🎵 Title — Artist <link>" instead of an empty post.
- **The composer is already crowded**: avatar (profile picker), images, GIF, poll, paste image and
  mic sit in one icon row, and incompatible tools are greyed out with a "voiceOnly" tooltip. The
  chat input has images, GIF, mic and send. The mobile composer has camera, images, poll and mic.
- **Nothing for lyrics or music exists** in the codebase today (no Deezer, Spotify, Musixmatch or
  lyrics code).

## 2. Data sources

### Deezer (metadata, cover, preview)

The public "simple API" needs no key or app registration for catalogue reads (new app
registrations are closed anyway, and we don't need one: no user login, no full playback).

| use         | call                                                                              | notes                                   |
| ----------- | --------------------------------------------------------------------------------- | --------------------------------------- |
| search      | `GET https://api.deezer.com/search?q=…`                                           | tracks, 25 per page, `index` for paging |
| track by id | `GET https://api.deezer.com/track/:id`                                            | adds `isrc`, `release_date`, `bpm`      |
| from a link | `deezer.com/…/track/:id`, `link.deezer.com/s/…` (short link, follow the redirect) |

- **Rate limit:** ~50 requests / 5 s per IP, shared by the whole instance. Cache search results
  (in memory, ~10 min, keyed by normalised query) and track lookups (in memory too, ~1 h:
  **no table**, see section 10 "Update"), and rate limit search per user (e.g. 30/min). On a Deezer `quota` error answer 503 so clients back off.
- **Previews:** `preview` is a 30 s MP3 on `cdnt-preview.dzcdn.net` whose URL carries a signed,
  expiring token (`hdnea=exp=…`). **Never store it.** Clients ask our server for a fresh one when
  the user presses play (section 4), and the server re-reads `/track/:id` (cached until shortly
  before `exp`). Some tracks have no preview; the play button then doesn't show.
- **Attribution:** show "Deezer" on the card (small logo or text) and link to the track on
  deezer.com; covers and previews used unmodified. Deezer's terms did not allow copying covers
  (PR 1 found it): they are loaded from `cdn-images.dzcdn.net` like KLIPY GIFs, CSP updated.
- Optional, later: resolve the Deezer track to Spotify / Apple Music / YouTube links through
  song.link (Odesli) so each viewer opens it in the app they use. Not needed for v1.

### Lyrics

**Deezer's API doesn't give lyrics** (only its private, logged-in app API does). Options:

| source          | access                                                                        | verdict                                                |
| --------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------ |
| **LRCLIB**      | free, no key, open API (`lrclib.net`)                                         | **use it**: plain and time-synced lyrics, community DB |
| Musixmatch      | licensed, but a paid commercial plan; free tier shows only part of the lyrics | too expensive / restrictive for this                   |
| Genius          | API has no lyrics text, only scraping                                         | no                                                     |
| user types them | always works                                                                  | fallback when LRCLIB has nothing                       |

LRCLIB: `GET /api/get?track_name&artist_name&album_name&duration` (exact match, the duration from
Deezer helps) then `GET /api/search?q=` as a fallback; send a `User-Agent` naming the app (their
request), cache results in our `song_lyrics` table (LRCLIB's data, not Deezer's, so it may be kept).

**Copyright shapes the feature:** lyrics are copyrighted, so we never show whole songs. The author
picks a short excerpt (max **4 lines / 300 characters**, like Spotify's lyric share), and only
that excerpt is stored with the post. The full lyrics are only shown inside the picker, to the
author, and never served by a public endpoint except as the picker's input (rate limited, and only
to signed-in accounts). If LRCLIB has nothing, the author can type the lines themselves.

Nice add-on for later: LRCLIB's synced lyrics give each line a timestamp, so a lyric card could
store the excerpt's start time and the player could open the song at that point on Deezer. The
30 s preview's offset in the song isn't known, so no karaoke-style highlighting on previews.

## 3. Data model

One new jsonb column `song` on `posts`, `messages` and `group_messages` (nullable, so the
migration is backward compatible), like `gif`:

```ts
type Song = {
	provider: 'deezer';
	id: string; // Deezer track id
	title: string;
	artist: string;
	album: string | null;
	duration_ms: number;
	explicit: boolean;
	cover: string | null; // Deezer's CDN: https://cdn-images.dzcdn.net/images/cover/<md5>/500x500-….jpg
	url: string; // https://www.deezer.com/track/<id>
	isrc: string | null; // lets other clients look it up on other services
	lyrics?: { lines: string[]; source: 'lrclib' | 'author' }; // the chosen excerpt
};
```

Plus (as planned in PR 1, **replaced on 2026-12-01**, section 10 "Update") a cache table `songs`.
There is no table of tracks any more: Deezer's metadata and preview URLs are cached in memory
(bounded LRU with TTL, `music.ts`), and only the lyrics LRCLIB gave are persisted, in
`song_lyrics` (`deezer_id` pk, `plain`, `synced`, `checked_at`, swept after two months). Posts
keep their own snapshot, the minimum to draw the card without asking Deezer on every view, so they
never change after posting. The old `songs` table is unused and is dropped in a later release.

**The client sends only `{ song: { id, lyrics? } }`**; the server reads the track from Deezer (via
the cache) and builds the snapshot, so nobody can post a made-up title or cover. `lyrics.lines`
are validated (≤ 4 non-empty lines, ≤ 300 chars total, no control chars); `source` is `lrclib`
only when every line appears in the LRCLIB lyrics we have for that track, otherwise `author`.

**Combination rules** (decided): a song goes with text; not with images, a
GIF, a poll or a voice note (one "media" per post, like today). Text may be empty when a song is
attached.

## 4. API (`/api/v1`)

| method | path                                | who                              | what                                                                   |
| ------ | ----------------------------------- | -------------------------------- | ---------------------------------------------------------------------- |
| GET    | `/music/search?q=&limit=&cursor=`   | any user or bot                  | `{ items: SongResult[], next_cursor }`, 30/min per user                |
| GET    | `/music/tracks/:id`                 | any user or bot                  | one `SongResult`                                                       |
| GET    | `/music/tracks/resolve?url=`        | any user or bot                  | the `SongResult` of a pasted Deezer link (deezer.com, link.deezer.com) |
| GET    | `/music/tracks/:id/preview`         | anyone who can read the instance | 302 to a fresh preview URL; 404 if none                                |
| GET    | `/music/tracks/:id/lyrics`          | accounts (not bots)              | `{ plain: string[] \| null, synced: … }` for the picker, 20/min        |
| POST   | posts, replies, messages (existing) | as today                         | new optional `song` field                                              |

- `/api/v1/instance` gets `music: { provider: 'deezer', previews: bool, lyrics: bool } | null`;
  env `MUSIC=off|on` (default on) and `LYRICS=off|on` (default on), validated in `src/env.ts`,
  documented in `.env.example` / README.
- Every post/message response gains `song` (null when none). Clients without `X-Client-Features:
songs` get the fallback line appended to `content` (`voiceFallback.ts` generalised).
- Push body fallback: `🎵 Title — Artist`. Realtime events carry the field like any other.
- Bots may attach songs (it's metadata, no upload). The lyrics endpoint refuses bots, so bots
  can't use us as a lyrics scraper; a bot may still send its own `lyrics.lines` (source `author`).
- Pasting a Deezer track link into the composer offers to turn it into a song attachment; a post
  that only contains a Deezer link could also render the song card instead of a generic link
  preview (`linkPreviews.ts` recognises the URL).
- Documented in `apiGuide.ts` (`/api.txt` Part 1), the README table and `botDocs.ts`.
- CSP (`vite.config.ts`): `media-src` adds `cdnt-preview.dzcdn.net` (the 302 target). `img-src` adds
  `cdn-images.dzcdn.net` (the covers; checked against live search results: it is the only image
  host Deezer returns). `connect-src` unchanged: browsers only talk to our server.

## 5. Display

**Song card** (`SongCard.svelte`, mobile `SongCard.tsx`): info-panel style
(`rounded-[10px] bg-black/70 p-2.5`), cover 56px `rounded-[5px]` left, title bold, artist ·
album in `text-muted`, an `E` badge for explicit, a play/pause icon button on the cover (preview),
a small "Deezer" link bottom right. Tapping the card (not the button) opens the track on Deezer.

**Lyric card**: when the song has lyrics, the lines lead in a larger, bold quote block above a
compact song row (cover 24px, title — artist, play). This is the "shareable" variant and the one
the social card (`og:image`) and the share-as-PNG feature (#242) render: lyrics on the left,
cover on the right.

**Preview playback**: a new `kind: 'song'` track in `audioPlayer.svelte.ts`. Play fetches
`/music/tracks/:id/preview` into the shared `<audio>`; the `NowPlaying` pill shows the cover,
title and artist instead of a sender avatar; a thin progress bar over 30 s on the card. Mobile:
the same through expo-audio, which the voice note player already uses.

In chats the card sits in the bubble like a GIF; replies/quotes show "🎵 Title" in the snippet.

## 6. Composer and chat input redesign

Goal: room for songs now and more attachment kinds later without a growing icon row, and no
greyed-out buttons explaining why they can't be used.

### Post composer (web)

```
 ┌────────────────────────────────────────────────────────┐
 │ (avatar▾)  What's happening?                            │   avatar = profile picker,
 │            ───────────────────────────────────────────  │   left of the field like a post
 │            [ attachment preview: images / GIF / poll /  │
 │              voice / song card, one shape, ✕ to remove ] │
 │                                                          │
 │            [🖼] [GIF] [🎙] [＋]             ◔ 213  [Post] │
 └────────────────────────────────────────────────────────┘
```

- **Three quick tools + "＋":** images, GIF and voice stay inline (the most used); "＋" opens the
  attachment menu with Poll, Song, and Paste image (desktop only), and room for later kinds. On
  mouse devices it's a popover (`rounded-[5px] border border-accent`), on touch a bottom sheet
  with labelled rows (icon, name, one-line hint). Last used kind could be promoted inline later.
- **Once something is attached the tools give way to it**: the toolbar hides kinds that can't be
  combined instead of greying them out (images keep "add more" while under the limit). Removing the
  attachment brings the tools back. Replaces the `voiceOnly` tooltip logic.
- **One attachment preview shape**: a shared `AttachmentFrame` (border `line`, ✕ top-right,
  `rounded-[5px]`) around images, the GIF, the poll editor, the voice recording and the song
  card, so every kind looks and removes the same way.
- **Profile picker moves to the avatar left of the field**, so the draft reads like the post it
  becomes and the toolbar loses an item.
- **Character count** as a small ring near Post (shown from 80% of the limit), not text.
- **Song picker**: a panel in the same place as the GIF picker (search field, result rows with
  cover, title, artist, duration, preview button), opened from "＋ → Song", or by pasting a Deezer
  link. After choosing: "Add lyrics" on the song card opens the **lyrics picker**: the lyrics as
  tappable lines (max 4, contiguous), live preview of the lyric card, "type them yourself" when
  LRCLIB has nothing.
- Docked reply composer (`ReplyDock`) gets the same tools in its compact row: "＋" only, with
  images/GIF/voice inside the menu on narrow widths.

### Chat input (web)

`[＋] [ message field ……………… ] [GIF] [🎙 / ➤]`: "＋" left of the field opens images, song (and
later more); GIF stays inline; mic turns into send when there's text (already the pattern). The
song picker opens above the input like the GIF picker.

### Mobile app (Expo)

Same model: composer toolbar `camera, images, mic, ＋` with Poll and Song in a bottom sheet
(`@gorhom/bottom-sheet` if already there, else a modal), song and lyrics pickers as full screen
routes (`/compose/song`, `/compose/lyrics`), the chat input gets "＋". Rendering of song and lyric
cards in `PostCard.tsx` and `ChatView.tsx` ships first so older posts look right before anyone
can post songs from the app.

The redesign ships **before** songs (PR 2), so the "＋" menu exists and songs are just a new row.

## 7. Phases (PRs)

1. **Server foundation**: `song` columns + `songs` table + migration, `music.ts` service (Deezer
   client, caching, quota handling), `lyrics.ts` (LRCLIB), `/music/*` endpoints, `song` on
   create/read of posts and messages, validation, text fallback, push body, instance config, env,
   docs (`api.txt`, README, botDocs), seed data. CSP.
2. **Web composer and chat input redesign** (no songs yet): "＋" menu / sheet, attachment frame,
   avatar picker beside the field, hide-don't-grey, character ring. Pure UI, worth reviewing on its
   own on a phone.
3. **Web songs**: `SongCard`, lyric card, song picker, lyrics picker, "＋ → Song" in composer and
   chat, Deezer-link paste, preview playback in the shared player + `NowPlaying`.
4. **Mobile display**: song and lyric cards, preview playback (send `X-Client-Features: songs`).
5. **Mobile composer redesign + pickers**: "＋" sheet, song and lyrics pickers, chat "＋".
6. **Polish** (implemented): social card / share-as-PNG song and lyric cards, Deezer links as song
   cards in link previews (`link_song`), "Open in…" links via `song.link` on song cards (synced-lyric
   start time left out).

## 8. Decisions (2026-12-01)

1. **Combinations:** a song is exclusive with images, GIF, poll and voice; it goes with text only.
2. **Lyrics:** max 4 lines / 300 characters; authors may type their own lines.
3. **Covers:** ~~copied into our storage~~ hotlinked from Deezer's CDN (decision of 2026-12-01
   reversed the first one, section 10 "Update").
4. **Bots:** may attach songs and send their own lyric lines (source `author`); the lyrics lookup
   endpoint stays closed to them.
5. **Profile song:** a pinned song on profiles (section 9). "Now listening" (Last.fm /
   ListenBrainz) was considered and dropped for now.
6. **Redesign:** the profile picker moves to the avatar beside the field; incompatible tools are
   hidden, not greyed out.

## 9. Profile song

Any Deezer track, with an optional lyrics excerpt, chosen in profile settings with the same song
and lyrics pickers as the composer, shown on the profile under the bio. Stored as
`users.profile_song` (jsonb `Song`, nullable, built by the server from the track id like a post's
song; the column ships in PR 1 with the other schema changes). Shown as a compact song card with
the preview button; the profile hover card (`ProfileCard`) shows a one-line "🎵 Title — Artist".

- API: the profile edit endpoint(s) (`/api/v1/me`, and identities' edit endpoint) accept
  `profile_song: { id, lyrics? } | null`; profile responses gain `profile_song`. Bots may set
  their own.
- Phase 7: **profile song on web and mobile**: settings picker, profile and hover card display.

## 10. Findings in PR 1 (2026-12-01)

What the live APIs and Deezer's terms showed while building the server, and what changed.

- **Deezer API shapes**: search and `/track/:id` return the same fields we need (`id`, `title`,
  `artist.name`, `album.title`, `duration` in seconds, `explicit_lyrics`, `isrc`, `preview`,
  `md5_image`). Search pages with `index` (and says `next`); 100 results per call at most (we
  allow 50). Errors come as HTTP 200 with `{ error: { code } }`: 4 is the quota (answered 503
  and a 5 second stop of all calls), 800 "no data" an id that doesn't exist (404). Covers are
  `https://cdn-images.dzcdn.net/images/cover/<md5_image>/<size>.jpg` and are stable (not
  signed); we copy the 500x500 one.
- **Previews**: always on `cdnt-preview.dzcdn.net`, signed with `hdnea=exp=<unix>`, valid for
  about 15 minutes (900 s measured). The server only redirects to that host, so the CSP lists
  just it. A track without a preview has an empty `preview`.
- **Deezer's terms** ([termsofuse](https://developers.deezer.com/termsofuse),
  [guidelines](https://developers.deezer.com/guidelines)) are stricter than the plan assumed:
  access is for approved developers, non-commercial use only, and **"no local copy of any
  Content"** / no database of Content, no on-demand streaming. The plan's cache table, cover
  copies and snapshots in posts are local copies in that reading, and the keyless simple API
  isn't what the terms describe (they speak of approved developers with credentials). Decision
  kept as made (section 8, covers copied, snapshots stored), but it is a **risk the instance
  owner takes**: mitigations are that the `songs` cache is forgotten after 30 days without use,
  only metadata and a small cover are kept, previews are never stored, and the README says to
  read the terms. If Deezer objects, the fallback is the one in section 2: hotlink covers from
  `cdn-images.dzcdn.net` (CSP `img-src`), and keep only `{ id }` plus what the card needs.
- **Search covers**: the picker needs thumbnails for every result, so a search copies the covers
  of its results (a few at a time, waiting at most 4 s; the rest follow in the background). The
  `songs` rows written by a search are what keeps those covers tracked: a cover is deleted
  only after its `songs` row was swept (30 days) and no post, message or profile uses it.
- **Lookup by link** is `GET /music/tracks/resolve?url=` instead of `?url=` on `/tracks/:id`,
  which has no id to put in the path.
- **LRCLIB**: `/api/get` needs the duration within about 2 s of its record and 404s otherwise,
  so the lookup falls back to `/api/search` (`track_name` + `artist_name` with the title
  stripped of its bracketed and " - …" version suffixes, then `q=`) and picks the entry closest
  in length. Entries carry `plainLyrics`, `syncedLyrics` (LRC) and `instrumental`.
- **Preview endpoint is public** (no token): an `<audio src>` can't send one, and the instance
  gate (`MEMBERS_ONLY`) still applies. Rate limited per profile or address.
- **`songs` feature in `X-Client-Features`**: the web UI's cookie sessions get it for free like
  `voice-notes` since PR 3 (the web shows song cards), and its own API calls send it too.

### Update (2026-12-01): hotlinked covers, no song database

The instance owner decided to stop keeping Deezer content on our side as far as the feature
allows, which replaces the "risk the instance owner takes" above:

- **Covers are hotlinked, never copied.** `Song.cover` is Deezer's own URL,
  `https://cdn-images.dzcdn.net/images/cover/<md5_image>/500x500-000000-80-0-0.jpg` (built by the
  server from the md5 Deezer gives, and only ever on that host). Viewers' IP addresses reach
  Deezer, like KLIPY's GIFs. The size is a path segment: the web asks for 250x250 for its 56px
  cards and 500x500 for the media session artwork (`coverSrc` in `src/lib/songs.ts`, which also
  refuses any other URL), other clients may do the same or use the 500x500 one as it is. Live
  search and track responses only ever return `cdn-images.dzcdn.net` for images, so the CSP
  `img-src` allows exactly that host. The copy-on-search (with its 4 s wait), `ensureCover` and the
  `previewImages.ts` changes made for it are gone.
- **No song table.** `songs` is no longer read or written (it stays, marked unused in
  `schema.ts`, until a later release drops it, because the previous release still uses it during a
  blue-green deploy; the drop also deletes the leftover rows). Tracks are cached in memory only
  (2000 tracks for 1 h, 300 search pages for 10 min, unknown ids for 10 min), the preview URL until a
  minute before its `exp`. A restart only costs a few requests to Deezer.
- **Lyrics** are LRCLIB's, not Deezer's, so they keep a persistent cache: a small `song_lyrics`
  table (`deezer_id`, `plain`, `synced`, `checked_at`; migration 0056) rather than memory, so a
  restart or deploy between opening the lyrics picker and posting doesn't turn an excerpt's source
  from `lrclib` into `author`, and LRCLIB isn't asked again for every picker open.
- **What a post keeps** is the minimum snapshot to render the card without calling Deezer on every
  view: track id, title, artist, album, duration, explicit, cover URL, Deezer link, isrc and the
  lyrics excerpt. The server builds it from Deezer when the post is created (never from client
  data). Previews are unchanged: a fresh signed URL is found and 302'd to, never stored.
- **Songs from before** (staging) hold `/previews/<hash>.webp` covers. They keep rendering (the web
  accepts that path next to Deezer's URLs) and need no data migration. The files are no longer
  swept (nothing tracks them any more); link previews' own sweep never touches them, since their
  names derive from `deezer-cover:<id>`, not from a link's image URL.
