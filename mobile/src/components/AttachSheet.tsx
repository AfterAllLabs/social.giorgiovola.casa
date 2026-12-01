import * as Haptics from 'expo-haptics';
import type { LucideIcon } from 'lucide-react-native';
import { useRef } from 'react';
import { Dimensions, Modal, Platform, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '@/lib/theme';
import { Txt } from './ui';

/** one row of the "＋" sheet: icon, name and a one-line hint (the web's AttachItem) */
export type AttachItem = {
	id: string;
	label: string;
	hint: string;
	icon: LucideIcon;
	onSelect: () => void;
};

/**
 * The "＋" button's menu of what can be attached, as a bottom sheet with labelled rows. A chosen
 * row runs once the sheet is gone: it often opens a screen of its own, which a sheet that is
 * still closing would swallow on iOS.
 */
export function AttachSheet({
	visible,
	items,
	onClose,
	title = 'Add'
}: {
	visible: boolean;
	items: AttachItem[];
	onClose: () => void;
	title?: string;
}) {
	const insets = useSafeAreaInsets();
	const queued = useRef<(() => void) | null>(null);
	const run = () => {
		const action = queued.current;
		queued.current = null;
		action?.();
	};
	return (
		<Modal
			visible={visible && items.length > 0}
			transparent
			animationType="fade"
			statusBarTranslucent
			navigationBarTranslucent
			onRequestClose={onClose}
			// iOS tells when the sheet is gone; Android has no such callback and takes it at once
			onDismiss={run}
		>
			<Pressable
				style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' }}
				onPress={onClose}
			>
				<Pressable
					accessibilityViewIsModal
					style={{
						backgroundColor: colors.background,
						borderTopWidth: 1,
						borderColor: colors.accent,
						borderTopLeftRadius: 10,
						borderTopRightRadius: 10,
						padding: 10,
						paddingBottom: insets.bottom + 10
					}}
				>
					<Txt bold style={{ padding: 10 }}>
						{title}
					</Txt>
					<ScrollView style={{ maxHeight: Dimensions.get('window').height * 0.6 }}>
						{items.map((item) => (
							<Pressable
								key={item.id}
								accessibilityRole="menuitem"
								accessibilityLabel={`${item.label}. ${item.hint}`}
								onPress={() => {
									Haptics.selectionAsync().catch(() => {});
									queued.current = item.onSelect;
									onClose();
									if (Platform.OS !== 'ios') setTimeout(run, 0);
								}}
								style={({ pressed }) => ({
									flexDirection: 'row',
									alignItems: 'center',
									gap: 15,
									padding: 10,
									borderRadius: 5,
									backgroundColor: pressed ? colors.hover : 'transparent'
								})}
							>
								<View
									style={{
										width: 40,
										height: 40,
										borderRadius: 5,
										borderWidth: 1,
										borderColor: colors.line,
										alignItems: 'center',
										justifyContent: 'center'
									}}
								>
									<item.icon size={22} color={colors.accent} />
								</View>
								<View style={{ flex: 1 }}>
									<Txt bold>{item.label}</Txt>
									<Txt size={13} muted>
										{item.hint}
									</Txt>
								</View>
							</Pressable>
						))}
					</ScrollView>
				</Pressable>
			</Pressable>
		</Modal>
	);
}
