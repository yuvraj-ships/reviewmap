/**
 * The report posted on a pull request (GitHub) or merge request (GitLab): every check, the team's rules and
 * the comment's Markdown. It does no network calls, so both CI entries share it.
 */
import { analyze } from '../core/analyze.js';
import { detectCheats, type CheatReport } from '../core/cheat.js';
import type { LoadedConfig } from '../core/config.js';
import { describeChanges } from '../core/describe.js';
import type { EmbeddedReport } from '../core/embedded.js';
import { sinceReview } from '../core/interdiff.js';
import { checkScope } from '../core/scope.js';
import type { Project } from '../core/ship/index.js';
import { planSplit } from '../core/split.js';
import { LEVEL_LABEL } from '../core/summary.js';
import type { Report } from '../core/types.js';
import type { Watched } from '../core/watch.js';
import { formatScopeMarkdown, formatSplitMarkdown } from './extras.js';
import { formatMarkdown, type MarkdownOptions } from './format.js';
import { blockReasons, prChecks, prChecksMarkdown, teamMarkdown, teamPlan, type PrChecks, type TeamPlan } from './prcomment.js';
import { formatCheatMarkdown } from './seatbelt.js';

export interface ReportInput {
  diff: string;
  config: LoadedConfig;
  /** Where the watched functions are, found with the files at hand. */
  watched?: Watched;
  title?: string;
  description?: string;
  /** Never asked to review their own change. */
  author?: string;
  /** Base for file links, ending in a slash. */
  blobBase: string;
  /** Hidden marker, so the comment can be found and updated. */
  marker: string;
  /** The checked-out code, for the launch check. */
  project?: Project;
  /** Shown instead of the launch check when there is no project. */
  noProject?: string;
  /** The "since the last review" section. */
  since?: string;
  scope: boolean;
  split: boolean;
  describe: boolean;
  /** Adjusts our own wording. Not applied to the team section, which is the team's text. */
  words?: (markdown: string) => string;
}

export type MapLink = Pick<MarkdownOptions, 'mapUrl' | 'mapText'>;

export interface ReviewReport {
  r: Report;
  cheats: CheatReport;
  checks?: PrChecks;
  /** Why the launch check couldn't run, if it was asked to. */
  checksError?: string;
  team: TeamPlan;
  /** Why the team's rules block this change. */
  blocked: string[];
  /** Files that don't look related to the title and description. */
  outOfScope: number;
  /** The comment, with a link to the interactive map. Pass the previous comment to keep its ticks. */
  markdown: (previous?: string, map?: MapLink) => string;
}

const stripComments = (s = '') => s.replace(/<!--[\s\S]*?-->/g, '');

export function buildReport(o: ReportInput): ReviewReport {
  const words = o.words ?? ((s: string) => s);
  const r = analyze(o.diff, o.config, o.watched);
  const cheats = detectCheats(o.diff, o.config);
  const cheatPart = cheats.findings.some((f) => f.severity !== 'low') ? '\n' + formatCheatMarkdown(cheats) : '';
  // Scope: checked against the change's own title and description, when there's enough of one.
  const scope = o.scope ? checkScope(r, `${o.title ?? ''}\n${stripComments(o.description)}`) : undefined;
  // A one-line title is too little to judge by.
  const scopePart = scope && scope.unrelated.length && scope.words.length >= 4 ? '\n' + formatScopeMarkdown(scope) : '';
  const plan = o.split ? planSplit(r) : undefined;
  const splitPart = plan?.worth ? `\n<details><summary>Too big to review well? A way to split it</summary>\n\n${formatSplitMarkdown(plan)}\nMake the branches locally with \`npx reviewmap split --commands\`.\n</details>\n` : '';
  const emptyBody = !stripComments(o.description).trim();
  const describePart = o.describe && emptyBody ? `\n<details><summary>This pull request has no description. Here's a draft</summary>\n\n${describeChanges(r, { credit: false })}\n</details>\n` : '';

  let checks: PrChecks | undefined;
  let checksError: string | undefined;
  try {
    checks = o.project && prChecks(o.project, o.config, new Set(r.files.map((f) => f.file.path)));
  } catch (err) {
    checksError = err instanceof Error ? err.message : String(err);
  }
  const checksPart = checks ? '\n' + prChecksMarkdown(checks, { blobBase: o.blobBase }) : (o.noProject ?? '');

  const team = teamPlan(o.config.team, r.files.map((f) => ({ path: f.file.path, level: f.level })), o.author);
  const blocked = blockReasons(o.config.team.block, { level: r.level, launch: checks?.launch ?? [], cheat: cheats.findings, breaks: checks?.breaks ?? [] });

  return {
    r,
    cheats,
    checks,
    checksError,
    team,
    blocked,
    outOfScope: scopePart ? scope!.unrelated.length : 0,
    markdown: (previous, map) => {
      const main = formatMarkdown(r, { marker: o.marker, blobBase: o.blobBase, problems: checks && [...checks.launch, ...checks.breaks], ...map });
      const teamPart = teamMarkdown(team, blocked, previous);
      return words((o.since ?? '') + cheatPart + scopePart + main) + (teamPart ? '\n' + teamPart : '') + words(checksPart + splitPart + describePart);
    },
  };
}

export interface ReviewedAt {
  /** Login of the reviewer. */
  who?: string;
  /** The commit they reviewed. */
  sha: string;
}

/** What changed since someone reviewed: the reviewed patch against the current one, so rebases don't count. */
export function sinceMarkdown(at: ReviewedAt, reviewedDiff: string, diff: string, config: LoadedConfig, watched?: Watched): { since: NonNullable<EmbeddedReport['since']>; markdown: string } {
  const s = sinceReview(reviewedDiff, diff);
  const who = at.who ? `${at.who}’s` : 'the last';
  const sha = at.sha.slice(0, 7);
  const since = { who, sha, diff: s.diff, files: s.files.length, unchanged: s.unchanged.length };
  if (!s.files.length && !s.dropped.length)
    return { since, markdown: `### Since ${who} review\n\nNothing new since \`${sha}\`: the changes are as they were reviewed (a rebase or merge doesn’t count).\n` };
  const r = analyze(s.diff, config, watched);
  const out = [`### Since ${who} review (\`${sha}\`)`, '', `${s.files.length} file${s.files.length === 1 ? '' : 's'} changed since then, ${s.unchanged.length} unchanged. Start here:`, ''];
  for (const f of r.files.slice(0, 12)) {
    const status = s.files.find((x) => x.path === f.file.path)?.status === 'new' ? 'new file' : `+${f.file.additions} −${f.file.deletions}`;
    out.push(`- **${LEVEL_LABEL[f.level]}** \`${f.file.path}\` (${status})${f.findings[0] ? `: ${f.findings[0].title}` : ''}`);
  }
  if (r.files.length > 12) out.push(`- …and ${r.files.length - 12} more`);
  if (s.dropped.length) out.push('', `No longer in this pull request: ${s.dropped.map((p) => `\`${p}\``).join(', ')}`);
  return { since, markdown: out.join('\n') + '\n' };
}
