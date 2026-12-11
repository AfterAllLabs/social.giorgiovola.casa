// app.json holds the config. This only adds what depends on files or the environment of the build.
const fs = require('fs');
const path = require('path');

module.exports = ({ config }) => {
	// push notifications on Android need the Firebase project's google-services.json (README:
	// push in the mobile app). Without it the app builds the same, with no push
	if (fs.existsSync(path.join(__dirname, 'google-services.json')))
		config.android = { ...config.android, googleServicesFile: './google-services.json' };
	// release builds take their version from the mobile-v* tag (SGC_APP_VERSION, set by the mobile
	// workflows): AltStore and the Android in-app updater compare it with the installed one, and
	// Android refuses an update whose versionCode is lower than that
	const version = /(\d+)\.(\d+)\.(\d+)/.exec(process.env.SGC_APP_VERSION ?? '');
	if (version) {
		const [, major, minor, patch] = version.map(Number);
		config.version = `${major}.${minor}.${patch}`;
		config.android = { ...config.android, versionCode: major * 10000 + minor * 100 + patch };
	}
	// App Store Connect refuses a build number it has already seen for a version, so the TestFlight
	// workflow numbers its builds (SGC_BUILD_NUMBER, from the run number)
	if (process.env.SGC_BUILD_NUMBER)
		config.ios = { ...config.ios, buildNumber: process.env.SGC_BUILD_NUMBER };
	// push on iOS needs the aps-environment entitlement, which only a provisioning profile with Push
	// Notifications can sign: the TestFlight workflow sets SGC_IOS_PUSH when its profile has it. The
	// AltStore build stays without, as AltStore signs with an Apple ID that can't use push
	if (process.env.SGC_IOS_PUSH === '1')
		config.plugins = config.plugins.map((plugin) =>
			Array.isArray(plugin) && plugin[0] === 'expo-notifications'
				? [plugin[0], { ...plugin[1], enableRemoteNotifications: true, mode: 'production' }]
				: plugin
		);
	return config;
};
