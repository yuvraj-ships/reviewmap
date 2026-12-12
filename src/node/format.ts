import type { Finding, FileReport, Level, Report } from '../core/types.js';
import { LEVEL_RANK, checklistMarkdown } from '../core/analyze.js';
import { RULES, SEVERITY_LABEL } from '../core/rules.js';
import { LEVEL_LABEL, SITE, minutesText, noiseText, reviewOrder, verdict } from '../core/summary.js';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const where = (f: Finding) => (f.line ? `${f.lineType === 'del' ? 'removed line ' : 'L'}${f.line}` : '');

// ----------------------------------------------------------------------------- terminal

const ESC = '\u001b[';
const paint = (on: boolean, code: string) => (s: string) => (on ? `${ESC}${code}m${s}${ESC}0m` : s);

export interface TextOptions {
  color: boolean;
  /** Show every flag, not only the first few per file. */
  all?: boolean;
  label?: string;
}

export function formatText(r: Report, o: TextOptions): string {
  const bold = paint(o.color, '1');
  const dim = paint(o.color, '2');
  const lvl: Record<Level, (s: string) => string> = {
    critical: paint(o.color, '1;97;41'),
    high: paint(o.color, '1;30;43'),
    medium: paint(o.color, '33'),
    low: paint(o.color, '34'),
    skip: dim,
  };
  const tag = (l: Level) => lvl[l](` ${LEVEL_LABEL[l].toUpperCase()} `);
  const out: string[] = [];

  if (!r.files.length) return 'No changes found.\n';

  out.push(`${tag(r.level)} ${bold(verdict(r))}`);
  const skipped = r.files.filter((f) => f.level === 'skip');
  out.push(
    dim(
      [o.label, plural(r.totals.files, 'file'), `+${r.totals.additions} -${r.totals.deletions}`, `${minutesText(r.minutes)} to review`, skipped.length ? `${skipped.length} safe to skip` : '']
        .filter(Boolean)
        .join(' · '),
    ),
  );

  const width = Math.min(60, Math.max(...reviewOrder(r).map((f) => f.file.path.length), 10));
  for (const f of reviewOrder(r)) {
    out.push('');
    out.push(`${tag(f.level)} ${bold(f.file.path.padEnd(width))} ${dim(`+${f.file.additions} -${f.file.deletions}`)}`);
    const shown = o.all ? f.findings : f.findings.slice(0, 4);
    for (const x of shown) {
      out.push(`   ${lvl[x.severity === 4 ? 'critical' : x.severity === 3 ? 'high' : x.severity === 2 ? 'medium' : 'low']('●')} ${x.title}${x.line ? dim(`  ${where(x)}`) : ''}`);
      out.push(dim(`     ${x.why}`));
    }
    if (shown.length < f.findings.length) out.push(dim(`   + ${plural(f.findings.length - shown.length, 'more flag')} (use --all)`));
    if (!f.findings.length) out.push(dim('   Nothing flagged. Read it normally.'));
  }

  if (r.prFindings.length) {
    out.push('', bold('Whole pull request'));
    for (const x of r.prFindings) out.push(`   ● ${x.title}`, dim(`     ${x.why}`));
  }
  if (skipped.length) {
    out.push('', dim(`Safe to skip: ${skipped.map((f) => `${f.file.path} (${noiseText(f)})`).join(', ')}`));
  }
  return out.join('\n') + '\n';
}

// ----------------------------------------------------------------------------- markdown

export interface MarkdownOptions {
  /** Base for file links, e.g. https://github.com/o/r/blob/<sha>/ */
  blobBase?: string;
  /** Link to the interactive map. */
  mapUrl?: string;
  /** Every finding with why and what to check (for agents), instead of a compact table (for people). */
  detail?: boolean;
  /** Hidden marker so a bot can find and update its own comment. */
  marker?: string;
  /** Problems other checks found (launch check, "will it break?"), shown next to their file. */
  problems?: FileProblem[];
}

export interface FileProblem {
  path?: string;
  line?: number;
  title: string;
  severity: Exclude<Level, 'skip'>;
}

/** For display only: a file with a high problem shouldn't say "Glance" or "safe to skip". */
function raise(r: Report, problems: FileProblem[]): Report {
  const worse = (a: Level, b: Level) => (LEVEL_RANK[b] > LEVEL_RANK[a] ? b : a);
  const files = r.files.map((f) => ({ ...f, level: problems.filter((p) => p.path === f.file.path).reduce<Level>((l, p) => worse(l, p.severity), f.level) }));
  files.sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level]); // Stable: the order inside a level stays.
  return { ...r, files, level: files.reduce<Level>((l, f) => worse(l, f.level), r.level) };
}

const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/</g, '&lt;');

function fileLink(path: string, line: number | undefined, o: MarkdownOptions): string {
  if (!o.blobBase) return `\`${path}\``;
  const url = o.blobBase + path.split('/').map(encodeURIComponent).join('/') + (line ? `#L${line}` : '');
  return `[\`${path}\`](${url})`;
}

export function formatMarkdown(report: Report, o: MarkdownOptions = {}): string {
  const problems = o.problems ?? [];
  const r = problems.length ? raise(report, problems) : report;
  const out: string[] = [];
  if (o.marker) out.push(o.marker);
  const skipped = r.files.filter((f) => f.level === 'skip');
  out.push(`### Review Map: ${verdict(r)}`, '');
  out.push(
    [
      `**${LEVEL_LABEL[r.level]}**`,
      `${plural(r.totals.files, 'file')}, +${r.totals.additions} −${r.totals.deletions}`,
      `${minutesText(r.minutes)} to review`,
      skipped.length ? `${skipped.length} safe to skip` : '',
    ]
      .filter(Boolean)
      .join(' · '),
    '',
  );

  const order = reviewOrder(r);
  if (o.detail) {
    for (const f of order) {
      out.push(`#### ${LEVEL_LABEL[f.level]}: \`${f.file.path}\` (+${f.file.additions} −${f.file.deletions})`, '');
      if (!f.findings.length) out.push('Nothing flagged.', '');
      for (const x of f.findings) {
        out.push(`- **${x.title}**${x.line ? ` (${where(x)})` : ''}. ${x.why} Check: ${x.check}`);
        if (x.excerpt) out.push(`  \`${x.excerpt.slice(0, 140).replace(/`/g, "'")}\``);
      }
      out.push('');
    }
  } else if (order.length) {
    out.push('| Level | File | What stands out |', '| --- | --- | --- |');
    for (const f of order.slice(0, 15)) {
      const own = problems.filter((p) => p.path === f.file.path).sort((a, b) => LEVEL_RANK[b.severity] - LEVEL_RANK[a.severity]);
      const firstLine = (own.find((p) => p.line) ?? f.findings.find((x) => x.line && x.lineType !== 'del'))?.line;
      const titles = [...new Set([...own, ...f.findings].map((x) => x.title))];
      const why = titles.length ? esc(titles.slice(0, 3).join('; ')) + (titles.length > 3 ? ` +${titles.length - 3} more` : '') : 'Nothing flagged';
      out.push(`| ${LEVEL_LABEL[f.level]} | ${fileLink(f.file.path, firstLine, o)} | ${why} |`);
    }
    if (order.length > 15) out.push(`| | | +${order.length - 15} more files |`);
    out.push('');
  }

  if (r.prFindings.length) {
    out.push('**Whole pull request**', '');
    for (const x of r.prFindings) out.push(`- **${x.title}.** ${x.why}`);
    out.push('');
  }

  if (!o.detail && r.checklist.length) {
    out.push(`<details><summary>Review checklist (${r.checklist.length})</summary>`, '');
    out.push(checklistMarkdown(r).split('\n').slice(2, -2).join('\n'));
    out.push('', '</details>', '');
  }
  if (skipped.length) {
    if (o.detail) out.push(`Safe to skip: ${skipped.map((f) => `\`${f.file.path}\` (${noiseText(f)})`).join(', ')}`, '');
    else {
      out.push(`<details><summary>Safe to skip (${skipped.length})</summary>`, '');
      for (const f of skipped) out.push(`- \`${f.file.path}\`: ${noiseText(f)}`);
      out.push('', '</details>', '');
    }
  }
  if (!o.detail) {
    const links = [o.mapUrl ? `[Open the full map](${o.mapUrl})` : '', `Made with [Review Map](${SITE}). Rule-based, no AI.`].filter(Boolean);
    out.push(`<sub>${links.join(' · ')}</sub>`);
  }
  return out.join('\n').trimEnd() + '\n';
}

// ----------------------------------------------------------------------------- json

export function formatJson(r: Report): string {
  return (
    JSON.stringify(
      {
        level: r.level,
        verdict: verdict(r),
        minutes: r.minutes,
        totals: r.totals,
        files: r.files.map((f) => ({
          path: f.file.path,
          status: f.file.status,
          kind: f.kind,
          level: f.level,
          skipReason: f.noise,
          additions: f.file.additions,
          deletions: f.file.deletions,
          findings: f.findings,
        })),
        prFindings: r.prFindings,
        checklist: r.checklist,
      },
      null,
      2,
    ) + '\n'
  );
}

// ----------------------------------------------------------------------------- sarif

const SARIF_LEVEL = { 4: 'error', 3: 'warning', 2: 'note', 1: 'note' } as const;

/** SARIF 2.1.0, for GitHub code scanning and other tools. */
export function formatSarif(r: Report, version: string): string {
  const all: Finding[] = r.files.flatMap((f) => f.findings).concat(r.prFindings);
  const ruleIds = [...new Set(all.map((f) => f.rule))];
  const rules = ruleIds.map((id) => {
    const known = RULES.find((x) => x.id === id);
    const sample = all.find((f) => f.rule === id)!;
    return {
      id,
      name: id.replace(/(^|-)(\w)/g, (_, __, c: string) => c.toUpperCase()),
      shortDescription: { text: known?.title ?? sample.title },
      fullDescription: { text: sample.why },
      help: { text: sample.check },
      defaultConfiguration: { level: SARIF_LEVEL[sample.severity] },
      properties: { category: sample.category, severity: SEVERITY_LABEL[sample.severity] },
    };
  });
  const results = all.map((f) => ({
    ruleId: f.rule,
    ruleIndex: ruleIds.indexOf(f.rule),
    level: SARIF_LEVEL[f.severity],
    message: { text: `${f.title}. ${f.why} Check: ${f.check}` },
    locations: f.path
      ? [
          {
            physicalLocation: {
              artifactLocation: { uri: f.path },
              // Lines from removed code don't exist in the new file, so point at the file only.
              ...(f.line && f.lineType !== 'del' ? { region: { startLine: f.line } } : {}),
            },
          },
        ]
      : [],
  }));
  return (
    JSON.stringify(
      {
        $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
        version: '2.1.0',
        runs: [{ tool: { driver: { name: 'Review Map', version, informationUri: SITE, rules } }, results }],
      },
      null,
      2,
    ) + '\n'
  );
}
