import type { Category, Finding, FileDiff, FileReport, Level, Report, Severity } from './types.js';
import { parseDiff } from './diff.js';
import { kindOf, language, whitespaceOnly } from './classify.js';
import { RULES, type Ctx } from './rules.js';
import { NO_CONFIG, type LoadedConfig } from './config.js';

const WEIGHT: Record<Severity, number> = { 1: 1, 2: 4, 3: 10, 4: 25 };
/** At most this many line findings of one rule per file (the rest would be noise). */
const MAX_PER_RULE = 4;
export const LEVEL_RANK: Record<Level, number> = { skip: 0, low: 1, medium: 2, high: 3, critical: 4 };

function noiseOf(f: FileDiff, kind: FileReport['kind']): FileReport['noise'] {
  if (kind === 'lockfile') return 'lockfile';
  if (kind === 'generated') return 'generated';
  if (f.binary) return 'binary';
  if (f.status === 'renamed' && f.hunks.length === 0) return 'rename';
  if (whitespaceOnly(f)) return 'formatting';
  return undefined;
}

function levelOf(findings: Finding[], noise: FileReport['noise']): { score: number; level: Level } {
  const byRule = new Map<string, Finding[]>();
  for (const f of findings) byRule.set(f.rule, [...(byRule.get(f.rule) ?? []), f]);
  let score = 0;
  let max = 0;
  for (const list of byRule.values()) {
    const s = list[0]!.severity;
    max = Math.max(max, s);
    score += WEIGHT[s] + Math.min(list.length - 1, 3);
  }
  if (noise && max < 3) return { score, level: 'skip' };
  if (max === 4 || score >= 40) return { score, level: 'critical' };
  if (max === 3 || score >= 15) return { score, level: 'high' };
  if (max === 2 || score >= 4) return { score, level: 'medium' };
  return { score, level: 'low' };
}

/** Repeated blocks of 6+ meaningful added lines, a common trait of generated code. */
function copyPaste(files: FileReport[]): Finding[] {
  const WINDOW = 6;
  const seen = new Map<string, string>();
  const out: Finding[] = [];
  const reported = new Set<string>();
  for (const r of files) {
    if (r.noise || r.kind === 'test' || r.kind === 'docs') continue;
    for (const h of r.file.hunks) {
      const lines = h.lines.filter((l) => l.type === 'add' && l.text.trim().length > 6);
      for (let i = 0; i + WINDOW <= lines.length; i++) {
        const key = lines.slice(i, i + WINDOW).map((l) => l.text.trim()).join('\n');
        const where = `${r.file.path}:${lines[i]!.newNo}`;
        const first = seen.get(key);
        if (first === undefined) seen.set(key, where);
        else if (!reported.has(r.file.path + first) && first !== where) {
          reported.add(r.file.path + first);
          out.push({
            rule: 'copy-paste',
            category: 'hygiene',
            severity: 2,
            title: 'Repeated block of code',
            why: `The same ${WINDOW}+ lines also appear at ${first}. Copies drift apart and bugs get fixed in only one place.`,
            check: 'Pull the shared logic into one function.',
            path: r.file.path,
            line: lines[i]!.newNo,
            lineType: 'add',
            excerpt: lines[i]!.text.trim(),
          });
        }
      }
    }
  }
  return out;
}

/** Apply .reviewmap.json rule settings: drop rules that are off, change severities. */
function tune(findings: Finding[], config: LoadedConfig): Finding[] {
  const out: Finding[] = [];
  for (const f of findings) {
    const s = config.severity(f.rule);
    if (s === null) continue;
    out.push(s ? { ...f, severity: s } : f);
  }
  return out;
}

export function analyze(diffText: string, config: LoadedConfig = NO_CONFIG): Report {
  const files = parseDiff(diffText);
  const reports: FileReport[] = files.map((file) => {
    const kind = kindOf(file);
    const ctx: Ctx = { path: file.path, kind, language: language(file.path) };
    const noise: FileReport['noise'] = config.ignored(file.path) ? 'ignored' : noiseOf(file, kind);
    const findings: Finding[] = [];
    if (noise === 'ignored') return { file, kind, language: ctx.language, noise, findings, score: 0, level: 'skip' as Level };

    // Your own rules from .reviewmap.json.
    if (!noise)
      for (const c of config.custom) {
        if (!c.where(file.path)) continue;
        let hits = 0;
        for (const h of file.hunks)
          for (const l of h.lines) {
            if (l.type !== (c.rule.on ?? 'add') || hits >= MAX_PER_RULE || l.text.length > 2000 || !c.re.test(l.text)) continue;
            hits++;
            findings.push({
              rule: c.rule.id, title: c.rule.title, why: c.rule.why ?? 'A rule from this repo’s .reviewmap.json.', check: c.rule.check ?? c.rule.why ?? c.rule.title,
              severity: c.severity, category: c.rule.category ?? 'hygiene', path: file.path, line: l.type === 'add' ? l.newNo : l.oldNo, lineType: l.type, excerpt: l.text.trim().slice(0, 160),
            });
          }
      }

    for (const rule of RULES) {
      if (rule.scope === 'file') {
        if (rule.test(file, ctx)) {
          findings.push({ rule: rule.id, title: rule.title, why: rule.why, check: rule.check, severity: rule.severity, category: rule.category, path: file.path });
        }
        continue;
      }
      if (noise && noise !== 'rename') continue;
      if (rule.where && !rule.where(ctx)) continue;
      const side = rule.on ?? 'add';
      let hits = 0;
      for (const h of file.hunks) {
        for (const l of h.lines) {
          if (l.type !== side || hits >= MAX_PER_RULE) continue;
          if (!rule.test.test(l.text) || (rule.unless && rule.unless.test(l.text))) continue;
          hits++;
          findings.push({
            rule: rule.id,
            title: rule.title,
            why: rule.why,
            check: rule.check,
            severity: rule.severity,
            category: rule.category,
            path: file.path,
            line: side === 'add' ? l.newNo : l.oldNo,
            lineType: l.type,
            excerpt: l.text.trim().slice(0, 160),
          });
        }
      }
    }

    // One big block of brand-new code is hard to review line by line.
    if (!noise && (kind === 'code' || kind === 'migration')) {
      for (const h of file.hunks) {
        let run = 0;
        let start = 0;
        for (const l of h.lines) {
          if (l.type === 'add') {
            if (run === 0) start = l.newNo ?? 0;
            run++;
          } else run = 0;
          if (run === 120) {
            findings.push({
              rule: 'big-block',
              category: 'size',
              severity: 2,
              title: '120+ new lines in one block',
              why: 'Long blocks of new code are where reviews skim. Generated code often arrives this way.',
              check: 'Read this block slowly, or ask for it to be split into smaller functions.',
              path: file.path,
              line: start,
              lineType: 'add',
            });
          }
        }
      }
    }

    return { file, kind, language: ctx.language, noise, findings, score: 0, level: 'low' as Level };
  });

  for (const f of copyPaste(reports)) reports.find((r) => r.file.path === f.path)?.findings.push(f);

  for (const r of reports) {
    if (r.noise === 'ignored') continue;
    r.findings = tune(r.findings, config);
    // Paths your team marked as sensitive never go below the level you chose.
    const watched = config.watch(r.file.path);
    if (watched) {
      const sev = ({ low: 1, medium: 2, high: 3, critical: 4 } as const)[watched];
      r.findings.push({
        rule: 'watched-path', category: 'config', severity: sev,
        title: 'Your team marked this path as sensitive',
        why: `.reviewmap.json lists this path under "watch" as ${watched}.`,
        check: 'Ask someone who owns this area to review it.',
        path: r.file.path,
      });
    }
    r.findings.sort((a, b) => b.severity - a.severity || (a.line ?? 0) - (b.line ?? 0));
    Object.assign(r, levelOf(r.findings, watched ? undefined : r.noise));
  }
  reports.sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level] || b.score - a.score || a.file.path.localeCompare(b.file.path));

  // Pull-request-wide findings.
  const prFindings: Finding[] = [];
  const codeAdded = reports.filter((r) => r.kind === 'code' && !r.noise).reduce((s, r) => s + r.file.additions, 0);
  const testAdded = reports.filter((r) => r.kind === 'test').reduce((s, r) => s + r.file.additions, 0);
  if (codeAdded >= 60 && testAdded === 0) {
    prFindings.push({
      rule: 'no-tests', category: 'tests', severity: 3,
      title: `${codeAdded} lines of new code, no test changes`,
      why: 'New behaviour without tests is only checked by whoever reads this PR.',
      check: 'Ask for tests that cover the new behaviour, or confirm existing tests already do.',
    });
  }
  const reviewFiles = reports.filter((r) => r.level !== 'skip');
  if (reviewFiles.length > 30) {
    prFindings.push({
      rule: 'big-pr', category: 'size', severity: 2,
      title: `${reviewFiles.length} files to review`,
      why: 'Very large pull requests get approved without being read.',
      check: 'Could this be split into a few smaller pull requests?',
    });
  }

  prFindings.splice(0, prFindings.length, ...tune(prFindings, config));
  const skipped = reports.filter((r) => r.level === 'skip');
  const changed = (r: FileReport) => r.file.additions + r.file.deletions;
  const minutes = Math.max(
    1,
    Math.round(reviewFiles.reduce((s, r) => s + changed(r) / 8 + (LEVEL_RANK[r.level] >= 3 ? 3 : 0.5), 0)),
  );

  // Checklist: one line per rule, most serious first, with the files it applies to.
  const all = [...prFindings, ...reports.flatMap((r) => r.findings)];
  const byRule = new Map<string, { severity: Severity; category: Category; check: string; paths: Set<string> }>();
  for (const f of all) {
    const e = byRule.get(f.rule) ?? { severity: f.severity, category: f.category, check: f.check, paths: new Set<string>() };
    if (f.path) e.paths.add(f.path);
    byRule.set(f.rule, e);
  }
  const checklist = [...byRule.values()]
    .filter((e) => e.severity >= 2)
    .sort((a, b) => b.severity - a.severity)
    .map((e) => ({ category: e.category, check: e.check, paths: [...e.paths] }));

  const top = Math.max(0, ...reports.map((r) => LEVEL_RANK[r.level]), ...prFindings.map((f) => (f.severity === 4 ? 4 : f.severity === 3 ? 3 : 2)));
  const level = (Object.keys(LEVEL_RANK) as Level[]).find((l) => LEVEL_RANK[l] === top) ?? 'low';

  return {
    files: reports,
    prFindings,
    totals: {
      files: reports.length,
      additions: reports.reduce((s, r) => s + r.file.additions, 0),
      deletions: reports.reduce((s, r) => s + r.file.deletions, 0),
      reviewFiles: reviewFiles.length,
      skippedFiles: skipped.length,
      skippedLines: skipped.reduce((s, r) => s + changed(r), 0),
    },
    level: reports.length ? level : 'skip',
    minutes,
    checklist,
  };
}

/** The checklist as Markdown, ready to paste into a PR comment. */
export function checklistMarkdown(r: Report): string {
  const lines = ['### Review checklist', ''];
  for (const c of r.checklist) {
    const where = c.paths.length ? ` (${c.paths.slice(0, 3).map((p) => `\`${p}\``).join(', ')}${c.paths.length > 3 ? ` +${c.paths.length - 3} more` : ''})` : '';
    lines.push(`- [ ] ${c.check}${where}`);
  }
  if (!r.checklist.length) lines.push('- [ ] Nothing risky found. A normal read-through is enough.');
  lines.push('', `_${r.totals.reviewFiles} of ${r.totals.files} files need review · made with [Review Map](https://yuvraj-ships.github.io/reviewmap/)_`);
  return lines.join('\n');
}
