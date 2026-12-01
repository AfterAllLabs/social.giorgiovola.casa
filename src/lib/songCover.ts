/**
 * Where a song's cover is loaded from: Deezer's image CDN (Song.cover, the size is a path segment),
 * or for songs attached before covers were hotlinked our own copy. Nothing else is ever loaded as
 * one. No imports: the web UI (songs.ts) and the server's social cards both use it.
 */

const DEEZER_COVER =
	/^(https:\/\/cdn-images\.dzcdn\.net\/images\/cover\/[0-9a-f]{32}\/)\d{2,4}x\d{2,4}((?:-[0-9a-f]{6}-\d{1,3}-\d{1,2}-\d{1,2})?\.jpg)$/;
const OWN_COVER = /^\/previews\/[0-9a-f]{64}\.webp$/;

/**
 * What to put in an `<img src>` for a song's cover at about `size` pixels (a square), null when
 * there is none or it isn't one of the two kinds above. Covers are used as they are: Deezer's own
 * URL, never prefixed with our origin or fetched through our server.
 */
export function coverSrc(cover: string | null | undefined, size = 250): string | null {
	if (!cover) return null;
	const deezer = DEEZER_COVER.exec(cover);
	if (deezer) return `${deezer[1]}${size}x${size}${deezer[2]}`;
	return OWN_COVER.test(cover) ? cover : null;
}
