/** the server scales post and message images down to this anyway (POST_IMAGE_SIZE) */
const MAX_SIDE = 2048;

/** Whether shrinkPhoto may make `file` smaller: one over the upload limit can still be picked. */
export const isPhoto = (file: File) => /^image\/(jpeg|heic|heif)$/.test(file.type);

/**
 * A photo as a JPEG no bigger than the server keeps, before it's uploaded. iOS Safari turns a
 * picked HEIC photo into a full-size JPEG, often several times the bytes that end up stored (and
 * past the 10 MB limit for a 48 MP one). Only photos: GIFs and WebPs may be animated, PNGs
 * transparent. Anything that can't be decoded here is sent as it is.
 */
export async function shrinkPhoto(file: File): Promise<File> {
	if (!isPhoto(file)) return file;
	const heic = file.type !== 'image/jpeg';
	let bitmap: ImageBitmap | undefined;
	try {
		// applies the EXIF orientation
		bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
		const k = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
		if (k === 1 && !heic) return file;
		const canvas = document.createElement('canvas');
		canvas.width = Math.round(bitmap.width * k);
		canvas.height = Math.round(bitmap.height * k);
		const ctx = canvas.getContext('2d');
		if (!ctx) return file;
		ctx.imageSmoothingQuality = 'high';
		ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
		const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.9));
		// a HEIC is converted whatever the size: the server can't read it
		if (!blob || (!heic && blob.size >= file.size)) return file;
		const name = (file.name || 'image').replace(/\.[^.]*$/, '') + '.jpg';
		return new File([blob], name, { type: 'image/jpeg' });
	} catch {
		return file;
	} finally {
		bitmap?.close();
	}
}
