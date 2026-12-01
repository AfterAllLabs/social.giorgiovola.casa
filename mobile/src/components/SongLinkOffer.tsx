import * as Haptics from 'expo-haptics';
import { Music, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { errorMessage } from '@/lib/api';
import { resolveSong } from '@/lib/songs';
import { colors } from '@/lib/theme';
import type { SongResult } from '@/lib/types';
import { Button, ErrorBanner, IconButton, Txt } from './ui';

/**
 * Shown when a Deezer track link is pasted into the composer or chat input: offers to attach the
 * song via /music/tracks/resolve instead of leaving the link in the text.
 */
export function SongLinkOffer({
	url,
	onAttach,
	onDismiss
}: {
	url: string;
	onAttach: (song: SongResult) => void;
	onDismiss: () => void;
}) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		setError(null);
	}, [url]);

	async function attach() {
		if (busy) return;
		setBusy(true);
		setError(null);
		try {
			const song = await resolveSong(url);
			Haptics.selectionAsync().catch(() => {});
			onAttach(song);
		} catch (e) {
			setError(errorMessage(e));
		} finally {
			setBusy(false);
		}
	}

	return (
		<View
			style={{
				borderWidth: 1,
				borderColor: colors.accent,
				borderRadius: 5,
				backgroundColor: colors.background,
				padding: 6,
				gap: 6
			}}
		>
			<View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
				<Music size={16} color={colors.accent} style={{ marginLeft: 4 }} />
				<Txt size={14} numberOfLines={1} style={{ flex: 1 }}>
					Attach this Deezer link as a song?
				</Txt>
				<Button size="sm" variant="primary" label="Attach song" loading={busy} onPress={attach} />
				<IconButton label="Keep the link" onPress={onDismiss}>
					<X size={18} color={colors.muted} />
				</IconButton>
			</View>
			<ErrorBanner message={error} />
		</View>
	);
}
