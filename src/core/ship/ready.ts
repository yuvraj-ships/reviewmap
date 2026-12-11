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
const ANALYTICS = /plausible\.io|@vercel\/analytics|posthog|googletagmanager|gtag\(|google-analytics|umami|mixpanel|amplitude|segment\.(com|io)|@segment\/|fathom|simpleanalytics|cloudflareinsights|clarity\.ms|@microsoft\/clarity|pirsch|matomo|firebase\/analytics|getAnalytics\(|posthog-js|@amplitude|heap\.io/i;
const ERRORS = /@sentry\/|sentry_sdk|sentry-sdk|Sentry\.init|logrocket|bugsnag|@highlight-run|highlight\.io|rollbar|honeybadger|@datadog\/browser|dd-trace|newrelic|raygun|trackjs|appsignal|firebase\/crashlytics|crashlytics|posthog\.captureException|captureException\(/i;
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
  const flutter = files.some((f) => /(^|\/)pubspec\.yaml$/.test(f.path) && /\bflutter\b/.test(f.text));
  const mobile = (stack.mobile || flutter) && !stack.next;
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
  const privacy = hasPath(/privacy/i) ?? find(/(href|to|path)\s*[=:]\s*\{?\s*["'`][^"'`]*privacy|["'`]\/privacy(-policy)?["'`/]|<PrivacyPolicy/i, src.concat(html));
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
  const terms = hasPath(/(^|\/|-)(terms|tos)(\/|\.|-|$)/i) ?? find(/(href|to|path)\s*[=:]\s*\{?\s*["'`][^"'`]*(terms|\/tos\b)|["'`]\/(terms|tos)(-of-(service|use))?["'`/]|<TermsOfService/i, src.concat(html));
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

  const counted = items.filter((i) => i.status !== 'skip');
  const percent = counted.length ? Math.round((counted.filter((i) => i.status === 'pass').length / counted.length) * 100) : 100;
  return { project: project.name, percent, kind, items };
}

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
