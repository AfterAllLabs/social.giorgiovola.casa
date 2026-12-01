import { type Href, router, useFocusEffect } from 'expo-router';
import {
	Check,
	Download,
	Gift,
	LogOut,
	Plus,
	Settings,
	Shield,
	UserPlus,
	UserRound
} from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useUpdateMenuItem } from '@/components/AppUpdate';
import { confirm, toast } from '@/components/overlays';
import { SongLine } from '@/components/SongCard';
import { UnreadBadges } from '@/components/UnreadBadges';
import { UploadProgress } from '@/components/UploadProgress';
import { Avatar, Txt } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useSession } from '@/lib/session';
import { colors } from '@/lib/theme';
import type { SwitcherAccount, SwitcherProfile } from '@/lib/types';

function MenuRow({
	icon,
	label,
	danger,
	badge,
	pill,
	onPress
}: {
	icon: React.ReactNode;
	label: string;
	danger?: boolean;
	/** a red count on the right (reports waiting) */
	badge?: number | null;
	/** a green outlined pill on the right ("3 left") */
	pill?: string;
	/** null: shown, but nothing to tap */
	onPress: (() => void) | null;
}) {
	return (
		<Pressable
			onPress={onPress ?? undefined}
			disabled={!onPress}
			accessibilityRole="button"
			style={({ pressed }) => ({
				flexDirection: 'row',
				alignItems: 'center',
				gap: 12,
				paddingVertical: 14,
				paddingHorizontal: 20,
				backgroundColor: pressed ? colors.hover : 'transparent'
			})}
		>
			{icon}
			<Txt style={[{ flex: 1 }, danger ? { color: colors.danger } : undefined]}>{label}</Txt>
			{badge ? (
				<View
					style={{
						backgroundColor: colors.danger,
						borderRadius: 10,
						minWidth: 20,
						paddingHorizontal: 6,
						alignItems: 'center'
					}}
				>
					<Txt size={12} bold style={{ color: colors.background }}>
						{badge > 99 ? '99+' : badge}
					</Txt>
				</View>
			) : null}
			{pill ? (
				<View
					style={{
						borderWidth: 1,
						borderColor: colors.accent,
						borderRadius: 10,
						paddingHorizontal: 7
					}}
				>
					<Txt size={12} bold accent>
						{pill}
					</Txt>
				</View>
			) : null}
		</Pressable>
	);
}

/**
 * The profile menu: the profiles to switch between, settings, moderation and logging out. Opened
 * as a sheet from the avatar in the tab bar (`sheet`), where going somewhere closes it first.
 */
export function ProfileMenu({ sheet }: { sheet?: boolean }) {
	const session = useSession();
	const { me, accounts, instance } = session;
	// each signed-in account with its identities, by its index in `accounts`
	const appUpdate = useUpdateMenuItem();
	const [switcher, setSwitcher] = useState<(SwitcherAccount | null)[]>([]);

	const tokens = accounts.map((a) => a.token).join();
	useFocusEffect(
		useCallback(() => {
			let stale = false;
			Promise.all(
				accounts.map((account) =>
					api<{ items: SwitcherAccount[] }>('auth/accounts', { token: account.token })
						.then((res) => res.items[0] ?? null)
						.catch(() => null)
				)
			).then((result) => {
				if (!stale) setSwitcher(result);
			});
			// the reports waiting for staff aren't pushed live: fresh when the menu opens
			if (me && me.role !== 'user') session.reloadMe().catch(() => {});
			return () => {
				stale = true;
			};
		}, [tokens, me?.user.username])
	);

	function go(href: Href) {
		if (sheet && router.canGoBack()) router.back();
		router.push(href);
	}

	async function use(index: number, profile: SwitcherProfile) {
		if (index === session.current && profile.username === me?.user.username) return;
		try {
			// the screen underneath stays, and reloads as the new profile
			await session.actAs(index, profile.username);
			if (sheet && router.canGoBack()) router.back();
		} catch (e) {
			toast(errorMessage(e));
		}
	}

	const profileRow = (index: number, profile: SwitcherProfile, identity: boolean) => {
		const active = index === session.current && profile.username === me?.user.username;
		return (
			<Pressable
				key={`${index}:${profile.username}`}
				onPress={() => use(index, profile)}
				accessibilityLabel={`Use @${profile.username}`}
				style={({ pressed }) => ({
					flexDirection: 'row',
					alignItems: 'center',
					gap: 10,
					paddingVertical: 8,
					paddingLeft: identity ? 40 : 20,
					paddingRight: 20,
					backgroundColor: pressed ? colors.hover : 'transparent'
				})}
			>
				<Avatar user={profile} size={identity ? 32 : 40} />
				<View style={{ flex: 1 }}>
					<Txt bold numberOfLines={1}>
						{profile.name}
					</Txt>
					<Txt size={13} muted numberOfLines={1}>
						@{profile.username}
						{profile.sharedBy ? ` · shared by @${profile.sharedBy}` : ''}
					</Txt>
				</View>
				{!active ? (
					<UnreadBadges
						notifications={profile.unread}
						messages={profile.unreadMessages + profile.unreadReactions}
					/>
				) : null}
				{active ? <Check size={18} color={colors.accent} /> : null}
			</Pressable>
		);
	};

	if (!me) return null;
	const icon = { size: 20, color: colors.foreground };
	return (
		<ScrollView
			contentContainerStyle={{ paddingBottom: 40, paddingTop: sheet ? 10 : 0 }}
			nestedScrollEnabled
		>
			<Pressable
				onPress={() => go(`/user/${me.user.username}`)}
				style={{ flexDirection: 'row', alignItems: 'center', gap: 15, padding: 20 }}
			>
				<Avatar user={me.user} size={64} />
				<View style={{ flex: 1 }}>
					<Txt extrabold size={20} numberOfLines={1}>
						{me.user.name}
					</Txt>
					<Txt dim={0.7}>@{me.user.username}</Txt>
					{me.user.profile_song && instance?.music ? (
						<SongLine song={me.user.profile_song} size={13} />
					) : null}
					{me.role !== 'user' ? (
						<Txt size={13} accent>
							{me.role === 'admin' ? 'Admin' : 'Moderator'}
						</Txt>
					) : null}
				</View>
			</Pressable>

			<MenuRow
				icon={<UserRound {...icon} />}
				label="Profile"
				onPress={() => go(`/user/${me.user.username}`)}
			/>
			<MenuRow icon={<Settings {...icon} />} label="Settings" onPress={() => go('/settings')} />
			{/* the app update, while it downloads out of the way (or waits for a tap) */}
			{appUpdate ? (
				<MenuRow
					icon={
						appUpdate.progress !== null ? (
							<UploadProgress progress={appUpdate.progress} size={20} />
						) : (
							<Download size={20} color={colors.accent} />
						)
					}
					label={appUpdate.label}
					onPress={appUpdate.onPress}
				/>
			) : null}
			{me.role !== 'user' ? (
				<MenuRow
					icon={<Shield {...icon} />}
					label="Moderation"
					badge={me.open_reports}
					onPress={() => go('/admin')}
				/>
			) : null}
			<View style={{ height: 1, backgroundColor: colors.line, marginVertical: 10 }} />
			<Txt bold size={14} muted style={{ paddingHorizontal: 20, paddingVertical: 5 }}>
				Switch profile
			</Txt>
			{switcher.map((account, index) =>
				account ? (
					<View key={account.username}>
						{profileRow(index, account, false)}
						{account.identities.map((identity) => profileRow(index, identity, true))}
					</View>
				) : null
			)}
			<MenuRow
				icon={<Plus {...icon} />}
				label="Add an account"
				onPress={() => go('/login?add=1')}
			/>
			{/* bots have no identities of their own: the account's identities settings, form ready */}
			{me.account && !me.user.bot ? (
				<MenuRow
					icon={<UserPlus {...icon} />}
					label="New identity"
					onPress={() => go('/settings/accounts?new=1')}
				/>
			) : null}
			{/* like the website's switcher: only while there are invites to give, so it's never empty */}
			{me.invites && me.invites.available > 0 ? (
				<MenuRow
					icon={<Gift size={20} color={colors.accent} />}
					label="Invite someone"
					pill={`${me.invites.available} left`}
					onPress={() => go('/settings/invites')}
				/>
			) : null}

			<View style={{ height: 1, backgroundColor: colors.line, marginVertical: 10 }} />
			<MenuRow
				icon={<LogOut size={20} color={colors.danger} />}
				label={`Log out @${me.account?.username ?? me.user.username}`}
				danger
				onPress={async () => {
					if (
						await confirm('Log out?', 'This account is signed out on this device.', 'Log out', true)
					) {
						if (sheet && router.canGoBack()) router.back();
						session.signOut();
					}
				}}
			/>
		</ScrollView>
	);
}
