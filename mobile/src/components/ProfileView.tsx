import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { Stack } from 'expo-router/stack';
import {
	Bot,
	ChevronDown,
	Ellipsis,
	Flag,
	Link as LinkIcon,
	Search,
	Shield,
	X
} from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { pickProfile, showMenu, toast, viewImages } from '@/components/overlays';
import { PostCard } from '@/components/PostCard';
import { PostList } from '@/components/PostList';
import { openLink, RichText } from '@/components/RichText';
import { SongCard } from '@/components/SongCard';
import { ViewingAsBar } from '@/components/ViewingAsBar';
import {
	Avatar,
	Button,
	ErrorBanner,
	IconButton,
	Input,
	Loading,
	Notice,
	TabRow,
	Txt
} from '@/components/ui';
import { ActingAsProvider, withAs } from '@/lib/actAs';
import { api, auth, avatarImage, errorMessage } from '@/lib/api';
import { useBus } from '@/lib/bus';
import { count, shortDate, websiteLabel } from '@/lib/format';
import { actionHref, moderate, untilLabel } from '@/lib/moderation';
import { withOffline } from '@/lib/offline';
import { MIN_POST_QUERY, postSearchPath, useSettled } from '@/lib/postSearch';
import { usePostSync } from '@/lib/posts';
import { useKnownProfiles } from '@/lib/profilesStore';
import { useSession } from '@/lib/session';
import { colors } from '@/lib/theme';
import type { Post, Profile } from '@/lib/types';

type Tab = 'posts' | 'replies' | 'regiorgs';

/**
 * A profile: its header, pinned post and posts. Shown by the /user/[username] route, and as the
 * last page of the home tab's pager for your own (`embedded`: the pager's header has the title).
 */
export function ProfileView({
	username,
	as = null,
	embedded = false
}: {
	username: string;
	as?: string | null;
	embedded?: boolean;
}) {
	const { me, instance, profileKey } = useSession();
	const profiles = useKnownProfiles();
	const [profile, setProfile] = useState<Profile | null>(null);
	const [pinned, setPinned] = useState<Post[]>([]);
	const [error, setError] = useState<string | null>(null);
	// the header is what was saved for offline reading: the server can't be reached
	const [saved, setSaved] = useState(false);
	const [tab, setTab] = useState<Tab>('posts');
	const [busy, setBusy] = useState(false);
	// search within the profile's posts and replies, in place of the tabs from 3 characters
	const [searchOpen, setSearchOpen] = useState(false);
	const [query, setQuery] = useState('');
	const settled = useSettled(query.trim());
	const searchPath = searchOpen ? postSearchPath(settled, username) : null;
	usePostSync(setPinned);

	function closeSearch() {
		setSearchOpen(false);
		setQuery('');
	}

	const load = useCallback(async () => {
		try {
			const { data, saved } = await withOffline(`profile ${as ?? ''} ${username}`, async () => {
				const [user, pin] = await Promise.all([
					api<Profile>(`users/${username}`, { as }),
					api<{ post: Post | null }>(`users/${username}/pinned`, { as })
				]);
				return { user, pin };
			});
			setProfile(data.user);
			setPinned(data.pin.post ? [data.pin.post] : []);
			setSaved(saved !== null);
			setError(null);
		} catch (e) {
			setError(errorMessage(e));
		}
	}, [username, as]);
	useEffect(() => {
		load();
	}, [load, profileKey]);
	useBus('pins_changed', load);
	useBus('moderation_changed', load);
	useBus('profile_changed', load);
	useBus('stream_open', load);

	/** follows or unfollows as `who` (null: the screen's profile); the buttons show the screen's */
	async function setFollow(who: string | null, follow: boolean) {
		if (!profile) return;
		const mine = me?.user.username;
		const shown = who === null || who === (as ?? mine);
		const acting = who === mine ? null : who ?? as;
		setBusy(true);
		try {
			const res = await api<{ followers: number; following: number; followed: boolean }>(
				`users/${username}/follow`,
				{ method: follow ? 'PUT' : 'DELETE', as: acting }
			);
			// the counts are the profile's own; what the viewer follows only changes for the profile shown
			setProfile({
				...profile,
				followers: res.followers,
				...(shown ? { followed: res.followed } : {})
			});
		} catch (e) {
			toast(errorMessage(e));
		} finally {
			setBusy(false);
		}
	}

	const toggleFollow = () => profile && setFollow(null, !profile.followed);

	/** "Follow as…": every profile of the account with whether it follows already */
	async function followAs() {
		if (!profile || !me) return;
		const mine = me.user.username;
		const others = profiles.filter((p) => p.username !== username);
		const states = Promise.all(
			others.map((p) =>
				api<Profile>(`users/${username}`, { as: p.username === mine ? null : p.username })
					.then((u) => [p.username, u.followed] as const)
					.catch(() => [p.username, false] as const)
			)
		);
		const picked = await pickProfile({
			title: 'Follow as…',
			profiles: others,
			current: as ?? mine,
			notes: states.then((list) =>
				Object.fromEntries(list.filter(([, followed]) => followed).map(([n]) => [n, 'Following']))
			)
		});
		if (!picked) return;
		const following = (await states).find(([n]) => n === picked)?.[1] ?? false;
		setFollow(picked, !following);
	}

	async function toggleBlock() {
		if (!profile) return;
		try {
			const res = await api<{ blocked: boolean; blocks_you: boolean }>(`users/${username}/block`, {
				method: profile.blocked ? 'DELETE' : 'PUT'
			});
			setProfile({ ...profile, ...res });
			toast(res.blocked ? 'Blocked' : 'Unblocked');
		} catch (e) {
			toast(errorMessage(e));
		}
	}

	/** staff: lift the ban or mute of the account behind this profile */
	async function lift(action: 'unban' | 'unmute') {
		try {
			toast((await moderate(username, action)).message);
			load();
		} catch (e) {
			toast(errorMessage(e));
		}
	}

	const menu = () => {
		if (!profile) return;
		const moderation = profile.moderation;
		showMenu([
			{
				label: 'Copy link',
				icon: <LinkIcon size={18} color={colors.foreground} />,
				onPress: async () => {
					await Clipboard.setStringAsync(`${auth.server}/@${username}`);
					toast('Link copied');
				}
			},
			!profile.self && {
				label: profile.blocked ? 'Unblock' : 'Block',
				danger: !profile.blocked,
				onPress: toggleBlock
			},
			!profile.self &&
				!!me &&
				me.auth !== 'bot' && {
					label: `Report @${username}`,
					icon: <Flag size={18} color={colors.foreground} />,
					onPress: () => router.push(`/report?username=${username}`)
				},
			moderation && {
				label: 'Open moderation case',
				icon: <Shield size={18} color={colors.foreground} />,
				onPress: () => router.push(`/admin/user/${username}`)
			}
		]);
	};

	if (!profile)
		return (
			<View style={{ flex: 1 }}>
				{embedded ? null : <Stack.Screen options={{ title: `@${username}` }} />}
				<ViewingAsBar as={as} />
				<View style={{ padding: 20 }}>{error ? <ErrorBanner message={error} /> : <Loading />}</View>
			</View>
		);

	const known = profile.followedBy;
	const header = (
		<View>
			<View style={{ padding: 20, gap: 10 }}>
				<View style={{ flexDirection: 'row', alignItems: 'center', gap: 15 }}>
					<Pressable
						accessibilityLabel={`Expand ${profile.name}'s avatar`}
						onPress={() => viewImages([avatarImage(profile, 1024)])}
					>
						<Avatar user={profile} size={64} />
					</Pressable>
					<View style={{ flex: 1 }}>
						<View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
							<Txt extrabold size={20} numberOfLines={1} style={{ flexShrink: 1 }}>
								{profile.name}
							</Txt>
							{profile.bot ? <Bot size={16} color={colors.muted} /> : null}
						</View>
						<Txt dim={0.7}>
							@{profile.username}
							{profile.followsYou ? ' · Follows you' : ''}
						</Txt>
					</View>
					<IconButton label="Profile options" onPress={menu}>
						<Ellipsis size={22} color={colors.foreground} />
					</IconButton>
				</View>
				{profile.bio ? <RichText content={profile.bio} /> : null}
				{profile.website ? (
					<Txt accent onPress={() => openLink(profile.website)} suppressHighlighting>
						{websiteLabel(profile.website)}
					</Txt>
				) : null}
				{profile.profile_song && instance?.music ? (
					<SongCard song={profile.profile_song} href={`/user/${username}`} />
				) : null}
				<Txt size={13} muted>
					Joined {shortDate(profile.created_at)}
				</Txt>
				<View style={{ flexDirection: 'row', gap: 20 }}>
					<Pressable onPress={() => router.push(withAs(`/user/${username}/followers`, as))}>
						<Txt>
							<Txt bold>{count(profile.followers)}</Txt>{' '}
							<Txt muted>{profile.followers === 1 ? 'follower' : 'followers'}</Txt>
						</Txt>
					</Pressable>
					<Pressable onPress={() => router.push(withAs(`/user/${username}/following`, as))}>
						<Txt>
							<Txt bold>{count(profile.following)}</Txt> <Txt muted>following</Txt>
						</Txt>
					</Pressable>
				</View>
				{known.total > 0 && !profile.self ? (
					<Pressable
						onPress={() => router.push(withAs(`/user/${username}/known`, as))}
						style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}
					>
						<View style={{ flexDirection: 'row' }}>
							{known.users.map((user, index) => (
								<View key={user.username} style={{ marginLeft: index ? -8 : 0 }}>
									<Avatar user={user} size={24} />
								</View>
							))}
						</View>
						<Txt size={13} muted style={{ flex: 1 }}>
							Followed by {known.users.map((u) => u.name).join(', ')}
							{known.total > known.users.length
								? ` and ${count(known.total - known.users.length)} more you follow`
								: ''}
						</Txt>
					</Pressable>
				) : null}
				{profile.moderation ? (
					<ModerationPanel username={username} moderation={profile.moderation} onLift={lift} />
				) : null}
				{profile.blocks_you ? <Notice>This profile blocked you.</Notice> : null}
				{me ? (
					<View style={{ flexDirection: 'row', gap: 10 }}>
						{profile.self ? (
							<Button
								size="sm"
								label="Edit profile"
								onPress={() => router.push('/settings/profile')}
							/>
						) : (
							<>
								<Button
									size="sm"
									variant={profile.followed ? 'default' : 'primary'}
									label={profile.followed ? 'Following' : 'Follow'}
									loading={busy}
									onPress={toggleFollow}
									onLongPress={profiles.length > 1 ? followAs : undefined}
								/>
								{profiles.length > 1 ? (
									<Button size="sm" style={{ width: 32, paddingHorizontal: 0 }} onPress={followAs}>
										<ChevronDown size={16} color={colors.foreground} />
									</Button>
								) : null}
								{!profile.blocked && !profile.blocks_you ? (
									<Button
										size="sm"
										label="Message"
										onPress={() => router.push(`/chat/${username}`)}
									/>
								) : null}
								{profile.blocked ? (
									<Button size="sm" variant="danger" label="Unblock" onPress={toggleBlock} />
								) : null}
								{me.auth !== 'bot' ? (
									<Button
										size="sm"
										style={{ width: 32, paddingHorizontal: 0 }}
										onPress={() => router.push(`/report?username=${username}`)}
									>
										<Flag size={16} color={colors.foreground} />
									</Button>
								) : null}
							</>
						)}
					</View>
				) : null}
			</View>
			<View style={{ flexDirection: 'row' }}>
				<View style={{ flex: 1 }}>
					<TabRow
						tabs={[
							{ value: 'posts', label: 'Posts' },
							{ value: 'replies', label: 'Replies' },
							{ value: 'regiorgs', label: 'Regiorgios' }
						]}
						value={searchPath ? null : tab}
						onChange={(value) => {
							closeSearch();
							setTab(value);
						}}
					/>
				</View>
				{me ? (
					<Pressable
						accessibilityRole="button"
						accessibilityLabel={`Search @${username}'s posts and replies`}
						accessibilityState={{ expanded: searchOpen }}
						onPress={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
						style={{
							justifyContent: 'center',
							paddingHorizontal: 15,
							borderBottomWidth: 2,
							borderBottomColor: searchOpen ? colors.accent : 'transparent',
							opacity: searchOpen ? 1 : 0.6
						}}
					>
						<Search size={20} color={colors.foreground} />
					</Pressable>
				) : null}
			</View>
			{searchOpen ? (
				<View style={{ paddingHorizontal: 20, paddingTop: 10, gap: 5 }}>
					<View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
						<Input
							value={query}
							onChangeText={setQuery}
							placeholder={`Search @${username}'s posts and replies`}
							autoFocus
							autoCorrect={false}
							returnKeyType="search"
							maxLength={64}
							style={{ flex: 1 }}
						/>
						<IconButton label="Close search" onPress={closeSearch}>
							<X size={20} color={colors.muted} />
						</IconButton>
					</View>
					{query.trim() && [...query.trim()].length < MIN_POST_QUERY ? (
						<Txt size={13} muted>
							Type at least {MIN_POST_QUERY} characters to search.
						</Txt>
					) : null}
				</View>
			) : null}
			{tab === 'posts' && !searchPath
				? pinned.map((post) => <PostCard key={post.id} post={post} />)
				: null}
		</View>
	);

	return (
		<ActingAsProvider value={as}>
			<View style={{ flex: 1 }}>
				{embedded ? null : <Stack.Screen options={{ title: `@${profile.username}` }} />}
				<ViewingAsBar as={as} />
				<PostList
					path={searchPath ?? `users/${username}/posts?tab=${tab}`}
					header={header}
					onRefresh={load}
					empty={
						searchPath
							? `Nothing found for “${settled}”.`
							: tab === 'posts' && pinned.length
							? ''
							: 'Nothing here yet.'
					}
					search={searchOpen}
					offline={!searchPath}
					saved={saved}
				/>
			</View>
		</ActingAsProvider>
	);
}

/** Staff only: the ban or mute of the account behind a profile, and the actions on it. */
function ModerationPanel({
	username,
	moderation: m,
	onLift
}: {
	username: string;
	moderation: NonNullable<Profile['moderation']>;
	onLift: (action: 'unban' | 'unmute') => void;
}) {
	const states = [
		m.banned && { label: 'Banned', reason: m.ban_reason, until: m.banned_until },
		m.muted && { label: 'Muted', reason: m.mute_reason, until: m.muted_until }
	].filter((s) => !!s);
	return (
		<View
			style={{
				borderWidth: 1,
				borderColor: m.banned || m.muted ? colors.danger : colors.line,
				borderRadius: 6,
				padding: 10,
				gap: 10
			}}
		>
			<View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
				<Shield size={18} color={colors.muted} />
				<Txt bold size={14} style={{ flex: 1 }}>
					Moderation
				</Txt>
				<Txt
					size={14}
					accent
					onPress={() => router.push(`/admin/user/${username}`)}
					suppressHighlighting
				>
					Open case
				</Txt>
			</View>
			{m.identity ? (
				<Txt size={13} muted>
					This profile is an identity: actions apply to the whole account behind it.
				</Txt>
			) : null}
			{states.map((s) => (
				<Txt key={s.label} size={14}>
					<Txt bold size={14} style={{ color: colors.danger }}>
						{s.label}
					</Txt>
					<Txt size={14} muted>
						{' · '}
						{untilLabel(s.until)}
					</Txt>
					{s.reason ? <Txt size={13} dim={0.8}>{`\n“${s.reason}”`}</Txt> : null}
				</Txt>
			))}
			<View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
				{m.banned ? (
					<>
						<Button size="sm" label="Unban" onPress={() => onLift('unban')} />
						<Button
							size="sm"
							label="Change ban"
							onPress={() =>
								router.push(
									actionHref(username, 'ban', { reason: m.ban_reason, until: m.banned_until })
								)
							}
						/>
					</>
				) : (
					<Button
						size="sm"
						variant="danger"
						label="Ban…"
						onPress={() => router.push(actionHref(username, 'ban'))}
					/>
				)}
				{m.muted ? (
					<>
						<Button size="sm" label="Unmute" onPress={() => onLift('unmute')} />
						<Button
							size="sm"
							label="Change mute"
							onPress={() =>
								router.push(
									actionHref(username, 'mute', { reason: m.mute_reason, until: m.muted_until })
								)
							}
						/>
					</>
				) : (
					<Button
						size="sm"
						label="Mute…"
						onPress={() => router.push(actionHref(username, 'mute'))}
					/>
				)}
			</View>
		</View>
	);
}
