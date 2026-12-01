import * as Haptics from 'expo-haptics';
import { View } from 'react-native';
import { useSession } from '@/lib/session';
import { chooseLyrics, chooseSong } from '@/lib/songPicker';
import { withLyrics } from '@/lib/songs';
import type { Song } from '@/lib/types';
import { SongCard } from './SongCard';
import { Button, Txt } from './ui';

/**
 * The song pinned to a profile, in profile settings: current card, choose/change (song picker),
 * add/edit lyrics, remove. Hidden when the instance's music config is null.
 */
export function ProfileSongField({
	song,
	onChange,
	disabled = false
}: {
	song: (Song & { has_preview?: boolean }) | null;
	onChange: (next: (Song & { has_preview?: boolean }) | null) => void;
	disabled?: boolean;
}) {
	const { instance } = useSession();
	if (!instance?.music) return null;

	async function pick() {
		const picked = await chooseSong();
		if (picked) onChange(picked);
	}

	async function editLyrics() {
		if (!song) return;
		const lines = await chooseLyrics(song);
		if (lines !== undefined) onChange(withLyrics(song, lines));
	}

	return (
		<View style={{ gap: 10 }}>
			<Txt size={13} dim={0.8}>
				Profile song
			</Txt>
			{song ? <SongCard song={song} link={false} hasPreview={song.has_preview ?? true} /> : null}
			<View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
				<Button
					size="sm"
					label={song ? 'Change song' : 'Choose a song'}
					disabled={disabled}
					onPress={pick}
				/>
				{song ? (
					<>
						<Button
							size="sm"
							label={song.lyrics ? 'Edit lyrics' : 'Add lyrics'}
							disabled={disabled}
							onPress={editLyrics}
						/>
						<Button
							size="sm"
							variant="danger"
							label="Remove"
							disabled={disabled}
							onPress={() => {
								Haptics.selectionAsync().catch(() => {});
								onChange(null);
							}}
						/>
					</>
				) : null}
			</View>
		</View>
	);
}
