import { useLocalSearchParams } from 'expo-router';
import { Stack } from 'expo-router/stack';
import { useEffect, useState } from 'react';
import { PostList } from '@/components/PostList';
import { ViewingAsBar } from '@/components/ViewingAsBar';
import { ActingAsProvider, useAsParam } from '@/lib/actAs';
import { Txt } from '@/components/ui';
import { api } from '@/lib/api';
import { count } from '@/lib/format';
import { withOffline } from '@/lib/offline';

export default function Hashtag() {
	const { tag } = useLocalSearchParams<{ tag: string }>();
	const as = useAsParam();
	const [info, setInfo] = useState<{ tag: string; posts: number } | null>(null);
	useEffect(() => {
		const path = `hashtags/${encodeURIComponent(tag)}`;
		withOffline(path, () => api<{ tag: string; posts: number }>(path))
			.then(({ data }) => setInfo(data))
			.catch(() => {});
	}, [tag]);
	return (
		<ActingAsProvider value={as}>
			<Stack.Screen options={{ title: `#${info?.tag ?? tag}` }} />
			<ViewingAsBar as={as} />
			<PostList
				path={`hashtags/${encodeURIComponent(tag)}/posts`}
				header={
					info ? (
						<Txt muted size={14} style={{ paddingHorizontal: 20, paddingBottom: 10 }}>
							{count(info.posts)} {info.posts === 1 ? 'post' : 'posts'}
						</Txt>
					) : null
				}
				empty="No posts with this hashtag."
				offline
			/>
		</ActingAsProvider>
	);
}
