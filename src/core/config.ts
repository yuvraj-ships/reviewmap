/**
 * .reviewmap.json: per-repo settings. Skip paths, turn rules off or change how serious they are,
 * mark paths your team cares about, and add your own rules. Plain JSON so anyone can read it.
 *
 * {
 *   "ignore": ["docs/**", "*.snap"],
 *   "rules": { "todo-added": "off", "new-dependency": "high", "placeholder": "off" },
 *   "watch": { "src/billing/**": "critical", "db/**": "high" },
 *   "custom": [{ "id": "no-direct-db", "title": "Talks to the database directly", "pattern": "db\\.query\\(", "paths": ["src/routes/**"], "severity": "high" }],
 *   "allow": [{ "check": "money", "path": "app/api/checkout/route.ts", "reason": "Prices are looked up again in priceOf()" }],
 *   "team": {
 *     "reviewers": [{ "paths": ["src/billing/**"], "people": ["alice", "acme/payments"], "when": "high" }],
 *     "checklists": [{ "paths": ["db/migrations/**"], "items": ["Tried the migration on a copy of production"] }],
 *     "block": { "level": "critical", "launch": "high", "cheat": "high", "breaks": "high" }
 *   }
 * }
 */
import type { Category, Level, Severity } from './types.js';

export type RuleSetting = 'off' | 'low' | 'medium' | 'high' | 'critical' | 1 | 2 | 3 | 4;

export interface CustomRule {
  id: string;
  title: string;
  why?: string;
  check?: string;
  /** A regular expression tested against each added (or removed) line. */
  pattern: string;
  /** Regex flags, e.g. "i". */
  flags?: string;
  /** Only in files matching these globs. */
  paths?: string[];
  severity?: RuleSetting;
  /** Removed lines instead of added ones. */
  on?: 'add' | 'del';
  category?: Category;
}

/** A launch check finding someone looked at and decided is fine. */
export interface AllowRule {
  /** The check id, as shown in the report (for example "money" or "api-auth"). */
  check: string;
  /** A path or path pattern. Leave out to allow the check everywhere. */
  path?: string;
  /** Only findings whose title contains this text. */
  title?: string;
  /** Why it's fine. Required, so the next person knows. */
  reason: string;
}

export type TeamLevel = 'low' | 'medium' | 'high' | 'critical';

/** Rules a team agrees on, applied to every pull request by the GitHub Action. */
export interface TeamRules {
  /** Ask these people (GitHub logins, or org/team) to review when matching files reach a level. */
  reviewers?: { paths: string[]; people: string[]; when?: TeamLevel }[];
  /** Things to check by hand when matching files change. */
  checklists?: { paths: string[]; items: string[] }[];
  /** Fail the check at these levels: the change's risk level, launch check, "did the AI cheat?" and "will it break?". */
  block?: { level?: TeamLevel; launch?: TeamLevel; cheat?: 'low' | 'medium' | 'high'; breaks?: TeamLevel };
}

export interface Config {
  ignore?: string[];
  rules?: Record<string, RuleSetting>;
  watch?: Record<string, Exclude<Level, 'skip'>>;
  custom?: CustomRule[];
  allow?: AllowRule[];
  team?: TeamRules;
}

export interface LoadedTeam {
  reviewers: { where: (path: string) => boolean; people: string[]; when: TeamLevel }[];
  checklists: { where: (path: string) => boolean; items: string[] }[];
  block: NonNullable<TeamRules['block']>;
}

/** A config ready to use: globs and patterns compiled. */
export interface LoadedConfig {
  raw: Config;
  ignored: (path: string) => boolean;
  /** undefined: keep the rule as it is. null: the rule is off. */
  severity: (rule: string) => Severity | null | undefined;
  watch: (path: string) => Exclude<Level, 'skip'> | undefined;
  custom: { rule: CustomRule; re: RegExp; where: (path: string) => boolean; severity: Severity }[];
  /** The reason a launch check finding was marked as fine, if it was. */
  allowed: (f: { check: string; title: string; path?: string }) => string | undefined;
  team: LoadedTeam;
  errors: string[];
}

export const CONFIG_FILE = '.reviewmap.json';

/** gitignore-style globs: `*` within a folder, `**` across folders, no slash means "any folder". */
export function globToRegExp(glob: string): RegExp {
  let g = glob.trim().replace(/^\.\//, '');
  const anchored = g.startsWith('/') || g.replace(/\/$/, '').includes('/');
  g = g.replace(/^\//, '');
  if (g.endsWith('/')) g += '**';
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i]!;
    if (c === '*' && g[i + 1] === '*') {
      i++;
      if (g[i + 1] === '/') {
        i++;
        re += '(?:.*/)?';
      } else re += '.*';
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${anchored ? '' : '(?:.*/)?'}${re}(?:/.*)?$`);
}

const SEV: Record<string, Severity> = { low: 1, medium: 2, high: 3, critical: 4 };
const toSeverity = (s: RuleSetting | undefined, fallback: Severity): Severity => (typeof s === 'number' ? (Math.min(4, Math.max(1, s)) as Severity) : s && s !== 'off' ? (SEV[s] ?? fallback) : fallback);

const NO_TEAM: LoadedTeam = { reviewers: [], checklists: [], block: {} };

export const NO_CONFIG: LoadedConfig = { raw: {}, ignored: () => false, severity: () => undefined, watch: () => undefined, custom: [], allowed: () => undefined, team: NO_TEAM, errors: [] };

/** Parse and check a .reviewmap.json. Problems come back in `errors`; the rest still applies. */
export function loadConfig(text: string | undefined): LoadedConfig {
  if (!text?.trim()) return NO_CONFIG;
  const errors: string[] = [];
  let raw: Config;
  try {
    raw = JSON.parse(text.replace(/^﻿/, '')) as Config;
  } catch (err) {
    return { ...NO_CONFIG, errors: [`${CONFIG_FILE} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`] };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...NO_CONFIG, errors: [`${CONFIG_FILE} should be a JSON object.`] };
  for (const k of Object.keys(raw)) if (!['ignore', 'rules', 'watch', 'custom', 'allow', 'team', '$schema'].includes(k)) errors.push(`Unknown setting "${k}" (use ignore, rules, watch, custom, allow or team).`);

  const strings = (v: unknown, what: string) => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : (v !== undefined && errors.push(`"${what}" should be a list of path patterns.`), []));
  const ignore = strings(raw.ignore, 'ignore').map(globToRegExp);

  const rules = new Map<string, Severity | null>();
  for (const [id, v] of Object.entries(raw.rules ?? {})) {
    if (v === 'off') rules.set(id, null);
    else if ((typeof v === 'number' && v >= 1 && v <= 4) || (typeof v === 'string' && v in SEV)) rules.set(id, toSeverity(v, 2));
    else errors.push(`rules.${id} should be "off", "low", "medium", "high" or "critical".`);
  }

  const watch: [RegExp, Exclude<Level, 'skip'>][] = [];
  for (const [glob, level] of Object.entries(raw.watch ?? {})) {
    if (['low', 'medium', 'high', 'critical'].includes(level)) watch.push([globToRegExp(glob), level]);
    else errors.push(`watch."${glob}" should be "low", "medium", "high" or "critical".`);
  }

  const custom: LoadedConfig['custom'] = [];
  for (const [i, r] of (Array.isArray(raw.custom) ? raw.custom : []).entries()) {
    if (!r || typeof r.id !== 'string' || typeof r.title !== 'string' || typeof r.pattern !== 'string') {
      errors.push(`custom[${i}] needs "id", "title" and "pattern".`);
      continue;
    }
    try {
      const re = new RegExp(r.pattern, (r.flags ?? '').replace(/[^imsu]/g, ''));
      const globs = strings(r.paths, `custom[${i}].paths`).map(globToRegExp);
      custom.push({ rule: r, re, where: (p) => !globs.length || globs.some((g) => g.test(p)), severity: toSeverity(r.severity, 2) });
    } catch (err) {
      errors.push(`custom[${i}] (${r.id}): the pattern isn’t a valid regular expression (${err instanceof Error ? err.message : String(err)}).`);
    }
  }

  const allow: { rule: AllowRule; where?: RegExp }[] = [];
  if (raw.allow !== undefined && !Array.isArray(raw.allow)) errors.push('"allow" should be a list.');
  for (const [i, a] of (Array.isArray(raw.allow) ? raw.allow : []).entries()) {
    if (!a || typeof a.check !== 'string' || typeof a.reason !== 'string' || !a.reason.trim()) {
      errors.push(`allow[${i}] needs "check" and a "reason".`);
      continue;
    }
    allow.push({ rule: a, where: typeof a.path === 'string' && a.path ? globToRegExp(a.path) : undefined });
  }

  const team = loadTeam(raw.team, errors);

  return {
    raw,
    team,
    ignored: (p) => ignore.some((g) => g.test(p)),
    severity: (rule) => rules.get(rule),
    watch: (p) => {
      const rank = { low: 1, medium: 2, high: 3, critical: 4 };
      let best: Exclude<Level, 'skip'> | undefined;
      for (const [g, l] of watch) if (g.test(p) && (!best || rank[l] > rank[best])) best = l;
      return best;
    },
    custom,
    allowed: (f) =>
      allow.find(({ rule, where }) => rule.check === f.check && (!where || (!!f.path && where.test(f.path))) && (!rule.title || f.title.replace(/`/g, '').toLowerCase().includes(rule.title.replace(/`/g, '').toLowerCase())))?.rule.reason,
    errors,
  };
}

const TEAM_LEVELS = ['low', 'medium', 'high', 'critical'];

function loadTeam(t: TeamRules | undefined, errors: string[]): LoadedTeam {
  if (t === undefined) return NO_TEAM;
  if (!t || typeof t !== 'object' || Array.isArray(t)) {
    errors.push('"team" should be an object with reviewers, checklists or block.');
    return NO_TEAM;
  }
  for (const k of Object.keys(t)) if (!['reviewers', 'checklists', 'block'].includes(k)) errors.push(`Unknown team setting "${k}" (use reviewers, checklists or block).`);
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()) : []);
  const matcher = (globs: string[]) => {
    const res = globs.map(globToRegExp);
    return (p: string) => res.some((g) => g.test(p));
  };

  const reviewers: LoadedTeam['reviewers'] = [];
  for (const [i, r] of (Array.isArray(t.reviewers) ? t.reviewers : []).entries()) {
    const paths = list(r?.paths);
    const people = list(r?.people).map((x) => x.replace(/^@/, ''));
    if (!paths.length || !people.length) {
      errors.push(`team.reviewers[${i}] needs "paths" and "people".`);
      continue;
    }
    const when = r.when ?? 'high';
    if (!TEAM_LEVELS.includes(when)) errors.push(`team.reviewers[${i}].when should be low, medium, high or critical.`);
    reviewers.push({ where: matcher(paths), people, when: TEAM_LEVELS.includes(when) ? when : 'high' });
  }
  if (t.reviewers !== undefined && !Array.isArray(t.reviewers)) errors.push('"team.reviewers" should be a list.');

  const checklists: LoadedTeam['checklists'] = [];
  for (const [i, c] of (Array.isArray(t.checklists) ? t.checklists : []).entries()) {
    const paths = list(c?.paths);
    const items = list(c?.items);
    if (!paths.length || !items.length) {
      errors.push(`team.checklists[${i}] needs "paths" and "items".`);
      continue;
    }
    checklists.push({ where: matcher(paths), items });
  }
  if (t.checklists !== undefined && !Array.isArray(t.checklists)) errors.push('"team.checklists" should be a list.');

  const block: LoadedTeam['block'] = {};
  const b = t.block ?? {};
  for (const [k, v] of Object.entries(b)) {
    if (!['level', 'launch', 'cheat', 'breaks'].includes(k)) errors.push(`Unknown team.block setting "${k}" (use level, launch, cheat or breaks).`);
    else if (!(k === 'cheat' ? ['low', 'medium', 'high'] : TEAM_LEVELS).includes(v as string)) errors.push(`team.block.${k} should be ${k === 'cheat' ? 'low, medium or high' : 'low, medium, high or critical'}.`);
    else (block as Record<string, string>)[k] = v as string;
  }
  return { reviewers, checklists, block };
}
