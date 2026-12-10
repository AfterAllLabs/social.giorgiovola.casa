// Signs the app target's Release build for App Store Connect (TestFlight) with the provisioning
// profile whose UUID is in SGC_IOS_PROFILE_UUID and the distribution certificate in the keychain
// whose SHA-1 is in SGC_IOS_SIGN_IDENTITY (default: any "Apple Distribution" one).
// mobile-testflight.yml installs both. Without it, Release keeps Xcode's automatic
// signing, which the unsigned AltStore build (generate-ipa.sh) and local builds use.
// Only the app target: signing settings on the command line would also reach the pods, which
// refuse a provisioning profile.
const { withXcodeProject } = require('expo/config-plugins');

module.exports = (config) =>
	withXcodeProject(config, (cfg) => {
		const uuid = process.env.SGC_IOS_PROFILE_UUID;
		if (!uuid) return cfg;
		if (!/^[0-9A-Fa-f-]{36}$/.test(uuid)) {
			throw new Error('ios-release-signing: SGC_IOS_PROFILE_UUID is not a profile UUID');
		}

		const identity = process.env.SGC_IOS_SIGN_IDENTITY || 'Apple Distribution';
		if (!/^[\w :().-]+$/.test(identity)) {
			throw new Error('ios-release-signing: SGC_IOS_SIGN_IDENTITY has unexpected characters');
		}

		const project = cfg.modResults;
		const targets = project.pbxNativeTargetSection();
		const app = Object.values(targets).find(
			(t) => typeof t === 'object' && t.productType === '"com.apple.product-type.application"'
		);
		if (!app) throw new Error('ios-release-signing: no app target in the Xcode project');

		const configs = project.pbxXCBuildConfigurationSection();
		const list = project.pbxXCConfigurationList()[app.buildConfigurationList];
		let signed = 0;
		for (const { value } of list.buildConfigurations) {
			const buildConfig = configs[value];
			if (buildConfig?.name !== 'Release') continue;
			const settings = buildConfig.buildSettings;
			settings.CODE_SIGN_STYLE = 'Manual';
			settings.CODE_SIGN_IDENTITY = `"${identity}"`;
			// overrides the project level "iPhone Developer" of the expo template
			settings['"CODE_SIGN_IDENTITY[sdk=iphoneos*]"'] = `"${identity}"`;
			settings.PROVISIONING_PROFILE_SPECIFIER = `"${uuid}"`;
			if (config.ios?.appleTeamId) settings.DEVELOPMENT_TEAM = config.ios.appleTeamId;
			signed++;
		}
		if (!signed) throw new Error('ios-release-signing: the app target has no Release build');
		return cfg;
	});
