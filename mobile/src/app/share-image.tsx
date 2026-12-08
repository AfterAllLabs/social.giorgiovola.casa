import * as Clipboard from 'expo-clipboard';
import { Directory, File, Paths } from 'expo-file-system';
import { Image } from 'expo-image';
import { Asset, requestPermissionsAsync } from 'expo-media-library';
import { router, useLocalSearchParams } from 'expo-router';
import { Stack } from 'expo-router/stack';
import * as Sharing from 'expo-sharing';
import { Check, Copy, Download, Share2, X } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Alert, Linking, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, ErrorBanner, IconButton, Loading, Txt } from '@/components/ui';
import { auth } from '@/lib/api';
import { colors } from '@/lib/theme';

/** Preview, share, copy or save the branded PNG card for a post (`GET /posts/:id/image`). */
export default function ShareImageScreen() {
	const { post, username } = useLocalSearchParams<{ post?: string; username?: string }>();
	const postId = post ? Number(post) : NaN;
	const validId = Number.isInteger(postId) && postId > 0;
	// the name of a file in the cache: only a real username, never a path
	const filename =
		username && /^[A-Za-z0-9_]{1,32}$/.test(username) && validId
			? `sgc-${username}-${postId}.png`
			: 'sgc-post.png';
	const insets = useSafeAreaInsets();
	const { width: winW, height: winH } = useWindowDimensions();

	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [file, setFile] = useState<File | null>(null);
	const [ratio, setRatio] = useState<number | null>(null);
	const [box, setBox] = useState<{ width: number; height: number } | null>(null);
	const [attempt, setAttempt] = useState(0);
	const [canShare, setCanShare] = useState(true);
	const [sharing, setSharing] = useState(false);
	const [copying, setCopying] = useState(false);
	const [copied, setCopied] = useState(false);
	const [saving, setSaving] = useState(false);
	const [saved, setSaved] = useState(false);

	const copiedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
	const savedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

	useEffect(() => {
		let alive = true;
		Sharing.isAvailableAsync()
			.then((ok) => {
				if (alive) setCanShare(ok);
			})
			.catch(() => {
				if (alive) setCanShare(false);
			});
		return () => {
			alive = false;
			clearTimeout(copiedTimer.current);
			clearTimeout(savedTimer.current);
		};
	}, []);

	useEffect(() => {
		void attempt;
		if (!validId || !auth.server) {
			setLoading(false);
			setError('Could not render the post image');
			setFile(null);
			return;
		}

		let cancelled = false;
		const controller = new AbortController();
		const dir = new Directory(
			Paths.cache,
			'share-cards',
			`${Date.now()}-${Math.random().toString(36).slice(2)}`
		);
		setLoading(true);
		setError(null);
		setActionError(null);
		setFile(null);
		setRatio(null);
		setCopied(false);
		setSaved(false);

		(async () => {
			try {
				dir.create({ idempotent: true, intermediates: true });
				const target = new File(dir, filename);
				const headers = auth.token ? { Authorization: `Bearer ${auth.token}` } : undefined;
				const downloaded = await File.downloadFileAsync(
					`${auth.server}/api/v1/posts/${postId}/image`,
					target,
					{ headers, idempotent: true, signal: controller.signal }
				);
				if (cancelled) return;
				setFile(downloaded);
			} catch (e) {
				if (cancelled || (e as Error).name === 'AbortError') return;
				setError(downloadErrorMessage(e));
			} finally {
				if (!cancelled) setLoading(false);
			}
		})();

		return () => {
			cancelled = true;
			controller.abort();
			try {
				dir.delete();
			} catch {
				// best-effort cleanup of the temporary render
			}
		};
	}, [attempt, filename, postId, validId]);

	async function shareFile() {
		if (!file || sharing) return;
		setSharing(true);
		setActionError(null);
		try {
			await Sharing.shareAsync(file.uri, {
				mimeType: 'image/png',
				UTI: 'public.png',
				dialogTitle: 'Share image'
			});
		} catch {
			setActionError('Could not share the image');
		} finally {
			setSharing(false);
		}
	}

	async function copyImage() {
		if (!file || copying) return;
		setCopying(true);
		setActionError(null);
		clearTimeout(copiedTimer.current);
		try {
			const base64 = await file.base64();
			await Clipboard.setImageAsync(base64);
			setCopied(true);
			copiedTimer.current = setTimeout(() => setCopied(false), 2000);
		} catch {
			setActionError('Could not copy the image');
		} finally {
			setCopying(false);
		}
	}

	async function saveImage() {
		if (!file || saving) return;
		setSaving(true);
		setActionError(null);
		clearTimeout(savedTimer.current);
		try {
			// adding to the library only needs write access, not reading the user's photos
			const { granted, canAskAgain } = await requestPermissionsAsync(true, ['photo']);
			if (!granted) {
				Alert.alert(
					'Allow access to your photos',
					canAskAgain
						? 'The image can only be saved with access to your photos.'
						: 'Allow access to your photos in the system settings to save images.',
					canAskAgain
						? [{ text: 'OK' }]
						: [
								{ text: 'Cancel', style: 'cancel' },
								{ text: 'Open Settings', onPress: () => Linking.openSettings() }
						  ]
				);
				return;
			}
			await Asset.create(file.uri);
			setSaved(true);
			savedTimer.current = setTimeout(() => setSaved(false), 2000);
		} catch {
			setActionError("Couldn't save the image");
		} finally {
			setSaving(false);
		}
	}

	const availW = Math.max(1, (box?.width ?? Math.min(winW, 520) - 40) - 22);
	const availH = Math.max(1, (box?.height ?? winH * 0.55) - 22);
	const imageSize = ratio
		? availW / ratio <= availH
			? { width: availW, height: availW / ratio }
			: { width: availH * ratio, height: availH }
		: { width: availW, height: Math.min(availH, availW * 0.75) };

	return (
		<View
			style={{
				flex: 1,
				padding: 20,
				paddingBottom: insets.bottom + 20,
				gap: 12,
				width: '100%',
				maxWidth: 520,
				alignSelf: 'center'
			}}
		>
			<Stack.Screen
				options={{
					title: 'Share as image',
					headerRight: () => (
						<IconButton label="Close" onPress={router.back}>
							<X size={22} color={colors.foreground} />
						</IconButton>
					)
				}}
			/>

			{loading ? (
				<View style={{ flex: 1, justifyContent: 'center' }}>
					<Loading />
				</View>
			) : error ? (
				<View style={{ flex: 1, justifyContent: 'center', gap: 12 }}>
					<ErrorBanner message={error} />
					<Button label="Try again" onPress={() => setAttempt((n) => n + 1)} />
				</View>
			) : file ? (
				<>
					<View
						style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
						onLayout={(e) => setBox(e.nativeEvent.layout)}
					>
						<View
							style={{
								borderRadius: 5,
								borderWidth: 1,
								borderColor: colors.line,
								backgroundColor: 'rgba(0,0,0,0.5)',
								padding: 10
							}}
						>
							<Image
								source={{ uri: file.uri }}
								cachePolicy="none"
								contentFit="contain"
								onLoad={(e) => {
									if (e.source.width > 0 && e.source.height > 0)
										setRatio(e.source.width / e.source.height);
								}}
								style={[{ borderRadius: 5 }, imageSize]}
								accessibilityLabel={
									username ? `Shareable image of @${username}'s post` : 'Shareable image of post'
								}
							/>
						</View>
					</View>

					<ErrorBanner message={actionError} />

					<View style={{ gap: 10 }}>
						{canShare ? (
							<Button variant="primary" size="lg" loading={sharing} onPress={shareFile}>
								<Share2 size={18} color={colors.background} />
								<Txt bold style={{ color: colors.background }}>
									Share…
								</Txt>
							</Button>
						) : null}
						<View style={{ flexDirection: 'row', gap: 10 }}>
							<Button
								variant={canShare ? 'default' : 'primary'}
								size="lg"
								style={{ flex: 1 }}
								loading={copying}
								onPress={copyImage}
							>
								{copied ? (
									<>
										<Check size={18} color={canShare ? colors.accent : colors.background} />
										<Txt
											bold
											style={{
												color: canShare ? colors.foreground : colors.background
											}}
										>
											Copied
										</Txt>
									</>
								) : (
									<>
										<Copy size={18} color={canShare ? colors.foreground : colors.background} />
										<Txt
											bold
											style={{
												color: canShare ? colors.foreground : colors.background
											}}
										>
											Copy image
										</Txt>
									</>
								)}
							</Button>
							<Button
								variant="default"
								size="lg"
								style={{ flex: 1 }}
								loading={saving}
								onPress={saveImage}
							>
								{saved ? (
									<>
										<Check size={18} color={colors.accent} />
										<Txt bold>Saved</Txt>
									</>
								) : (
									<>
										<Download size={18} color={colors.foreground} />
										<Txt bold>Save</Txt>
									</>
								)}
							</Button>
						</View>
					</View>
				</>
			) : null}
		</View>
	);
}

function downloadErrorMessage(error: unknown) {
	const msg = error instanceof Error ? error.message : '';
	const match = /\b(401|404|429|503)\b/.exec(msg);
	switch (match?.[1]) {
		case '404':
			return 'Post not found';
		case '429':
			return 'Too many requests';
		case '503':
			return 'Busy, try again';
		case '401':
			return 'Sign in first';
		default:
			return 'Could not render the post image';
	}
}
