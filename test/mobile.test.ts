import { describe, expect, it } from 'vitest';
import { runShip, type Project, type ProjectFile } from '../src/core/ship/index.js';
import { checkReadiness, PLAY_TARGET_SDK, readyTitle } from '../src/core/ship/ready.js';
import { detectStack, sideOf } from '../src/core/ship/project.js';
import { flutterApp } from '../src/samples/flutterapp.js';

// Key-shaped test values are assembled at runtime so no literal key sits in the repo.
const rnd = (n: number, seed = 7) => {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let s = seed;
  return Array.from({ length: n }, () => abc[(s = (s * 48271) % 2147483647) % abc.length]).join('');
};
const project = (files: ProjectFile[], extra: Partial<Project> = {}): Project => ({ name: 't', files, gitKnown: false, source: 'folder', ...extra });
const titles = (p: Project) => runShip(p).findings.map((f) => `${f.check}:${f.severity}:${f.title}`);
const PUBSPEC = { path: 'pubspec.yaml', text: 'name: app\ndependencies:\n  flutter:\n    sdk: flutter\n' };
const expoPkg = (deps: Record<string, string> = {}) => ({ path: 'package.json', text: JSON.stringify({ dependencies: { expo: '~54.0.0', 'react-native': '0.81.0', ...deps } }) });

describe('phone apps: what ships inside the app', () => {
  it('knows Flutter, Kotlin and Swift code ships to the phone, but build files and functions do not', () => {
    const files = [PUBSPEC, { path: 'android/app/src/main/AndroidManifest.xml', text: '<manifest/>' }, { path: 'ios/Runner/Info.plist', text: '' }];
    const stack = detectStack(files);
    expect(stack.app && stack.flutter && stack.android && stack.ios).toBe(true);
    expect(stack.names).toContain('Flutter');
    expect(sideOf('lib/main.dart', '', stack)).toBe('client');
    expect(sideOf('android/app/src/main/kotlin/MainActivity.kt', '', stack)).toBe('client');
    expect(sideOf('android/app/build.gradle.kts', '', stack)).not.toBe('client');
    expect(sideOf('functions/index.js', '', stack)).toBe('server');
  });

  it('finds the planted problems in the Flutter example', () => {
    const t = titles(flutterApp());
    for (const re of [
      /^ai-cost:critical:AI API called straight from the app/,
      /^secrets:high:Google API key in your app/,
      /^mobile:critical:\.env is packed into the app/,
      /^mobile:high:Paid features are unlocked on the phone/,
      /^mobile:high:HTTPS certificate checks are turned off/,
      /^mobile:high:Other apps can use this provider/,
      /^mobile:medium:The app allows plain http/,
      /^mobile:medium:iOS app transport security/,
      /^mobile:medium:Saves “access_token” in plain/,
      /^mobile:low:Writes a login token/,
    ])
      expect(t).toEqual(expect.arrayContaining([expect.stringMatching(re)]));
  });

  it('never shows a key or password in an excerpt', () => {
    const r = runShip(flutterApp());
    const text = JSON.stringify(r.findings);
    expect(text).not.toMatch(/AIza[\w-]{30,}/);
    expect(text).not.toMatch(/sk-proj-[\w-]{20,}/);
  });

  it('treats the Firebase config key as public', () => {
    const r = runShip(project([PUBSPEC, { path: 'android/app/google-services.json', text: `{"api_key": [{"current_key": "${['AI', 'za', 'Sy', rnd(33)].join('')}"}]}` }]));
    expect(r.findings.filter((f) => f.check === 'secrets')).toEqual([]);
    expect(r.fine.map((f) => f.title)).toContain('Firebase web API key');
  });
});

describe('Android and iOS settings', () => {
  const manifest = (body: string) => project([PUBSPEC, { path: 'android/app/src/main/AndroidManifest.xml', text: `<manifest>\n<application android:label="Snap" android:allowBackup="true">\n${body}\n</application>\n</manifest>` }]);
  it('flags a debuggable app and exported providers, services and receivers', () => {
    const t = titles(manifest('<activity android:name=".MainActivity" android:exported="true" android:debuggable="true">\n<intent-filter><action android:name="android.intent.action.MAIN"/></intent-filter>\n</activity>\n<provider android:name=".Data"\n  android:exported="true" />\n<receiver android:name=".Boot" android:exported="true"/>'));
    expect(t).toEqual(expect.arrayContaining([expect.stringMatching(/^mobile:high:The app can be debugged/), expect.stringMatching(/^mobile:high:Other apps can use this provider/), expect.stringMatching(/^mobile:medium:Other apps can use this receiver/), expect.stringMatching(/^mobile:low:App data can be copied/)]));
    expect(t.filter((x) => /activity/.test(x))).toEqual([]);
  });
  it('leaves protected and library components alone', () => {
    const t = titles(manifest('<provider android:name=".Data" android:exported="true" android:permission="com.me.READ"/>\n<service android:name="com.google.firebase.messaging.FirebaseMessagingService" android:exported="true"/>'));
    expect(t.filter((x) => /Other apps/.test(x))).toEqual([]);
  });
  it('flags user certificates trusted outside debug, but not inside debug-overrides', () => {
    const cfg = (xml: string) => titles(project([PUBSPEC, { path: 'android/app/src/main/res/xml/network_security_config.xml', text: xml }]));
    expect(cfg('<network-security-config><base-config><trust-anchors><certificates src="user"/></trust-anchors></base-config></network-security-config>')).toEqual([expect.stringMatching(/trusts certificates the user installed/)]);
    expect(cfg('<network-security-config><debug-overrides><trust-anchors><certificates src="user"/></trust-anchors></debug-overrides></network-security-config>')).toEqual([]);
  });
  it('catches Kotlin code that trusts every certificate', () => {
    const t = titles(project([PUBSPEC, { path: 'android/app/src/main/AndroidManifest.xml', text: '<manifest/>' }, { path: 'android/app/src/main/kotlin/com/me/Net.kt', text: 'val v = HostnameVerifier { _, _ -> true }\n' }]));
    expect(t).toEqual([expect.stringMatching(/^mobile:high:HTTPS certificate checks are turned off/)]);
  });
  it('catches signing passwords in git', () => {
    const t = titles(project([PUBSPEC, { path: 'android/key.properties', text: 'storePassword=hunter22\nkeyPassword=hunter22\nkeyAlias=upload\n', tracked: true }], { gitKnown: true }));
    expect(t).toEqual(expect.arrayContaining([expect.stringMatching(/^mobile:high:Your Android signing passwords are in git/)]));
    expect(JSON.stringify(runShip(project([PUBSPEC, { path: 'android/key.properties', text: 'storePassword=hunter22\n', tracked: true }], { gitKnown: true })).findings)).not.toContain('hunter22');
  });
});

describe('React Native and Expo', () => {
  it('flags tokens in AsyncStorage, .env baked in by react-native-config and an AI key in the app', () => {
    const t = titles(
      project([
        expoPkg({ 'react-native-config': '^1.5.0', openai: '^6.0.0' }),
        { path: '.env', text: `API_URL=https://api.example.com\nOPENAI_API_KEY=${['sk', 'proj', rnd(48)].join('-')}\n` },
        { path: '.gitignore', text: '.env\n' },
        { path: 'src/auth.ts', text: "import AsyncStorage from '@react-native-async-storage/async-storage';\nexport const save = (t: string) => AsyncStorage.setItem('refreshToken', t);\n" },
        { path: 'src/ai.ts', text: "import OpenAI from 'openai';\nconst client = new OpenAI({ apiKey: Config.OPENAI_API_KEY });\n" },
        { path: 'app.json', text: '{"expo": {"ios": {"bundleIdentifier": "com.me.app", "infoPlist": {"NSAppTransportSecurity": {"NSAllowsArbitraryLoads": true}}}}}' },
      ]),
    );
    for (const re of [/^mobile:critical:\.env values are built into the app/, /^mobile:medium:Saves “refreshToken” in plain/, /^ai-cost:critical:AI API called straight from the app/, /^mobile:medium:iOS app transport security/]) expect(t).toEqual(expect.arrayContaining([expect.stringMatching(re)]));
  });
  it('is fine with secure storage and RevenueCat', () => {
    const t = titles(
      project([
        expoPkg({ 'expo-secure-store': '~15.0.0', 'react-native-purchases': '^9.0.0' }),
        { path: 'src/auth.ts', text: "import * as SecureStore from 'expo-secure-store';\nexport const save = (t: string) => SecureStore.setItemAsync('refreshToken', t);\n" },
        { path: 'src/pay.ts', text: "import Purchases from 'react-native-purchases';\nPurchases.configure({ apiKey: KEY });\nconst { customerInfo } = await Purchases.purchasePackage(p);\nsetPremium(true);\n" },
      ]),
    );
    expect(t.filter((x) => x.startsWith('mobile'))).toEqual([]);
  });
});

describe('ready for the app stores?', () => {
  it('lists what Google Play and App Review reject, first', () => {
    const r = checkReadiness(flutterApp());
    expect(r.kind).toBe('mobile');
    expect(readyTitle(r)).toBe('Ready for the app stores?');
    const status = Object.fromEntries(r.items.map((i) => [i.id, i.status]));
    for (const id of ['app-id', 'release-signing', 'target-sdk', 'app-name', 'app-icon', 'account-deletion', 'apple-login', 'ios-permissions', 'privacy-manifest']) expect([id, status[id]]).toEqual([id, 'fail']);
    expect(status.privacy).toBe('pass');
    expect(status.offline).toBe('pass');
    expect(status.title).toBe('skip');
    expect(r.items[0]!.id).toBe('app-id');
    expect(r.items.find((i) => i.id === 'ios-permissions')!.found).toMatch(/NSCameraUsageDescription, NSPhotoLibraryUsageDescription/);
    expect(r.items.find((i) => i.id === 'target-sdk')!.title).toContain(`API ${PLAY_TARGET_SDK}`);
  });

  it('passes a well set-up app', () => {
    const r = checkReadiness(
      project([
        { path: 'pubspec.yaml', text: 'name: snap\ndependencies:\n  flutter:\n    sdk: flutter\n  firebase_auth: ^6.0.0\n  google_sign_in: ^7.0.0\n  sign_in_with_apple: ^7.0.0\n  sentry_flutter: ^9.0.0\n  firebase_analytics: ^12.0.0\n  connectivity_plus: ^7.0.0\ndev_dependencies:\n  flutter_launcher_icons: ^0.14.0\n' },
        { path: 'android/app/build.gradle.kts', text: 'android {\n  defaultConfig {\n    applicationId = "com.yuvraj.snap"\n    targetSdk = 36\n  }\n  buildTypes {\n    release {\n      signingConfig = signingConfigs.getByName("release")\n    }\n  }\n}\n' },
        { path: 'android/app/src/main/AndroidManifest.xml', text: '<manifest><application android:label="Snap Chef"/></manifest>' },
        { path: 'ios/Runner/Info.plist', text: '<key>CFBundleDisplayName</key>\n<string>Snap Chef</string>' },
        { path: 'ios/Runner/PrivacyInfo.xcprivacy', text: '<plist/>' },
        { path: 'ios/Runner.xcodeproj/project.pbxproj', text: 'PRODUCT_BUNDLE_IDENTIFIER = com.yuvraj.snap;' },
        { path: 'lib/settings.dart', text: "await FirebaseAuth.instance.currentUser!.delete();\nlaunchUrl(Uri.parse('https://snap.app/privacy'));\nlaunchUrl(Uri.parse('https://snap.app/terms'));\nlaunchUrl(Uri.parse('mailto:hi@snap.app'));\n" },
      ]),
    );
    expect(r.items.filter((i) => i.status === 'fail').map((i) => i.id)).toEqual([]);
    expect(r.percent).toBe(100);
  });

  it('only counts real dependencies for iOS permission messages', () => {
    const r = checkReadiness(project([{ path: 'pubspec.yaml', text: 'name: a\ndescription: "Find your location with the camera"\ndependencies:\n  flutter:\n    sdk: flutter\n' }, { path: 'ios/Runner/Info.plist', text: '<plist/>' }]));
    expect(r.items.find((i) => i.id === 'ios-permissions')!.status).toBe('skip');
  });
});
