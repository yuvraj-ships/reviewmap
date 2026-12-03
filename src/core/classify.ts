import type { FileDiff, FileKind } from './types.js';

const LANG: Record<string, string> = {
  ts: 'TypeScript', tsx: 'TypeScript', mts: 'TypeScript', cts: 'TypeScript',
  js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript',
  py: 'Python', go: 'Go', rs: 'Rust', java: 'Java', kt: 'Kotlin', kts: 'Kotlin', scala: 'Scala',
  rb: 'Ruby', php: 'PHP', cs: 'C#', swift: 'Swift', c: 'C', h: 'C', cpp: 'C++', cc: 'C++', hpp: 'C++',
  dart: 'Dart', ex: 'Elixir', exs: 'Elixir', vue: 'Vue', svelte: 'Svelte', astro: 'Astro',
  sql: 'SQL', sh: 'Shell', bash: 'Shell', zsh: 'Shell', ps1: 'PowerShell',
  yml: 'YAML', yaml: 'YAML', json: 'JSON', toml: 'TOML', ini: 'INI', xml: 'XML', tf: 'Terraform', hcl: 'Terraform',
  md: 'Markdown', mdx: 'Markdown', rst: 'Text', txt: 'Text', html: 'HTML', css: 'CSS', scss: 'CSS', less: 'CSS',
  graphql: 'GraphQL', gql: 'GraphQL', proto: 'Protobuf', prisma: 'Prisma',
};

export function language(path: string): string {
  const base = path.split('/').pop() ?? path;
  if (/^Dockerfile/i.test(base)) return 'Docker';
  if (/^Makefile$/i.test(base)) return 'Make';
  if (/^\.env/.test(base)) return 'Env';
  const ext = base.includes('.') ? base.split('.').pop()!.toLowerCase() : '';
  return LANG[ext] ?? (ext ? ext.toUpperCase() : 'Text');
}

const LOCKFILES = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|Pipfile\.lock|uv\.lock|Gemfile\.lock|composer\.lock|go\.sum|mix\.lock|pubspec\.lock|Podfile\.lock|packages\.lock\.json|gradle\.lockfile)$/i;
const GENERATED =
  /(^|\/)(dist|build|out|coverage|vendor|node_modules|\.next|__generated__|generated)\/|\.(min\.(js|css)|map|snap|pb\.go|g\.dart|freezed\.dart)$|(^|\/)__snapshots__\/|_pb2(_grpc)?\.py$|\.generated\.\w+$/i;
const TEST = /(^|\/)(tests?|__tests__|spec|specs|e2e|cypress|playwright)\/|[._-](test|spec)\.\w+$|_test\.(go|py|rb|exs)$|(^|\/)test_[^/]+\.py$|Tests?\.(cs|java|kt|swift)$/i;
const MIGRATION = /(^|\/)(migrations?|migrate|alembic\/versions|db\/migrate|prisma\/migrations|flyway|liquibase)\/|\.sql$/i;
const CONFIG_DIR = /(^|\/)(\.github\/workflows|\.circleci|k8s|kubernetes|helm|charts|deploy|infra|terraform)\//i;
const CONFIG =
  /(^|\/)(\.gitlab-ci\.yml|Jenkinsfile|azure-pipelines\.yml|bitbucket-pipelines\.yml|Dockerfile[^/]*|docker-compose[^/]*\.ya?ml|\.env[^/]*|[^/]+\.tf|[^/]+\.hcl|serverless\.ya?ml|vercel\.json|netlify\.toml|nginx[^/]*\.conf|[^/]*config[^/]*\.(js|ts|json|ya?ml|toml)|settings\.py|application\.(ya?ml|properties)|package\.json|pyproject\.toml|requirements[^/]*\.txt|go\.mod|Cargo\.toml|pom\.xml|build\.gradle(\.kts)?|Gemfile|composer\.json|tsconfig[^/]*\.json)$/i;
const DOCS = /\.(md|mdx|rst|txt|adoc)$|(^|\/)(docs?|documentation)\/|(^|\/)(LICENSE|CHANGELOG|AUTHORS|CODEOWNERS)/i;
const ASSET = /\.(png|jpe?g|gif|webp|avif|svg|ico|bmp|tiff|mp4|mov|webm|mp3|wav|ogg|woff2?|ttf|otf|eot|pdf|zip|gz|jar)$/i;

export function kindOf(f: FileDiff): FileKind {
  const p = f.path;
  if (LOCKFILES.test(p)) return 'lockfile';
  if (GENERATED.test(p)) return 'generated';
  if (f.binary || ASSET.test(p)) return 'asset';
  if (TEST.test(p)) return 'test';
  if (MIGRATION.test(p)) return 'migration';
  if (CONFIG_DIR.test(p) || CONFIG.test(p)) return 'config';
  if (DOCS.test(p)) return 'docs';
  return 'code';
}

/** True when a hunk only changes whitespace: same tokens before and after. */
export function whitespaceOnly(f: FileDiff): boolean {
  if (!f.hunks.length || f.status !== 'modified') return false;
  const norm = (t: string) => t.replace(/\s+/g, '');
  const removed = f.hunks.flatMap((h) => h.lines.filter((l) => l.type === 'del').map((l) => norm(l.text))).filter(Boolean);
  const added = f.hunks.flatMap((h) => h.lines.filter((l) => l.type === 'add').map((l) => norm(l.text))).filter(Boolean);
  if (!removed.length && !added.length) return true;
  return removed.join('') === added.join('');
}
