import { useLocalSearchParams } from 'expo-router';
import { ProfileView } from '@/components/ProfileView';
import { useAsParam } from '@/lib/actAs';

export default function UserScreen() {
	const params = useLocalSearchParams<{ username: string }>();
	const username = params.username.replace(/^@/, '').toLowerCase();
	const as = useAsParam();
	return <ProfileView username={username} as={as} />;
}
