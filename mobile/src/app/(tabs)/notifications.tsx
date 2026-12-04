import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { setHomePage } from '@/lib/homePage';

// notifications is a page of the home tab (HomePager); this route only exists for the tab bar and for
// links to /notifications, and opens that page
export default function NotificationsRoute() {
	useFocusEffect(
		useCallback(() => {
			setHomePage(3, false);
			router.navigate('/');
		}, [])
	);
	return null;
}
