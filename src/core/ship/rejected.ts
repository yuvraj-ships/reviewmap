/**
 * "Why was my app rejected?" Reads the message from App Review or Google Play, says what each part
 * means, and looks in the code for the cause. Every answer says where it comes from: found in the
 * code, probably this, or not something code can show (so check it in the store).
 *
 * The rules are written from the official policy pages, read on POLICY_CHECKED. Each one links there.
 */
import { readAppFacts, type Evidence, type Store } from './storecode.js';
import type { Project } from './types.js';

export type { Evidence, Store } from './storecode.js';

export const POLICY_CHECKED = '2026-12-21';

export type RejectVerdict = 'found' | 'probably' | 'store' | 'unchecked';

export const REJECT_LABEL: Record<RejectVerdict, string> = {
  found: 'Found in your code',
  probably: 'Probably this',
  store: 'Not in your code',
  unchecked: 'Code not checked yet',
};

export interface RejectReason {
  id: string;
  store: Store;
  /** "Guideline 3.1.1", "ITMS-91053" or the Google policy's name. */
  ref: string;
  title: string;
  meaning: string;
  verdict: RejectVerdict;
  evidence: Evidence[];
  /** What to do in App Store Connect or Play Console, or by hand. */
  steps: string[];
  /** One honest sentence for the reviewer, true once the fix is in. [Brackets] are for you to fill in. */
  reply: string;
  url: string;
}

export interface RejectReport {
  project?: string;
  store?: Store;
  /** The code was read and it's a phone app. */
  checkedCode: boolean;
  /** A project was given, but it isn't a phone app we know. */
  notAnApp: boolean;
  /** The project was too big to read whole. */
  partial?: { read: number; total: number };
  /** A message was given. */
  hasMessage: boolean;
  reasons: RejectReason[];
  /** Other things in the code that could cause the next rejection. */
  also: Evidence[];
  reply: string;
  checkedOn: string;
}

interface Rule {
  id: string;
  title: string;
  meaning: string;
  /** App Review guideline numbers. */
  apple?: string[];
  /** When several rules share a number, the words that pick this one. Without words, the rule is the default. */
  words?: RegExp;
  /** Words Google uses for this in its emails, with the policy's name and help page. */
  google?: RegExp;
  policy?: [string, number];
  evidence: string[];
  steps: string[];
  googleSteps?: string[];
  reply: string;
}

const GUIDELINES = 'https://developer.apple.com/app-store/review/guidelines/';
const play = (id: number) => `https://support.google.com/googleplay/android-developer/answer/${id}`;
const APPLE_PART: Record<string, [string, string]> = {
  1: ['Safety', '#safety'],
  2: ['Performance', '#performance'],
  3: ['Business', '#business'],
  4: ['Design', '#design'],
  5: ['Legal', '#legal'],
};

const RULES: Rule[] = [
  // ------------------------------------------------------------------ 2.1 and "it doesn't work"
  {
    id: 'demo-login',
    title: 'The reviewer couldn’t log in',
    meaning: 'They need a working account to see your app, and the one you gave was missing, wrong or asked for a code they can’t get.',
    apple: ['2.1', '2.1(a)'],
    words: /demo (account|mode)|(user ?name|credentials|password)|(unable|not able|could ?n[o']t|cannot) to (sign|log) ?in|full access to|one-time (code|password)/i,
    google: /(login|sign-?in) credentials|app access|(unable|not able) to (access|log ?in|sign ?in)/i,
    policy: ['Play Console Requirements', 10788890],
    evidence: ['login', 'local-server'],
    steps: ['In App Store Connect, open App Review Information, turn on “Sign-in required” and add a working username and password.', 'Log in with it yourself on a phone that never had the app.', 'If login uses a one-time code, give the account a fixed code and say so in the notes.'],
    googleSteps: ['In Play Console, go to App content → App access and add a working username and password for every locked part of the app.', 'Log in with it yourself on a phone that never had the app.', 'If login uses a one-time code, give the account a fixed code and write it in the instructions.'],
    reply: 'We added a working test account in the review information. Username: [username]. It has sample data, doesn’t expire, and needs no one-time code. To see every feature: [steps].',
  },
  {
    id: 'purchases-missing',
    title: 'The reviewer couldn’t find or finish a purchase',
    meaning: 'In-app purchases have to be complete, visible to the reviewer and working in the build you sent. Usually the products weren’t submitted with the app, or the app got an empty list from the store.',
    apple: ['2.1(b)', '2.1'],
    words: /in-app purchase|subscription|\bIAP\b|products?\b.{0,40}(load|found|locate)/i,
    evidence: ['outside-payment'],
    steps: ['In App Store Connect → Business, check that the Paid Apps Agreement is active, with bank and tax details filled in.', 'Complete every product (price, name, description, review screenshot). The first ones have to be submitted together with an app version.', 'Test buying with a Sandbox account, on iPhone and iPad.', 'If the store returns no products, show a message and a retry button, not an empty screen.'],
    reply: 'All in-app purchases are now complete and submitted with this version. You can find them at: [Settings → Go Premium]. We tested them in the sandbox.',
  },
  {
    id: 'placeholder',
    title: 'The app looks unfinished',
    meaning: 'The reviewer found placeholder text, empty screens or buttons that do nothing. Both stores want the final version.',
    apple: ['2.1', '2.1(a)', '2.2'],
    words: /placeholder|incomplete|coming soon|lorem|unfinished|\bbeta\b|\btrial\b version|not (fully )?(functional|finished)|demo version/i,
    evidence: ['placeholder', 'app-icon', 'app-name', 'local-server'],
    steps: ['Tap every button in the release build. Finish or hide anything that isn’t ready.', 'Remove “beta”, “test” and “demo” from the app, its name and its screenshots. For testing with people, use TestFlight.'],
    reply: 'We removed all unfinished content. Every screen in this version is complete and working.',
  },
  {
    id: 'info-needed',
    title: 'They need more information, not a new build',
    meaning: 'The review is paused until you answer their questions. You can usually reply without uploading anything.',
    apple: ['2.1', '2.1(a)'],
    words: /information needed|(need|require|provide|requesting)s? (some )?(additional|more|further|detailed) (information|answers|details)|following questions|screen recording|(demo|demonstration) video/i,
    evidence: [],
    steps: ['Answer every question in the message, one by one, in the same order.', 'If they ask for a video, record a real phone from opening the app to using the feature.', 'Say who the app is for, what people pay for, and which outside services it uses.'],
    reply: 'Here are the answers to your questions, in order: 1. [answer] 2. [answer]. A screen recording from a real device is here: [link].',
  },
  {
    id: 'crash',
    title: 'The app crashed or something didn’t work',
    meaning: 'The reviewer hit a crash, an error or a screen that never loaded. It may work on your phone and still fail on theirs: new install, no saved login, another country, IPv6 network, iPad.',
    apple: ['2.1', '2.1(a)', '2.5.5'],
    google: /broken functionality|(app|it) (crash|force close|freez|does ?n[o']t (load|open|respond|install))|unresponsive|crash(es|ed|ing)\b/i,
    policy: ['Functionality, Content, and User Experience', 9898783],
    evidence: ['local-server', 'ios-permissions', 'offline', 'placeholder'],
    steps: ['Install the release build (TestFlight, not a debug run) on a phone that never had the app, using the device and system version named in the message.', 'Open the crash log attached to the message. The first line with your app’s name is the place to look.', 'Try it with Wi-Fi off, on a slow network, and with every permission denied.'],
    googleSteps: ['Install the release build from a testing track on a phone that never had the app.', 'Look at the pre-launch report and Android vitals in Play Console for the crash.', 'Try it with Wi-Fi off, on a slow network, and with every permission denied.'],
    reply: 'We fixed the problem you saw: [what was wrong and what changed]. We tested this build on [device and system version] with a fresh install.',
  },
  // ------------------------------------------------------------------ store page
  {
    id: 'screenshots',
    title: 'Your screenshots don’t show the app in use',
    meaning: 'Screenshots have to show the real app. Login pages, title art or a splash screen alone aren’t enough, and iPad screenshots must come from an iPad.',
    apple: ['2.3.3', '2.3.4'],
    evidence: [],
    steps: ['Take new screenshots of the main features in the version you’re submitting.', 'Make separate ones for iPhone and iPad. Don’t stretch or reuse them.'],
    reply: 'We replaced the screenshots. They now show the main features in the current version, on each device size.',
  },
  {
    id: 'store-name',
    title: 'The app’s name or keywords break the rules',
    meaning: 'Names are limited to 30 characters, and names, subtitles and keywords can’t include prices, other apps’ names or trademarks.',
    apple: ['2.3.7'],
    evidence: [],
    steps: ['Remove prices, “free”, “best” and other companies’ names from the name, subtitle and keywords.', 'Keep the name to 30 characters.'],
    reply: 'We updated the app name, subtitle and keywords to follow guideline 2.3.7.',
  },
  {
    id: 'icon-name',
    title: 'The icon or name doesn’t match your store page',
    meaning: 'The name and icon on the phone should clearly be the same app as on the store page, and can’t be a placeholder.',
    apple: ['2.3.8'],
    evidence: ['app-name', 'app-icon'],
    steps: ['Use the same icon and a similar name on the phone and in the store.'],
    reply: 'The app icon and the name on the device now match the App Store page.',
  },
  {
    id: 'other-platform',
    title: 'You mention Android or another platform',
    meaning: 'Apple doesn’t want other phone systems named in the app or its store page unless a feature needs it.',
    apple: ['2.3.10'],
    evidence: ['other-platform'],
    steps: ['Check the description, “What’s New”, screenshots and app preview for Android or Google Play. An Android status bar in a screenshot counts too.'],
    reply: 'We removed all mentions of other platforms from the app and its store page.',
  },
  {
    id: 'hidden-features',
    title: 'They think something is hidden or undocumented',
    meaning: 'Everything the app does has to be clear to the reviewer. A switch on your server that turns on features after review is treated as hiding them.',
    apple: ['2.3.1'],
    evidence: [],
    steps: ['List every feature in Notes for Review, including any you turn on later or only in some countries.', 'Remove old or secret screens from the build.'],
    reply: 'There are no hidden features. Here is everything the app does and how to reach it: [list]. We added this to the review notes.',
  },
  {
    id: 'metadata',
    title: 'Your store page doesn’t match the app',
    meaning: 'The name, description, screenshots or age rating promise something the app doesn’t do, or leave out something it does.',
    apple: ['2.3'],
    google: /metadata policy|store listing|misleading claims|app (title|name|icon|description).{0,60}(violat|mislead|not comply)/i,
    policy: ['Metadata', 9898842],
    evidence: ['app-name'],
    steps: ['Read your description line by line and delete anything the app can’t do today.', 'If a feature needs payment, say so in the description.', 'Remove “#1”, “best” and fake quotes or awards.'],
    reply: 'We corrected the store page so it describes exactly what this version does.',
  },
  // ------------------------------------------------------------------ technical
  {
    id: 'ipad',
    title: 'It doesn’t work well on iPad',
    meaning: 'iPhone apps have to run on iPad too, and Apple often reviews on one even if your app is made for iPhone.',
    apple: ['2.4.1'],
    evidence: [],
    steps: ['Run the release build on an iPad or the iPad simulator, in portrait and landscape.', 'Look for cut-off text, buttons you can’t reach and pop-ups that don’t open.'],
    reply: 'We fixed the layout on iPad and tested every screen on [iPad model and system version].',
  },
  {
    id: 'private-api',
    title: 'The app uses something Apple doesn’t allow apps to use',
    meaning: 'Apps can only use Apple’s public APIs, and only for what they’re made for. The cause is often an old package, not your own code. The message usually names it.',
    apple: ['2.5.1'],
    evidence: [],
    steps: ['Find the name in the message (a framework, class or method) and search your project and packages for it.', 'Update or replace the package that has it.'],
    reply: 'We removed [name from the message], which came from [package], and updated the build.',
  },
  {
    id: 'code-download',
    title: 'The app can download code that changes it',
    meaning: 'Apps can’t download code that adds or changes features after review. Small over-the-air fixes that keep the same features are a different thing, but explain them.',
    apple: ['2.5.2'],
    evidence: [],
    steps: ['Check for over-the-air update tools (Shorebird, EAS Update, CodePush) and for code loaded from a server.', 'Tell the reviewer exactly what updates can and can’t change.'],
    reply: 'The app doesn’t download code that adds or changes features. [Explain your update tool, if you have one.]',
  },
  {
    id: 'background',
    title: 'A background mode isn’t used for its purpose',
    meaning: 'The app asks to keep running in the background (audio, location, calls), and the reviewer couldn’t find the feature that needs it.',
    apple: ['2.5.4'],
    evidence: ['background-mode'],
    steps: ['Remove background modes you don’t use.', 'For the ones you keep, send steps or a video that shows the feature working with the app in the background.'],
    reply: 'We removed the background modes the app doesn’t need. [Mode] is used for [feature]. To see it: [steps].',
  },
  // ------------------------------------------------------------------ money
  {
    id: 'restore',
    title: 'There’s no way to restore purchases',
    meaning: 'Someone who already paid must be able to get their purchase back on a new phone with a visible button.',
    apple: ['3.1.1'],
    words: /restore/i,
    evidence: ['no-restore'],
    steps: ['Test it: buy with a Sandbox account, delete the app, install it again and tap Restore.'],
    reply: 'We added a “Restore Purchases” button. You can find it at: [Paywall] and [Settings].',
  },
  {
    id: 'outside-payment',
    title: 'Something digital is sold outside the store’s payment system',
    meaning: 'Premium features, subscriptions, credits and content used in the app normally have to be sold with in-app purchases. Physical goods and real-world services are the opposite: they use your own payment.',
    apple: ['3.1.1', '3.1.3', '3.1'],
    google: /payments policy|play('|’)?s? billing|billing system|payment method other than/i,
    policy: ['Payments', 9858738],
    evidence: ['outside-payment'],
    steps: ['Look for payment links, prices or “subscribe on our website” inside the app, including web pages it opens.', 'Rules on linking to outside payment differ by country and change often. Read the official page before relying on an exception.', 'If you only sell physical goods or real-world services, tell the reviewer.'],
    reply: 'Digital content in the app is now sold only with in-app purchases, and the other payment option was removed. [Or: the app sells only physical goods/real-world services: list them.]',
  },
  {
    id: 'subscription-info',
    title: 'The subscription screen is missing information',
    meaning: 'Before people pay they must see what they get, for how long, the full price, and what happens after a trial. Links to your terms and privacy policy need to be there and work.',
    apple: ['3.1.2'],
    google: /subscriptions? policy|(subscription|trial|offer).{0,80}(unclear|terms|cost|clear(ly)?|transparen)/i,
    policy: ['Subscriptions', 9900533],
    evidence: ['paywall-info', 'no-restore'],
    steps: ['On the paywall, make the full billed price the most visible price. A “per week” price should be smaller.', 'In App Store Connect, add a link to your Terms of Use (EULA) in the description or the EULA field, and your privacy policy link in its field.', 'Open both links on a phone.'],
    googleSteps: ['On the paywall, show the full price, how often it’s charged, and what happens when a trial ends.', 'Say in the app how to cancel, with a link to Google Play’s subscription page.', 'Make sure people can close the offer easily.'],
    reply: 'The subscription screen now shows the title, length, full price and trial terms, with working links to our Terms of Use and Privacy Policy.',
  },
  // ------------------------------------------------------------------ is it a real, original app
  {
    id: 'spam',
    title: 'It looks too much like other apps',
    meaning: 'They see your app as a copy of others: the same template, the same code under several names, or a type of app the store has plenty of. A new build alone rarely fixes this. The difference has to be visible.',
    apple: ['4.3', '4.2.6'],
    google: /repetitive content|spam policy|spam (and|,)|same experience as other apps/i,
    policy: ['Spam', 9899034],
    evidence: ['app-icon', 'app-name', 'app-id'],
    steps: ['Write down what your app does that similar ones don’t. If the list is empty, that’s the real problem.', 'Show that difference on the first screen and in the first two screenshots.', 'If you have several nearly identical apps, make them one app.', 'If you bought a template or source code, change much more than colours and the name.'],
    reply: 'This app is our own work and different from similar apps in these ways: 1. [feature] 2. [feature]. You can see them on the first screen and in the screenshots.',
  },
  {
    id: 'minimum',
    title: 'It doesn’t do enough to be an app',
    meaning: 'The app looks like a website in a box, or has very little to do. Stores want something useful that works like an app.',
    apple: ['4.2'],
    google: /limited functionality|minimum functionality|webviews? and affiliate|webview/i,
    policy: ['Functionality, Content, and User Experience', 9898783],
    evidence: ['webview', 'placeholder'],
    steps: ['Add something a website can’t do well: offline use, notifications, camera, widgets, sharing.', 'Mention those features first in the notes, with steps to see them.', 'If the app shows a website, include proof that it’s yours or that you have permission.'],
    reply: 'We added native features: [list]. To see them: [steps]. The content in the app is ours.',
  },
  {
    id: 'copycat',
    title: 'It looks like someone else’s app or brand',
    meaning: 'The name, icon, design or content is too close to another app or company, or you need to show that you’re allowed to use it.',
    apple: ['4.1', '5.2'],
    google: /impersonat|intellectual property|trademark|copyright/i,
    policy: ['Impersonation', 9888374],
    evidence: [],
    steps: ['Remove other companies’ names, logos, characters and photos from the app, icon, name, keywords and screenshots.', 'If you have permission, attach the document that shows it.', 'If it’s an unofficial app for a service, say “unofficial” and don’t use the service’s logo.'],
    reply: 'We removed [name/logo] from the app and store page. [Or: we have permission to use it, and the document is attached.]',
  },
  {
    id: 'apple-login',
    title: 'Google or Facebook login needs a private option next to it',
    meaning: 'If people can log in with Google, Facebook or similar, you also have to offer a login that shares only name and email, lets people hide their email and doesn’t track them. Sign in with Apple does that. There are exceptions, like apps that use only your own login.',
    apple: ['4.8'],
    evidence: ['apple-login'],
    steps: ['Show Sign in with Apple as clearly as the other buttons.', 'Turn on the capability in your Apple developer account and test it on a real iPhone.'],
    reply: 'We added Sign in with Apple to the login screen, next to the other options.',
  },
  {
    id: 'design',
    title: 'Something about the design got in the way',
    meaning: 'Guideline 4 is about design: text that’s hard to read, cut-off layouts, login that leaves the app for the browser, or asking for a name and email after Sign in with Apple already gave them.',
    apple: ['4.0', '4'],
    evidence: ['app-icon', 'placeholder'],
    steps: ['Look at the screenshot attached to the message. It shows the screen they mean.', 'Check that screen on a small iPhone and an iPad, with large text on.'],
    reply: 'We fixed the screen you pointed out: [what changed]. We checked it on iPhone and iPad.',
  },
  // ------------------------------------------------------------------ privacy
  {
    id: 'account-deletion',
    title: 'People can’t delete their account in the app',
    meaning: 'If people can sign up in the app, they must be able to delete the account from the app too. Only turning it off isn’t enough. Google also wants a web link for it.',
    apple: ['5.1.1(v)', '5.1.1'],
    words: /delet\w*/i,
    google: /account deletion|delete (their |the |your )?account|data deletion/i,
    policy: ['Account deletion', 13327111],
    evidence: ['account-deletion'],
    steps: ['Record a video on a real phone: log in, delete the account, see it gone. Attach it to your reply.'],
    googleSteps: ['In Play Console → App content → Data safety, answer the data deletion questions and add the web link.', 'Open that link without being logged in. It should name your app and explain how to ask for deletion.'],
    reply: 'People can now delete their account in the app at: [Settings → Delete account]. It deletes the account and its data. A screen recording is attached.',
  },
  {
    id: 'forced-login',
    title: 'You ask for a login before it’s needed',
    meaning: 'People should be able to use the parts that don’t need an account without making one. For example, browse first and sign up only to save or buy.',
    apple: ['5.1.1(v)', '5.1.1'],
    words: /(requir|forc|ask)\w*.{0,60}(regist|log ?in|sign ?(in|up)|account)|without (registering|logging|signing)|not account.based/i,
    evidence: ['login'],
    steps: ['Add “Continue without an account”, or move the login to the first thing that really needs it.', 'If everything needs an account, explain why to the reviewer.'],
    reply: 'People can now use [features] without an account. We ask for a login only for [feature], because it saves data to their account.',
  },
  {
    id: 'purpose-text',
    title: 'A permission message is missing or too vague',
    meaning: 'When iOS asks for the camera, photos or location, your message has to say exactly what the app does with it, with an example.',
    apple: ['5.1.1(ii)', '5.1.1'],
    words: /purpose string|usage description|permission request|consent string|NS\w+UsageDescription/i,
    evidence: ['vague-purpose', 'ios-permissions'],
    steps: ['Delete the app, install it again and read each permission pop-up as if you’d never seen the app.'],
    reply: 'We rewrote the permission messages. Each one now says what the app does with the access and gives an example.',
  },
  {
    id: 'privacy-policy',
    title: 'The privacy policy is missing or incomplete',
    meaning: 'You need a public privacy policy that covers this app, linked on the store page and inside the app. It has to say what you collect, why, who gets it and how people can have it deleted.',
    apple: ['5.1.1(i)', '5.1.1'],
    words: /privacy policy/i,
    google: /privacy policy/i,
    policy: ['User Data', 10144311],
    evidence: ['privacy', 'data-form', 'ai-consent'],
    steps: ['Open the link on a phone without logging in. It should load, be a web page and name your app or company.', 'Link it on the store page and inside the app, for example in settings.'],
    reply: 'Our privacy policy is at [link], and in the app at [Settings → Privacy policy]. It covers what we collect, why, who receives it and how to delete it.',
  },
  {
    id: 'data-collection',
    title: 'You ask for more data than the app needs',
    meaning: 'Only ask for data a feature needs, at the moment it’s needed. Things like phone number, birthday or gender should be optional unless the app can’t work without them.',
    apple: ['5.1.1', '5.1'],
    evidence: ['vague-purpose', 'ios-permissions', 'account-deletion', 'privacy'],
    steps: ['Go through sign-up and make every field you don’t need optional, or remove it.', 'Use the system photo or contact picker instead of asking for the whole library.'],
    reply: 'We removed or made optional: [fields]. The app now asks for [data] only when someone uses [feature].',
  },
  {
    id: 'ai-consent',
    title: 'People’s data goes to an AI service without a clear yes',
    meaning: 'Before you share personal data with another company, including an AI company, say who gets it and why, and get permission first.',
    apple: ['5.1.2'],
    words: /\bAI\b|artificial intelligence/,
    evidence: ['ai-consent'],
    steps: ['Name the AI company in your privacy policy too.', 'Update App Privacy in App Store Connect.'],
    reply: 'Before the first AI request, the app now shows what is sent, names [AI company], and asks for permission. Nothing is sent if the person says no.',
  },
  {
    id: 'tracking',
    title: 'Tracking without asking, or an answer that doesn’t match',
    meaning: 'If your privacy answers say you track people across other companies’ apps and sites, the app has to ask with “Allow app to track?”. If you don’t track, the answers have to say so.',
    apple: ['5.1.2'],
    evidence: ['tracking', 'ai-consent'],
    steps: ['In App Store Connect → App Privacy, look for “Used to track you”. If you don’t track, change those answers. Many people only need this.', 'If you do track, make sure the question appears on a new install, before any tracking starts.'],
    reply: 'The app now asks for tracking permission [when], before any tracking data is collected. [Or: the app doesn’t track people, and we corrected our App Privacy answers.]',
  },
  {
    id: 'location',
    title: 'The location request isn’t explained by the app',
    meaning: 'Location should be used only for features that clearly need it, and people have to know why.',
    apple: ['5.1.5'],
    evidence: ['vague-purpose', 'background-mode'],
    steps: ['Ask for location when someone uses the feature, not when the app opens.', 'Use “While using the app” unless a feature really works in the background.'],
    reply: 'Location is used only for [feature], and the app asks when someone opens it. To see it: [steps].',
  },
  {
    id: 'data-safety',
    title: 'Your Data safety form doesn’t match the app',
    meaning: 'Google compared the form with what the app really sends. Data collected by packages, like ads, analytics or crash reports, counts as yours.',
    google: /data safety/i,
    policy: ['User Data', 10144311],
    evidence: ['data-form'],
    steps: ['The message usually names the data type (often device IDs). Add that one first.', 'In Play Console → App content → Data safety, go through each SDK’s own page and add what it collects.', 'Remove old releases with old SDKs from your testing tracks. The form has to cover every active version.'],
    reply: 'We updated the Data safety form to include [data type], collected by [SDK] for [purpose].',
  },
  {
    id: 'user-data',
    title: 'Google wants a clearer notice about data',
    meaning: 'If the app collects sensitive data in a way people wouldn’t expect, like in the background, it has to explain it in the app and get a yes before Android’s own permission question.',
    google: /prominent disclosure|user data policy|personal and sensitive/i,
    policy: ['User Data', 10144311],
    evidence: ['android-permission', 'data-form', 'privacy'],
    steps: ['Before the permission question, show a screen that names the data, says what it’s for and has a clear Agree button.', 'Say the same in your privacy policy.'],
    reply: 'The app now explains [data and use] on its own screen and asks for agreement before the permission question.',
  },
  // ------------------------------------------------------------------ people and content
  {
    id: 'ugc',
    title: 'People can post, but there isn’t enough moderation',
    meaning: 'Apps where people see each other’s content need a filter, a way to report content, a way to block people, and rules everyone accepts. Someone also has to act on the reports.',
    apple: ['1.2'],
    google: /user.generated content|\bUGC\b/i,
    policy: ['User Generated Content', 9876937],
    evidence: ['ugc'],
    steps: ['Make people accept your rules before they can post, and say in them that abusive content isn’t allowed.', 'Decide who reads the reports, and do it within a day.', 'Show the reviewer where Report and Block are.'],
    reply: 'We added reporting on every post, blocking on every profile, a content filter and community rules people accept before posting. We act on reports within 24 hours. To see them: [steps].',
  },
  {
    id: 'ai-content',
    title: 'AI content in the app needs a way to report it',
    meaning: 'Apps that make content with AI have to stop harmful results and let people report offensive ones without leaving the app.',
    google: /AI.generated content/i,
    policy: ['AI-Generated Content', 13985936],
    evidence: ['ugc'],
    steps: ['Add a “Report” button next to AI results, and use what people report to improve your filters.', 'Turn on the AI provider’s safety settings.'],
    reply: 'People can now report any AI result in the app with one tap. We also filter prompts and results with [method].',
  },
  {
    id: 'kids',
    title: 'It breaks the rules for children’s apps',
    meaning: 'Apps for children have strict limits on ads, tracking, links out of the app and purchases. Choosing a young age group by mistake also brings these rules in.',
    apple: ['1.3', '5.1.4'],
    google: /famil(y|ies) policy|designed for families|target audience|children under/i,
    policy: ['Families', 9893335],
    evidence: ['tracking'],
    steps: ['If the app isn’t for children, remove the Kids category (Apple) or change Target audience (Google).', 'If it is, remove tracking and ads that aren’t made for children, and put links and purchases behind a parent check.'],
    reply: 'The app is [not made for children, and we corrected the audience settings / made for children, and we removed tracking and unsuitable ads].',
  },
  {
    id: 'health',
    title: 'Health claims need proof',
    meaning: 'Medical and health apps are checked more closely. Measurements need evidence, and people should be told to ask a doctor.',
    apple: ['1.4.1', '1.4'],
    google: /health (content|apps|connect)|medical/i,
    policy: ['Health Content and Services', 16679511],
    evidence: [],
    steps: ['Link the source for health facts inside the app.', 'Remove claims you can’t prove.', 'Add “ask a doctor before making medical decisions” where people will see it.'],
    googleSteps: ['Fill in the Health apps declaration in Play Console.', 'Remove claims you can’t prove, and add a clear “this isn’t medical advice” notice.'],
    reply: 'We added sources for the health information at [place], removed [claim], and added a notice to consult a doctor.',
  },
  {
    id: 'support-url',
    title: 'Your support link doesn’t work',
    meaning: 'People need an easy way to contact you, and the support page has to be a real page with contact details.',
    apple: ['1.5'],
    evidence: [],
    steps: ['Open the support URL from App Store Connect on a phone. It should load and show an email address or a form.'],
    reply: 'The support page now works and shows how to contact us: [link].',
  },
  // ------------------------------------------------------------------ Google Play only
  {
    id: 'android-permission',
    title: 'The app asks for a permission Google restricts',
    meaning: 'SMS, call log, all files, photos and videos, background location, the list of installed apps and accessibility are only allowed when a main feature needs them. Most also need a form in Play Console.',
    google: /(photo and video|sms|call log|all files access|background location|package visibility|accessibility|request.install|exact alarm).{0,80}(permission|policy|api|declar)?|permissions? (policy|declaration)|sensitive permissions?|READ_MEDIA_|QUERY_ALL_PACKAGES|MANAGE_EXTERNAL_STORAGE/i,
    policy: ['Permissions and APIs that Access Sensitive Information', 16558241],
    evidence: ['android-permission'],
    steps: ['Upload the fixed build to every active track, including old testing tracks. A leftover old version keeps the problem open.', 'If you keep the permission, fill in its declaration in Play Console → App content.', 'Packages can add permissions. Check the merged manifest, not only your own file.'],
    reply: 'We removed [permission] from the app. All active tracks now use version [number], which doesn’t request it.',
  },
  {
    id: 'closed-testing',
    title: 'You need more testing before you can publish',
    meaning: 'Personal developer accounts made after 13 November 2023 need a closed test with at least 12 testers who stay opted in for 14 days in a row. Then you apply for production access.',
    google: /production access|closed test|12 testers|20 testers|14 (continuous )?days|testers/i,
    policy: ['App testing requirements for new personal developer accounts', 14151465],
    evidence: [],
    steps: ['Invite a few more than 12 people, in case someone leaves.', 'Ask them to really use the app and send feedback, and publish fixes during the test.', 'When you apply, describe the feedback you got and what you changed.'],
    reply: 'We ran a closed test with [number] testers for [days] days. They told us [feedback], and we changed [changes].',
  },
  {
    id: 'target-sdk',
    title: 'The app targets an Android version that’s too old',
    meaning: 'Since 31 August 2026, new apps and updates on Google Play must target Android 16 (API 36).',
    google: /target(s|ing)? (API|sdk)|target ?sdk|API level/i,
    policy: ['Target API level requirements', 11926878],
    evidence: ['target-sdk'],
    steps: ['After raising it, check every active track. Old builds in testing tracks count too.'],
    reply: 'The app now targets API level 36 on all active tracks.',
  },
  {
    id: 'ads',
    title: 'Ads get in people’s way',
    meaning: 'Ads can’t appear by surprise, cover the app when people are doing something, look like part of the system, or be hard to close.',
    google: /ads policy|disruptive ads|interstitial|unexpected ads/i,
    policy: ['Ads', 9857753],
    evidence: [],
    steps: ['Remove full-screen ads when the app opens, and ones that interrupt something people just tapped.', 'Make sure every full-screen ad can be closed.', 'In App content, answer that the app contains ads.'],
    reply: 'We removed full-screen ads from [screens]. The others appear only at natural breaks and can be closed.',
  },
  {
    id: 'deceptive',
    title: 'Google thinks the app misleads people',
    meaning: 'The app does something people wouldn’t expect from its description, or claims something it can’t do.',
    google: /deceptive behaviou?r|misrepresentation|misleading/i,
    policy: ['Deceptive Behavior', 17006354],
    evidence: ['placeholder', 'app-name'],
    steps: ['Compare each claim on the store page with what the app does.', 'If it uses government or public information, name the official source and say you’re not connected to them.'],
    reply: 'We changed [claim or feature] so the store page and the app say the same thing.',
  },
  {
    id: 'debug-build',
    title: 'The uploaded file isn’t a proper release build',
    meaning: 'Google Play refuses builds signed with the debug key, builds that can be debugged, and apps with a com.example ID.',
    google: /debug mode|debuggable|signed (in|with).{0,20}debug|com\.example/i,
    policy: ['Play Console Requirements', 10788890],
    evidence: ['release-signing', 'app-id'],
    steps: ['Build a release app bundle again and upload it with a higher version code.'],
    reply: 'We uploaded a release build signed with our upload key.',
  },
  {
    id: 'suspended',
    title: 'This is a suspension, not just a rejection',
    meaning: 'A rejected update doesn’t hurt your account. A suspended app counts as a strike, and a terminated account can’t publish. Don’t upload the same app again under a new name or account.',
    google: /(has been|was|been) (suspended|terminated)|account terminat|app suspen/i,
    policy: ['Appeals', 9899142],
    evidence: [],
    steps: ['Read which policy the email names, and fix that first.', 'Then appeal once, using the link in the email, with facts: what caused it, what you changed and how you’ll stop it happening again.'],
    reply: 'The cause was [cause]. We fixed it by [change], and to stop it happening again we [step].',
  },
];

/** Codes Apple sends by email right after an upload, before a person looks at the app. */
const UPLOAD_CODES: Record<string, Pick<Rule, 'id' | 'title' | 'meaning' | 'evidence' | 'steps'>> = {
  '91053': { id: 'upload-privacy', title: 'The privacy manifest doesn’t explain an API', meaning: 'The app or a package uses an API that needs a declared reason (like saved settings or file dates), and the privacy manifest doesn’t give one.', evidence: ['privacy-manifest'], steps: ['The email names the API category. Add it with an allowed reason to PrivacyInfo.xcprivacy.', 'Update your packages first. Many already include the right manifest.'] },
  '91061': { id: 'upload-sdk-privacy', title: 'A package has no privacy manifest', meaning: 'One of the packages in your app is on Apple’s list of SDKs that must bring their own privacy manifest, and this version doesn’t.', evidence: ['privacy-manifest'], steps: ['The email names the package. Update it to its latest version, then clean and build again.'] },
  '91064': { id: 'upload-tracking', title: 'The tracking details in a privacy manifest are wrong', meaning: 'A privacy manifest says it tracks but lists no tracking domains, or the other way around.', evidence: ['privacy-manifest', 'tracking'], steps: ['Check NSPrivacyTracking and NSPrivacyTrackingDomains in the file the email names.'] },
  '90683': { id: 'upload-purpose', title: 'A permission message is missing', meaning: 'The app or a package can use something private (camera, photos, location…), and Info.plist has no message for it.', evidence: ['ios-permissions', 'vague-purpose'], steps: ['The email names the exact key. Add it to Info.plist with a clear reason, even if only a package uses it.'] },
};

// ---------------------------------------------------------------------------- reading the message

export function detectStore(message: string): Store | undefined {
  const count = (re: RegExp) => (message.match(re) ?? []).length;
  const apple = count(/\bguidelines? \d|app review|app store connect|\bITMS-\d|\bapple\b|testflight|\biP(hone|ad)\b/gi);
  const google = count(/google play|play console|developer program polic|data safety|\bAPK\b|app bundle|version code|\bandroid\b/gi);
  if (apple === google) return apple ? (/^\s*\d\.\d/m.test(message) ? 'apple' : undefined) : /^\s*\(?[1-5]\.\d/m.test(message) ? 'apple' : undefined;
  return apple > google ? 'apple' : 'google';
}

/** Guideline numbers in the message, each with the text that belongs to it. */
export function guidelineSections(message: string): { ref: string; text: string }[] {
  const re = /\bguidelines?\s+([1-5](?:\.\d{1,2}){0,2})(?!\.?\d)\s*(\([a-z]{1,4}\))?|^[ \t>*#-]*([1-5]\.\d{1,2}(?:\.\d{1,2})?)(?!\.?\d)[ \t]*(\([a-z]{1,4}\))?(?=[ \t]*(?:$|[-–—:]|[A-Z]))/gim;
  let hits = [...message.matchAll(re)].map((m) => ({ ref: (m[1] ?? m[3])! + (m[2] ?? m[4] ?? '').toLowerCase(), at: m.index, start: /(^|\n)[ \t>*#-]*$/.test(message.slice(0, m.index)) }));
  // A number in the middle of a sentence is usually a cross-reference, not a separate reason.
  if (hits.some((h) => h.start)) hits = hits.filter((h) => h.start);
  const out = new Map<string, string>();
  hits.forEach((h, i) => out.set(h.ref, (out.get(h.ref) ?? '') + '\n' + message.slice(h.at, hits[i + 1]?.at ?? message.length)));
  return [...out].map(([ref, text]) => ({ ref, text }));
}

const bare = (ref: string) => ref.replace(/\(.*/, '');

function rulesForGuideline(ref: string, text: string): Rule[] {
  // 3.1.2(c) → 3.1.2 → 3.1 → 3
  const tries = [ref, bare(ref)];
  for (let r = bare(ref); r.includes('.'); ) tries.push((r = r.slice(0, r.lastIndexOf('.'))));
  // An exact paragraph like 5.1.1(ii) picks its own rule even when the text says little.
  for (const t of new Set(tries)) {
    const listed = RULES.filter((r) => r.apple?.includes(t));
    if (!listed.length) continue;
    const byWords = listed.filter((r) => r.words?.test(text));
    // “Information Needed” is also the heading for login problems, so anything more specific wins.
    if (byWords.length > 1) return byWords.filter((r) => r.id !== 'info-needed');
    if (byWords.length) return byWords;
    const fallback = listed.find((r) => !r.words) ?? (t.includes('(') ? listed[0] : undefined);
    if (fallback) return [fallback];
  }
  return [];
}

function toReason(rule: Pick<Rule, 'id' | 'title' | 'meaning' | 'evidence' | 'steps' | 'googleSteps'> & { reply?: string }, store: Store, ref: string, url: string, facts: Evidence[], checked: boolean): RejectReason {
  const evidence = rule.evidence
    .flatMap((id) => facts.filter((e) => e.id === id && (!e.store || e.store === store)))
    .sort((a, b) => Number(b.strength === 'sure') - Number(a.strength === 'sure'));
  const verdict: RejectVerdict = !checked ? 'unchecked' : evidence.some((e) => e.strength === 'sure') ? 'found' : evidence.length ? 'probably' : 'store';
  return { id: rule.id, store, ref, title: rule.title, meaning: rule.meaning, verdict, evidence, steps: store === 'google' ? (rule.googleSteps ?? rule.steps) : rule.steps, reply: rule.reply ?? 'We fixed this and uploaded a new build: [what changed].', url };
}

/** Which Android permissions a Google message is about, so an SMS rejection never blames the photo one. */
const PERMISSION_GROUPS: [RegExp, RegExp][] = [
  [/photo and video|READ_MEDIA_/i, /^READ_MEDIA_/],
  [/\bsms\b|_SMS\b/i, /SMS|MMS|WAP_PUSH/],
  [/call log|CALL_LOG/i, /CALL_LOG|OUTGOING_CALLS/],
  [/all files access|MANAGE_EXTERNAL_STORAGE/i, /^MANAGE_EXTERNAL_STORAGE/],
  [/background location/i, /^ACCESS_BACKGROUND_LOCATION/],
  [/package visibility|installed apps|QUERY_ALL_PACKAGES/i, /^QUERY_ALL_PACKAGES/],
  [/accessibility/i, /^BIND_ACCESSIBILITY/],
  [/request.install/i, /^REQUEST_INSTALL/],
];
function aboutThese(message: string, evidence: Evidence[]): Evidence[] {
  const named = PERMISSION_GROUPS.filter(([said]) => said.test(message));
  return named.length ? evidence.filter((e) => e.id !== 'android-permission' || named.some(([, title]) => title.test(e.title))) : evidence;
}

/** Left out of the list of other problems: things to know, not problems. */
const ALSO_SKIP = new Set(['login', 'data-form', 'offline']);

export function explainRejection(input: { message?: string; project?: Project; store?: Store }): RejectReport {
  const message = (input.message ?? '').replace(/\r/g, '').replace(/[’‘]/g, "'").trim();
  const facts = input.project ? readAppFacts(input.project) : undefined;
  const checked = !!facts?.isApp;
  const evidence = facts?.evidence ?? [];
  const store = input.store ?? (message ? detectStore(message) : undefined);
  const reasons: RejectReason[] = [];
  const add = (r: RejectReason) => {
    const same = reasons.find((x) => x.id === r.id && x.store === r.store);
    if (!same) reasons.push(r);
    else if (!same.ref.includes(r.ref)) same.ref += `, ${r.ref.replace('Guideline ', '')}`;
  };

  if (message && store !== 'google') {
    for (const code of new Set([...message.matchAll(/\bITMS-(\d{5})\b/g)].map((m) => m[1]!))) {
      const known = UPLOAD_CODES[code] ?? { id: `upload-${code}`, title: 'Apple’s upload check stopped the build', meaning: 'This comes from an automatic check right after upload, not from a reviewer. The sentence after the code says what’s wrong.', evidence: [], steps: ['Read the sentence after the code, fix it, raise the build number and upload again.', 'If the build came from an old Xcode, update Xcode first.'] };
      add(toReason(known, 'apple', `ITMS-${code}`, 'https://developer.apple.com/documentation/bundleresources/privacy-manifest-files', evidence, checked));
      if (!/privacy|tracking/.test(known.id)) reasons.at(-1)!.url = 'https://developer.apple.com/help/app-store-connect/';
    }
    const sections = guidelineSections(message);
    for (const s of sections) {
      const part = APPLE_PART[s.ref[0]!]!;
      const rules = rulesForGuideline(s.ref, s.text);
      for (const r of rules) add(toReason(r, 'apple', `Guideline ${s.ref}`, GUIDELINES + part[1], evidence, checked));
      if (!rules.length) {
        add(
          toReason(
            {
              id: `guideline-${s.ref}`,
              title: `${part[0]}: we don’t have a plain explanation for this one`,
              meaning: 'We know the guideline number but have no rule for it yet, so we won’t guess. The official text explains it.',
              evidence: [],
              steps: [`Open the official page and search for ${bare(s.ref)}.`, 'If the message still isn’t clear, reply in App Store Connect and ask which screen or feature they mean.'],
            },
            'apple',
            `Guideline ${s.ref}`,
            GUIDELINES + part[1],
            evidence,
            checked,
          ),
        );
      }
    }
  }
  if (message && store !== 'apple' && !reasons.length) {
    for (const r of RULES) if (r.google?.test(message)) add(toReason(r, 'google', r.policy![0], play(r.policy![1]), aboutThese(message, evidence), checked));
    // Broad policies say nothing new once a specific one matched.
    const broad = ['user-data', 'metadata', 'deceptive', 'privacy-policy'];
    for (const id of broad) {
      const i = reasons.findIndex((r) => r.id === id);
      const about = { 'privacy-policy': ['data-safety', 'account-deletion', 'android-permission', 'user-data', 'kids'], deceptive: ['metadata', 'copycat'], metadata: ['copycat'], 'user-data': ['android-permission', 'data-safety', 'account-deletion'] }[id]!;
      const named = { 'privacy-policy': /(missing|invalid|no|add|valid|broken|provide)\b.{0,40}privacy policy|privacy policy.{0,60}(missing|invalid|not |broken|required|link|url)/i }[id];
      if (i >= 0 && reasons.some((r) => about.includes(r.id)) && !named?.test(message)) reasons.splice(i, 1);
    }
  }
  // Apple messages without a guideline number: use the clearest words only.
  if (message && !reasons.length && store !== 'google') {
    for (const r of RULES) if (r.apple && r.words?.test(message)) add(toReason(r, 'apple', `Guideline ${r.apple[0]}`, GUIDELINES + APPLE_PART[r.apple[0]![0]!]![1], evidence, checked));
    reasons.splice(3);
  }

  const order: RejectVerdict[] = ['found', 'probably', 'store', 'unchecked'];
  reasons.sort((a, b) => order.indexOf(a.verdict) - order.indexOf(b.verdict));
  const used = new Set(reasons.flatMap((r) => r.evidence));
  const forStore = store ?? reasons[0]?.store;
  const also = evidence.filter((e) => !used.has(e) && !ALSO_SKIP.has(e.id) && (!forStore || !e.store || e.store === forStore)).sort((a, b) => Number(b.strength === 'sure') - Number(a.strength === 'sure'));
  return { project: input.project?.name, store: forStore, checkedCode: checked, notAnApp: !!facts && !facts.isApp, partial: input.project?.partial, hasMessage: !!message, reasons, also, reply: draftReply(reasons), checkedOn: POLICY_CHECKED };
}

export const storeName = (s: Store | undefined) => (s === 'apple' ? 'App Store' : s === 'google' ? 'Google Play' : 'the store');

/** One line that says where things stand, without promising more than we know. */
export function rejectHeadline(r: RejectReport): string {
  const n = r.reasons.length;
  if (!n) {
    if (r.hasMessage) return 'We couldn’t tell the reason from this message';
    return r.also.length ? `${r.also.length} ${r.also.length === 1 ? 'thing' : 'things'} in the code could get this app rejected` : 'Nothing in the code we know stores reject';
  }
  const found = r.reasons.filter((x) => x.verdict === 'found').length;
  const probably = r.reasons.filter((x) => x.verdict === 'probably').length;
  const lead = n === 1 ? 'One reason' : `${n} reasons`;
  if (!r.checkedCode) return `${lead} in the message`;
  if (found) return `${lead} in the message, ${found === n ? (n === 1 ? 'and we found it in your code' : 'all found in your code') : `${found} found in your code`}`;
  if (probably) return `${lead} in the message, and a likely cause in your code`;
  return `${lead} in the message, but the cause isn’t in your code`;
}

function draftReply(reasons: RejectReason[]): string {
  if (!reasons.length) return '';
  const list = [...reasons].sort((a, b) => a.ref.localeCompare(b.ref, 'en', { numeric: true }));
  const google = list[0]!.store === 'google';
  return [
    google ? 'Hello Google Play team,' : 'Hello App Review team,',
    '',
    `Thank you for the review. ${list.length === 1 ? 'Here is what we did' : 'Here is what we did for each point'}:`,
    '',
    ...list.flatMap((r) => [`${r.ref}: ${r.reply}`, '']),
    google ? 'The changes are in version [version code], on all active tracks.' : 'The changes are in build [number].',
    'If anything is still unclear, please tell us which screen you mean and we’ll fix it right away.',
    '',
    'Thank you,',
    '[Your name]',
  ].join('\n');
}

/** One prompt for an AI coding tool, covering everything found in the code. */
export function rejectionPrompt(r: RejectReport): string {
  const items = [...new Set([...r.reasons.flatMap((x) => x.evidence), ...r.also])];
  if (!items.length) return '';
  return [
    `My app was rejected by ${storeName(r.store)}. These problems were found in its code. Work through them in order. For each one, check that it’s real first, make the smallest fix, and tell me what you changed. Don’t remove features without asking me.`,
    '',
    ...items.map((e, i) => `${i + 1}. ${e.title}${e.path ? ` (${e.path}${e.line ? `:${e.line}` : ''})` : ''}\n${e.prompt}`),
    '',
    'When you’re done, list what I still have to do by hand in App Store Connect or Play Console.',
  ].join('\n');
}
