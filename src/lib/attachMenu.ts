import type ImageIcon from '@lucide/svelte/icons/image';

/** one row of the "＋" attachment menu (AttachMenu.svelte): icon, name and a one-line hint */
export type AttachItem = {
	id: string;
	label: string;
	hint: string;
	icon: typeof ImageIcon;
	onselect: () => void;
	/** runs once the menu's history entry is gone, for things that open an overlay of their own
	 * (the voice recorder): otherwise closing the menu would step back over that one too */
	afterClose?: boolean;
};
