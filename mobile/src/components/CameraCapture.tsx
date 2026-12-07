import { CameraView, type CameraType, type FlashMode } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { SwitchCamera, X, Zap, ZapOff } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import {
	ActivityIndicator,
	Alert,
	Modal,
	Pressable,
	useWindowDimensions,
	View
} from 'react-native';
import {
	GestureDetector,
	GestureHandlerRootView,
	usePinchGesture,
	useSimultaneousGestures,
	useTapGesture
} from 'react-native-gesture-handler';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
import { colors } from '@/lib/theme';
import type { Picked } from './attachments';
import { Txt } from './ui';

// the app's own camera, used on Android instead of handing off to the phone's camera app: many
// of those give other apps a stripped-down mode (no lenses, a confirm screen after each shot),
// and Android may kill this app while the other one is open, losing the photo

/** what the camera ends with: a photo, null when cancelled, 'unavailable' when it couldn't open */
type Result = Picked | null | 'unavailable';

let pending: ((result: Result) => void) | null = null;
let listener: ((open: boolean) => void) | null = null;

/** Opens the in-app camera, mounted once by `CameraHost`. */
export function openCamera(): Promise<Result> {
	pending?.(null);
	return new Promise((resolve) => {
		pending = resolve;
		listener?.(true);
	});
}

function finish(result: Result) {
	const resolve = pending;
	pending = null;
	listener?.(false);
	resolve?.(result);
}

/** Mounted once in the root layout; shows the camera while `openCamera` waits for it. */
export function CameraHost() {
	const [open, setOpen] = useState(false);
	useEffect(() => {
		listener = setOpen;
		return () => {
			listener = null;
		};
	}, []);
	if (!open) return null;
	return (
		<Modal
			visible
			animationType="slide"
			presentationStyle="fullScreen"
			statusBarTranslucent
			navigationBarTranslucent
			onRequestClose={() => finish(null)}
		>
			<SafeAreaProvider>
				<GestureHandlerRootView style={{ flex: 1 }}>
					<Camera />
				</GestureHandlerRootView>
			</SafeAreaProvider>
		</Modal>
	);
}

const FLASH_ORDER: FlashMode[] = ['off', 'auto', 'on'];
const TOP_BAR = 60;
const BOTTOM_BAR = 110;
/** how much of the zoom range one doubling of the pinch covers */
const PINCH_ZOOM = 0.25;

function Camera() {
	const insets = useSafeAreaInsets();
	const window = useWindowDimensions();
	const camera = useRef<CameraView>(null);
	const [facing, setFacing] = useState<CameraType>('back');
	const [flash, setFlash] = useState<FlashMode>('off');
	const [zoom, setZoom] = useState(0);
	const [ready, setReady] = useState(false);
	const [busy, setBusy] = useState(false);
	const pinchStart = useRef(0);
	const zoomRef = useRef(0);
	zoomRef.current = zoom;

	const flip = () => {
		Haptics.selectionAsync().catch(() => {});
		setFacing((now) => (now === 'back' ? 'front' : 'back'));
		setZoom(0);
	};
	const startPinch = () => {
		pinchStart.current = zoomRef.current;
	};
	const pinchTo = (scale: number) => {
		const next = pinchStart.current + Math.log2(Math.max(scale, 0.01)) * PINCH_ZOOM;
		setZoom(Math.min(1, Math.max(0, next)));
	};

	const pinch = usePinchGesture({
		onActivate: () => {
			'worklet';
			scheduleOnRN(startPinch);
		},
		onUpdate: (e) => {
			'worklet';
			scheduleOnRN(pinchTo, e.scale);
		}
	});
	// a double tap flips the camera, like other camera apps
	const doubleTap = useTapGesture({
		numberOfTaps: 2,
		onActivate: () => {
			'worklet';
			scheduleOnRN(flip);
		}
	});
	const gesture = useSimultaneousGestures(pinch, doubleTap);

	async function shoot() {
		if (!ready || busy || !camera.current) return;
		setBusy(true);
		Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
		try {
			// a full quality photo from a recent camera can pass the server's 10 MB upload limit
			const photo = await camera.current.takePictureAsync({ quality: 0.9 });
			finish({ uri: photo.uri, mimeType: photo.format === 'png' ? 'image/png' : 'image/jpeg' });
		} catch {
			setBusy(false);
			Alert.alert("Couldn't take the photo", 'Try again.');
		}
	}

	// the front camera has no flash: the screen lights up instead
	const flashMode: FlashMode = flash !== 'off' && facing === 'front' ? 'screen' : flash;
	const FlashIcon = flash === 'off' ? ZapOff : Zap;
	// a 4:3 preview, the shape of the photo, so what's on screen is what gets taken; narrower
	// when a short screen leaves no room for it between the top bar and the shutter
	const previewHeight = Math.min(
		(window.width * 4) / 3,
		window.height - insets.top - TOP_BAR - BOTTOM_BAR - insets.bottom
	);
	const previewWidth = (previewHeight * 3) / 4;

	return (
		<View style={{ flex: 1, backgroundColor: '#000' }}>
			<View
				style={{
					height: insets.top + TOP_BAR,
					paddingTop: insets.top,
					paddingHorizontal: 15,
					flexDirection: 'row',
					alignItems: 'center',
					justifyContent: 'space-between'
				}}
			>
				<RoundButton label="Close camera" onPress={() => finish(null)}>
					<X size={26} color={colors.foreground} />
				</RoundButton>
				<RoundButton
					label={`Flash: ${flash}`}
					onPress={() => {
						Haptics.selectionAsync().catch(() => {});
						setFlash((now) => FLASH_ORDER[(FLASH_ORDER.indexOf(now) + 1) % FLASH_ORDER.length]);
					}}
				>
					<FlashIcon size={24} color={flash === 'off' ? colors.foreground : colors.accent} />
					{flash === 'auto' ? (
						<Txt bold size={11} accent style={{ position: 'absolute', right: 6, bottom: 4 }}>
							A
						</Txt>
					) : null}
				</RoundButton>
			</View>
			<GestureDetector gesture={gesture}>
				<View
					style={{
						width: previewWidth,
						height: previewHeight,
						alignSelf: 'center',
						overflow: 'hidden',
						borderRadius: 10
					}}
				>
					<CameraView
						ref={camera}
						style={{ flex: 1 }}
						facing={facing}
						flash={flashMode}
						zoom={zoom}
						ratio="4:3"
						mirror={facing === 'front'}
						onCameraReady={() => setReady(true)}
						onMountError={() => finish('unavailable')}
					/>
					{zoom > 0.005 ? (
						<View
							pointerEvents="none"
							style={{
								position: 'absolute',
								bottom: 10,
								alignSelf: 'center',
								backgroundColor: 'rgba(12,11,11,0.7)',
								borderRadius: 999,
								paddingHorizontal: 10,
								paddingVertical: 3
							}}
						>
							<Txt size={13}>{`${Math.round(zoom * 100)}%`}</Txt>
						</View>
					) : null}
				</View>
			</GestureDetector>
			<View
				style={{
					flex: 1,
					minHeight: BOTTOM_BAR,
					paddingBottom: insets.bottom,
					flexDirection: 'row',
					alignItems: 'center',
					justifyContent: 'space-between',
					paddingHorizontal: 30
				}}
			>
				<View style={{ width: 48 }} />
				<Pressable
					accessibilityRole="button"
					accessibilityLabel="Take photo"
					disabled={!ready || busy}
					onPress={shoot}
					style={{
						width: 76,
						height: 76,
						borderRadius: 38,
						borderWidth: 4,
						borderColor: colors.foreground,
						alignItems: 'center',
						justifyContent: 'center',
						opacity: ready ? 1 : 0.5
					}}
				>
					{({ pressed }) =>
						busy ? (
							<ActivityIndicator color={colors.foreground} />
						) : (
							<View
								style={{
									width: pressed ? 56 : 62,
									height: pressed ? 56 : 62,
									borderRadius: 31,
									backgroundColor: colors.foreground
								}}
							/>
						)
					}
				</Pressable>
				<RoundButton label="Switch camera" onPress={flip}>
					<SwitchCamera size={26} color={colors.foreground} />
				</RoundButton>
			</View>
		</View>
	);
}

function RoundButton({
	label,
	onPress,
	children
}: {
	label: string;
	onPress: () => void;
	children: React.ReactNode;
}) {
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={label}
			hitSlop={8}
			onPress={onPress}
			style={({ pressed }) => ({
				width: 48,
				height: 48,
				borderRadius: 24,
				alignItems: 'center',
				justifyContent: 'center',
				backgroundColor: pressed ? 'rgba(255,255,255,0.15)' : 'rgba(255,255,255,0.06)'
			})}
		>
			{children}
		</Pressable>
	);
}
