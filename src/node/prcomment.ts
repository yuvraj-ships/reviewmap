/**
 * The parts of the pull request comment that need more than the diff: the launch check, "will it
 * break?" and AI costs for the files the PR changes, and the team's own rules from .reviewmap.json.
 * Plain functions, so they can be tested without GitHub.
 */
import type { LoadedConfig, LoadedTeam, TeamLevel } from '../core/config.js';
import { callMonthly, findAiCalls, money, type BillCall } from '../core/ship/bill.js';
import { runShip, SHIP_LABEL, type Project, type ShipFinding } from '../core/ship/index.js';
import { checkResilience } from '../core/ship/resilience.js';
import type { Level } from '../core/types.js';

const RANK: Record<string, number> = { skip: 0, low: 1, medium: 2, high: 3, critical: 4 };
const worst = (list: { severity: string }[]) => list.reduce<string | undefined>((w, f) => (!w || RANK[f.severity]! > RANK[w]! ? f.severity : w), undefined);

export interface PrChecks {
  launch: ShipFinding[];
  breaks: ShipFinding[];
  ai: BillCall[];
}

/** Launch check, "will it break?" and AI calls, only in files this pull request changes. */
export function prChecks(project: Project, config: LoadedConfig, changed: Set<string>): PrChecks {
  const inPr = (f: { path?: string }) => !!f.path && changed.has(f.path);
  const launch = runShip(project, config).findings.filter(inPr);
  const breaks = checkResilience(project).findings.filter((f) => inPr(f) && !config.allowed(f));
  const ai = findAiCalls(project).filter(inPr);
  return { launch, breaks, ai };
}

const loc = (f: { path?: string; line?: number }, blobBase?: string) => {
  if (!f.path) return '';
  const text = `${f.path}${f.line ? `:${f.line}` : ''}`;
  return blobBase ? `[\`${text}\`](${blobBase}${f.path}${f.line ? `#L${f.line}` : ''})` : `\`${text}\``;
};

export function prChecksMarkdown(c: PrChecks, o: { blobBase?: string } = {}): string {
  const out: string[] = [];
  const list = (title: string, findings: ShipFinding[], none: string) => {
    out.push(`#### ${title}`, '');
    if (!findings.length) {
      out.push(none, '');
      return;
    }
    for (const f of findings.slice(0, 12)) out.push(`- **${SHIP_LABEL[f.severity]}:** ${f.title} (${loc(f, o.blobBase)}). ${f.fix[0] ?? ''}`);
    if (findings.length > 12) out.push(`- …and ${findings.length - 12} more. Run \`npx reviewmap ship\` to see them all.`);
    out.push('');
  };
  list('Launch check: files in this pull request', c.launch, 'Nothing found in the files this pull request changes.');
  if (c.breaks.length) list('Will it break?', c.breaks, '');
  if (c.ai.length) {
    out.push('#### AI calls in this pull request', '');
    for (const a of c.ai.slice(0, 8))
      out.push(`- ${loc(a, o.blobBase)}: ${a.model ?? 'model not found'}, ${a.perCall === undefined ? 'price unknown' : `${money(a.perCall * 1000)} per 1,000 calls (about ${money(callMonthly(a, 100, 3))} a month at 100 users a day)`}${a.unlimited ? '. No rate limit' : a.browser ? '. Called from the browser' : ''}`);
    out.push('', 'Run `npx reviewmap bill --users <n>` for your own traffic.', '');
  }
  return out.join('\n');
}

export interface TeamPlan {
  /** Login or org/team → the files that need them. */
  reviewers: Map<string, string[]>;
  checklist: { item: string; paths: string[] }[];
}

export function teamPlan(team: LoadedTeam, files: { path: string; level: Level }[], author?: string): TeamPlan {
  const reviewers = new Map<string, string[]>();
  for (const r of team.reviewers)
    for (const f of files)
      if (r.where(f.path) && RANK[f.level]! >= RANK[r.when]!)
        for (const p of r.people) if (p.toLowerCase() !== author?.toLowerCase()) reviewers.set(p, [...new Set([...(reviewers.get(p) ?? []), f.path])]);
  const items = new Map<string, string[]>();
  for (const c of team.checklists) {
    const hit = files.filter((f) => c.where(f.path)).map((f) => f.path);
    if (hit.length) for (const item of c.items) items.set(item, [...new Set([...(items.get(item) ?? []), ...hit])]);
  }
  return { reviewers, checklist: [...items].map(([item, paths]) => ({ item, paths })) };
}

/** Why the team's rules block this pull request, if they do. */
export function blockReasons(block: LoadedTeam['block'], got: { level: Level; launch: ShipFinding[]; cheat: { severity: string }[]; breaks: ShipFinding[] }): string[] {
  const out: string[] = [];
  const reach = (have: string | undefined, limit: string | undefined) => !!have && !!limit && RANK[have]! >= RANK[limit]!;
  if (reach(got.level, block.level)) out.push(`the change is rated ${got.level}, and the team blocks at ${block.level}`);
  const l = worst(got.launch);
  if (reach(l, block.launch)) out.push(`the launch check found a ${l} problem, and the team blocks at ${block.launch}`);
  const c = worst(got.cheat);
  if (reach(c, block.cheat)) out.push(`"did the AI cheat?" found a ${c} problem, and the team blocks at ${block.cheat}`);
  const b = worst(got.breaks);
  if (reach(b, block.breaks)) out.push(`"will it break?" found a ${b} problem, and the team blocks at ${block.breaks}`);
  return out;
}

const mention = (p: string) => `@${p}`;
const short = (paths: string[]) => paths.slice(0, 3).map((x) => `\`${x}\``).join(', ') + (paths.length > 3 ? ` and ${paths.length - 3} more` : '');

/** The team section. Ticks in the previous version of the comment are kept. */
export function teamMarkdown(plan: TeamPlan, blocked: string[], previous = ''): string {
  if (!plan.reviewers.size && !plan.checklist.length && !blocked.length) return '';
  const out = ['#### Team rules', ''];
  if (blocked.length) out.push(`**Blocked:** ${blocked.join('; ')}.`, '');
  if (plan.reviewers.size) {
    out.push('**Needs a look from:**', '');
    for (const [who, paths] of plan.reviewers) out.push(`- ${mention(who)} for ${short(paths)}`);
    out.push('');
  }
  if (plan.checklist.length) {
    out.push('**Before merging:**', '');
    for (const c of plan.checklist) {
      const line = `${c.item} (${short(c.paths)})`;
      const ticked = previous.includes(`- [x] ${c.item} (`) || previous.includes(`- [X] ${c.item} (`);
      out.push(`- [${ticked ? 'x' : ' '}] ${line}`);
    }
    out.push('');
  }
  return out.join('\n');
}

/** Split reviewers into users and teams for GitHub's requested_reviewers API. */
export function reviewerRequest(plan: TeamPlan): { reviewers: string[]; team_reviewers: string[] } {
  const all = [...plan.reviewers.keys()];
  return { reviewers: all.filter((p) => !p.includes('/')), team_reviewers: all.filter((p) => p.includes('/')).map((p) => p.split('/').pop()!) };
}

export type { TeamLevel };
