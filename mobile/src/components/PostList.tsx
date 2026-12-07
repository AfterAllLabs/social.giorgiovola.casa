import { useScrollToTop } from 'expo-router';
import { useRef } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { useActingAs } from '@/lib/actAs';
import { usePostSync } from '@/lib/posts';
import { useSeenPosts } from '@/lib/useSeenPosts';
import { colors } from '@/lib/theme';
import type { Post } from '@/lib/types';
import { usePaged } from '@/lib/usePaged';
import { PostCard } from './PostCard';
import { ListState, OfflineBanner } from './ui';

export const refreshColors = {
	tintColor: colors.accent,
	colors: [colors.accent],
	progressBackgroundColor: colors.background
};

/** A paginated list of posts from `path`, kept current by the stream. */
export function PostList({
	path,
	header,
	empty = 'Nothing here yet.',
	onRefresh,
	list,
	search = false,
	offline = false,
	saved = false
}: {
	path: string;
	header?: React.ReactElement | null;
	empty?: string;
	/** also called on pull to refresh, for what the header shows */
	onRefresh?: () => void;
	/** the list's state when the screen needs it too (adding new posts) */
	list?: ReturnType<typeof usePaged<Post>>;
	/** under a search field: taps work with the keyboard up, scrolling puts it away */
	search?: boolean;
	/** keep the list for offline reading (usePaged's `offline`; a `list` brings its own) */
	offline?: boolean;
	/** the header shows what was saved offline: the banner shows even if the list doesn't */
	saved?: boolean;
}) {
	const as = useActingAs();
	const own = usePaged<Post>(list ? null : path, (p) => p.id, undefined, as, { offline });
	const { items, setItems, loading, refreshing, error, refresh, loadMore } = list ?? own;
	const showsSaved = (list ?? own).offline || saved;
	usePostSync(setItems);
	const ref = useRef<FlatList<Post>>(null);
	useScrollToTop(ref);
	const seen = useSeenPosts();
	return (
		<View style={{ flex: 1 }}>
			<OfflineBanner shown={showsSaved} />
			<FlatList
				ref={ref}
				data={items}
				keyExtractor={(post) => String(post.id)}
				renderItem={({ item }) => <PostCard post={item} />}
				ListHeaderComponent={header ?? undefined}
				ListEmptyComponent={<ListState loading={loading} error={error} empty={empty} />}
				onViewableItemsChanged={seen.onViewableItemsChanged}
				viewabilityConfig={seen.viewabilityConfig}
				onEndReached={loadMore}
				onEndReachedThreshold={0.6}
				refreshControl={
					<RefreshControl
						refreshing={refreshing}
						onRefresh={() => {
							refresh();
							onRefresh?.();
						}}
						{...refreshColors}
					/>
				}
				keyboardShouldPersistTaps={search ? 'handled' : undefined}
				keyboardDismissMode={search ? 'on-drag' : undefined}
				contentContainerStyle={{ paddingBottom: 90 }}
			/>
		</View>
	);
}
