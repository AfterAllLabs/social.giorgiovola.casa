import { File, FileMode } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

/**
 * Images the server can't decode are re-encoded here before they're uploaded. It reads the
 * file's bytes (like the server, src/lib/server/images.ts `sniffImage`) and accepts PNG, JPEG,
 * GIF, WebP, AVIF, BMP, ICO and SVG. Anything else, such as the HEIC that iOS hands back from the
 * camera and the photo library, becomes a JPEG, since the server answers "Unsupported image
 * type". The declared type isn't trusted: iOS can label a HEIC file image/jpeg.
 */

// big enough for any post image (the server keeps 2048px) without a huge upload
const MAX_SIDE = 4096;

const ascii = (b: Uint8Array, start: number, end: number) =>
	String.fromCharCode(...b.subarray(start, end));

/** The MIME type of an image the server decodes, from its first bytes, or null. */
function sniff(b: Uint8Array): string | null {
	if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 4) === 'PNG') return 'image/png';
	if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
	const head = ascii(b, 0, 6);
	if (head === 'GIF87a' || head === 'GIF89a') return 'image/gif';
	if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP')
		return 'image/webp';
	if (b.length >= 12 && ascii(b, 4, 8) === 'ftyp') {
		const brand = ascii(b, 8, 12);
		if (brand === 'avif' || brand === 'avis') return 'image/avif';
	}
	if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp';
	if (b.length >= 4 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return 'image/x-icon';
	// text: SVG (or an XML prolog before it), possibly after a BOM and whitespace
	const text = ascii(b, 0, b.length).replace(/^\xEF\xBB\xBF/, '');
	if (/^\s*<(\?xml|svg|!--|!doctype)/i.test(text)) return 'image/svg+xml';
	return null;
}

function readHead(uri: string): Uint8Array | null {
	try {
		const handle = new File(uri).open(FileMode.ReadOnly);
		try {
			return handle.readBytesSync(512);
		} finally {
			handle.close();
		}
	} catch {
		// not a file we can open (a content:// URI): let the server judge it
		return null;
	}
}

/**
 * The image as the server can take it: unchanged (with its real MIME type) when it's in a
 * supported format, else a JPEG copy. When it can't be read or converted it's left as it is, so
 * the server's error explains what's wrong.
 */
export async function uploadable<T extends { uri: string; mimeType?: string | null }>(
	image: T
): Promise<T> {
	if (!image.uri.startsWith('file://')) return image;
	const head = readHead(image.uri);
	if (!head || head.length === 0) return image;
	const type = sniff(head);
	if (type) return type === image.mimeType ? image : { ...image, mimeType: type };
	try {
		const ref = await ImageManipulator.manipulate(image.uri, {
			maxWidth: MAX_SIDE,
			maxHeight: MAX_SIDE
		}).renderAsync();
		const out = await ref.saveAsync({ format: SaveFormat.JPEG, compress: 0.9 });
		return { ...image, uri: out.uri, mimeType: 'image/jpeg' };
	} catch {
		return image;
	}
}
