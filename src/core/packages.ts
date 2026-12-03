/**
 * Made-up packages ("slopsquatting"). AI tools sometimes import or install packages that don't
 * exist, or misspell a popular one. Attackers register those names and fill them with malware.
 * This file finds the dependencies in a project, spots likely misspellings offline, and (when
 * allowed to go online) asks npm or PyPI whether a package is real, popular and not brand new.
 */

export type Ecosystem = 'npm' | 'pypi';

export interface Dep {
  name: string;
  eco: Ecosystem;
  /** Where it is declared. */
  path: string;
  line?: number;
  /** The version spec, when there is one. */
  spec?: string;
  dev?: boolean;
}

/** What a registry said about a package. */
export interface RegistryInfo {
  exists: boolean;
  /** Downloads in the last week (npm only). */
  weekly?: number;
  /** When the package was first published. */
  created?: string;
  deprecated?: boolean;
  /** The lookup failed (offline, rate limit). Nothing is concluded. */
  unknown?: boolean;
}

// Popular names to compare against for misspellings. Not a full list, just the ones most often typed.
export const POPULAR_NPM = new Set(
  `react react-dom next vue nuxt svelte @sveltejs/kit astro angular @angular/core solid-js preact vite webpack rollup esbuild tsup turbo parcel babel @babel/core typescript ts-node tsx
  express fastify koa hono @hono/node-server nestjs @nestjs/core body-parser cors helmet morgan cookie-parser express-session multer compression dotenv cross-env nodemon concurrently
  axios node-fetch got ky undici superagent socket.io socket.io-client ws graphql apollo-server @apollo/client urql graphql-request trpc @trpc/server @trpc/client
  lodash lodash-es underscore ramda date-fns dayjs moment luxon uuid nanoid zod yup joi ajv valibot class-validator chalk kleur picocolors commander yargs inquirer prompts ora debug ms
  semver glob fast-glob globby minimatch rimraf mkdirp fs-extra chokidar execa shelljs cheerio jsdom puppeteer playwright @playwright/test selenium-webdriver
  prisma @prisma/client drizzle-orm drizzle-kit mongoose mongodb pg mysql mysql2 sqlite3 better-sqlite3 sequelize typeorm knex redis ioredis @upstash/redis @supabase/supabase-js @supabase/ssr firebase firebase-admin
  stripe @stripe/stripe-js @stripe/react-stripe-js openai @anthropic-ai/sdk @google/generative-ai @google/genai ai @ai-sdk/openai @ai-sdk/anthropic @ai-sdk/react langchain @langchain/core @langchain/openai replicate groq-sdk cohere-ai @pinecone-database/pinecone @mistralai/mistralai ollama
  resend nodemailer @sendgrid/mail twilio jsonwebtoken jose bcrypt bcryptjs argon2 passport passport-jwt passport-local next-auth @auth/core @clerk/nextjs @clerk/clerk-react lucia better-auth @kinde-oss/kinde-auth-nextjs
  tailwindcss postcss autoprefixer sass less styled-components @emotion/react @emotion/styled clsx classnames tailwind-merge class-variance-authority framer-motion motion gsap three @react-three/fiber @react-three/drei
  @radix-ui/react-dialog @radix-ui/react-slot @headlessui/react @mui/material @chakra-ui/react antd lucide-react react-icons @heroicons/react sonner react-hot-toast react-toastify cmdk vaul
  react-router react-router-dom @tanstack/react-query @tanstack/react-table @tanstack/react-router swr zustand jotai recoil redux @reduxjs/toolkit react-redux mobx immer xstate
  react-hook-form @hookform/resolvers formik react-select react-datepicker react-dropzone recharts chart.js react-chartjs-2 d3 echarts @tiptap/react quill react-markdown marked markdown-it remark rehype gray-matter mdx-bundler
  eslint prettier @typescript-eslint/parser @typescript-eslint/eslint-plugin eslint-config-next eslint-plugin-react eslint-plugin-react-hooks husky lint-staged vitest jest @testing-library/react @testing-library/jest-dom mocha chai sinon supertest msw cypress nock ts-jest @types/node @types/react @types/react-dom @types/express @types/jest
  sharp jimp pdfkit pdf-lib pdfjs-dist xlsx papaparse csv-parse exceljs qrcode jszip archiver formidable busboy mime mime-types sanitize-html dompurify isomorphic-dompurify xss validator marked-react
  winston pino bunyan @sentry/node @sentry/nextjs @sentry/react posthog-js @vercel/analytics @vercel/og @vercel/kv @vercel/postgres @vercel/blob @neondatabase/serverless @planetscale/database @libsql/client @aws-sdk/client-s3 aws-sdk @google-cloud/storage cloudinary uploadthing @uploadthing/react
  expo react-native expo-router @react-navigation/native react-native-reanimated electron electron-builder @tauri-apps/api i18next react-i18next next-intl next-themes rxjs reflect-metadata tslib core-js regenerator-runtime
  bull bullmq node-cron cron agenda p-limit p-queue async bluebird lru-cache node-cache keyv cookie js-cookie qs query-string form-data http-proxy-middleware compression-webpack-plugin html-webpack-plugin
  web-vitals workbox-webpack-plugin serve http-server live-server browser-sync pm2 forever cheerio-httpcli tough-cookie user-agents puppeteer-extra yaml js-yaml toml ini xml2js fast-xml-parser
  openapi-types swagger-ui-express @apidevtools/swagger-parser google-auth-library googleapis @octokit/rest octokit discord.js telegraf grammy @slack/web-api @slack/bolt twitter-api-v2 youtube-dl-exec ytdl-core`
    .split(/\s+/)
    .filter(Boolean),
);

export const POPULAR_PYPI = new Set(
  `requests urllib3 httpx aiohttp flask django fastapi starlette uvicorn gunicorn pydantic sqlalchemy alembic psycopg2 psycopg2-binary psycopg asyncpg pymongo redis celery
  numpy pandas scipy matplotlib seaborn plotly scikit-learn tensorflow keras torch torchvision transformers datasets accelerate tokenizers sentence-transformers huggingface-hub diffusers
  openai anthropic google-generativeai google-genai langchain langchain-openai langchain-community langchain-core llama-index tiktoken groq cohere replicate pinecone-client chromadb faiss-cpu
  beautifulsoup4 lxml selenium playwright scrapy pillow opencv-python python-dotenv pyyaml toml click typer rich tqdm loguru pytest pytest-asyncio pytest-cov black ruff mypy flake8 isort pylint
  boto3 botocore google-cloud-storage firebase-admin supabase stripe twilio sendgrid jinja2 werkzeug itsdangerous markupsafe passlib bcrypt pyjwt python-jose cryptography paramiko
  streamlit gradio jupyter notebook ipython python-multipart websockets six setuptools wheel pip certifi charset-normalizer idna attrs packaging python-dateutil pytz arrow pendulum
  pyarrow polars duckdb sqlmodel marshmallow django-rest-framework djangorestframework django-cors-headers whitenoise channels dj-database-url psutil schedule apscheduler`
    .split(/\s+/)
    .filter(Boolean),
);

const NODE_BUILTINS = new Set(
  'assert async_hooks buffer child_process cluster console constants crypto dgram diagnostics_channel dns domain events fs http http2 https inspector module net os path perf_hooks process punycode querystring readline repl stream string_decoder sys timers tls trace_events tty url util v8 vm wasi worker_threads zlib test sqlite'.split(' '),
);

/** Damerau-Levenshtein distance, stopping early above `max`. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    let best = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
      best = Math.min(best, v);
    }
    if (best > max) return max + 1;
  }
  return d[a.length]![b.length]!;
}

const squash = (s: string) => s.toLowerCase().replace(/[-_.]/g, '');

/** The popular package this name is probably a misspelling of, if any. */
export function lookalike(name: string, eco: Ecosystem): string | undefined {
  const popular = eco === 'npm' ? POPULAR_NPM : POPULAR_PYPI;
  const n = eco === 'pypi' ? name.toLowerCase().replace(/[_.]/g, '-') : name;
  if (popular.has(n) || n.length < 4) return undefined;
  const bare = n.replace(/^@[^/]+\//, '');
  for (const p of popular) {
    const pb = p.replace(/^@[^/]+\//, '');
    if (pb.length < 4) continue;
    // Same letters, different separators: "reactdom", "react_dom".
    if (squash(n) === squash(p) && n !== p) return p;
    // A scope dropped or swapped: "supabase-js" for "@supabase/supabase-js".
    if (p.startsWith('@') && n === pb && !popular.has(n) && pb.length >= 8) return p;
    const max = pb.length >= 9 ? 2 : 1;
    const sameScope = (n.startsWith('@') ? n.split('/')[0] : '') === (p.startsWith('@') ? p.split('/')[0] : '');
    if (sameScope && distance(bare, pb, max) <= max) {
      // Common real pairs that differ by a letter or two.
      if (/^(@types\/|eslint-|@eslint\/|babel-|@babel\/)/.test(n)) continue;
      return p;
    }
  }
  return undefined;
}

const VERSIONISH = /^\s*(\^|~|>=?|<=?|=)?\s*v?\d|^(\*|latest|next|beta|canary|x|workspace:|npm:|file:|link:|portal:|catalog:|git\+|git:|github:|gitlab:|bitbucket:|https?:)/;
const NOT_DEPS = new Set(['name', 'version', 'node', 'npm', 'pnpm', 'yarn', 'bun', 'packageManager', 'main', 'module', 'types', 'typings', 'license', 'description']);
const DEP_BLOCKS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];

/** Dependencies declared in package.json, requirements*.txt and pyproject.toml files. */
export function declaredDeps(files: { path: string; text: string }[]): Dep[] {
  const out: Dep[] = [];
  for (const f of files) {
    if (/(^|\/)node_modules\//.test(f.path)) continue;
    const lines = f.text.split(/\r?\n/);
    const lineOf = (re: RegExp) => {
      const i = lines.findIndex((l) => re.test(l));
      return i < 0 ? undefined : i + 1;
    };
    if (/(^|\/)package\.json$/.test(f.path)) {
      let pkg: Record<string, unknown>;
      try {
        pkg = JSON.parse(f.text) as Record<string, unknown>;
      } catch {
        continue;
      }
      for (const block of DEP_BLOCKS) {
        const deps = pkg[block];
        if (!deps || typeof deps !== 'object') continue;
        for (const [name, spec] of Object.entries(deps as Record<string, unknown>)) {
          if (typeof spec !== 'string') continue;
          out.push({ name, eco: 'npm', path: f.path, line: lineOf(new RegExp(`^\\s*"${name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}"\\s*:`)), spec, dev: block === 'devDependencies' });
        }
      }
    } else if (/(^|\/)requirements[\w.-]*\.txt$/.test(f.path)) {
      lines.forEach((l, i) => {
        const m = /^\s*([A-Za-z0-9][\w.-]*)\s*(\[[^\]]*\])?\s*([<>=!~].*)?$/.exec(l.replace(/\s+#.*$/, ''));
        if (m && !/^(-|git\+|https?:)/.test(l.trim())) out.push({ name: m[1]!, eco: 'pypi', path: f.path, line: i + 1, spec: m[3]?.trim() });
      });
    } else if (/(^|\/)pyproject\.toml$/.test(f.path)) {
      let inDeps = false;
      lines.forEach((l, i) => {
        if (/^\s*(dependencies|dev-dependencies|optional-dependencies)\s*=\s*\[/.test(l) || /^\s*\[(project\.optional-dependencies|dependency-groups)/.test(l)) inDeps = true;
        else if (/^\s*\[tool\.poetry\.(dev-)?dependencies\]/.test(l) || /^\s*\[tool\.poetry\.group\.\w+\.dependencies\]/.test(l)) {
          inDeps = true;
          return;
        } else if (/^\s*\[/.test(l)) inDeps = false;
        if (!inDeps) return;
        const quoted = [...l.matchAll(/["']([A-Za-z0-9][\w.-]*)\s*(\[[^\]]*\])?\s*([<>=!~][^"']*)?["']/g)];
        for (const m of quoted) if (m[1] !== 'python') out.push({ name: m[1]!, eco: 'pypi', path: f.path, line: i + 1, spec: m[3] });
        const poetry = /^\s*([A-Za-z0-9][\w.-]*)\s*=\s*["'{]/.exec(l);
        if (poetry && !quoted.length && poetry[1] !== 'python') out.push({ name: poetry[1]!, eco: 'pypi', path: f.path, line: i + 1 });
      });
    }
  }
  return out;
}

/** The package name an import specifier refers to, or undefined for local and built-in modules. */
export function packageOfImport(spec: string): string | undefined {
  if (/^(\.|\/|~|#|@\/|\$|node:|bun:|deno:|virtual:|astro:|https?:|data:|npm:|jsr:)/.test(spec)) return undefined;
  const parts = spec.split('/');
  const name = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
  if (NODE_BUILTINS.has(name) || !/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i.test(name)) return undefined;
  return name;
}

// Static imports start a line (or close a multi-line one with `} from '...'`); require() and import() can be anywhere outside a string.
const STATIC_IMPORT = /^\s*(?:import\s+(?:type\s+)?(?:[\w$*{}\s,]+\s+from\s+)?|export\s+(?:type\s+)?[\w$*{}\s,]+\s+from\s+|\}\s*from\s+)["']([^"'\s]+)["']/g;
const DYNAMIC_IMPORT = /(?:^|[\s=(,:;!?&|])(?:require|import)\s*\(\s*["']([^"'\s]+)["']\s*\)/g;

/** Packages a JS/TS file imports. */
export function importsOf(text: string): { name: string; line: number }[] {
  const out: { name: string; line: number }[] = [];
  text.split(/\r?\n/).forEach((l, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(l)) return;
    // Drop string contents that aren't the import itself, so "import x from 'y'" inside a string doesn't count.
    const unquoted = /^\s*["'`]/.test(l) ? '' : l;
    for (const m of [...unquoted.matchAll(STATIC_IMPORT), ...unquoted.matchAll(DYNAMIC_IMPORT)]) {
      const name = packageOfImport(m[1]!);
      if (name) out.push({ name, line: i + 1 });
    }
  });
  return out;
}

/** Ask npm or PyPI about a package. Never throws: failures come back as `unknown`. */
export async function lookupPackage(name: string, eco: Ecosystem, fetchFn: typeof fetch = fetch, timeoutMs = 6000): Promise<RegistryInfo> {
  const get = async (url: string) => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      return await fetchFn(url, { signal: ctl.signal, headers: { Accept: 'application/json' } });
    } finally {
      clearTimeout(t);
    }
  };
  try {
    if (eco === 'npm') {
      const latest = await get(`https://registry.npmjs.org/${name.replace('/', '%2F')}/latest`);
      if (latest.status === 404) return { exists: false };
      if (!latest.ok) return { exists: true, unknown: true };
      const doc = (await latest.json()) as { deprecated?: string };
      const dl = await get(`https://api.npmjs.org/downloads/point/last-week/${name}`);
      const weekly = dl.ok ? ((await dl.json()) as { downloads?: number }).downloads : undefined;
      let created: string | undefined;
      if (weekly !== undefined && weekly < 500) {
        // Only small packages: the full document of a popular one can be many megabytes.
        const full = await get(`https://registry.npmjs.org/${name.replace('/', '%2F')}`);
        if (full.ok) created = ((await full.json()) as { time?: { created?: string } }).time?.created;
      }
      return { exists: true, weekly, created, deprecated: !!doc.deprecated };
    }
    const res = await get(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`);
    if (res.status === 404) return { exists: false };
    if (!res.ok) return { exists: true, unknown: true };
    const doc = (await res.json()) as { releases?: Record<string, { upload_time_iso_8601?: string }[]>; info?: { yanked?: boolean } };
    const times = Object.values(doc.releases ?? {})
      .flat()
      .map((r) => r.upload_time_iso_8601)
      .filter((x): x is string => !!x)
      .sort();
    return { exists: true, created: times[0] };
  } catch {
    return { exists: true, unknown: true };
  }
}

export const daysSince = (iso: string | undefined, now = Date.now()) => (iso ? Math.floor((now - Date.parse(iso)) / 86_400_000) : undefined);

/** Is this lookup worrying? Returns a short reason, or undefined when it looks fine. */
export function registryConcern(info: RegistryInfo, now = Date.now()): { level: 'missing' | 'new' | 'unpopular' | 'deprecated'; text: string } | undefined {
  if (info.unknown) return undefined;
  if (!info.exists) return { level: 'missing', text: 'doesn’t exist on the registry' };
  const age = daysSince(info.created, now);
  if (age !== undefined && age < 60 && (info.weekly === undefined || info.weekly < 500)) return { level: 'new', text: `was first published ${age} day${age === 1 ? '' : 's'} ago${info.weekly !== undefined ? ` and had ${info.weekly} downloads last week` : ''}` };
  if (info.weekly !== undefined && info.weekly < 50) return { level: 'unpopular', text: `had only ${info.weekly} downloads last week` };
  if (info.deprecated) return { level: 'deprecated', text: 'is marked as deprecated by its author' };
  return undefined;
}

/** Package names from an install command: npm/pnpm/yarn/bun add|install, pip/uv/poetry add|install. */
export function installTargets(command: string): Dep[] {
  const out: Dep[] = [];
  const seg = command.split(/&&|\|\||;|\|/);
  for (const s of seg) {
    const m = /\b(npm|pnpm|yarn|bun|npx|pip3?|uv|poetry|pipx)\s+(?:(?:pip|tool)\s+)?(install|add|i)\b(.*)$/.exec(s);
    if (!m) continue;
    const eco: Ecosystem = /^(pip3?|uv|poetry|pipx)$/.test(m[1]!) ? 'pypi' : 'npm';
    if (m[1] === 'npx') continue; // npx runs, it doesn't add a dependency
    for (const raw of m[3]!.trim().split(/\s+/)) {
      if (!raw || raw.startsWith('-') || /[/\\]\.|^\.|\.(txt|toml|whl|tgz|tar\.gz)$|:\/\/|^git\+|^file:/.test(raw)) continue;
      const t = raw.replace(/^["']|["']$/g, '');
      const name = eco === 'npm' ? t.replace(/(?<=.)@[^/]*$/, '') : t.replace(/\[.*$/, '').replace(/[<>=!~].*$/, '');
      if (name && /^(@[\w.-]+\/)?[\w.-]+$/.test(name)) out.push({ name, eco, path: '' });
    }
  }
  return out;
}
