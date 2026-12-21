/**
 * What App Review and Google Play object to that can be seen in the code. Used by "Why was my app
 * rejected?". Each piece of evidence says how sure it is: "sure" when the code plainly does it,
 * "likely" when it depends on something we can't see (what is being sold, what a screen says).
 */
import { checkReadiness } from './ready.js';
import { detectStack, isAppFile, isDocs, isTest, type Stack } from './project.js';
import type { Project, ProjectFile } from './types.js';

export type Store = 'apple' | 'google';

export interface Evidence {
  id: string;
  strength: 'sure' | 'likely';
  /** Only matters to one of the stores. Undefined means both. */
  store?: Store;
  title: string;
  what: string;
  fix: string;
  prompt: string;
  path?: string;
  line?: number;
  excerpt?: string;
}

export interface AppFacts {
  isApp: boolean;
  stack: Stack;
  evidence: Evidence[];
}

const SOURCE = /\.(dart|kt|java|swift|m|mm|[jt]sx?)$/;
const IAP = /^(in_app_purchase|purchases_flutter|flutter_inapp_purchase|react-native-iap|expo-iap|react-native-purchases|expo-in-app-purchases|adapty_flutter|react-native-adapty|qonversion_flutter|superwallkit_flutter)$/;
const TRACKERS: [RegExp, string][] = [
  [/^(google_mobile_ads|react-native-google-mobile-ads)$/, 'Google AdMob'],
  [/^(facebook_app_events|flutter_facebook_app_events|react-native-fbsdk(-next)?)$/, 'the Facebook SDK'],
  [/^(appsflyer_sdk|react-native-appsflyer)$/, 'AppsFlyer'],
  [/^(adjust_sdk|react-native-adjust)$/, 'Adjust'],
  [/^(flutter_branch_sdk|react-native-branch)$/, 'Branch'],
  [/^(applovin_max|react-native-applovin-max)$/, 'AppLovin'],
  [/^(unity_ads_plugin|unity_levelplay_mediation)$/, 'Unity Ads'],
];
const COLLECTORS: [RegExp, string][] = [
  [/^(firebase_analytics|@react-native-firebase\/analytics)$/, 'Firebase Analytics'],
  [/^(firebase_crashlytics|@react-native-firebase\/crashlytics)$/, 'Crashlytics'],
  [/^(sentry_flutter|@sentry\/react-native)$/, 'Sentry'],
  [/^(posthog_flutter|posthog-react-native)$/, 'PostHog'],
  [/^(mixpanel_flutter|mixpanel-react-native)$/, 'Mixpanel'],
  [/^(amplitude_flutter|@amplitude\/analytics-react-native)$/, 'Amplitude'],
  [/^(onesignal_flutter|react-native-onesignal)$/, 'OneSignal'],
  ...TRACKERS,
];

/** Permissions Google Play only allows for certain apps, or only after a declaration in Play Console. */
const RESTRICTED: [RegExp, string, string][] = [
  [/^(READ_SMS|SEND_SMS|RECEIVE_SMS|WRITE_SMS|RECEIVE_MMS|RECEIVE_WAP_PUSH)$/, 'only the phone’s default SMS or Assistant app may use it, with few exceptions', 'Remove it. To read a login code, use the SMS Retriever or SMS User Consent API, which needs no permission.'],
  [/^(READ_CALL_LOG|WRITE_CALL_LOG|PROCESS_OUTGOING_CALLS)$/, 'only the phone’s default Phone or Assistant app may use it, with few exceptions', 'Remove it unless your app is a phone dialer.'],
  [/^ACCESS_BACKGROUND_LOCATION$/, 'you must declare it in Play Console and show that a main feature needs it', 'Use “while in use” location if you can, and remove this one. If a main feature needs it, fill in the declaration with a short video.'],
  [/^MANAGE_EXTERNAL_STORAGE$/, 'it’s for file managers, backup apps and similar, and needs a declaration', 'Use the system file picker (Storage Access Framework), which needs no permission.'],
  [/^(READ_MEDIA_IMAGES|READ_MEDIA_VIDEO)$/, 'you must declare why the Android photo picker isn’t enough', 'Use the Android photo picker, which needs no permission, and remove this one.'],
  [/^QUERY_ALL_PACKAGES$/, 'it’s for launchers, antivirus and similar, and needs a declaration', 'Remove it and list the few apps you need in a <queries> block.'],
  [/^REQUEST_INSTALL_PACKAGES$/, 'it’s only for apps whose main job involves installing other apps', 'Remove it. Update your app through Google Play instead.'],
  [/^BIND_ACCESSIBILITY_SERVICE$/, 'the accessibility service needs a declaration, a clear message in the app and the user’s consent', 'Use a narrower Android API if one exists. Otherwise fill in the declaration and explain it in the app first.'],
];

const COMMENT = /^\s*(\/\/|\/\*|\*|#|<!--)/;
const lineAt = (text: string, index: number) => text.slice(0, index).split('\n').length;

export function readAppFacts(project: Project): AppFacts {
  const stack = detectStack(project.files);
  if (!stack.app) return { isApp: false, stack, evidence: [] };
  const out: Evidence[] = [];
  const all = project.files.filter((f) => !/(^|\/)(node_modules|Pods|build|dist)\//.test(f.path));
  const code = all.filter((f) => SOURCE.test(f.path) && isAppFile(f.path, stack) && !isTest(f.path) && !isDocs(f.path));
  const ios = stack.ios || stack.mobile;
  const android = stack.android || stack.mobile;

  /** First line of app code that matches, skipping comments. */
  const hit = (re: RegExp, list: ProjectFile[] = code): { f: ProjectFile; line: number; text: string } | undefined => {
    for (const f of list) {
      const lines = f.text.split('\n');
      const i = lines.findIndex((l) => l.length < 1000 && !COMMENT.test(l) && re.test(l));
      if (i >= 0) return { f, line: i + 1, text: lines[i]!.trim().slice(0, 160) };
    }
    return undefined;
  };
  const from = (h: { f: ProjectFile; line: number; text: string }) => ({ path: h.f.path, line: h.line, excerpt: h.text });

  const deps = new Map<string, string>();
  for (const f of all) {
    if (/(^|\/)pubspec\.yaml$/.test(f.path)) for (const m of f.text.matchAll(/^ {2}([a-z0-9_]+)\s*:/gm)) deps.set(m[1]!, f.path);
    if (/(^|\/)package\.json$/.test(f.path)) {
      try {
        const pkg = JSON.parse(f.text) as { dependencies?: Record<string, string> };
        for (const d of Object.keys(pkg.dependencies ?? {})) deps.set(d, f.path);
      } catch {
        /* not JSON we understand */
      }
    }
  }
  const dep = (re: RegExp) => [...deps.keys()].find((d) => re.test(d));
  const named = (list: [RegExp, string][]) => [...new Set(list.filter(([re]) => dep(re)).map(([, n]) => n))];

  // ------------------------------------------------------------------ what "Ready for the app stores?" already checks
  const STORE_OF: Record<string, Store | undefined> = { 'apple-login': 'apple', 'ios-permissions': 'apple', 'privacy-manifest': 'apple', 'target-sdk': 'google', 'release-signing': 'google' };
  const READY = ['app-id', 'release-signing', 'target-sdk', 'app-name', 'app-icon', 'account-deletion', 'apple-login', 'ios-permissions', 'privacy-manifest', 'privacy', 'offline'];
  const SURE = new Set(['app-id', 'release-signing', 'target-sdk']);
  for (const i of checkReadiness(project).items) {
    if (i.status !== 'fail' || !READY.includes(i.id)) continue;
    out.push({ id: i.id, strength: SURE.has(i.id) ? 'sure' : 'likely', store: STORE_OF[i.id], title: MISSING[i.id] ?? i.title, what: `${i.found}${/[.!?”]$/.test(i.found) ? '' : '.'} ${i.why}`, fix: i.fix, prompt: i.prompt, path: i.path });
  }

  // ------------------------------------------------------------------ payments
  const iap = dep(IAP) ?? (hit(/^\s*import StoreKit\b|com\.android\.billingclient/) ? 'StoreKit or Play Billing' : undefined);
  const pay = hit(/flutter_stripe|@stripe\/stripe-react-native|buy\.stripe\.com|checkout\.stripe\.com|razorpay_flutter|react-native-razorpay|\bRazorpayCheckout\b|lemonsqueezy\.com|gumroad\.com|checkout\.paddle\.com|paypal\.com\/|flutter_paypal|StripePaymentSheet|PaymentSheet\(/i);
  if (pay) {
    out.push({
      id: 'outside-payment',
      strength: 'likely',
      title: 'The app takes payment outside the store’s own system',
      what: 'This line uses another payment service. That’s right for physical goods and real-world services. For anything used inside the app (premium features, subscriptions, credits, content), both stores normally require their own in-app purchases. There are exceptions by country, like links to outside payment in the United States App Store.',
      fix: 'If you sell something digital, sell it with in-app purchases and remove this payment from the app. If you sell physical goods or real-world services, keep it and say so in your reply.',
      prompt: `My app was rejected over payments. ${pay.f.path} (line ${pay.line}) takes payment with an outside service. First list everything this app sells and say whether each is digital (used in the app) or physical/real-world. For the digital items, plan a move to in-app purchases (Apple StoreKit and Google Play Billing${stack.flutter ? ', with in_app_purchase or purchases_flutter' : stack.mobile ? ', with react-native-purchases or expo-iap' : ''}), remove outside payment buttons and links for them, and check purchases on the server. Show me the plan before changing code.`,
      ...from(pay),
    });
  }
  // RevenueCat's, Superwall's and Apple's ready-made paywalls come with a restore button.
  const restore = hit(/restore\w*(purchase|transaction)|restorePurchases|restoreCompletedTransactions|AppStore\.sync\(|RevenueCatUI|PaywallView|presentPaywall|superwall|SubscriptionStoreView|storeButton\(/i);
  if (iap && !restore) {
    out.push({
      id: 'no-restore',
      // In a repo too big to read whole, the button may be in a file we didn't see.
      strength: project.partial ? 'likely' : 'sure',
      store: 'apple',
      title: 'No “Restore purchases” button',
      what: `The app sells in-app purchases (${iap}), but nothing in the code restores them. Someone who changes phone would lose what they paid for, so Apple expects a way to restore.`,
      fix: 'Add a visible “Restore purchases” button on the paywall and in settings.',
      prompt: `App Review rejected my app because there is no way to restore purchases. The app uses ${iap}. Please add a "Restore purchases" button to the paywall and the settings screen that restores previous purchases, shows a loading state, and says clearly whether anything was found or not.`,
      path: dep(IAP) ? deps.get(dep(IAP)!) : undefined,
    });
  }
  if (iap) {
    const paywall = code.find((f) => /paywall|subscri|premium|upgrade|pricing/i.test(f.path));
    if (paywall && !(/privacy/i.test(paywall.text) && /terms|eula/i.test(paywall.text))) {
      out.push({
        id: 'paywall-info',
        strength: 'likely',
        title: 'The paywall has no terms and privacy links that we can see',
        what: `${paywall.path} looks like your paywall, and it doesn’t mention both your terms and your privacy policy. For subscriptions, reviewers look for the price, how long it lasts, what you get, and both links on the screen itself.`,
        fix: 'On the paywall, show the full price and period next to the button, what the person gets, how the trial ends, and links to your terms and privacy policy.',
        prompt: `My subscription screen (${paywall.path}) was rejected for missing information. Please add: the subscription name, its length and full price (read from the store, not hard-coded) close to the subscribe button, what's included, what happens after a free trial, and working links to my Terms of Use and Privacy Policy. Keep the current look, and make sure nothing is cut off on small phones and iPad.`,
        path: paywall.path,
      });
    }
  }

  // ------------------------------------------------------------------ unfinished things a reviewer will meet
  const local = hit(/["'`]https?:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2|192\.168\.\d+\.\d+)/);
  if (local) {
    out.push({
      id: 'local-server',
      strength: 'likely',
      title: 'The app talks to a server on your own computer',
      what: 'This address only works on your machine or your Wi-Fi. If the store build uses it, everything that needs the server fails for the reviewer.',
      fix: 'Use your live server’s https:// address in release builds, then test the release build on a phone with your computer turned off.',
      prompt: `${local.f.path} (line ${local.line}) uses a local development address. Please move the server address to a build setting so release builds always use my live https:// URL (ask me for it) and only debug builds can use a local one. Then list any other place where a release build could still use a local address.`,
      ...from(local),
    });
  }
  const placeholder = hit(/lorem ipsum|["'`][^"'`]*\b(coming soon|under construction|not implemented yet|placeholder text)\b|\b(const )?Placeholder\(\)/i);
  if (placeholder) {
    out.push({
      id: 'placeholder',
      strength: 'sure',
      title: 'Unfinished content is still in the app',
      what: 'Both stores want a finished app. Placeholder text, empty screens and “coming soon” sections are a common reason to send it back.',
      fix: 'Finish this screen, or hide it until it’s ready.',
      prompt: `My app was rejected as incomplete. ${placeholder.f.path} (line ${placeholder.line}) still has placeholder content. Please find every placeholder, "coming soon", lorem ipsum and button that does nothing in the app, list them, and for each one either finish it or remove the way to reach it. Ask me before removing a feature.`,
      ...from(placeholder),
    });
  }
  const login = hit(/signInWithPassword|signInWithEmailAndPassword|signInWithOtp|signInWithPhoneNumber|verifyPhoneNumber|signInWithIdToken|GoogleSignIn|signInWithGoogle|signInWithApple|signInWithOAuth|\bLoginScreen\b|\bSignInScreen\b/);
  if (login) {
    const otp = hit(/signInWithOtp|signInWithPhoneNumber|verifyPhoneNumber|verifyOTP|verifyOtp/);
    out.push({
      id: 'login',
      strength: 'likely',
      title: otp ? 'The reviewer needs a login, and a code sent by email or SMS won’t reach them' : 'The reviewer needs a login to see your app',
      what: otp ? 'Your app logs people in with a one-time code. Reviewers can’t open your inbox or phone, so they need a test account with a fixed code or a password.' : 'Your app has a login. If the review form had no working test account, the reviewer couldn’t get any further.',
      fix: 'Make a test account with sample data that never expires. Put its username and password in App Review Information (Apple) and in App content → App access (Google).',
      prompt: `Store reviewers couldn't get into my app because it needs a login (${(otp ?? login).f.path}, line ${(otp ?? login).line}). Please ${otp ? 'add a safe way for one test account to log in without a real one-time code (check it on the server for that single account only, with no special rights and sample data only)' : 'tell me how to create one test account with sample data'}, and write short steps I can paste into the review notes that lead a reviewer to every main feature.`,
      ...from(otp ?? login),
    });
  }

  // ------------------------------------------------------------------ privacy
  const plists = all.filter((f) => /(^|\/)Info\.plist$/.test(f.path) && !/Tests?\//.test(f.path));
  const expo = all.filter((f) => /(^|\/)app\.(json|config\.[jt]s)$/.test(f.path));
  const purposes = [
    ...plists.flatMap((f) => [...f.text.matchAll(/<key>(NS\w+UsageDescription)<\/key>\s*<string>([^<]*)<\/string>/g)].map((m) => ({ f, key: m[1]!, text: m[2]!, line: lineAt(f.text, m.index) }))),
    ...expo.flatMap((f) => [...f.text.matchAll(/["']?(NS\w+UsageDescription)["']?\s*:\s*["']([^"']*)["']/g)].map((m) => ({ f, key: m[1]!, text: m[2]!, line: lineAt(f.text, m.index) }))),
  ];
  const vague = purposes.find((p) => p.text.trim().length < 20 || /^(this |the |our )?(app|application|\$\(PRODUCT_NAME\)|\w+) (needs|requires|wants|uses|would like)( to)?( have| use)? ?(access|permission|your|the)?( to)?( your| the)? ?(camera|photos?|photo library|microphone|location|contacts|face ?id|tracking|gallery)?( access| permission)?\.?$/i.test(p.text.trim()));
  if (vague) {
    out.push({
      id: 'vague-purpose',
      strength: 'sure',
      store: 'apple',
      title: 'A permission message doesn’t say why',
      what: `${vague.key} says “${vague.text.trim() || '(empty)'}”. Apple wants the message to say what the app does with it, with an example.`,
      fix: 'Say what the person gets, like “Take a photo of your fridge to get recipe ideas.”',
      prompt: `App Review says my iOS permission messages are too vague. Please rewrite every NS...UsageDescription in ${vague.f.path} so each one says exactly what the app does with that access and gives an example, based on how the code really uses it. Remove the ones for things the app never uses.`,
      path: vague.f.path,
      line: vague.line,
      excerpt: `${vague.key}: ${vague.text.trim()}`.slice(0, 160),
    });
  }
  const trackers = named(TRACKERS);
  const att = [...plists, ...expo].some((f) => f.text.includes('NSUserTrackingUsageDescription')) && !!(hit(/requestTrackingAuthorization|requestTrackingPermissions|AppTrackingTransparency|ATTrackingManager/) ?? dep(/^(app_tracking_transparency|expo-tracking-transparency|react-native-tracking-transparency)$/));
  if (ios && trackers.length && !att) {
    out.push({
      id: 'tracking',
      strength: 'likely',
      store: 'apple',
      title: 'Ads or tracking without the “Allow tracking?” question',
      what: `The app includes ${trackers.join(' and ')}, and we didn’t find Apple’s tracking question. If data is used to follow people across other companies’ apps, you must ask first.`,
      fix: 'Ask with App Tracking Transparency before these SDKs start, or turn off tracking in them. Make the App Privacy answers in App Store Connect match.',
      prompt: `My iOS app uses ${trackers.join(' and ')} but never shows Apple's App Tracking Transparency prompt. Tell me whether my setup tracks people across other companies' apps. If it does, add NSUserTrackingUsageDescription and ask for permission before those SDKs start, and respect a "no". If it doesn't need to, configure the SDKs so they don't track.`,
      path: deps.get(dep(TRACKERS.find(([re]) => dep(re))![0])!),
    });
  }
  const collectors = named(COLLECTORS);
  if (collectors.length) {
    out.push({
      id: 'data-form',
      strength: 'likely',
      title: 'Your privacy form has to mention these SDKs',
      what: `The app includes ${collectors.join(', ')}. They collect data on their own (like device IDs, crashes or usage), so answering “we collect no data” would be wrong.`,
      fix: 'Update Data safety (Google) and App Privacy (Apple) to include what these SDKs collect. Each SDK’s website has a page that lists it.',
      prompt: `Help me fill in Google Play's Data safety form and Apple's App Privacy answers. Go through this app's code and its SDKs (${collectors.join(', ')}) and make a table: data type, collected or shared, by which SDK or our own server, why, whether it's linked to the person, and whether it can be deleted. Mark anything you can't tell from the code so I can check it.`,
      path: deps.get(dep(COLLECTORS.find(([re]) => dep(re))![0])!),
    });
  }
  const ai = hit(/google_generative_ai|firebase_ai|firebase_vertexai|dart_openai|openai_dart|anthropic_sdk_dart|api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|openrouter\.ai\/api|from ["'](openai|@anthropic-ai\/sdk|@google\/genai|@google\/generative-ai)["']/);
  const consent = hit(/\b(ai|openai|gemini|claude|third.?party)\w*(consent|disclosure)|(consent|disclosure)\w*(ai|openai|gemini|claude)\b|shared with (openai|google|anthropic|third)|sent to (openai|google|anthropic)/i);
  if (ai && !consent) {
    out.push({
      id: 'ai-consent',
      strength: 'likely',
      store: 'apple',
      title: 'People’s data goes to an AI company without asking first',
      what: 'The app sends content to an outside AI service, and we didn’t find a screen that says so. Apple’s rules name third-party AI: say where personal data goes and get a clear yes first.',
      fix: 'Before the first AI use, show a short screen that names the company, says what is sent and why, and has an Agree button. Say the same in your privacy policy.',
      prompt: `App Review guideline 5.1.2(i) asks me to disclose and get permission before sharing personal data with third-party AI. ${ai.f.path} (line ${ai.line}) sends data to an AI service. Please add a one-time consent screen before the first AI request that names the provider, says what data is sent and why, links to my privacy policy, has Agree and Not now, saves the choice, and blocks AI requests until the person agrees.`,
      ...from(ai),
    });
  }

  // ------------------------------------------------------------------ people posting things
  const posts = hit(/(from|collection|table)\(\s*(\w+\s*,\s*)?["'`](posts|comments|messages|chats|chat_messages|reviews|stories|threads|replies)["'`]/i);
  if (posts) {
    const report = hit(/report(User|Post|Content|Message|Comment|Abuse)|report_(user|post|content|message|comment|abuse)|["'`>]Report\b|["'`](reports|content_reports)["'`]/);
    const block = hit(/block(ed)?_?User|["'`>]Block\b|["'`](blocks|blocked_users|user_blocks)["'`]|blockedUsers/i);
    if (!report || !block) {
      const lacks = [!report && 'report something', !block && 'block someone'].filter(Boolean).join(' or ');
      out.push({
        id: 'ugc',
        strength: 'likely',
        title: `People can post, but we found no way to ${lacks}`,
        what: 'When people can see what others write or upload, both stores want moderation: a way to report content, a way to block people, rules that everyone accepts, and someone who acts on reports. This doesn’t apply if only the writer sees it.',
        fix: 'Add “Report” on every post and “Block” on every profile, filter bad content, and ask people to accept your rules before they post.',
        prompt: `My app lets people post content others can see (${posts.f.path}, line ${posts.line}) and stores require moderation. Please add: a Report option on each item (with reasons, saved to a reports table only I can read), a Block option on each user that hides their content straight away, a check for objectionable words before posting, and a "By posting you agree to our community rules" step. Enforce blocks on the server too.`,
        ...from(posts),
      });
    }
  }

  // ------------------------------------------------------------------ just a website in a box
  const web = hit(/WebViewWidget\(|InAppWebView\(|<WebView\b|WKWebView\(|webView\.loadUrl\(/);
  if (web && code.filter((f) => !/\.(plist|xml)$/.test(f.path)).length <= 8) {
    out.push({
      id: 'webview',
      strength: 'likely',
      title: 'The app looks like a website in a box',
      what: 'There’s very little app code, and it opens a web page. Apple rejects apps that are only a repackaged website, and Google rejects them when there’s little to do or the site isn’t yours.',
      fix: 'Add things a website can’t do well: working offline, notifications, camera, sharing, native navigation. Then point them out in the review notes.',
      prompt: `My app was rejected for being too close to a website (${web.f.path}, line ${web.line}). Look at what the site offers and suggest 3 native features that would really help its users (for example offline access, push notifications, camera or sharing), ordered by value and effort. Then plan the best one in detail before writing code.`,
      ...from(web),
    });
  }

  // ------------------------------------------------------------------ Android permissions
  if (android) {
    const sources = all.filter((f) => /(^|\/)src\/main\/AndroidManifest\.xml$/.test(f.path) || (stack.mobile && /(^|\/)app\.(json|config\.[jt]s)$/.test(f.path)));
    const seen = new Set<string>();
    for (const f of sources) {
      f.text.split('\n').forEach((l, i) => {
        if (/tools:node\s*=\s*"remove"/.test(l) || COMMENT.test(l) || /blockedPermissions/.test(l)) return;
        for (const m of l.matchAll(/(?:android\.permission\.|["'])([A-Z][A-Z_]{6,})\b/g)) {
          const rule = RESTRICTED.find(([re]) => re.test(m[1]!));
          if (!rule || seen.has(m[1]!)) continue;
          seen.add(m[1]!);
          out.push({
            id: 'android-permission',
            strength: 'sure',
            store: 'google',
            title: `${m[1]} needs Google’s approval`,
            what: `The app asks for ${m[1]}. On Google Play, ${rule[1]}.`,
            fix: rule[2],
            prompt: `Google Play rejected my app over the ${m[1]} permission (${f.path}, line ${i + 1}). Find what in my code or packages needs it. If there's a way without it, switch to that and make sure the final merged manifest no longer has it (a package may add it: use tools:node="remove"). If a main feature really needs it, write the text for the Play Console declaration.`,
            path: f.path,
            line: i + 1,
            excerpt: l.trim().slice(0, 160),
          });
        }
      });
    }
  }

  // ------------------------------------------------------------------ iOS background modes
  for (const f of [...plists, ...expo]) {
    const m = /<key>UIBackgroundModes<\/key>\s*<array>([\s\S]*?)<\/array>|["']?UIBackgroundModes["']?\s*:\s*\[([^\]]*)\]/.exec(f.text);
    const modes = m ? [...(m[1] ?? m[2] ?? '').matchAll(/\b(audio|location|voip|bluetooth-central|external-accessory)\b/g)].map((x) => x[1]!) : [];
    if (!modes.length) continue;
    out.push({
      id: 'background-mode',
      strength: 'likely',
      store: 'apple',
      title: `The app asks to run in the background (${[...new Set(modes)].join(', ')})`,
      what: 'Apple checks that each background mode is really used for that purpose. A mode without a feature the reviewer can find gets the app sent back.',
      fix: 'Remove the modes you don’t need. For the others, tell the reviewer exactly where to see the feature.',
      prompt: `App Review questioned the UIBackgroundModes in ${f.path} (${modes.join(', ')}). For each one, find the feature in this app that needs it. Remove the modes nothing uses, and for the rest write review notes with steps that show the feature working in the background.`,
      path: f.path,
      line: lineAt(f.text, m!.index),
    });
    break;
  }

  // ------------------------------------------------------------------ the other phone's name
  const other = ios ? hit(/^(?!.*(\blog(ger)?\b|_log|print|console\.|Exception|Error\()).*["'`>][^"'`<]*\b(Google Play|Play Store|Android (app|phone|device|version))\b[^"'`<]*["'`<]/) : undefined;
  if (other && !/https?:|package:|Platform|import/.test(other.text)) {
    out.push({
      id: 'other-platform',
      strength: 'likely',
      store: 'apple',
      title: 'The app mentions Android or Google Play',
      what: 'Apple doesn’t want other phone systems named in the iOS app, its screenshots or its description unless a feature really needs it.',
      fix: 'Show this text only on Android, and check your screenshots and description too.',
      prompt: `App Review rejected my iOS app for mentioning another platform (${other.f.path}, line ${other.line}). Please find every place users can see "Android", "Google Play" or "Play Store", and show it only on Android.`,
      ...from(other),
    });
  }
  return { isApp: true, stack, evidence: out };
}

/** Titles written as the problem, since the readiness list words them as the goal. */
const MISSING: Record<string, string> = {
  'app-id': 'The app still has a placeholder ID',
  'release-signing': 'The release build is signed with the debug key',
  'target-sdk': 'The app targets an Android version Google Play no longer accepts',
  'app-name': 'The name under the icon looks unfinished',
  'app-icon': 'The app may still have the default icon',
  'account-deletion': 'People can sign up but not delete their account',
  'apple-login': 'Google or Facebook login without Sign in with Apple',
  'ios-permissions': 'An iOS permission message is missing',
  'privacy-manifest': 'There’s no iOS privacy manifest',
  privacy: 'No privacy policy link in the app',
  offline: 'Nothing handles a bad or missing connection',
};
