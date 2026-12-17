/**
 * Which files to read, and what each file is: code that ships to the browser, code that runs on a
 * server, or we can't tell. That difference decides whether a key is "leaked to the world" or
 * "only in your repo".
 */
import type { Project, ProjectFile } from './types.js';

const SKIP_DIR = /(^|\/)(node_modules|bower_components|\.git|\.hg|dist|build|out|\.next|\.nuxt|\.output|\.svelte-kit|\.vercel|\.netlify|\.turbo|\.cache|\.parcel-cache|coverage|vendor|venv|\.venv|virtualenv|__pycache__|\.pytest_cache|\.mypy_cache|\.expo|\.dart_tool|\.fvm|\.symlinks|ephemeral|Pods|DerivedData|\.gradle|target|\.idea|\.vscode|\.terraform|\.wrangler|\.angular|storybook-static)(\/|$)/;
const LOCKFILE = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|poetry\.lock|Pipfile\.lock|uv\.lock|Cargo\.lock|composer\.lock|Gemfile\.lock|go\.sum|flake\.lock|deno\.lock)$/;
const READ_EXT = /\.(m?[jt]sx?|c[jt]s|vue|svelte|astro|py|rb|go|php|java|kts?|cs|rs|swift|dart|sql|rules|json|jsonc|ya?ml|toml|html?|md|mdx|ini|cfg|conf|properties|sh|bash|zsh|ps1|tf|tfvars|xml|plist|gradle|pem|key|xcprivacy|entitlements|pbxproj|swift|m|mm|arb)$/i;
const READ_NAME = /(^|\/)(requirements[\w.-]*\.txt|\.env(\.[\w.-]+)?|\.gitignore|\.npmrc|\.yarnrc(\.yml)?|\.pypirc|Dockerfile[\w.-]*|docker-compose[\w.-]*|Procfile|firestore\.rules|storage\.rules|database\.rules\.json|\.netrc|credentials|config|id_rsa|id_ed25519|id_ecdsa)$/i;
const NAME_ONLY = /\.(sqlite3?|db|db3|p12|pfx|jks|keystore|bak|dump|backup)$/i;
const MINIFIED = /\.min\.(js|css)$|\.map$|\.bundle\.js$|(^|\/)(chunk|vendor)[-.][\w-]+\.js$/i;

export const MAX_READ_BYTES = 400 * 1024;
export const MAX_FILES = 4000;

/** read: open and scan it · name: only its name matters (databases, keys) · skip: ignore. */
export function wanted(path: string): 'read' | 'name' | 'skip' {
  // .vscode is skipped, except the file that lists the agent's tools. ('.vscode/x.ts' is how folder walkers ask "go in?")
  if (/^(.*\/)?\.vscode\/(mcp\.json|x\.ts)$/.test(path) && !SKIP_DIR.test(path.replace(/(^|\/)\.vscode\/[^/]+$/, ''))) return path.endsWith('mcp.json') ? 'read' : 'name';
  if (SKIP_DIR.test(path) || LOCKFILE.test(path) || MINIFIED.test(path)) return 'skip';
  if (NAME_ONLY.test(path)) return 'name';
  if (READ_EXT.test(path) || READ_NAME.test(path)) return 'read';
  return 'skip';
}

export const isEnvFile = (p: string) => /(^|\/)\.env(\.[\w.-]+)?$/.test(p);
export const isEnvTemplate = (p: string) => /\.(example|sample|template|dist|defaults|tmpl|tpl)$|\.env\.(example|sample|template)/i.test(p);
export const isTest = (p: string) => /(^|\/)(__tests__|__mocks__|tests?|spec|specs|fixtures?|mocks?|e2e|cypress|playwright|examples?|samples?|demo|docs?)\/|\.(test|spec|stories|story)\.[\w]+$|(^|\/)(test_[^/]*|[^/]*_test|conftest)\.py$/i.test(p);
export const isDocs = (p: string) => /\.(md|mdx)$/i.test(p);

export type Side = 'client' | 'server' | 'unknown';

const SERVER_PATH =
  /(^|\/)(api|server|servers|backend|functions|lambda|lambdas|edge-functions|workers?|cron|jobs|scripts|routes\/api|app\/api|pages\/api|server\/api|netlify\/functions|supabase\/functions|convex|trpc|actions)\/|\.server\.[jt]sx?$|(^|\/)\+(page|layout)\.server\.[jt]s$|(^|\/)\+server\.[jt]s$|(^|\/)(middleware|route|server|instrumentation)\.[jt]s$|\.(py|rb|go|php|java|kt|cs|rs)$/i;
/** Paths that are server code in every framework. */
const HARD_SERVER_PATH =
  /^(api|server|backend|functions)\/|(^|\/)(supabase\/functions|netlify\/functions|pages\/api|app\/api|routes\/api|server\/api|src\/server)\/|\.server\.[jt]sx?$|(^|\/)\+(page|layout)\.server\.[jt]s$|(^|\/)\+server\.[jt]s$|(^|\/)(src\/)?(middleware|instrumentation)\.[jt]s$|\.(py|rb|go|php|java|kt|cs|rs)$/i;
const CLIENT_PATH =/(^|\/)(public|static|www|assets)\/.*\.(m?js|html?)$|\.(html?|vue|svelte)$|(^|\/)(components|hooks|contexts?|stores?|ui|views|screens|widgets)\//i;

export interface Stack {
  next: boolean;
  spa: boolean; // Vite, CRA, plain React/Vue SPAs: everything in src/ ships to the browser
  mobile: boolean; // Expo / React Native: the whole app ships to the phone
  supabase: boolean;
  firebase: boolean;
  stripe: boolean;
  ai: boolean;
  /** Flutter app (pubspec.yaml depends on flutter). */
  flutter: boolean;
  /** An Android app module (an AndroidManifest.xml). */
  android: boolean;
  /** An iOS app (Info.plist or an Xcode project). */
  ios: boolean;
  /** Any phone app: Expo / React Native, Flutter, or native Android / iOS. */
  app: boolean;
  names: string[];
}

/** Code that ships inside a phone app: Dart, Kotlin/Java under app/src/main, Swift/Objective-C, Expo config. */
const APP_PATH = /\.dart$|(^|\/)(android\/)?app\/src\/(main|release)\/|(^|\/)ios\/.*\.(swift|m|mm|plist|xcprivacy)$|\.swift$|(^|\/)app\.(json|config\.[jt]s)$|(^|\/)(android|ios)\//;
const NOT_APP = /^(functions|server|backend|api|supabase|cloud-functions|firebase\/functions)\/|(^|\/)(test|integration_test|test_driver|fastlane)\/|\.(gradle|kts|properties|pbxproj|podspec|rb|lock|sh|yml|yaml)$|(^|\/)(Podfile|Gemfile|gradlew)$/;
/** Is this file part of what gets installed on people's phones? */
export const isAppFile = (path: string, stack: Pick<Stack, 'app' | 'mobile'>) =>
  stack.app && (APP_PATH.test(path) || (stack.mobile && /\.[jt]sx?$/.test(path) && !/(^|\/)(scripts|server|api)\/|\.config\.[jt]s$/.test(path))) && !NOT_APP.test(path);

export function detectStack(files: ProjectFile[]): Stack {
  const deps = new Set<string>();
  for (const f of files) {
    if (!/(^|\/)package\.json$/.test(f.path) || /(^|\/)node_modules\//.test(f.path)) continue;
    try {
      const pkg = JSON.parse(f.text) as Record<string, Record<string, string> | undefined>;
      for (const k of ['dependencies', 'devDependencies', 'peerDependencies']) for (const d of Object.keys(pkg[k] ?? {})) deps.add(d);
    } catch {
      /* not JSON we understand */
    }
  }
  const pubspec = files.filter((f) => /(^|\/)pubspec\.yaml$/.test(f.path)).map((f) => f.text).join('\n');
  const flutter = /^\s*flutter\s*:\s*$|sdk:\s*flutter/m.test(pubspec);
  const dart = (...names: string[]) => names.some((n) => new RegExp(`^\\s+${n}\\s*:`, 'm').test(pubspec));
  const py = files.filter((f) => /(^|\/)(requirements[\w-]*\.txt|pyproject\.toml|Pipfile)$/.test(f.path)).map((f) => f.text.toLowerCase()).join('\n');
  const has = (...names: string[]) => names.some((n) => deps.has(n) || [...deps].some((d) => d.startsWith(n + '/')));
  const anyPath = (re: RegExp) => files.some((f) => re.test(f.path));
  const stack: Stack = {
    next: has('next'),
    spa: has('vite', 'react-scripts', '@vitejs/plugin-react', 'parcel', '@angular/core') && !has('next', '@sveltejs/kit', 'nuxt', '@remix-run/node', 'astro'),
    mobile: has('expo', 'react-native'),
    supabase: has('@supabase') || has('@supabase/supabase-js') || dart('supabase_flutter', 'supabase') || anyPath(/(^|\/)supabase\/(config\.toml|migrations\/)/) || py.includes('supabase'),
    firebase: has('firebase', 'firebase-admin', '@react-native-firebase/app') || dart('firebase_core') || anyPath(/(^|\/)(firebase\.json|firestore\.rules|\.firebaserc)$/),
    stripe: has('stripe', '@stripe/stripe-js', '@stripe/stripe-react-native') || dart('flutter_stripe') || py.includes('stripe'),
    ai: has('openai', '@anthropic-ai/sdk', 'ai', '@ai-sdk', '@google/generative-ai', '@google/genai', 'groq-sdk', 'replicate', '@mistralai/mistralai') || dart('google_generative_ai', 'dart_openai', 'firebase_ai', 'firebase_vertexai', 'openai_dart', 'anthropic_sdk_dart') || /openai|anthropic|google-generativeai|langchain/.test(py),
    flutter,
    android: anyPath(/(^|\/)src\/main\/AndroidManifest\.xml$/),
    ios: anyPath(/(^|\/)(Info\.plist|project\.pbxproj)$/) && anyPath(/(^|\/)ios\/|\.xcodeproj\/|\.swift$/),
    app: false,
    names: [],
  };
  stack.app = stack.mobile || flutter || ((stack.android || stack.ios) && !stack.next && !stack.spa);
  const label: [boolean, string][] = [
    [stack.next, 'Next.js'],
    [has('vite'), 'Vite'],
    [has('react-scripts'), 'Create React App'],
    [has('@sveltejs/kit'), 'SvelteKit'],
    [has('nuxt'), 'Nuxt'],
    [has('astro'), 'Astro'],
    [has('@remix-run/node', '@remix-run/react'), 'Remix'],
    [has('expo'), 'Expo'],
    [has('react-native') && !has('expo'), 'React Native'],
    [flutter, 'Flutter'],
    [stack.android && !flutter && !stack.mobile, 'Android'],
    [stack.ios && !flutter && !stack.mobile, 'iOS'],
    [has('express'), 'Express'],
    [/django/.test(py), 'Django'],
    [/flask/.test(py), 'Flask'],
    [/fastapi/.test(py), 'FastAPI'],
    [stack.supabase, 'Supabase'],
    [stack.firebase, 'Firebase'],
    [has('@prisma/client', 'prisma'), 'Prisma'],
    [has('drizzle-orm'), 'Drizzle'],
    [stack.stripe, 'Stripe'],
    [has('@clerk/nextjs', '@clerk/clerk-react'), 'Clerk'],
    [has('next-auth', '@auth/core'), 'Auth.js'],
    [stack.ai, 'AI APIs'],
  ];
  stack.names = label.filter(([on]) => on).map(([, n]) => n);
  return stack;
}

/** Does this file's code end up in the user's browser or phone? */
export function sideOf(path: string, text: string, stack: Stack): Side {
  const head = text.slice(0, 400);
  if (/^\s*(['"])use server\1/m.test(head)) return 'server';
  if (/^\s*(['"])use client\1/m.test(head)) return 'client';
  if (stack.app && isAppFile(path, stack)) return 'client';
  if (/(^|\/)(vite|next|nuxt|svelte|astro|tailwind|postcss|webpack|rollup|eslint|babel|jest|vitest|playwright|drizzle|prisma)\.config\.[\w]+$/.test(path)) return 'server';
  if (HARD_SERVER_PATH.test(path)) return 'server';
  // In a Vite/CRA app or a mobile app, everything under src/ ships to the user, even src/api/*.
  if ((stack.spa || stack.mobile) && /(^|\/)(src|app|lib|utils|services)\/.*\.[jt]sx?$/.test(path)) return 'client';
  if (SERVER_PATH.test(path)) return 'server';
  if (stack.mobile && /\.[jt]sx?$/.test(path)) return 'client';
  if (CLIENT_PATH.test(path)) return 'client';
  if (/\.(jsx|tsx)$/.test(path) && !stack.next) return 'client';
  return 'unknown';
}

/** The project's own .gitignore says .env files stay out of git. */
export function ignoresEnv(files: ProjectFile[]): boolean {
  const gi = files.filter((f) => /(^|\/)\.gitignore$/.test(f.path)).map((f) => f.text).join('\n');
  return /^\s*(\/?\*{0,2}\/?\.env[\w.*-]*|\*\.env|\.env\*?)\s*$/m.test(gi);
}

export function emptyProject(name: string, source: Project['source']): Project {
  return { name, files: [], gitKnown: false, source };
}
