import { useSyncExternalStore } from 'react';

/**
 * Home, Messages, Search, Notifications and your profile are the pages of one pager on the home
 * tab (HomePager), in the tab bar's order, so a swipe moves between neighbouring sections: this is
 * which one shows, shared with the tab bar (icons, tab presses) and the /messages, /search and
 * /notifications routes, which only open their page.
 */
export type HomePage = 0 | 1 | 2 | 3 | 4;

export const HOME_PAGES = 5;
export const PAGE_TITLES = ['Home', 'Messages', 'Search', 'Notifications', 'Profile'] as const;

type State = { page: HomePage; animate: boolean; focused: boolean };

let state: State = { page: 0, animate: false, focused: false };
const listeners = new Set<() => void>();

function emit(next: State) {
	state = next;
	listeners.forEach((listener) => listener());
}

export function subscribeHomePage(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** shows a page; `animate` slides over to it, otherwise it's just there (the tab isn't shown) */
export function setHomePage(page: HomePage, animate: boolean) {
	if (page !== state.page) emit({ ...state, page, animate });
}

export function setHomeFocused(focused: boolean) {
	if (focused !== state.focused) emit({ ...state, focused });
}

export function getHomePage() {
	return state;
}

export function useHomePage() {
	return useSyncExternalStore(subscribeHomePage, getHomePage);
}

/** only the page, so a component doesn't re-render when the tab is focused or left */
export function useHomePageNumber() {
	return useSyncExternalStore(subscribeHomePage, () => state.page);
}
