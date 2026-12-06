import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

/** the server scales post and message images down to this anyway (POST_IMAGE_SIZE) */
const MAX_SIDE = 2048;

type Image = { uri: string; mimeType?: string | null };

// only camera photos: GIFs and animated WebPs would lose their animation, PNGs their transparency
const isPhoto = (image: Image) =>
	image.mimeType
		? /^image\/(jpeg|heic|heif)$/.test(image.mimeType)
		: /\.(jpe?g|heic|heif)$/i.test(image.uri.split(/[?#]/)[0]);

const isHeic = (image: Image) =>
	image.mimeType
		? /^image\/hei[cf]$/.test(image.mimeType)
		: /\.hei[cf]$/i.test(image.uri.split(/[?#]/)[0]);

/**
 * A photo as a JPEG no bigger than the server keeps, before it's uploaded. The picker hands over
 * the original (`quality: 1`), which on iOS is a full-size HEIC the server can't read; the
 * original is also several times the bytes that end up stored. `temporary` is set when a new file
 * was written, to delete once uploaded. Anything else, or a photo that can't be decoded, is sent
 * as it is.
 */
export async function shrinkPhoto(image: Image): Promise<{ image: Image; temporary: boolean }> {
	if (!isPhoto(image)) return { image, temporary: false };
	try {
		// decoded no bigger than needed; the loader applies the EXIF orientation
		let ref = await ImageManipulator.manipulate(image.uri, {
			maxWidth: MAX_SIDE,
			maxHeight: MAX_SIDE
		}).renderAsync();
		// in case the decoder only honoured one of the limits
		const k = MAX_SIDE / Math.max(ref.width, ref.height);
		if (k < 1)
			ref = await ImageManipulator.manipulate(ref)
				.resize({ width: Math.round(ref.width * k), height: Math.round(ref.height * k) })
				.renderAsync();
		const out = await ref.saveAsync({ format: SaveFormat.JPEG, compress: 0.9 });
		const shrunk = new File(out.uri);
		// a small JPEG can come out bigger re-encoded: then the original goes
		if (!isHeic(image) && (shrunk.size ?? 0) >= (new File(image.uri).size ?? 0)) {
			shrunk.delete();
			return { image, temporary: false };
		}
		return { image: { uri: out.uri, mimeType: 'image/jpeg' }, temporary: true };
	} catch {
		return { image, temporary: false };
	}
}

/** Deletes a file shrinkPhoto wrote. */
export function deleteShrunk(uri: string) {
	try {
		const file = new File(uri);
		if (file.exists) file.delete();
	} catch {
		// in the cache directory, which the system clears anyway
	}
}
