/**
 * Phone apps (Flutter, React Native / Expo, native Android and iOS): the mistakes that get apps
 * hacked or ripped off after they're in the store. Everything inside the app can be downloaded
 * and read, so the questions are: what's in it, what does it trust, and where does it keep logins.
 * Based on the OWASP Mobile Top 10 (2024) and what store reviewers and attackers actually look at.
 */
import type { Check, Ctx, Scanned } from './checks.js';
import { isAppFile } from './project.js';
import type { ShipFinding, ShipSeverity } from './types.js';

const at = (p: string, line?: number) => `\`${p}\`${line ? ` (line ${line})` : ''}`;
const MANIFEST = /(^|\/)src\/main\/AndroidManifest\.xml$/;
const NET_CONFIG = /(^|\/)res\/xml\/[\w-]*network[\w-]*\.xml$/;
const PLIST = /(^|\/)Info\.plist$/;
const EXPO_CONFIG = /(^|\/)app\.(json|config\.[jt]s)$/;
const GRADLE = /(^|\/)build\.gradle(\.kts)?$/;
const APP_CODE = /\.(dart|kt|java|swift|m|mm|[jt]sx?)$/;
/** Names that mean "this is a login or a secret". */
const SENSITIVE_KEY = /token|jwt|session|password|passwd|secret|refresh|credential|api_?key|auth|pin\b|otp/i;

function lineOf(f: Scanned, re: RegExp): number | undefined {
  const i = f.lines.findIndex((l) => re.test(l));
  return i < 0 ? undefined : i + 1;
}

/** Never show a password or key value in an excerpt. */
function mask(text: string): string {
  return text
    .replace(/((?:password|passwd|secret|token|api_?key|key|PRIVATE|SERVICE_ROLE)[\w]*["']?\s*(?:=|:|\()\s*["']?)([^"'\s,)]{3,})/gi, '$1••••••')
    .replace(/^(\s*[A-Z_][A-Z0-9_]*\s*=\s*)\S+/, '$1••••••');
}

function make(f: Scanned, line: number | undefined, severity: ShipSeverity, x: Pick<ShipFinding, 'title' | 'what' | 'fix' | 'prompt'>): ShipFinding {
  return { check: 'mobile', severity, path: f.path, line, excerpt: line ? mask(f.lines[line - 1]?.trim().slice(0, 160) ?? '') : undefined, ...x };
}

/** The XML element that starts on this line, up to its closing ">" (manifest entries span lines). */
function element(f: Scanned, start: number): string {
  let out = '';
  for (let i = start; i < Math.min(f.lines.length, start + 25); i++) {
    out += f.lines[i] + '\n';
    if (/>\s*$/.test(f.lines[i] ?? '') || /\/>/.test(f.lines[i] ?? '')) break;
  }
  return out;
}

// ----------------------------------------------------------------------------- Android manifest and network config

function androidConfig(f: Scanned, out: ShipFinding[]) {
  if (MANIFEST.test(f.path) && !/(^|\/)src\/debug\//.test(f.path)) {
    const debuggable = lineOf(f, /android:debuggable\s*=\s*"true"/);
    if (debuggable)
      out.push(
        make(f, debuggable, 'high', {
          title: 'The app can be debugged on any phone',
          what: 'android:debuggable="true" lets anyone with a USB cable attach a debugger to the installed app, read its memory (logins, keys) and change what it does. Google Play also rejects it.',
          fix: ['Remove android:debuggable from the manifest. Debug builds turn it on by themselves; release builds must not have it.'],
          prompt: `${at(f.path, debuggable)} sets android:debuggable="true". Please remove it from the main manifest (debug builds get it automatically) and check the release build type in build.gradle doesn't set debuggable true either.`,
        }),
      );
    const clear = lineOf(f, /android:usesCleartextTraffic\s*=\s*"true"/);
    if (clear)
      out.push(
        make(f, clear, 'medium', {
          title: 'The app allows plain http:// connections',
          what: 'Anything sent over http:// (logins, tokens, personal data) can be read and changed by anyone on the same Wi-Fi, like in a café or an airport.',
          fix: ['Remove usesCleartextTraffic, use https:// everywhere, and if one old server really needs http, allow only that domain in a network security config.'],
          prompt: `${at(f.path, clear)} allows cleartext (http) traffic for the whole app. Please remove android:usesCleartextTraffic="true", make sure every URL the app calls uses https, and if a specific host truly needs http, allow only that host in res/xml/network_security_config.xml (and only in debug if it's a local dev server).`,
        }),
      );
    const backup = lineOf(f, /android:allowBackup\s*=\s*"true"/);
    if (backup && !/android:(fullBackupContent|dataExtractionRules)\s*=/.test(f.text))
      out.push(
        make(f, backup, 'low', {
          title: 'App data can be copied off the phone with a backup',
          what: 'With allowBackup on and no rules, the app’s private files (including saved logins) go into device backups and can be pulled with adb backup on older Android versions.',
          fix: ['Set android:allowBackup="false", or add dataExtractionRules / fullBackupContent that leave out tokens and databases.'],
          prompt: `${at(f.path, backup)} sets android:allowBackup="true" with no backup rules. Please either set it to false, or add android:dataExtractionRules (Android 12+) and android:fullBackupContent rules that exclude shared preferences / files holding login tokens.`,
        }),
      );
    f.lines.forEach((text, i) => {
      const m = /<(provider|service|receiver)\b/.exec(text);
      if (!m) return;
      const el = element(f, i);
      if (!/android:exported\s*=\s*"true"/.test(el) || /android:permission\s*=|android:(read|write)Permission\s*=/.test(el)) return;
      if (/firebase|google\.android\.gms|androidx\.|com\.google\.|FileProvider|MessagingService|InstanceIdReceiver|flutter_local_notifications|expo\.modules/.test(el)) return;
      const kind = m[1]!;
      out.push(
        make(f, i + 1, kind === 'provider' ? 'high' : 'medium', {
          title: `Other apps can use this ${kind} without permission`,
          what:
            kind === 'provider'
              ? 'This content provider is exported with no permission, so any app on the phone can read or change the data it serves.'
              : `This ${kind} is exported with no permission, so any app on the phone can start it and send it whatever it likes.`,
          fix: ['Set android:exported="false" unless other apps really need it. If they do, protect it with android:permission (signature level for your own apps).'],
          prompt: `${at(f.path, i + 1)} declares a ${kind} with android:exported="true" and no permission. Please set exported to false if no other app needs it; otherwise add an android:permission with protectionLevel signature and validate everything it receives.`,
        }),
      );
    });
  }
  if (NET_CONFIG.test(f.path)) {
    const base = f.text.match(/<base-config[\s\S]*?<\/base-config>/)?.[0] ?? '';
    const domains = [...f.text.matchAll(/<domain-config[\s\S]*?<\/domain-config>/g)].map((x) => x[0]).join('\n');
    if (/cleartextTrafficPermitted\s*=\s*"true"/.test(base)) {
      const line = lineOf(f, /<base-config[^>]*cleartextTrafficPermitted\s*=\s*"true"/) ?? lineOf(f, /cleartextTrafficPermitted\s*=\s*"true"/);
      out.push(make(f, line, 'medium', { title: 'The app allows plain http:// connections', what: 'The network security config allows http:// for every server. Logins and data sent that way can be read on public Wi-Fi.', fix: ['Allow cleartext only for the specific dev host that needs it, inside a domain-config, or not at all.'], prompt: `${at(f.path, line)} permits cleartext traffic in the base config. Please remove that, and if a local development server needs http, allow only that domain in a domain-config used for debug builds.` }));
    }
    if (/<certificates\s+src\s*=\s*"user"/.test(base + domains)) {
      const line = lineOf(f, /<certificates\s+src\s*=\s*"user"/);
      out.push(make(f, line, 'medium', { title: 'The app trusts certificates the user installed', what: 'Trusting user-installed certificates in release builds makes it easy to read and change all of the app’s HTTPS traffic with a proxy, including tokens and purchase calls.', fix: ['Move the user certificate trust into <debug-overrides> so it only applies to debug builds.'], prompt: `${at(f.path, line)} trusts user-installed CA certificates outside debug-overrides. Please move <certificates src="user"/> into a <debug-overrides> block so release builds only trust system CAs.` }));
    }
  }
}

// ----------------------------------------------------------------------------- iOS and Expo config

function appleConfig(f: Scanned, out: ShipFinding[]) {
  const plist = PLIST.test(f.path) && /NSAppTransportSecurity/.test(f.text);
  const expo = EXPO_CONFIG.test(f.path);
  if ((plist && /<key>NSAllowsArbitraryLoads<\/key>\s*<true\s*\/>/.test(f.text)) || (expo && /NSAllowsArbitraryLoads["']?\s*:\s*true/.test(f.text))) {
    const line = lineOf(f, /NSAllowsArbitraryLoads/);
    out.push(
      make(f, line, 'medium', {
        title: 'iOS app transport security is turned off',
        what: 'NSAllowsArbitraryLoads lets the app use plain http:// to any server, so logins and data can be read on public Wi-Fi. Apple also asks you to justify it in review.',
        fix: ['Remove NSAllowsArbitraryLoads and use https everywhere. If one domain needs an exception, add it under NSExceptionDomains.'],
        prompt: `${at(f.path, line)} turns off App Transport Security with NSAllowsArbitraryLoads. Please remove it, make every request use https, and if a specific domain really needs an exception, add a narrow NSExceptionDomains entry for just that domain.`,
      }),
    );
  }
  if (expo && /usesCleartextTraffic["']?\s*:\s*true/.test(f.text)) {
    const line = lineOf(f, /usesCleartextTraffic/);
    out.push(make(f, line, 'medium', { title: 'The app allows plain http:// connections', what: 'usesCleartextTraffic lets the Android app send data over http://, where anyone on the same Wi-Fi can read it.', fix: ['Remove it and use https everywhere.'], prompt: `${at(f.path, line)} enables cleartext traffic for Android. Please remove usesCleartextTraffic and make sure every URL is https.` }));
  }
}

// ----------------------------------------------------------------------------- code inside the app

function appCode(f: Scanned, c: Ctx, out: ShipFinding[]) {
  if (!APP_CODE.test(f.path) || f.test) return;
  const dart = f.path.endsWith('.dart');
  f.lines.forEach((text, i) => {
    const line = i + 1;
    if (/^\s*(\/\/|\*|#)/.test(text)) return;

    // ---- HTTPS checks switched off
    if (
      /badCertificateCallback\s*=\s*\([^)]*\)\s*(=>\s*true|\{\s*return\s+true)/.test(text) ||
      /HostnameVerifier\s*\{\s*_\s*,\s*_\s*->\s*true|verify\([^)]*\)\s*(:\s*Boolean)?\s*\{?\s*return\s+true|ALLOW_ALL_HOSTNAME_VERIFIER|NoopHostnameVerifier|setHostnameVerifier\(\s*\(\s*\w+\s*,\s*\w+\s*\)\s*->\s*true/.test(text) ||
      (/checkServerTrusted\s*\(/.test(text) && /\{\s*\}\s*$/.test(text)) ||
      /completionHandler\(\s*\.useCredential\s*,\s*URLCredential\(\s*trust:/.test(text) ||
      /trustAllCerts|trustAllCertificates|disableSSLVerification|rejectUnauthorized\s*:\s*false/.test(text)
    ) {
      out.push(
        make(f, line, 'high', {
          title: 'HTTPS certificate checks are turned off in the app',
          what: 'The app accepts any certificate, so anyone on the same Wi-Fi can pretend to be your server and read or change everything: logins, tokens, payments.',
          fix: ['Remove the code that accepts every certificate. If a dev server has a self-signed certificate, allow it only in debug builds.'],
          prompt: `${at(f.path, line)} turns off HTTPS certificate verification in the app. Please remove it so the default checks apply. If it was added for a local development server, limit it to debug builds (for example kDebugMode in Flutter or BuildConfig.DEBUG on Android) and to that one host.`,
        }),
      );
    }

    // ---- WebView bridges
    if (/setAllowUniversalAccessFromFileURLs\(\s*true|setAllowFileAccessFromFileURLs\(\s*true|allowUniversalAccessFromFileURLs\s*=?\s*\{?\s*true|allowFileAccessFromFileURLs\s*=?\s*\{?\s*true/.test(text)) {
      out.push(make(f, line, 'high', { title: 'A WebView lets web pages read the app’s files', what: 'With file-URL access turned on, a page shown in the WebView can read files from the app’s private storage (saved logins, databases) and send them anywhere.', fix: ['Turn these settings off. Load local content through a WebViewAssetLoader or bundled assets instead.'], prompt: `${at(f.path, line)} lets WebView content access local files across origins. Please turn allowUniversalAccessFromFileURLs / allowFileAccessFromFileURLs off and load local pages through WebViewAssetLoader (Android) or bundled assets.` }));
    }
    if (/addJavascriptInterface\s*\(/.test(text) && /loadUrl\s*\(\s*(?!["']file:|["']https:\/\/[\w.-]+["'])/.test(f.text)) {
      out.push(make(f, line, 'medium', { title: 'Web pages in a WebView can call into the app', what: 'addJavascriptInterface exposes app functions to JavaScript. If the WebView ever shows a page you don’t control (a link, an ad, a redirect), that page can call them.', fix: ['Only load your own https pages in this WebView, and check the URL in shouldOverrideUrlLoading before allowing navigation.'], prompt: `${at(f.path, line)} adds a JavaScript interface to a WebView that loads URLs that aren't a fixed https address. Please restrict navigation to our own https domain (check in shouldOverrideUrlLoading), and expose only the minimum methods, validating every argument.` }));
    }
    if (/originWhitelist\s*=\s*\{\s*\[\s*["']\*["']\s*\]/.test(text) && /onMessage|injectedJavaScript|postMessage/.test(f.text)) {
      out.push(make(f, line, 'medium', { title: 'The WebView talks to the app and accepts any website', what: 'originWhitelist is * and the WebView passes messages to the app, so any page it ends up on can send the app commands.', fix: ['Limit originWhitelist to your own https domain, and check event.nativeEvent.url in onMessage.'], prompt: `${at(f.path, line)} sets originWhitelist to ["*"] on a WebView that exchanges messages with the app. Please restrict it to our own https origin and verify the origin of every message in onMessage before acting on it.` }));
    }
    if (dart && /addJavaScriptChannel\s*\(/.test(text) && /loadRequest\(\s*Uri\.parse\(\s*(?!["']https:\/\/)/.test(f.text)) {
      out.push(make(f, line, 'medium', { title: 'Web pages in a WebView can call into the app', what: 'A JavaScript channel lets the page send messages to Dart code, and this WebView loads an address that isn’t fixed. Any page it reaches can send those messages.', fix: ['Only load your own https pages, block other navigation in the NavigationDelegate, and validate every message.'], prompt: `${at(f.path, line)} adds a JavaScript channel to a WebView that loads a non-constant URL. Please add a NavigationDelegate that only allows our own https domain, and validate every message the channel receives.` }));
    }

    // ---- logins kept in plain storage
    const store =
      /AsyncStorage\.(setItem|multiSet)\(\s*["'`]([^"'`]+)["'`]/.exec(text) ??
      /\.(setString|setStringList)\(\s*["']([^"']+)["']/.exec(dart ? text : '') ??
      /\.putString\(\s*["']([^"']+)["']/.exec(/SharedPreferences|\.edit\(\)/.test(f.text) && !/EncryptedSharedPreferences/.test(f.text) ? text : '') ??
      /UserDefaults\.standard\.set\([^)]*forKey:\s*"([^"]+)"/.exec(text) ??
      /MMKV[^)]*\.set\(\s*["']([^"']+)["']/.exec(/new MMKV\(\s*\)|createMMKV\(\s*\)/.test(f.text) ? text : '');
    const key = store ? store[store.length - 1] : undefined;
    if (key && SENSITIVE_KEY.test(key) && !/secure|keychain|keystore|encrypted/i.test(text)) {
      const lib = dart ? 'flutter_secure_storage' : /\.kt|\.java/.test(f.path) ? 'the Android Keystore (or DataStore encrypted with Tink)' : /\.swift|\.m/.test(f.path) ? 'the Keychain' : c.stack.names.includes('Expo') ? 'expo-secure-store' : 'react-native-keychain (or expo-secure-store)';
      out.push(
        make(f, line, 'medium', {
          title: `Saves “${key}” in plain, unencrypted storage`,
          what: `${dart ? 'SharedPreferences' : /AsyncStorage/.test(text) ? 'AsyncStorage' : /UserDefaults/.test(text) ? 'UserDefaults' : /MMKV/.test(text) ? 'MMKV without encryption' : 'SharedPreferences'} is a plain file inside the app. On a rooted or jailbroken phone, from a backup, or with malware, it can be read, and a stolen login token means a stolen account.`,
          fix: [`Store tokens and passwords with ${lib}, which uses the phone’s hardware-backed secure storage.`, 'Keep only harmless settings (theme, language) in plain storage.'],
          prompt: `${at(f.path, line)} saves "${key}" in plain ${dart ? 'SharedPreferences' : 'key-value storage'}. Please move tokens, passwords and other secrets to ${lib}, migrate any existing value on first launch (read it, save it securely, delete the old copy), and leave non-sensitive settings where they are.`,
        }),
      );
    }

    // ---- logs
    if (/\b(print|debugPrint|console\.log|Log\.[dviwe]|NSLog|println)\s*\(.*\b(token|password|accessToken|idToken|refreshToken|secret|apiKey)\b/i.test(text) && !/kDebugMode|__DEV__|BuildConfig\.DEBUG|fcm|push|device|messaging|apns|notification/i.test(text)) {
      out.push(make(f, line, 'low', { title: 'Writes a login token or password to the log', what: 'Logs on a phone can be read over USB and end up in crash reports and bug trackers. A token there is a way into someone’s account.', fix: ['Remove the log line, or only log in debug builds and never the value itself.'], prompt: `${at(f.path, line)} logs a token or password. Please remove the value from the log (log that it exists, not what it is), and wrap remaining debug logs in a debug-only check.` }));
    }
  });

  // ---- paid features unlocked on the phone
  const iap = /in_app_purchase|InAppPurchase\.instance|purchaseStream|react-native-iap|expo-iap|requestPurchase|finishTransaction|purchaseUpdatedListener|BillingClient|onPurchasesUpdated|StoreKit|Transaction\.updates|SKPaymentQueue/;
  if (iap.test(f.text)) {
    const grant = lineOf(f, /(is_?premium|isPro|is_?pro|premium|hasSubscription|isSubscribed|unlocked|proUser|coins|credits|gems)\s*(=|:)\s*(true|\w+\s*\+)|set(Premium|Pro|IsPro|Unlocked|Subscribed)\(\s*true|\.(setBool|putBoolean)\(\s*["'](is_?)?(premium|pro|unlocked|subscribed)["']\s*,\s*true|UserDefaults\.standard\.set\(\s*true\s*,\s*forKey:\s*"(is)?(premium|pro|unlocked)/i);
    const verified = /verifyPurchase|validateReceipt|verifyReceipt|verify_purchase|receipt-?validation|purchases_flutter|react-native-purchases|RevenueCat|Purchases\.configure|adapty|qonversion|glassfy|functions\(\)\.httpsCallable\(\s*["']verify|\/verify|serverVerificationData|AppTransaction\.shared|jwsRepresentation/i.test(f.text) || c.files.some((x) => /verify.*purchase|purchase.*verify|validate.*receipt/i.test(x.path));
    if (grant && !verified) {
      out.push(
        make(f, grant, 'high', {
          title: 'Paid features are unlocked on the phone, without checking the purchase',
          what: 'The app gives premium as soon as the store says “purchased” on the device, and keeps it in a local flag. Free tools fake purchase responses and flip that flag, so people get your paid plan for nothing. Refunded purchases also keep working.',
          fix: ['Send the purchase token / receipt to your server and verify it with Google Play or the App Store (or use RevenueCat, which does this for you).', 'Keep “is premium” on the server (or in the RevenueCat customer info), not only in a local flag.'],
          prompt: `${at(f.path, grant)} unlocks paid features on the device without server-side purchase verification. Please verify every purchase on a backend before granting it: send serverVerificationData / the purchase token or App Store transaction to a server function that checks it with the Google Play Developer API or the App Store Server API, store the entitlement server-side, and have the app read entitlement from there. If simpler, switch to RevenueCat (purchases_flutter / react-native-purchases), which does the verification. Also handle refunds and expired subscriptions.`,
        }),
      );
    }
  }
}

// ----------------------------------------------------------------------------- what's packed into the app

function bundled(c: Ctx, out: ShipFinding[]) {
  const envFiles = c.files.filter((f) => /(^|\/)\.env(\.[\w.-]+)?$/.test(f.path) && !/example|sample|template/i.test(f.path));
  const secretEnv = (f: Scanned) => f.lines.find((l) => /^\s*[A-Z_][A-Z0-9_]*(SECRET|SERVICE_ROLE|PRIVATE|OPENAI|ANTHROPIC|GEMINI|STRIPE_SECRET|SK_|PASSWORD|ADMIN|API_KEY|TOKEN)[A-Z0-9_]*\s*=\s*\S/.test(l) && !/PUBLISHABLE|ANON|PUBLIC|MAPS/.test(l));
  for (const p of c.files.filter((f) => /(^|\/)pubspec\.yaml$/.test(f.path))) {
    const line = lineOf(p, /^\s*-\s*["']?\.env[\w.-]*["']?\s*$/);
    if (!line) continue;
    const name = /\.env[\w.-]*/.exec(p.lines[line - 1] ?? '')?.[0] ?? '.env';
    const env = envFiles.find((f) => f.path.endsWith(name));
    const secret = env && secretEnv(env);
    out.push(
      make(p, line, secret ? 'critical' : 'high', {
        title: `${name} is packed into the app as an asset`,
        what: `flutter_dotenv loads ${name} from the app’s assets, so the whole file is inside the APK and IPA. Anyone can unzip the app and read every value in it${secret ? `, including ${secret.split('=')[0]!.trim()}` : ''}. It is not hidden, just moved.`,
        fix: ['Keep only values that are safe to be public in the app (URLs, publishable keys, anon keys).', 'Move secret keys to a backend function and have the app call it. Rotate any secret that was in a released build.'],
        prompt: `My Flutter app lists ${name} under assets in ${at(p.path, line)}, so it ships inside the app. Please check every variable in it: keep only public values (URLs, anon/publishable keys) in the app (or pass them with --dart-define), and move anything secret to a backend function (Supabase Edge Function or Firebase Cloud Function) that checks the user before using the key. List the keys I need to rotate. Never print the values.`,
      }),
    );
  }
  const rnEnv = c.files.find((f) => /(^|\/)package\.json$/.test(f.path) && /"(react-native-config|react-native-dotenv)"/.test(f.text));
  for (const env of rnEnv ? envFiles : []) {
    const secret = secretEnv(env);
    if (!secret) continue;
    const lib = /react-native-config/.test(rnEnv!.text) ? 'react-native-config' : 'react-native-dotenv';
    out.push(
      make(env, env.lines.indexOf(secret) + 1, 'critical', {
        title: `${env.path} values are built into the app`,
        what: `${lib} copies the values from ${env.path} into the app when it’s built. ${secret.split('=')[0]!.trim()} looks secret, and anyone can pull it out of the downloaded app.`,
        fix: ['Move the secret to a backend function and call that from the app.', 'Keep only public values in .env for the app. Rotate the key if a build with it was released.'],
        prompt: `My React Native app uses ${lib}, which bakes ${env.path} into the app, and it holds secret-looking keys. Please move every secret to a backend function that checks the logged-in user, keep only public values in the app's .env, and list the keys I need to rotate. Never print the values.`,
      }),
    );
  }
}

// ----------------------------------------------------------------------------- signing keys

function signing(c: Ctx, out: ShipFinding[]) {
  const committed = (f: Scanned) => c.project.source === 'github' || f.tracked === true;
  for (const f of c.files) {
    if (/(^|\/)key\.properties$/.test(f.path) && /storePassword\s*=\s*\S/.test(f.text) && (committed(f) || f.ignored === false)) {
      out.push(make(f, lineOf(f, /storePassword/), committed(f) ? 'high' : 'medium', { title: committed(f) ? 'Your Android signing passwords are in git' : 'Your Android signing passwords aren’t ignored by git', what: 'key.properties holds the passwords for the key that proves app updates come from you. With the keystore too, someone could sign apps as you.', fix: ['Add key.properties and *.jks / *.keystore to .gitignore and remove them from git (git rm --cached).', 'Turn on Play App Signing so Google holds the real app signing key.'], prompt: `${at(f.path)} with my keystore passwords is ${committed(f) ? 'committed to git' : 'not ignored by git'}. Please add android/key.properties, *.jks and *.keystore to .gitignore, remove them from git tracking (keep the local files), and make the release signing config read the values from key.properties or environment variables so CI can provide them. Don't print the passwords.` }));
    }
    if (GRADLE.test(f.path)) {
      const line = lineOf(f, /(storePassword|keyPassword)\s*[=(]?\s*["'][^"'$]{3,}["']/);
      if (line) out.push(make(f, line, 'high', { title: 'Signing password written in build.gradle', what: 'The password for your app signing key is in the build file, so everyone with the code has it.', fix: ['Read it from key.properties (ignored by git) or an environment variable.'], prompt: `${at(f.path, line)} has a signing password written in the build file. Please load storePassword and keyPassword from android/key.properties (git-ignored) or environment variables instead, and add key.properties to .gitignore. Don't print the passwords.` }));
    }
  }
}

export const mobile: Check = {
  id: 'mobile',
  name: 'Phone app (Flutter, React Native, Android, iOS)',
  passed: 'No secret keys or .env files packed into the app, HTTPS checks on, logins kept in secure storage, purchases verified, and nothing exported to other apps by accident.',
  applies: (c) => c.stack.app,
  run(c) {
    const out: ShipFinding[] = [];
    for (const f of c.files) {
      if (f.test || f.docs) continue;
      androidConfig(f, out);
      appleConfig(f, out);
      if (isAppFile(f.path, c.stack) || (c.stack.mobile && /\.[jt]sx?$/.test(f.path) && f.side === 'client')) appCode(f, c, out);
    }
    bundled(c, out);
    signing(c, out);
    return out.slice(0, 25);
  },
};
