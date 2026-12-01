import * as Haptics from 'expo-haptics';
import { X } from 'lucide-react-native';
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import { colors } from '@/lib/theme';

/**
 * What is attached to a draft (images, a GIF, a poll, a song) is shown in the same frame and
 * removed the same way, like the web's AttachmentFrame: a ✕ in its top right corner.
 */
export function AttachmentFrame({
	label = 'Remove',
	onRemove,
	style,
	children
}: {
	/** the ✕'s accessible name ("Remove image") */
	label?: string;
	/** without it there is no ✕ */
	onRemove?: () => void;
	style?: StyleProp<ViewStyle>;
	children: React.ReactNode;
}) {
	return (
		<View style={[{ borderWidth: 1, borderColor: colors.line, borderRadius: 5 }, style]}>
			{children}
			{onRemove ? (
				<Pressable
					accessibilityRole="button"
					accessibilityLabel={label}
					hitSlop={8}
					onPress={() => {
						Haptics.selectionAsync().catch(() => {});
						onRemove();
					}}
					style={({ pressed }) => ({
						position: 'absolute',
						top: 2,
						right: 2,
						width: 22,
						height: 22,
						borderRadius: 11,
						alignItems: 'center',
						justifyContent: 'center',
						backgroundColor: pressed ? colors.danger : 'rgba(12,11,11,0.8)'
					})}
				>
					<X size={14} color={colors.foreground} />
				</Pressable>
			) : null}
		</View>
	);
}
