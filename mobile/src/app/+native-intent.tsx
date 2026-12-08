import type { NativeIntent } from 'expo-router';

/** an invite code as the register screen takes it (normalizeInviteCode tidies it up) */
const INVITE_RE = /^[A-Za-z0-9-]{1,64}$/;

/**
 * The screens an sgc-app:// link may open, without any of their params: any other app or web page
 * can open one of those links, so it mustn't reach a screen that acts on what it is given (a
 * server to sign in to, a file name, an id put into an API path).
 */
const OPEN_ROUTES = [
	/^\/$/,
	/^\/(messages|notifications|search)$/,
	/^\/post\/\d+$/,
	/^\/user\/[A-Za-z0-9_]{1,32}$/,
	/^\/hashtag\/[\p{L}\p{N}_]{1,100}$/u,
	/^\/chat\/[A-Za-z0-9_]{1,32}$/,
	/^\/group\/\d+$/
];

/** Where an sgc-app:// link goes: an allowed screen, or home. */
function fromAppScheme(url: URL) {
	// sgc-app://post/1 has `post` as its host, sgc-app:///post/1 has none
	const route = '/' + [url.host, ...url.pathname.split('/')].filter(Boolean).join('/');
	if (route === '/register') {
		// the instance always comes from an https link (below), never from the link's params
		const invite = url.searchParams.get('invite');
		return invite && INVITE_RE.test(invite)
			? `/register?${new URLSearchParams({ invite })}`
			: '/register';
	}
	return OPEN_ROUTES.some((re) => re.test(route)) ? route : '/';
}

/**
 * Invite links (https://<instance>/register?invite=…) open the app as universal / app links
 * (ios.associatedDomains and android.intentFilters in app.json). The register screen also needs to
 * know which instance the invite is for, so the link's origin becomes its `server` param.
 */
export const redirectSystemPath: NativeIntent['redirectSystemPath'] = ({ path }) => {
	let url: URL;
	try {
		url = new URL(path);
	} catch {
		// not a full URL: an in-app path, routed as it is
		return path;
	}
	if (url.protocol === 'https:') {
		if (url.pathname.replace(/\/+$/, '') !== '/register') return path;
		const params = new URLSearchParams({ server: url.origin });
		const invite = url.searchParams.get('invite');
		if (invite && INVITE_RE.test(invite)) params.set('invite', invite);
		return `/register?${params}`;
	}
	if (url.protocol === 'sgc-app:') return fromAppScheme(url);
	return path;
};
