/**
 * Groups the files of a change into areas a person would recognise: a feature folder with its
 * tests, dependency updates, database migrations, config and CI, docs, and pure moves or
 * formatting. The split planner, the PR description and the scope check all build on this.
 */
import { LEVEL_RANK } from './analyze.js';
import type { FileReport, Level, Report } from './types.js';

export type AreaKind = 'moves' | 'deps' | 'db' | 'code' | 'config' | 'docs';

export interface Area {
  key: string;
  title: string;
  kind: AreaKind;
  files: FileReport[];
  /** Lines added plus removed. */
  lines: number;
  level: Level;
}

/** Folder names that say nothing about what the code does. */
const GENERIC = new Set([
  'src', 'lib', 'libs', 'app', 'source', 'sources', 'pkg', 'internal', 'main', 'java', 'kotlin', 'scala', 'python', 'js', 'ts',
  'com', 'org', 'net', 'io', 'test', 'tests', '__tests__', 'spec', 'specs', 'e2e', 'unit', 'integration', 'cypress', 'playwright',
  '(app)', '(main)', '(site)',
]);
/** Folders that hold one project each in a monorepo. */
const WORKSPACES = new Set(['packages', 'apps', 'services', 'modules', 'crates', 'plugins', 'libs']);
const MANIFEST = /(^|\/)(package\.json|requirements[^/]*\.txt|pyproject\.toml|Pipfile|go\.mod|Cargo\.toml|Gemfile|composer\.json|pom\.xml|build\.gradle(\.kts)?|pubspec\.yaml|mix\.exs)$/i;
const INFRA = /(^|\/)(\.github|\.circleci|\.gitlab|k8s|kubernetes|helm|charts|deploy|infra|terraform)\/|Dockerfile|docker-compose|\.tf$|\.hcl$/i;
const SHARED = new Set(['lib', 'utils', 'util', 'shared', 'common', 'core', 'types', 'helpers', 'models', 'model', 'schema', 'config']);

const changed = (f: FileReport) => f.file.additions + f.file.deletions;

/** "src/billing/refund.test.ts" → "refund". */
export function stemOf(path: string): string {
  const base = path.slice(path.lastIndexOf('/') + 1);
  return base
    .replace(/\.[^.]+$/, '')
    .replace(/([._-](test|spec|stories|story|e2e))$/i, '')
    .replace(/^test_/i, '')
    .replace(/_test$/i, '')
    .replace(/Tests?$/, '')
    .toLowerCase();
}

/** The meaningful folders of a path: generic roots dropped, monorepo package kept as a prefix. */
function folders(path: string): string[] {
  const parts = path.split('/').slice(0, -1);
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    if (WORKSPACES.has(p.toLowerCase()) && parts[i + 1] && i === 0) {
      out.push(`${parts[i + 1]}`);
      i++;
      continue;
    }
    if (GENERIC.has(p.toLowerCase())) continue;
    out.push(p);
  }
  return out;
}

function areaKey(path: string, depth: number): string {
  const f = folders(path);
  if (!f.length) return stemOf(path) || path;
  return f.slice(0, depth).join('/');
}

const isNoise = (f: FileReport) => f.noise === 'formatting' || f.noise === 'rename' || (f.noise === 'generated' && f.kind !== 'lockfile');

function specialKind(f: FileReport): Exclude<AreaKind, 'code'> | undefined {
  if (f.noise === 'ignored') return undefined;
  if (isNoise(f)) return 'moves';
  if (f.kind === 'lockfile' || MANIFEST.test(f.file.path)) return 'deps';
  if (f.kind === 'migration') return 'db';
  // Config next to the code (src/config.ts) belongs to that code; build, CI and root files don't.
  if (f.kind === 'config' && (!folders(f.file.path).length || INFRA.test(f.file.path))) return 'config';
  if (f.kind === 'docs') return 'docs';
  return undefined;
}

const TITLE: Record<Exclude<AreaKind, 'code'>, string> = {
  moves: 'Moves and formatting',
  deps: 'Dependencies',
  db: 'Database changes',
  config: 'Config and CI',
  docs: 'Docs',
};

function levelOf(files: FileReport[]): Level {
  const top = Math.max(0, ...files.map((f) => LEVEL_RANK[f.level]));
  return (Object.keys(LEVEL_RANK) as Level[]).find((l) => LEVEL_RANK[l] === top) ?? 'skip';
}

function make(key: string, title: string, kind: AreaKind, files: FileReport[]): Area {
  return { key, title, kind, files, lines: files.reduce((s, f) => s + changed(f), 0), level: levelOf(files) };
}

/** Group the files of a report into areas. Ignored files (from .reviewmap.json) are left out. */
export function groupAreas(r: Report): Area[] {
  const files = r.files.filter((f) => f.noise !== 'ignored');
  const special = new Map<Exclude<AreaKind, 'code'>, FileReport[]>();
  const code: FileReport[] = [];
  for (const f of files) {
    const k = specialKind(f);
    if (k) special.set(k, [...(special.get(k) ?? []), f]);
    else code.push(f);
  }

  // Tests go with the code they test, when there's a file with the same name.
  const codeStem = new Map<string, FileReport>();
  for (const f of code) if (f.kind !== 'test') codeStem.set(stemOf(f.file.path), f);
  const home = (f: FileReport, depth: number) => {
    const twin = f.kind === 'test' ? codeStem.get(stemOf(f.file.path)) : undefined;
    return areaKey((twin ?? f).file.path, depth);
  };

  const groupBy = (list: FileReport[], depth: number) => {
    const m = new Map<string, FileReport[]>();
    for (const f of list) m.set(home(f, depth), [...(m.get(home(f, depth)) ?? []), f]);
    return m;
  };

  let groups = groupBy(code, 1);
  // One area holding most of the change says little: look one folder deeper there.
  const allLines = code.reduce((s, f) => s + changed(f), 0);
  for (const [key, list] of [...groups]) {
    const lines = list.reduce((s, f) => s + changed(f), 0);
    if (list.length < 4 || lines * 2 < allLines) continue;
    const deeper = groupBy(list, 2);
    if (deeper.size < 2) continue;
    groups.delete(key);
    for (const [k, l] of deeper) groups.set(k, l);
  }

  // A file with no meaningful folder is its own area, named after the file.
  const areas: Area[] = [...groups].map(([key, list]) => make(key, list.length === 1 && !folders(list[0]!.file.path).length ? list[0]!.file.path.slice(list[0]!.file.path.lastIndexOf('/') + 1) : key, 'code', list));
  for (const [kind, list] of special) areas.push(make(kind, TITLE[kind], kind, list));
  return areas;
}

export const isShared = (a: Area) => a.kind === 'code' && SHARED.has(a.key.split('/').pop()!.toLowerCase());
export const isManifest = (path: string) => MANIFEST.test(path);
