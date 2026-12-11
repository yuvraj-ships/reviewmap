/**
 * "Ready to launch?": not security, the things people notice in the first minute. A page title
 * that still says "Vite + React", no picture when the link is shared, no privacy policy, no way to
 * know when the app breaks. Each one is quick to fix, and each comes with a prompt.
 */
import { detectStack, isDocs, isTest } from './project.js';
import type { Project, ProjectFile } from './types.js';
import { CONFIG_FILE, loadConfig } from '../config.js';

export type ReadyStatus = 'pass' | 'fail' | 'skip';

export interface ReadyItem {
  id: string;
  title: string;
  status: ReadyStatus;
  /** Why it matters, in plain words. */
  why: string;
  /** What we found, or what's missing. */
  found: string;
  fix: string;
  prompt: string;
  path?: string;
}

export interface ReadyReport {
  project: string;
  /** Share of the items that apply which are done, 0 to 100. */
  percent: number;
  kind: 'web' | 'api' | 'mobile';
  items: ReadyItem[];
}

const DEFAULT_TITLE = /^(vite \+ (react|vue|svelte|preact|lit|ts)( \+ ts)?|vite app|react app|create next app|my (app|v0 project)|sveltekit app|nuxt app|astro|document|untitled|home|index|app|lovable( app)?|bolt( app)?|v0 app|replit|title)$/i;
const ANALYTICS = /plausible\.io|@vercel\/analytics|posthog|googletagmanager|gtag\(|google-analytics|umami|mixpanel|amplitude|segment\.(com|io)|@segment\/|fathom|simpleanalytics|cloudflareinsights|clarity\.ms|@microsoft\/clarity|pirsch|matomo|firebase\/analytics|getAnalytics\(|posthog-js|@amplitude|heap\.io|firebase_analytics|@react-native-firebase\/analytics|posthog_flutter|mixpanel_flutter|amplitude_flutter|expo-insights|aptabase|telemetrydeck/i;
const ERRORS = /@sentry\/|sentry_sdk|sentry-sdk|Sentry\.init|logrocket|bugsnag|@highlight-run|highlight\.io|rollbar|honeybadger|@datadog\/browser|dd-trace|newrelic|raygun|trackjs|appsignal|firebase\/crashlytics|crashlytics|posthog\.captureException|captureException\(|sentry_flutter|sentry_dart|io\.sentry|SentrySDK|embrace|instabug|bugsee/i;
const ENV_READ = /process\.env\.(?!NODE_ENV\b|PORT\b|CI\b|VERCEL\b)[A-Z]\w+|import\.meta\.env\.(?!MODE\b|DEV\b|PROD\b|SSR\b|BASE_URL\b)[A-Z]\w+|os\.environ(\.get)?[[(]\s*["'][A-Z]|os\.getenv\(\s*["'][A-Z]|Deno\.env\.get\(|\$env\/static\/private|\$env\/dynamic/;

const code = (p: string) => `\`${p}\``;
/** Build output (esbuild/tsup/webpack bundles) names every library inside it; it says nothing about the app. */
const bundled = (text: string) => (text.match(/^\/\/ (src|node_modules|\.\.)\/[\w@/.-]+\.m?[jt]sx?$/gm)?.length ?? 0) >= 3 || /__webpack_require__|__commonJS\(|createRequire\(import\.meta\.url\)[\s\S]{0,200}__require/.test(text.slice(0, 5000)) || text.split('\n', 20).some((l) => l.length > 3000);

export function checkReadiness(project: Project): ReadyReport {
  const stack = detectStack(project.files);
  // Skip tests, build output, and this check's own source (it names every library it looks for).
  const config = loadConfig(project.files.find((f) => f.path === CONFIG_FILE)?.text);
  const files = project.files.filter((f) => !config.ignored(f.path) && !isTest(f.path) && !/(^|\/)(node_modules|dist|build)\//.test(f.path) && !f.text.includes('export function checkReadiness(') && !bundled(f.text));
  const src = files.filter((f) => !isDocs(f.path));
  const find = (re: RegExp, list: ProjectFile[] = src) => list.find((f) => re.test(f.text));
  const hasPath = (re: RegExp) => files.find((f) => re.test(f.path));
  const manifests = files.filter((f) => /(^|\/)(package\.json|requirements[\w.-]*\.txt|pyproject\.toml|Pipfile|pubspec\.yaml|Gemfile|go\.mod|composer\.json)$/.test(f.path));
  const LOADS = /^\s*(import\b|from\s+[\w.]+\s+import\b|export\s+\*?\s*\{?.*\bfrom\b)|require\(|import\(|<script|\.init\(|gtag\(|<Analytics|<SpeedInsights|sentry_sdk\.init/;
  /** A library that's installed, imported or loaded by a script tag (not just named in a string). */
  const uses = (re: RegExp) =>
    manifests.find((f) => re.test(f.text)) ??
    files.find((f) => !manifests.includes(f) && !isDocs(f.path) && f.text.split('\n').some((l) => LOADS.test(l) && re.test(l)));
  const names = new Set(stack.names);
  const sveltekit = names.has('SvelteKit');
  const nuxt = names.has('Nuxt');
  const astro = names.has('Astro');
  const remix = names.has('Remix');
  const html = files.filter((f) => /\.html?$/i.test(f.path) && !/(^|\/)(coverage|docs?|examples?|test)\//.test(f.path));
  const pages = [...html, ...src.filter((f) => /\.(astro|vue|svelte|[jt]sx)$/.test(f.path))];
  const web = stack.next || stack.spa || sveltekit || nuxt || astro || remix || html.length > 0;
  const flutter = stack.flutter;
  const mobile = stack.app;
  const kind: ReadyReport['kind'] = mobile ? 'mobile' : web ? 'web' : 'api';
  const isWeb = kind === 'web';

  const collects = stack.supabase || stack.firebase || stack.stripe || names.has('Clerk') || names.has('Auth.js') || !!find(/type=["']email["']|\b(signUp|signIn|signInWith\w+|createUserWithEmailAndPassword)\(|login_required|LoginRequiredMixin/) || !!uses(ANALYTICS);
  const items: ReadyItem[] = [];
  const add = (x: Omit<ReadyItem, 'status'> & { ok: boolean; applies?: boolean }) => {
    const { ok, applies = true, ...rest } = x;
    items.push({ ...rest, status: !applies ? 'skip' : ok ? 'pass' : 'fail' });
  };

  // ------------------------------------------------------------------ page title
  const titles = [
    ...pages.flatMap((f) => [...f.text.matchAll(/<title[^>]*>([^<{]*)<\/title>/gi)].map((m) => ({ f, t: m[1]!.trim() }))),
    ...src.flatMap((f) => [...f.text.matchAll(/(?:export\s+const\s+metadata[\s\S]{0,200}?|useHead\(\s*\{[\s\S]{0,200}?|useSeoMeta\(\s*\{[\s\S]{0,200}?)\btitle\s*:\s*["'`]([^"'`]*)["'`]/g)].map((m) => ({ f, t: m[1]!.trim() }))),
  ];
  const metaTitle = find(/(export\s+const\s+metadata|generateMetadata|useHead|useSeoMeta|<svelte:head>|export\s+(const|function)\s+meta\b|head\s*:\s*\{)[\s\S]{0,600}title\s*[:=]/);
  const realTitle = titles.find((x) => x.t && !DEFAULT_TITLE.test(x.t));
  const defaultTitle = titles.find((x) => !x.t || DEFAULT_TITLE.test(x.t));
  add({
    id: 'title',
    title: 'A real page title',
    ok: !!realTitle || (!!metaTitle && !defaultTitle),
    applies: isWeb,
    why: 'The title is what people see on the browser tab, in Google and in bookmarks. “Vite + React” tells them nothing.',
    found: realTitle ? `“${realTitle.t}” in ${realTitle.f.path}` : defaultTitle ? `The title is still “${defaultTitle.t || '(empty)'}” in ${defaultTitle.f.path}` : 'No page title found.',
    fix: 'Set a title that says what the app is, like “Name: what it does”.',
    prompt: `My app's page title ${defaultTitle ? `is still the default "${defaultTitle.t}" (in ${code(defaultTitle.f.path)})` : 'is missing'}. Please set a clear title in the form "<App name>: <what it does in a few words>", using the way this framework sets titles${stack.next ? ' (the metadata export in app/layout)' : ''}. Ask me for the app name if you can't tell it from the code.`,
    path: defaultTitle?.f.path,
  });

  // ------------------------------------------------------------------ description
  const DEFAULT_DESC = /generated by create (next|vite|react) app|^web site created using create-react-app$|^a sveltekit app$/i;
  const descText = (f: ProjectFile) => /<meta[^>]+name=["']description["'][^>]+content=["']([^"']{10,})|description\s*:\s*["'`]([^"'`]{10,})/.exec(f.text);
  const descFiles = pages.concat(src.filter((f) => /layout|head|seo|meta|root|app\.|_app|_document|nuxt\.config|astro\.config/i.test(f.path)));
  const descDefault = descFiles.find((f) => { const m = descText(f); return m && DEFAULT_DESC.test((m[1] ?? m[2] ?? '').trim()); });
  const desc = descFiles.find((f) => { const m = descText(f); return m && !DEFAULT_DESC.test((m[1] ?? m[2] ?? '').trim()); }) ?? find(/name:\s*["']description["']/, descFiles);
  add({
    id: 'description',
    title: 'A description for Google and link previews',
    ok: !!desc,
    applies: isWeb,
    why: 'Google shows it under your title, and chat apps show it under the link. Without one they make up a line from whatever text is on the page.',
    found: desc ? `Found in ${desc.path}` : descDefault ? `Still the default “Generated by create…” text in ${descDefault.path}` : 'No meta description found.',
    fix: 'Add a one-sentence description (about 150 characters) of what the app does and who it’s for.',
    path: descDefault?.path,
    prompt: 'My app has no real meta description. Please add one (about 150 characters, plain words: what it does and who it is for) in the place this framework uses for page metadata, and use the same text for og:description.',
  });

  // ------------------------------------------------------------------ preview image
  const ogFile = hasPath(/(^|\/)(opengraph-image|twitter-image)\.(png|jpe?g|tsx?|jsx?)$|(^|\/)(public|static)\/(og|social|share|preview|card)[\w-]*\.(png|jpe?g|webp)$/i);
  const ogTag = find(/og:image|twitter:image|openGraph\s*:\s*\{[\s\S]{0,400}images|ogImage/);
  add({
    id: 'preview',
    title: 'A picture when the link is shared',
    ok: !!(ogTag || ogFile),
    applies: isWeb,
    why: 'When someone posts your link on X, WhatsApp, Slack or LinkedIn, this image is what makes people click. Without it you get a plain grey link.',
    found: ogTag ? `Set in ${ogTag.path}` : ogFile ? `Image file: ${ogFile.path}` : 'No og:image or twitter:image found.',
    fix: 'Make a 1200×630 image with the app name and one line about it, and add og:image and twitter:card tags.',
    prompt: `My app has no link preview image. Please add Open Graph and Twitter card tags (og:title, og:description, og:image, og:url, twitter:card=summary_large_image) in the place this framework uses for metadata${stack.next ? ' (or add an app/opengraph-image.tsx that draws the image)' : ''}, pointing og:image at a 1200x630 image at /og.png with an absolute URL. Tell me what to put in the image.`,
  });

  // ------------------------------------------------------------------ favicon
  const iconFile = hasPath(/(^|\/)(favicon\.(ico|svg|png)|apple-touch-icon[\w-]*\.png|icon\.(png|svg|ico|tsx?|jsx?)|app\/icon\d*\.\w+|android-chrome[\w-]*\.png)$/i);
  const iconTag = find(/rel=["'](shortcut )?icon["'][^>]*href=["'](?![^"']*vite\.svg)[^"']+|icons\s*:\s*\{|icon\s*:\s*["'`][^"'`]+\.(png|svg|ico)/, pages.concat(src));
  const viteIcon = find(/rel=["']icon["'][^>]*vite\.svg/, html);
  add({
    id: 'favicon',
    title: 'Your own icon on the browser tab',
    ok: (!!iconFile || !!iconTag) && !(viteIcon && !iconTag),
    applies: isWeb,
    why: 'The tab icon is how people find your app among twenty open tabs. The default Vite or Next.js logo looks unfinished.',
    found: viteIcon && !iconTag ? `Still the default vite.svg in ${viteIcon.path}` : iconFile ? `Icon file: ${iconFile.path}` : iconTag ? `Set in ${iconTag.path}` : 'No favicon found.',
    fix: 'Add a favicon (a 32×32 PNG or an SVG) and an apple-touch-icon (180×180).',
    prompt: 'My app still uses the default favicon (or none). Please set up a favicon.svg (or favicon.ico), a 180x180 apple-touch-icon.png and the link tags for them, the way this framework expects. Tell me which image files I need to provide.',
    path: viteIcon?.path,
  });

  // ------------------------------------------------------------------ mobile viewport
  const plainHtml = isWeb && !stack.next && !nuxt && !remix;
  const viewport = find(/<meta[^>]+name=["']viewport["']/, html.concat(src.filter((f) => /app\.html$/.test(f.path))));
  add({
    id: 'viewport',
    title: 'Works on phones',
    ok: !!viewport,
    applies: plainHtml && (html.length > 0 || sveltekit),
    why: 'Without the viewport tag, phones show a tiny zoomed-out desktop page. Most people will open your link on a phone.',
    found: viewport ? `Viewport tag in ${viewport.path}` : 'No <meta name="viewport"> tag found.',
    fix: 'Add <meta name="viewport" content="width=device-width, initial-scale=1"> to the <head>.',
    prompt: 'My HTML has no viewport meta tag, so it looks tiny on phones. Please add <meta name="viewport" content="width=device-width, initial-scale=1"> to the head of every HTML entry page.',
  });

  // ------------------------------------------------------------------ 404 page
  const router = find(/react-router|@tanstack\/react-router|vue-router|wouter|createBrowserRouter|<Routes|<Router/);
  const notFound =
    hasPath(/(^|\/)(app\/(.*\/)?not-found|pages\/404|src\/routes\/\+error|error|404)\.(tsx?|jsx?|vue|svelte|astro|html?|mdx?)$/i) ??
    find(/path\s*[:=]\s*["'](\*|\*\*|\/\*)["']|<Route[^>]+path=["']\*["']|NotFound|not_found_handler|handler404|@app\.errorhandler\(\s*404|exception_handler\(\s*404/);
  add({
    id: 'not-found',
    title: 'A friendly “page not found”',
    ok: !!notFound,
    applies: isWeb && (stack.next || sveltekit || nuxt || astro || remix || !!router || html.length > 1),
    why: 'Old links, typos and shared URLs will hit pages that don’t exist. A blank screen or a raw error looks broken; a 404 page with a link home keeps people.',
    found: notFound ? `Found: ${notFound.path}` : 'No 404 page or catch-all route found.',
    fix: stack.next ? 'Add app/not-found.tsx with a short message and a link home.' : 'Add a catch-all route (or a 404 page) with a short message and a link home.',
    prompt: `My app has no "page not found" page. Please add one ${stack.next ? '(app/not-found.tsx)' : sveltekit ? '(src/routes/+error.svelte)' : nuxt ? '(error.vue)' : router ? '(a catch-all route at the end of the router)' : '(404.html)'} that matches the app's look, says the page doesn't exist in one friendly line, and links back to the home page.`,
  });

  // ------------------------------------------------------------------ privacy policy and terms
  const privacy = hasPath(/privacy/i) ?? find(/(href|to|path)\s*[=:]\s*\{?\s*["'`][^"'`]*privacy|["'`]\/privacy(-policy)?["'`/]|["'`]https?:\/\/[^"'`\s]*privacy|<PrivacyPolicy/i, src.concat(html));
  add({
    id: 'privacy',
    title: 'A privacy policy',
    ok: !!privacy,
    applies: collects || mobile,
    why: mobile
      ? 'The App Store and Google Play reject apps without a privacy policy link.'
      : 'You collect personal data (logins, emails, payments or analytics). The law in the EU, UK, California and India expects a privacy policy, and Google sign-in and Stripe ask for one.',
    found: privacy ? `Found: ${privacy.path}` : 'No privacy page or link found.',
    fix: 'Add a /privacy page: what you collect, why, who you share it with (your hosting, auth, payments, analytics), and how to ask for deletion. Link it in the footer.',
    prompt: `My app needs a privacy policy page. Please add a /privacy page in plain English that lists what personal data this app collects (look at the code: ${[stack.supabase && 'Supabase', stack.firebase && 'Firebase', stack.stripe && 'Stripe', names.has('Clerk') && 'Clerk', uses(ANALYTICS) && 'analytics'].filter(Boolean).join(', ') || 'sign-up, forms and analytics'}), why, which services receive it, how long it's kept and how to ask for deletion, with a placeholder contact email. Link it from the footer. Mark it clearly as a draft for me to review.`,
  });
  const terms = hasPath(/(^|\/|-)(terms|tos)(\/|\.|-|$)/i) ?? find(/(href|to|path)\s*[=:]\s*\{?\s*["'`][^"'`]*(terms|\/tos\b)|["'`]\/(terms|tos)(-of-(service|use))?["'`/]|["'`]https?:\/\/[^"'`\s]*\/(terms|tos)\b|<TermsOfService/i, src.concat(html));
  add({
    id: 'terms',
    title: 'Terms of service',
    ok: !!terms,
    applies: stack.stripe || (collects && (stack.supabase || stack.firebase || names.has('Clerk') || names.has('Auth.js'))),
    why: stack.stripe ? 'You take payments. Stripe and app stores expect terms that cover refunds and cancellations, and they protect you in a dispute.' : 'People create accounts. Terms say what they may and may not do, and let you close abusive accounts.',
    found: terms ? `Found: ${terms.path}` : 'No terms page or link found.',
    fix: 'Add a /terms page (what the service is, acceptable use, refunds if you charge, limits of liability) and link it in the footer and at sign-up.',
    prompt: `My app needs a terms of service page. Please add a /terms page in plain English covering what the service is, acceptable use, account termination${stack.stripe ? ', billing, refunds and cancellation' : ''}, and limitation of liability, with placeholders for my name and contact. Link it from the footer and the sign-up form. Mark it clearly as a draft for me to review.`,
  });

  // ------------------------------------------------------------------ error tracking and analytics
  const errors = uses(ERRORS);
  add({
    id: 'errors',
    title: 'You find out when it breaks',
    ok: !!errors,
    why: 'Most people who hit an error just leave; they don’t tell you. Error tracking emails you the error and the line it came from.',
    found: errors ? `Found in ${errors.path}` : 'No error tracking (Sentry, LogRocket, Bugsnag…) found.',
    fix: 'Add Sentry (free tier is enough to start) to both the frontend and the server.',
    prompt: `My app has no error tracking. Please add Sentry using its official setup for ${stack.names.filter((n) => !['Supabase', 'Firebase', 'Stripe', 'AI APIs', 'Prisma', 'Drizzle'].includes(n)).join(' + ') || (flutter ? 'Flutter' : 'this framework')}, reading the DSN from an environment variable, with errors only (no session replay) to stay on the free tier. Add the variable to .env.example.`,
  });
  const analytics = uses(ANALYTICS);
  add({
    id: 'analytics',
    title: 'You can see if anyone uses it',
    ok: !!analytics,
    applies: isWeb || mobile,
    why: 'After launch day you’ll want to know: did anyone come, from where, and did they sign up? Without analytics you’re guessing.',
    found: analytics ? `Found in ${analytics.path}` : 'No analytics found.',
    fix: 'Add a privacy-friendly analytics tool (Plausible, Umami, PostHog or Vercel Analytics). Most need no cookie banner.',
    prompt: `My app has no analytics. Please add ${stack.next ? 'Vercel Analytics (@vercel/analytics)' : 'Plausible or Umami (a single script tag)'} so I can see visits and where they come from, without cookies. Keep it out of development builds.`,
  });

  // ------------------------------------------------------------------ search engines
  const robots = hasPath(/(^|\/)(robots\.txt|robots\.(ts|js)|sitemap[\w-]*\.(xml|ts|js))$/i) ?? find(/sitemap|@nuxtjs\/sitemap|@astrojs\/sitemap|next-sitemap/, files.filter((f) => /package\.json$|config\./.test(f.path)));
  add({
    id: 'robots',
    title: 'Google can find it',
    ok: !!robots,
    applies: isWeb,
    why: 'A robots.txt and a sitemap tell Google which pages to list. Without them, new sites can take weeks to show up.',
    found: robots ? `Found: ${robots.path}` : 'No robots.txt or sitemap found.',
    fix: 'Add robots.txt (allow everything, link the sitemap) and a sitemap.xml with your public pages.',
    prompt: `My app has no robots.txt or sitemap. Please add a robots.txt that allows crawling and points to the sitemap, and a sitemap${stack.next ? ' (app/sitemap.ts and app/robots.ts)' : '.xml'} listing the public pages. Keep logged-in pages out of it. Use a SITE_URL setting for the domain.`,
  });

  // ------------------------------------------------------------------ env example
  const envRead = find(ENV_READ);
  const envExample = hasPath(/(^|\/)\.env\.(example|sample|template|dist)$|(^|\/)env\.example$|(^|\/)example\.env$/i);
  add({
    id: 'env-example',
    title: 'A list of the settings it needs',
    ok: !!envExample,
    applies: !!envRead,
    why: 'Your app reads keys and settings from the environment. Without an .env.example, deploying it (or a new teammate setting it up) means hunting through the code for every name.',
    found: envExample ? `Found: ${envExample.path}` : envRead ? `The code reads environment variables (for example in ${envRead.path}), but there's no .env.example.` : 'The code doesn’t read environment variables.',
    fix: 'Add .env.example with every variable name the app reads, and empty values.',
    prompt: 'Please create a .env.example that lists every environment variable this code reads, with empty values and a short comment for each saying what it is and where to get it. Never copy real values from my .env.',
    path: envRead?.path,
  });

  // ------------------------------------------------------------------ contact
  const contact = find(/mailto:|["'`]\/(contact|support|feedback|help)["'`/]|discord\.gg\/|crisp\.chat|widget\.intercom|tawk\.to|tally\.so|formspree\.io|github\.com\/[\w-]+\/[\w.-]+\/issues/i, src.filter((f) => !/\.json$/.test(f.path)).concat(html));
  add({
    id: 'contact',
    title: 'A way to reach you',
    ok: !!contact,
    applies: isWeb || mobile,
    why: 'When something goes wrong (a payment, a lost account, a bug) people need somewhere to write. Without it they post about it instead.',
    found: contact ? `Found in ${contact.path}` : 'No contact link, support page or feedback form found.',
    fix: 'Add a contact email or a feedback link to the footer.',
    prompt: 'My app has no way for users to contact me. Please add a small "Contact" or "Feedback" link in the footer (a mailto: link with a placeholder address I will replace).',
  });

  if (mobile) {
    const before = items.length;
    mobileItems(project, files, stack, add, collects);
    // For an app, what the stores check comes first.
    items.unshift(...items.splice(before));
  }

  const counted = items.filter((i) => i.status !== 'skip');
  const percent = counted.length ? Math.round((counted.filter((i) => i.status === 'pass').length / counted.length) * 100) : 100;
  return { project: project.name, percent, kind, items };
}

/** "Ready to launch?" for websites and APIs, "Ready for the app stores?" for phone apps. */
export const readyTitle = (r: Pick<ReadyReport, 'kind'>) => (r.kind === 'mobile' ? 'Ready for the app stores?' : 'Ready to launch?');

export function readyVerdict(r: ReadyReport): string {
  const missing = r.items.filter((i) => i.status === 'fail').length;
  if (!missing) return 'Ready to launch. Everything we check for is there.';
  if (r.percent >= 75) return `Nearly ready: ${missing} small thing${missing === 1 ? '' : 's'} left.`;
  return `${missing} thing${missing === 1 ? '' : 's'} to add before you launch.`;
}

/** One prompt that adds everything that's missing. */
export function readyPrompt(r: ReadyReport): string {
  const missing = r.items.filter((i) => i.status === 'fail');
  if (!missing.length) return 'A launch readiness check found nothing missing. Please double-check the page title, link preview image and privacy policy read well, and that the 404 page links home.';
  return [
    `I'm about to launch my app. A readiness check found ${missing.length} thing${missing.length === 1 ? '' : 's'} missing. Please add them one at a time, keep the app's current look, and tell me in one line what you changed after each. Anything legal (privacy policy, terms) is a draft for me to review.`,
    '',
    ...missing.map((i, n) => `## ${n + 1}. ${i.title}\n${i.prompt}\n`),
  ].join('\n');
}

/** A share-friendly line. No paths or code. */
export function readyShareText(r: ReadyReport, url: string): string {
  return `My app is ${r.percent}% ready to launch. Free check for title, link preview, privacy policy, 404 page, error tracking and more, nothing uploaded: ${url}`;
}

// ----------------------------------------------------------------------------- phone apps: what gets apps rejected

/** Google Play's target API level for new apps and updates (Android 16, from 31 August 2026). */
export const PLAY_TARGET_SDK = 36;

type Add = (x: Omit<ReadyItem, 'status'> & { ok: boolean; applies?: boolean }) => void;

function mobileItems(project: Project, files: ProjectFile[], stack: ReturnType<typeof detectStack>, add: Add, collects: boolean) {
  const all = project.files;
  const text = (re: RegExp) => all.filter((f) => re.test(f.path));
  const gradle = text(/(^|\/)app\/build\.gradle(\.kts)?$/);
  const pbx = text(/project\.pbxproj$/);
  const expo = text(/(^|\/)app\.(json|config\.[jt]s)$/).filter((f) => /expo|"ios"|"android"|bundleIdentifier/.test(f.text));
  const pubspec = all.find((f) => /(^|\/)pubspec\.yaml$/.test(f.path));
  const manifest = all.find((f) => /(^|\/)app\/src\/main\/AndroidManifest\.xml$/.test(f.path));
  const plist = all.find((f) => /(^|\/)ios\/(Runner|[\w-]+)\/Info\.plist$/.test(f.path)) ?? all.find((f) => /(^|\/)Info\.plist$/.test(f.path) && !/Pods|Tests/.test(f.path));
  // Only real dependency names, so a word in a description or a comment doesn't count.
  const depNames = new Set<string>();
  for (const m of (pubspec?.text ?? '').matchAll(/^ {2}([a-z0-9_]+)\s*:/gm)) depNames.add(m[1]!);
  for (const f of all.filter((x) => /(^|\/)package\.json$/.test(x.path) && !/node_modules/.test(x.path))) {
    try {
      const pkg = JSON.parse(f.text) as Record<string, Record<string, string> | undefined>;
      for (const k of ['dependencies', 'devDependencies']) for (const d of Object.keys(pkg[k] ?? {})) depNames.add(d);
    } catch {
      /* not JSON we understand */
    }
  }
  const dep = (re: RegExp) => [...depNames].some((n) => new RegExp(`^(?:${re.source})`).test(n));
  const code = files.filter((f) => /\.(dart|kt|java|swift|m|[jt]sx?)$/.test(f.path));
  const inCode = (re: RegExp) => code.find((f) => re.test(f.text));
  const hasIos = stack.ios || expo.length > 0 || stack.flutter && all.some((f) => /(^|\/)ios\//.test(f.path));
  const hasAndroid = stack.android || expo.length > 0;

  // ------------------------------------------------------------------ app id
  const androidId = gradle.map((f) => /applicationId\s*=?\s*["']([\w.]+)["']/.exec(f.text)).find(Boolean)?.[1];
  const iosId = pbx.map((f) => /PRODUCT_BUNDLE_IDENTIFIER\s*=\s*"?([\w.\-$()]+)"?;/.exec(f.text)).find(Boolean)?.[1];
  const expoIds = expo.map((f) => [/bundleIdentifier["']?\s*:\s*["']([\w.-]+)/.exec(f.text)?.[1], /["']?package["']?\s*:\s*["']([\w.]+)/.exec(f.text)?.[1]]).flat().filter(Boolean) as string[];
  const ids = [androidId, iosId, ...expoIds].filter(Boolean) as string[];
  const bad = ids.find((id) => /^com\.example\b|^(com\.)?yourcompany\b|^org\.reactjs\.native\.example|^com\.(myapp|my_app|helloworld)$/i.test(id));
  add({
    id: 'app-id',
    title: 'A real app ID (not com.example)',
    ok: ids.length > 0 && !bad,
    applies: ids.length > 0 || expo.length > 0,
    why: 'Google Play refuses uploads with a com.example package name, and the ID can never be changed after the first release. It should be your domain backwards, like com.yourname.appname.',
    found: bad ? `Still “${bad}”` : ids.length ? `Using ${[...new Set(ids)].join(' and ')}` : 'No ios.bundleIdentifier or android.package in the Expo config.',
    fix: 'Pick a permanent ID like com.yourname.appname and set it for Android (applicationId) and iOS (bundle identifier).',
    prompt: `My app's ID is ${bad ? `still "${bad}"` : 'not set'}. Please change it to com.<my name>.<app name> (ask me for both) everywhere it's defined: ${stack.flutter ? 'android/app/build.gradle(.kts) applicationId and namespace, the Kotlin/Java package folders, the iOS PRODUCT_BUNDLE_IDENTIFIER in Xcode (all build configurations), and google-services files if any' : expo.length ? 'ios.bundleIdentifier and android.package in app.json' : 'the Android applicationId and the iOS bundle identifier'}. Tell me what to update in Firebase or other consoles that use the ID.`,
  });

  // ------------------------------------------------------------------ release signing
  const debugSigned = gradle.find((f) => /release\s*\{[\s\S]{0,400}?signingConfig\s*=?\s*signingConfigs\.(debug|getByName\(\s*["']debug["']\s*\))/.test(f.text));
  add({
    id: 'release-signing',
    title: 'Release builds signed with your own key',
    ok: !debugSigned,
    applies: gradle.length > 0,
    why: 'New Flutter and React Native projects sign release builds with the debug key. Google Play rejects those uploads, and the debug key is the same well-known file on every developer’s machine.',
    found: debugSigned ? `The release build uses the debug signing key in ${debugSigned.path}` : 'Release builds have their own signing config.',
    fix: 'Create an upload keystore, put its passwords in key.properties (ignored by git), and point the release build at it. Turn on Play App Signing.',
    prompt: `My Android release build is signed with the debug key (${debugSigned?.path}). Please set up release signing the standard way for this project: generate instructions for creating an upload keystore with keytool, add a release signingConfig that reads storeFile, storePassword, keyAlias and keyPassword from android/key.properties, add key.properties and *.jks to .gitignore, and use that config in the release build type.`,
    path: debugSigned?.path,
  });

  // ------------------------------------------------------------------ target SDK
  const target = gradle.map((f) => ({ f, n: Number(/targetSdk(?:Version)?\s*=?\s*(\d{2})/.exec(f.text)?.[1] ?? NaN) })).find((x) => !Number.isNaN(x.n));
  add({
    id: 'target-sdk',
    title: `Targets Android ${PLAY_TARGET_SDK - 20} (API ${PLAY_TARGET_SDK}) for Google Play`,
    ok: !target || target.n >= PLAY_TARGET_SDK,
    applies: !!target,
    why: `Since 31 August 2026, Google Play only accepts new apps and updates that target API level ${PLAY_TARGET_SDK} or higher. Older targets are blocked in the Play Console.`,
    found: target ? `targetSdk is ${target.n} in ${target.f.path}` : 'targetSdk comes from the framework.',
    fix: `Raise targetSdk to ${PLAY_TARGET_SDK} (and compileSdk with it), then test permissions, notifications and edge-to-edge screens.`,
    prompt: `My Android app targets API ${target?.n} in ${target?.f.path}. Please raise compileSdk and targetSdk to ${PLAY_TARGET_SDK}, update the Android Gradle Plugin and dependencies if needed, and list the behaviour changes between API ${target?.n} and ${PLAY_TARGET_SDK} that I should test (permissions, notifications, edge-to-edge, foreground services).`,
    path: target?.f.path,
  });

  // ------------------------------------------------------------------ app name under the icon
  const label = manifest && /android:label\s*=\s*"([^"@]+)"/.exec(manifest.text)?.[1];
  const display = plist && /<key>CFBundle(Display)?Name<\/key>\s*<string>([^<$]+)<\/string>/.exec(plist.text)?.[2];
  const ugly = [label, display].find((n) => n && (/^[a-z0-9]+(_[a-z0-9]+)+$/.test(n) || /^(my[_ ]?app|flutter[_ ]?app|example|runner|app|hello[_ ]?world)$/i.test(n)));
  add({
    id: 'app-name',
    title: 'A real name under the app icon',
    ok: !ugly,
    applies: !!(label || display),
    why: 'This is the name people see on their home screen. “my_app” or “Runner” looks unfinished and makes people uninstall.',
    found: ugly ? `Shows “${ugly}”` : `Shows “${label ?? display}”`,
    fix: 'Set android:label in AndroidManifest.xml and CFBundleDisplayName in Info.plist to your app’s name.',
    prompt: `My app shows "${ugly}" under its icon. Please set the Android label (AndroidManifest.xml android:label) and the iOS CFBundleDisplayName (Info.plist) to the real app name (ask me for it if you can't tell), keeping it under 12 characters if possible so it isn't cut off.`,
  });

  // ------------------------------------------------------------------ app icon
  const icon = dep(/flutter_launcher_icons|icons_launcher/) || expo.some((f) => /["']?icon["']?\s*:\s*["']/.test(f.text)) || all.some((f) => /mipmap-anydpi-v26\/ic_launcher\.xml$|AppIcon\.appiconset\/Contents\.json$/.test(f.path) && !stack.flutter);
  add({
    id: 'app-icon',
    title: 'Your own app icon',
    ok: icon,
    applies: stack.flutter || expo.length > 0,
    why: 'New Flutter and Expo apps ship with the default logo. Stores reject placeholder icons, and people won’t tap an app that looks like a template.',
    found: icon ? 'An icon is configured.' : stack.flutter ? 'No flutter_launcher_icons setup found. If you replaced the icons by hand, you can ignore this.' : 'No icon set in the Expo config.',
    fix: stack.flutter ? 'Add flutter_launcher_icons with a 1024×1024 PNG and run it to make every size for Android and iOS.' : 'Set "icon" (1024×1024 PNG) and android.adaptiveIcon in app.json.',
    prompt: stack.flutter
      ? 'Please set up flutter_launcher_icons (dev dependency) with an assets/icon/icon.png (1024x1024, no transparency for iOS) and an Android adaptive icon, add the config to pubspec.yaml, and tell me the command to generate the icons.'
      : 'Please set "icon" and "android.adaptiveIcon" (foregroundImage + backgroundColor) in app.json, pointing at assets/icon.png (1024x1024). Tell me what images to make.',
  });

  // ------------------------------------------------------------------ account deletion
  const accounts = collects || dep(/firebase_auth|supabase_flutter|@react-native-firebase\/auth|@clerk\/clerk-expo|expo-auth-session|amplify_auth|appwrite/) || !!inCode(/createUserWithEmailAndPassword|signUp\(|auth\.signUp|registerUser/);
  const deletion = inCode(/deleteAccount|delete_account|deleteUser|delete-account|currentUser!?\??\.delete\(\)|auth\.admin\.deleteUser|user\.delete\(\)|Delete (my )?account|deleteMyAccount/i);
  add({
    id: 'account-deletion',
    title: 'People can delete their account in the app',
    ok: !!deletion,
    applies: accounts,
    why: 'Apple (guideline 5.1.1(v)) and Google Play both require apps with sign-up to let people start deleting their account from inside the app, and Google also wants a web link for it. It’s one of the most common rejections.',
    found: deletion ? `Found in ${deletion.path}` : 'People can sign up, but nothing deletes an account.',
    fix: 'Add “Delete account” in settings: confirm, delete their data on the server, delete the login, sign them out. Add the same option on a web page for the Play listing.',
    prompt: `My app lets people sign up but has no way to delete their account, which Apple and Google require. Please add a "Delete account" option in the settings screen that asks for confirmation, then calls a backend function that deletes the user's data and their auth account (${stack.supabase ? 'Supabase: auth.admin.deleteUser in an Edge Function with the service role key' : stack.firebase ? 'Firebase: a Cloud Function, or currentUser.delete() after recent re-authentication' : 'using our auth provider'}), and signs them out. Also create a simple web page explaining how to request deletion, for the Play Store listing.`,
  });

  // ------------------------------------------------------------------ Sign in with Apple
  const social = dep(/google_sign_in|flutter_facebook_auth|@react-native-google-signin|react-native-fbsdk|expo-auth-session|sign_in_button|firebase_ui_oauth_google/) || !!inCode(/GoogleSignIn|signInWithGoogle|GoogleAuthProvider|FacebookAuthProvider|signInWithOAuth\(\s*\{?\s*provider:\s*["'](google|facebook)/);
  const apple = dep(/sign_in_with_apple|expo-apple-authentication|@invertase\/react-native-apple-authentication|firebase_ui_oauth_apple/) || !!inCode(/AppleAuthProvider|OAuthProvider\(\s*["']apple\.com|signInWithApple|provider:\s*["']apple|ASAuthorizationAppleIDProvider/);
  add({
    id: 'apple-login',
    title: 'Sign in with Apple next to Google or Facebook login',
    ok: apple,
    applies: hasIos && social,
    why: 'If the iOS app offers Google or Facebook login, Apple (guideline 4.8) requires an equally private option, and Sign in with Apple is the usual one. Without it, review sends the app back.',
    found: apple ? 'Sign in with Apple is there.' : 'Google or Facebook login, but no Sign in with Apple.',
    fix: 'Add Sign in with Apple on the iOS login screen (sign_in_with_apple for Flutter, expo-apple-authentication for Expo).',
    prompt: `My iOS app offers Google/Facebook login but not Sign in with Apple, which App Review requires (guideline 4.8). Please add Sign in with Apple to the login screen using ${stack.flutter ? 'sign_in_with_apple' : 'expo-apple-authentication'}${stack.firebase ? ' and Firebase Auth (OAuthProvider apple.com)' : stack.supabase ? ' and supabase.auth.signInWithIdToken' : ''}, add the capability to the iOS project, and tell me what to set up in the Apple Developer account.`,
  });

  // ------------------------------------------------------------------ iOS permission messages
  if (plist) {
    const needs: [RegExp, string, string][] = [
      [/image_picker|camera\b|mobile_scanner|qr_code_scanner|expo-camera|react-native-vision-camera|expo-image-picker|react-native-image-picker/, 'NSCameraUsageDescription', 'camera'],
      [/image_picker|photo_manager|expo-image-picker|expo-media-library|react-native-image-picker/, 'NSPhotoLibraryUsageDescription', 'photo library'],
      [/geolocator|location\b|google_maps_flutter|expo-location|react-native-geolocation|react-native-maps/, 'NSLocationWhenInUseUsageDescription', 'location'],
      [/record\b|flutter_sound|speech_to_text|audio_waveforms|expo-av|react-native-audio|react-native-voice/, 'NSMicrophoneUsageDescription', 'microphone'],
      [/contacts_service|flutter_contacts|expo-contacts|react-native-contacts/, 'NSContactsUsageDescription', 'contacts'],
      [/local_auth|expo-local-authentication|react-native-biometrics/, 'NSFaceIDUsageDescription', 'Face ID'],
    ];
    const missing = needs.filter(([re, key]) => dep(re) && !plist.text.includes(`<key>${key}</key>`));
    add({
      id: 'ios-permissions',
      title: 'iOS permission messages',
      ok: missing.length === 0,
      applies: needs.some(([re]) => dep(re)),
      why: 'iOS shows your message when the app asks for the camera, photos or location. If it’s missing, the app crashes the moment it asks, and App Review rejects it. Vague text like “needs access” gets rejected too.',
      found: missing.length ? `Missing in ${plist.path}: ${missing.map(([, k]) => k).join(', ')}` : 'Every permission the app uses has a message.',
      fix: 'Add each missing key to Info.plist with a sentence that says why, like “Take a photo of your receipt to add it to your expenses.”',
      prompt: `My iOS Info.plist (${plist.path}) is missing ${missing.map(([, k, what]) => `${k} (${what})`).join(', ')}, which the app's packages need. Please add each key with a specific, user-facing reason based on how the app actually uses it (look at the code), not generic text like "This app needs access".`,
      path: plist.path,
    });
  }

  // ------------------------------------------------------------------ privacy manifest
  const nativeIos = stack.ios && !stack.mobile;
  const manifestFile = all.find((f) => /PrivacyInfo\.xcprivacy$/.test(f.path) && !/Pods|\.symlinks/.test(f.path));
  add({
    id: 'privacy-manifest',
    title: 'An iOS privacy manifest',
    ok: !!manifestFile,
    applies: nativeIos,
    why: 'Apple needs a PrivacyInfo.xcprivacy that says which “required reason” APIs the app uses (saved settings, file timestamps, disk space…) and what data it collects. Uploads without one get an ITMS-91053 rejection email.',
    found: manifestFile ? `Found: ${manifestFile.path}` : 'No PrivacyInfo.xcprivacy in the iOS app.',
    fix: 'Add PrivacyInfo.xcprivacy to the app target (Xcode → New File → App Privacy) and list the APIs and data types the app uses.',
    prompt: `My iOS app has no privacy manifest. Please add ios/${stack.flutter ? 'Runner' : '<app target>'}/PrivacyInfo.xcprivacy to the app target with NSPrivacyAccessedAPITypes for the required-reason APIs this app and its plugins use (for example UserDefaults: CA92.1 if it uses shared_preferences / AsyncStorage), NSPrivacyCollectedDataTypes matching what we collect, and NSPrivacyTracking false unless we track. Explain each entry so I can check it.`,
  });

  // ------------------------------------------------------------------ handles no internet
  const net = dep(/connectivity_plus|internet_connection_checker|@react-native-community\/netinfo|expo-network/) || !!inCode(/SocketException|NetworkError|isConnected|ConnectivityResult|NetInfo|onlineManager|URLError\.notConnectedToInternet|UnknownHostException/);
  add({
    id: 'offline',
    title: 'Says something useful when there’s no internet',
    ok: net,
    applies: hasAndroid || hasIos,
    why: 'Phones lose signal in lifts, trains and basements. An app that spins forever or shows a raw error there gets one-star reviews, and App Review tests it on bad networks.',
    found: net ? 'The app checks for network errors or connectivity.' : 'Nothing handles being offline or a failed request.',
    fix: 'Catch network errors around requests and show a friendly “You’re offline, try again” with a retry button.',
    prompt: `My app doesn't handle being offline. Please add a small, consistent way to handle network failures: catch connection errors around API calls, show a friendly offline message with a Retry button instead of an endless spinner or raw error, and ${stack.flutter ? 'use connectivity_plus' : 'use @react-native-community/netinfo'} to show a banner when the connection drops.`,
  });
}
