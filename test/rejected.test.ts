import { describe, expect, it } from 'vitest';
import type { Project, ProjectFile } from '../src/core/ship/index.js';
import { detectStore, explainRejection, guidelineSections, rejectHeadline, rejectionPrompt } from '../src/core/ship/rejected.js';
import { readAppFacts } from '../src/core/ship/storecode.js';
import { formatRejectedMarkdown, formatRejectedText } from '../src/node/rejected.js';
import { flutterApp } from '../src/samples/flutterapp.js';
import { rejectionSample } from '../src/samples/rejection.js';

const project = (files: ProjectFile[]): Project => ({ name: 't', files, gitKnown: false, source: 'folder' });
const pubspec = (...deps: string[]) => ({ path: 'pubspec.yaml', text: `name: app\ndependencies:\n  flutter:\n    sdk: flutter\n${deps.map((d) => `  ${d}: ^1.0.0\n`).join('')}` });
const expo = (deps: Record<string, string> = {}, config: object = {}) => [
  { path: 'package.json', text: JSON.stringify({ dependencies: { expo: '~54.0.0', 'react-native': '0.81.0', ...deps } }) },
  { path: 'app.json', text: JSON.stringify({ expo: { name: 'App', ...config } }, null, 2) },
];
const manifest = (body: string) => ({ path: 'android/app/src/main/AndroidManifest.xml', text: `<manifest>\n${body}\n<application android:label="App"/></manifest>` });
const plist = (body: string) => ({ path: 'ios/Runner/Info.plist', text: `<plist><dict>\n${body}\n</dict></plist>` });
const ids = (files: ProjectFile[]) => readAppFacts(project(files)).evidence.map((e) => e.id);
const why = (message: string, files?: ProjectFile[]) => explainRejection({ message, project: files && project(files) });
const reasons = (message: string) => why(message).reasons.map((r) => r.id);

describe('reading the message', () => {
  it('knows which store it came from', () => {
    expect(detectStore('Guideline 2.1 - Performance - App Completeness')).toBe('apple');
    expect(detectStore('Your app is not compliant with Google Play policies. Version code 12.')).toBe('google');
    expect(detectStore('Hello, how are you?')).toBeUndefined();
    expect(detectStore('5.1.1(v)')).toBe('apple');
  });

  it('splits several guidelines and ignores versions, dates and cross-references', () => {
    const s = guidelineSections(
      'Version reviewed: 1.2\nReview Device: iPhone 17, iOS 26.1\n\nGuideline 3.1.2(c) - Business - Payments - Subscriptions\nSee also guideline 3.1.1 for more.\n\nGuideline 2.1(b) - Performance\nThe in-app purchase was not found.',
    );
    expect(s.map((x) => x.ref)).toEqual(['3.1.2(c)', '2.1(b)']);
    expect(s[0]!.text).toContain('Subscriptions');
    expect(s[0]!.text).not.toContain('not found');
    expect(guidelineSections('It was rejected on iOS 5.1.1 and version 2.3')).toEqual([]);
    expect(guidelineSections('4.3')).toEqual([{ ref: '4.3', text: '\n4.3' }]);
  });

  it.each([
    ['Guideline 2.1 - Information Needed\nWe were unable to sign in with the demo account credentials you provided.', 'demo-login'],
    ['Guideline 2.1(a) - Performance - App Completeness\nThe app exhibited one or more bugs. The screen loaded indefinitely after we tapped Continue.', 'crash'],
    ['Guideline 2.1(b) - Performance - App Completeness\nWe have found that your in-app purchase products exhibited one or more bugs. The products could not be loaded.', 'purchases-missing'],
    ['Guideline 2.1 - Performance\nYour app includes placeholder content on the profile screen.', 'placeholder'],
    ['Guideline 2.1 - Information Needed\nWe need additional information to continue the review. Please answer the following questions.', 'info-needed'],
    ['Guideline 2.3.7 - Performance - Accurate Metadata\nThe subtitle includes a price.', 'store-name'],
    ['Guideline 2.3.10 - Performance\nThe app mentions Android.', 'other-platform'],
    ['Guideline 3.1.1 - Business\nThe app unlocks features with mechanisms other than in-app purchase.', 'outside-payment'],
    ['Guideline 3.1.1 - Business\nThere is no mechanism to restore previously purchased items.', 'restore'],
    ['Guideline 3.1.2(c) - Business\nThe binary is missing a link to the Terms of Use (EULA).', 'subscription-info'],
    ['Guideline 4.2 - Design - Minimum Functionality\nNot sufficiently different from a web browsing experience.', 'minimum'],
    ['Guideline 4.2.6 - Design\nCreated from a commercialized template.', 'spam'],
    ['Guideline 4.3(a) - Design - Spam\nThe app shares a similar binary and metadata.', 'spam'],
    ['Guideline 4.8 - Design - Login Services', 'apple-login'],
    ['Guideline 5.1.1(ii)', 'purpose-text'],
    ['Guideline 5.1.1(i)', 'privacy-policy'],
    ['Guideline 5.1.1(v) - Data Collection and Storage\nThere is no option to initiate account deletion.', 'account-deletion'],
    ['Guideline 5.1.1(v) - Data Collection and Storage\nThe app requires users to register before they can browse.', 'forced-login'],
    ['Guideline 5.1.2(i) - Legal - Privacy - Data Use and Sharing\nThe App Privacy information says you track, but the app does not use App Tracking Transparency.', 'tracking'],
    ['Guideline 5.1.2(i)\nThe app shares personal data with a third-party AI service without consent.', 'ai-consent'],
    ['Guideline 1.2 - Safety - User-Generated Content', 'ugc'],
    ['ITMS-91053: Missing API declaration', 'upload-privacy'],
    ['ITMS-90683: Missing purpose string in Info.plist', 'upload-purpose'],
  ])('Apple: %s', (message, id) => {
    expect(reasons(message)).toEqual([id]);
  });

  it.each([
    ['Google Play: Your app was rejected. Issue found: Photo and Video Permissions policy: Permission use is not directly related to your app’s core purpose.', 'android-permission'],
    ['Google Play Console: Issue: Violation of Broken Functionality policy. Your app crashes on launch.', 'crash'],
    ['Google Play: Invalid Data safety form. We found an issue with user data types that must be disclosed: Device Or Other IDs. See your privacy policy.', 'data-safety'],
    ['Google Play Console: we need valid login credentials to review your app.', 'demo-login'],
    ['Google Play: Violation of the Repetitive Content policy.', 'spam'],
    ['Google Play Console: your app requires more testing to access Google Play production. Testers were not engaged.', 'closed-testing'],
    ['Google Play: Issue found: Invalid privacy policy. The link is broken.', 'privacy-policy'],
    ['Google Play Console: You uploaded an APK or Android App Bundle that was signed in debug mode.', 'debug-build'],
    ['Google Play Console: Your app currently targets API level 34 and must target at least API level 36.', 'target-sdk'],
    ['Google Play: Your app uses a payment method other than Google Play’s billing system. Payments policy.', 'outside-payment'],
  ])('Google: %s', (message, id) => {
    const r = why(message);
    expect(r.store).toBe('google');
    expect(r.reasons.map((x) => x.id)).toEqual([id]);
    expect(r.reasons[0]!.url).toMatch(/^https:\/\/support\.google\.com\/googleplay\/android-developer\/answer\/\d+$/);
  });

  it('says so when it doesn’t know, instead of guessing', () => {
    const unknown = why('Guideline 3.2.2 - Business - Other Business Model Issues');
    expect(unknown.reasons).toHaveLength(1);
    expect(unknown.reasons[0]!.meaning).toContain('won’t guess');
    const nothing = why('We have decided not to publish this.');
    expect(nothing.reasons).toEqual([]);
    expect(rejectHeadline(nothing)).toContain('couldn’t tell');
    expect(nothing.reply).toBe('');
  });
});

describe('looking in the code', () => {
  it('explains the example: found, probably and not in your code', () => {
    const r = explainRejection({ message: rejectionSample, project: flutterApp() });
    expect(r.store).toBe('apple');
    const v = Object.fromEntries(r.reasons.map((x) => [x.id, x.verdict]));
    expect(v).toEqual({ restore: 'found', 'account-deletion': 'probably', 'apple-login': 'probably', screenshots: 'store' });
    expect(r.also.map((e) => e.id)).toContain('placeholder');
    // Google-only problems stay out of an App Store answer.
    expect(r.also.every((e) => e.store !== 'google')).toBe(true);
    expect(r.reply).toMatch(/Guideline 2\.3\.3:[\s\S]*Guideline 3\.1\.1:[\s\S]*Guideline 4\.8:/);
    expect(rejectionPrompt(r)).toContain('Restore purchases');
  });

  it('never claims a cause without code, or for a project that isn’t an app', () => {
    expect(why('Guideline 3.1.1\nrestore').reasons[0]!.verdict).toBe('unchecked');
    const web = why('Guideline 3.1.1\nrestore', [{ path: 'package.json', text: '{"dependencies":{"next":"15.0.0"}}' }]);
    expect(web.notAnApp).toBe(true);
    expect(web.reasons[0]!.verdict).toBe('unchecked');
  });

  it('finds restricted Android permissions, but not removed or normal ones', () => {
    const app = [pubspec(), manifest('<uses-permission android:name="android.permission.INTERNET"/>\n<uses-permission android:name="android.permission.READ_SMS"/>\n<uses-permission android:name="android.permission.READ_MEDIA_IMAGES" tools:node="remove"/>')];
    const e = readAppFacts(project(app)).evidence.filter((x) => x.id === 'android-permission');
    expect(e.map((x) => [x.title, x.line])).toEqual([['READ_SMS needs Google’s approval', 3]]);
    expect(why('Google Play: SMS permission policy', app).reasons[0]!.verdict).toBe('found');
    expect(readAppFacts(project(expo({}, { android: { permissions: ['android.permission.QUERY_ALL_PACKAGES'] } }))).evidence.map((x) => x.id)).toContain('android-permission');
  });

  it('checks the restore button, and accepts ready-made paywalls that have one', () => {
    expect(ids([pubspec('purchases_flutter')])).toContain('no-restore');
    expect(ids([pubspec('purchases_flutter'), { path: 'lib/a.dart', text: 'await Purchases.restorePurchases();' }])).not.toContain('no-restore');
    expect(ids([pubspec('purchases_flutter'), { path: 'lib/a.dart', text: 'await RevenueCatUI.presentPaywall();' }])).not.toContain('no-restore');
    expect(ids([pubspec()])).not.toContain('no-restore');
  });

  it('flags outside payment as probable, because it may be for physical goods', () => {
    const e = readAppFacts(project([...expo({ '@stripe/stripe-react-native': '1' }), { path: 'app/pay.tsx', text: "// buy.stripe.com\nimport { useStripe } from '@stripe/stripe-react-native';" }])).evidence.find((x) => x.id === 'outside-payment');
    expect(e).toMatchObject({ strength: 'likely', path: 'app/pay.tsx', line: 2 });
  });

  it('tells vague permission messages from good ones', () => {
    const msg = (t: string) => ids([pubspec(), plist(`<key>NSCameraUsageDescription</key>\n<string>${t}</string>`)]).includes('vague-purpose');
    expect(msg('This app needs access to your camera')).toBe(true);
    expect(msg('Camera')).toBe(true);
    expect(msg('App requires camera access.')).toBe(true);
    expect(msg('Take a photo of your fridge to get recipe ideas.')).toBe(false);
    expect(msg('This app uses the camera to scan receipts and add them to your expenses.')).toBe(false);
  });

  it('asks for tracking permission only when there is an ads or tracking SDK', () => {
    const ios = plist('');
    expect(ids([pubspec('google_mobile_ads'), ios])).toContain('tracking');
    expect(ids([pubspec('firebase_analytics'), ios])).not.toContain('tracking');
    expect(ids([pubspec('google_mobile_ads', 'app_tracking_transparency'), plist('<key>NSUserTrackingUsageDescription</key><string>We show ads that fit your interests.</string>')])).not.toContain('tracking');
  });

  it('finds missing report and block where people post', () => {
    const post = { path: 'lib/feed.dart', text: "final posts = await supabase.from('posts').select();" };
    expect(ids([pubspec(), post])).toContain('ugc');
    expect(ids([pubspec(), post, { path: 'lib/m.dart', text: 'void reportPost() {}\nvoid blockUser() {}' }])).not.toContain('ugc');
  });

  it('finds local servers, placeholders and thin website wrappers', () => {
    const app = [pubspec('webview_flutter'), { path: 'lib/main.dart', text: "const api = 'http://10.0.2.2:3000';\nText('Coming soon');\nreturn WebViewWidget(controller: c);" }];
    expect(ids(app)).toEqual(expect.arrayContaining(['local-server', 'placeholder', 'webview']));
    const real = Array.from({ length: 12 }, (_, i) => ({ path: `lib/s${i}.dart`, text: 'class A {}' }));
    expect(ids([...app, ...real])).not.toContain('webview');
    // A text field's hint is not placeholder content, and comments don't count.
    expect(ids([...expo(), { path: 'app/a.tsx', text: '// coming soon\n<TextInput placeholder="Your name" />' }])).not.toContain('placeholder');
  });

  it('blames only the permission the message is about', () => {
    const app = [pubspec(), manifest('<uses-permission android:name="android.permission.READ_MEDIA_IMAGES"/>\n<uses-permission android:name="android.permission.QUERY_ALL_PACKAGES"/>')];
    const photo = why('Google Play: Photo and Video Permissions policy', app);
    expect(photo.reasons[0]!.evidence.map((e) => e.title)).toEqual(['READ_MEDIA_IMAGES needs Google’s approval']);
    expect(photo.also.map((e) => e.title)).toContain('QUERY_ALL_PACKAGES needs Google’s approval');
    expect(why('Google Play: SMS permission policy', app).reasons[0]!.verdict).toBe('store');
  });

  it('is less sure when only part of a big repo was read', () => {
    const p = project([pubspec('purchases_flutter')]);
    const at = (x: Project) => explainRejection({ message: 'Guideline 3.1.1\nrestore', project: x }).reasons[0]!.verdict;
    expect(at(p)).toBe('found');
    expect(at({ ...p, partial: { read: 600, total: 2400 } })).toBe('probably');
  });

  it('spots Android mentions people can see, not log lines', () => {
    const app = (text: string) => ids([pubspec(), plist(''), { path: 'lib/a.dart', text }]).includes('other-platform');
    expect(app("Text('Rate us on Google Play')")).toBe(true);
    expect(app("_logger.warning('Could not get Android device name', e);")).toBe(false);
  });

  it('asks for AI consent on Apple only', () => {
    const ai = [pubspec('google_generative_ai'), { path: 'lib/ai.dart', text: "import 'package:google_generative_ai/google_generative_ai.dart';" }];
    expect(why('Guideline 5.1.2(i)\nthird-party AI', ai).reasons[0]!.verdict).toBe('probably');
    expect(ids([...ai, { path: 'lib/c.dart', text: 'final aiConsent = prefs.getBool("ai_consent");' }])).not.toContain('ai-consent');
  });
});

describe('what people read', () => {
  it('works without a message, and stays quiet about certainty', () => {
    const r = explainRejection({ project: flutterApp() });
    expect(r.reasons).toEqual([]);
    expect(rejectHeadline(r)).toMatch(/could get this app rejected/);
    expect(formatRejectedText(r, { color: false })).toContain('--message message.txt');
  });

  it('prints text and markdown with the policy link, file and label', () => {
    const r = explainRejection({ message: rejectionSample, project: flutterApp() });
    const text = formatRejectedText(r, { color: false });
    expect(text).toContain('[Found in your code]');
    expect(text).toContain('[Not in your code]');
    expect(text).toContain('Only the reviewer knows for sure');
    expect(formatRejectedMarkdown(r)).toContain('](https://developer.apple.com/app-store/review/guidelines/#business)');
  });
});
