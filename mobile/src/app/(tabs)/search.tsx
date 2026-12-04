import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { setHomePage } from '@/lib/homePage';

// search is a page of the home tab (HomePager); this route only exists for the tab bar and for
// links to /search, and opens that page
export default function SearchRoute() {
	useFocusEffect(
		useCallback(() => {
			setHomePage(2, false);
			router.navigate('/');
		}, [])
	);
	return null;
}
