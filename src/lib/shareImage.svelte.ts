// the "share as image" preview and download/share dialog is a single overlay in the root layout
type Target = {
	id: number;
	username: string;
	/** shows the outcome ("Image copied!") where the share started */
	notify?: (message: string) => void;
};

export const shareImage = $state<{ target: Target | null }>({ target: null });

export const openShareImage = (target: Target) => {
	shareImage.target = target;
};

export const closeShareImage = () => {
	shareImage.target = null;
};
