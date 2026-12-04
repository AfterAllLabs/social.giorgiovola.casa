import { router } from 'expo-router';
import { Hash } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { PostList } from '@/components/PostList';
import { ViewingAsBar } from '@/components/ViewingAsBar';
import { ErrorBanner, Input, Loading, Txt, UserRow } from '@/components/ui';
import { ActingAsProvider, useAsParam, withAs } from '@/lib/actAs';
import { api, errorMessage, withQuery } from '@/lib/api';
import { count } from '@/lib/format';
import { postSearchPath, useSettled } from '@/lib/postSearch';
import { useSession } from '@/lib/session';
import { colors } from '@/lib/theme';
import type { Post, User } from '@/lib/types';
import { usePaged } from '@/lib/usePaged';

type Results = { query: string; users: User[]; hashtags: { tag: string; posts: number }[] };

/** search (people, hashtags and posts) and the trending hashtags: the home tab pager's third page */
export function SearchPage() {
	const { profileKey } = useSession();
	const as = useAsParam();
	const [query, setQuery] = useState('');
	const [results, setResults] = useState<Results | null>(null);
	const [error, setError] = useState<string | null>(null);
	const settled = useSettled(query.trim(), 250);
	// "#…" and "@…" only look for hashtags and people, like the web; anything else in posts too
	const postsPath = /^[#@]/.test(settled) ? null : postSearchPath(settled);
	const posts = usePaged<Post>(postsPath, (p) => p.id, 10, as);

	// an empty query lists the trending hashtags
	const search = useCallback(
		(signal?: AbortSignal) =>
			api<Results>(withQuery('search', { q: settled, limit: 20 }), { signal, as })
				.then((res) => {
					setResults(res);
					setError(null);
				})
				.catch((e) => {
					if ((e as Error).name !== 'AbortError') setError(errorMessage(e));
				}),
		[settled, as]
	);
	useEffect(() => {
		const controller = new AbortController();
		search(controller.signal);
		return () => controller.abort();
	}, [search, profileKey]);

	const trending = !settled;
	const found = !!results && (results.users.length > 0 || results.hashtags.length > 0);
	const header = (
		<View>
			{error ? (
				<View style={{ padding: 20 }}>
					<ErrorBanner message={error} />
				</View>
			) : null}
			{!results && !error ? <Loading /> : null}
			{results?.users.map((user) => (
				<UserRow key={user.username} user={user} />
			))}
			{results?.hashtags.length ? (
				<Txt bold size={14} muted style={{ paddingHorizontal: 20, paddingTop: 15 }}>
					{trending ? 'Trending' : 'Hashtags'}
				</Txt>
			) : null}
			{results?.hashtags.map((hashtag) => (
				<Pressable
					key={hashtag.tag}
					onPress={() => router.push(withAs(`/hashtag/${encodeURIComponent(hashtag.tag)}`, as))}
					style={({ pressed }) => ({
						flexDirection: 'row',
						alignItems: 'center',
						gap: 10,
						paddingVertical: 10,
						paddingHorizontal: 20,
						backgroundColor: pressed ? colors.hover : 'transparent'
					})}
				>
					<Hash size={20} color={colors.accent} />
					<Txt bold style={{ flex: 1 }} numberOfLines={1}>
						{hashtag.tag}
					</Txt>
					<Txt size={14} muted>
						{count(hashtag.posts)} {hashtag.posts === 1 ? 'post' : 'posts'}
					</Txt>
				</Pressable>
			))}
			{posts.items.length ? (
				<Txt bold size={14} muted style={{ paddingHorizontal: 20, paddingTop: 15 }}>
					Posts
				</Txt>
			) : null}
		</View>
	);
	// the empty line only when there is nothing above it either
	const empty =
		!results || found ? '' : trending ? 'No trending hashtags yet.' : 'Nothing found.';
	return (
		<ActingAsProvider value={as}>
			<View style={{ flex: 1 }}>
				<ViewingAsBar as={as} />
				<View style={{ paddingHorizontal: 20, paddingBottom: 10 }}>
					<Input
						value={query}
						onChangeText={setQuery}
						placeholder="Search people, posts and #hashtags"
						autoCorrect={false}
						returnKeyType="search"
						clearButtonMode="while-editing"
					/>
				</View>
				<PostList
					path=""
					list={posts}
					header={header}
					empty={empty}
					onRefresh={() => search()}
					search
				/>
			</View>
		</ActingAsProvider>
	);
}
