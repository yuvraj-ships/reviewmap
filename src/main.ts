import '@fontsource-variable/archivo/wdth.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/600.css';
import './style.css';

import type { Category, DiffLine, FileReport, Finding, Level, Report } from './core/types.js';
import { analyze, checklistMarkdown, LEVEL_RANK } from './core/analyze.js';
import { RULES, SEVERITY_LABEL } from './core/rules.js';
import { SAMPLES } from './samples/index.js';
import { squarify } from './ui/treemap.js';
import { $, h } from './ui/dom.js';
import { checkProbe, checkRegistries, fetchHttp, findingKey, markFine, runShip, unmarkFine, type Project, type ShipFinding, type ShipReport } from './core/ship/index.js';
import { vibeApp } from './samples/vibeapp.js';
import { flutterApp } from './samples/flutterapp.js';
import { renderSharedShip, renderShipHome, renderShipReport, type ShipDeps } from './ui/ship.js';
import { anywhereSection, launchHero } from './ui/home.js';
import { decodeShared, SHARE_PREFIX } from './core/share.js';
import { fromEntries, fromFileList, fromGitHub, parseRepo } from './ui/shipLoad.js';
import { OWN_RULES_TEXT, raise, SITE, verdict as verdictText } from './core/summary.js';
import { movesText } from './core/moved.js';
import { mergeRequestReport, mergeRequestWords, type EmbeddedReport } from './core/embedded.js';
import { detectCheats, type CheatReport } from './core/cheat.js';
import { cheatSample, CHEAT_SAMPLE_TITLE } from './samples/cheat.js';
import { renderCheatHome, renderCheatReport, type CheatDeps } from './ui/cheat.js';
import { explainRejection, type RejectReport, type Store } from './core/ship/rejected.js';
import { rejectionSample } from './samples/rejection.js';
import { renderRejectedHome, renderRejectedReport, type RejectedDeps } from './ui/rejected.js';
import { CONFIG_FILE, loadConfig, NO_CONFIG, type LoadedConfig } from './core/config.js';
import { sinceReview } from './core/interdiff.js';
import { findWatched, type Watched } from './core/watch.js';
import { describePanel, scopePanel, splitPanel } from './ui/extras.js';
import { blockedBanner, checksPanel } from './ui/embedded.js';

// ---------------------------------------------------------------------------- state

let report: Report | undefined;
let reportDiff = '';
let sourceLabel = '';
let selected: string | undefined;
type View = 'files' | 'checks' | 'checklist' | 'describe' | 'split' | 'scope';
let view: View = 'files';
/** What the change was meant to do, for the scope tab. PR links fill it from the title and description. */
let scopeTask = '';
let prBranches: { base?: string; head?: string } = {};
const reviewed = new Set<string>();
const checked = new Set<number>();
/** The repo's .reviewmap.json (pull request links only). */
let reportConfig: LoadedConfig = NO_CONFIG;
let reportWatched: Watched | undefined;
/** What changed since the last review, when the pull request has one. */
interface SinceInfo {
  who: string;
  sha: string;
  diff: string;
  files: number;
  unchanged: number;
}
let since: SinceInfo | undefined;
let fullDiff = '';
let fullLabel = '';
let sinceOnly = false;
const app = $('#app');
/** Set in the HTML export (see core/embedded.ts): this page shows one report and nothing else. */
const embedded = JSON.parse(document.getElementById('reviewmap-data')?.textContent || 'null') as EmbeddedReport | null;
const words = embedded?.mergeRequest ? mergeRequestWords : (s: string) => s;
const embeddedProblems = [...(embedded?.checks?.launch ?? []), ...(embedded?.checks?.breaks ?? [])];

const LEVEL_LABEL: Record<Level, string> = { critical: 'Critical', high: 'Careful', medium: 'Look', low: 'Glance', skip: 'Skip' };
const CATEGORY_LABEL: Record<Category, string> = {
  security: 'Security',
  data: 'Data',
  money: 'Money',
  tests: 'Tests',
  errors: 'Error handling',
  dependencies: 'Dependencies',
  config: 'Config & CI',
  hygiene: 'Code hygiene',
  api: 'API changes',
  size: 'Size',
};

// ---------------------------------------------------------------------------- helpers

/**
 * Show a report's address. Links that start a check (an example, a sample, a repo, a pull request) are replaced
 * instead of kept, or the Back button would land on them and run the same check again.
 */
function toReport(hash: string) {
  if (location.hash === hash) return;
  const starter = /^#\/(?:(?:ship|cheat|rejected)\/(?:example|gh\/|pr\/)|sample\/|pr\/)/.test(location.hash);
  history[starter ? 'replaceState' : 'pushState'](null, '', hash);
}

function toast(text: string, warn = false) {
  const t = h('div', { className: `toast${warn ? ' warn' : ''}`, role: 'status' }, text);
  document.body.append(t);
  setTimeout(() => t.classList.add('out'), 2600);
  setTimeout(() => t.remove(), 3000);
}

const levelChip = (l: Level) => h('span', { className: `lvl lvl-${l}` }, LEVEL_LABEL[l]);
const sevChip = (s: Finding['severity']) => h('span', { className: `sev sev-${s}` }, SEVERITY_LABEL[s]);
/** Titles are Markdown in comments; here the backticks around names would show. */
const titleText = (f: Finding) => f.title.replace(/`/g, '');
const dir = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '');
const base = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const pathEl = (p: string) => h('span', { className: 'path' }, h('span', { className: 'path-dir' }, dir(p)), h('span', { className: 'path-base' }, base(p)));

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${what} copied`);
  } catch {
    toast('Copy failed. Your browser blocked the clipboard.', true);
  }
}

// ---------------------------------------------------------------------------- loading

function load(text: string, label: string, extra: { config?: LoadedConfig; watched?: Watched; since?: SinceInfo; task?: string; branches?: { base?: string; head?: string } } = {}) {
  const config = extra.config ?? NO_CONFIG;
  const r = analyze(text, config, extra.watched);
  if (!r.files.length) {
    toast('That doesn’t look like a diff. Paste the output of git diff, or a .patch file.', true);
    return false;
  }
  reportConfig = config;
  reportWatched = extra.watched;
  since = extra.since;
  scopeTask = extra.task ?? '';
  prBranches = extra.branches ?? {};
  fullDiff = text;
  fullLabel = label;
  sinceOnly = false;
  reviewed.clear();
  show(r, text, label);
  return true;
}

function show(found: Report, text: string, label: string) {
  const raised = embeddedProblems.length ? raise(found, embeddedProblems) : found;
  const r = embedded?.mergeRequest ? mergeRequestReport(raised) : raised;
  report = r;
  reportDiff = text;
  sourceLabel = label;
  checked.clear();
  view = 'files';
  selected = r.files.find((f) => f.level !== 'skip')?.file.path ?? r.files[0]!.file.path;
  if (location.hash === '#/report') return renderReport();
  toReport('#/report');
  route();
  scrollTo({ top: 0 });
}

/** Switch between the whole pull request and only what changed since the last review. */
function toggleSince() {
  if (!since) return;
  sinceOnly = !sinceOnly;
  const d = sinceOnly ? since.diff : fullDiff;
  show(analyze(d, reportConfig, reportWatched), d, sinceOnly ? `${fullLabel} since ${since.who} review` : fullLabel);
}

const GH = 'https://api.github.com';

async function ghJSON<T>(path: string): Promise<T | undefined> {
  try {
    const res = await fetch(GH + path, { headers: { Accept: 'application/vnd.github+json' } });
    return res.ok ? ((await res.json()) as T) : undefined;
  } catch {
    return undefined;
  }
}

/** .reviewmap.json from the base branch, as the GitHub Action reads it. */
async function repoConfig(owner: string, repo: string, sha: string): Promise<LoadedConfig> {
  try {
    const res = await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/${sha}/${CONFIG_FILE}`);
    if (!res.ok) return NO_CONFIG;
    const c = loadConfig(await res.text());
    if (c.errors.length) toast(`Problem in ${CONFIG_FILE}: ${c.errors[0]}`, true);
    return c;
  } catch {
    return NO_CONFIG;
  }
}

/** The latest human review, and what changed in the pull request since it. */
async function sinceLast(owner: string, repo: string, num: string, pr: { base: { sha: string }; head: { sha: string } }, diff: string): Promise<SinceInfo | undefined> {
  const reviews = await ghJSON<{ commit_id?: string; state?: string; user?: { login?: string; type?: string } }[]>(`/repos/${owner}/${repo}/pulls/${num}/reviews?per_page=100`);
  const last = reviews?.filter((r) => r.commit_id && r.state !== 'PENDING' && r.user?.type !== 'Bot').pop();
  if (!last?.commit_id || last.commit_id === pr.head.sha) return undefined;
  try {
    const res = await fetch(`${GH}/repos/${owner}/${repo}/compare/${pr.base.sha}...${last.commit_id}`, { headers: { Accept: 'application/vnd.github.v3.diff' } });
    if (!res.ok) return undefined;
    const s = sinceReview(await res.text(), diff);
    return { who: last.user?.login ? `${last.user.login}’s` : 'the last', sha: last.commit_id.slice(0, 7), diff: s.diff, files: s.files.length, unchanged: s.unchanged.length };
  } catch {
    return undefined;
  }
}

const PR_URL = /^https?:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/;

async function loadPR(url: string, button?: HTMLButtonElement) {
  const m = PR_URL.exec(url.trim());
  if (!m) {
    toast('Use a link like https://github.com/owner/repo/pull/123', true);
    return;
  }
  const [, owner, repo, num] = m;
  if (button) {
    button.disabled = true;
    button.textContent = 'Loading…';
  }
  try {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/pulls/${num}`, { headers: { Accept: 'application/vnd.github.v3.diff' } });
    if (res.status === 406) throw new Error('That pull request is too big for GitHub to send as one diff. Run npx reviewmap in the repo instead.');
    if (res.status === 404) throw new Error('Not found. Only public repositories work with links; for private ones, paste the diff.');
    if (res.status === 403 || res.status === 429) throw new Error('GitHub’s rate limit was hit (60 requests an hour without signing in). Paste the diff instead, or try later.');
    if (!res.ok) throw new Error(`GitHub answered ${res.status}.`);
    const diff = await res.text();
    const pr = await ghJSON<{ title?: string; body?: string | null; base: { sha: string; ref?: string }; head: { sha: string; ref?: string } }>(`/repos/${owner}/${repo}/pulls/${num}`);
    const [config, s] = pr ? await Promise.all([repoConfig(owner!, repo!, pr.base.sha), sinceLast(owner!, repo!, num!, pr, diff)]) : [NO_CONFIG, undefined];
    const watched = await findWatched(diff, config, async (path) => {
      const file = await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/${pr!.head.sha}/${path.split('/').map(encodeURIComponent).join('/')}`).catch(() => undefined);
      return file?.ok ? file.text() : undefined;
    });
    load(diff, `${owner}/${repo}#${num}`, {
      config,
      watched,
      since: s,
      task: pr ? `${pr.title ?? ''}\n${(pr.body ?? '').replace(/<!--[\s\S]*?-->/g, '').trim()}`.trim() : '',
      branches: { base: pr?.base.ref, head: pr?.head.ref },
    });
  } catch (err) {
    toast(err instanceof Error ? err.message : 'Couldn’t load that pull request.', true);
    if (!button) {
      history.replaceState(null, '', '#/');
      renderHome();
    }
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = 'Load';
    }
  }
}

async function loadFile(file: File) {
  if (file.size > 20 * 1024 * 1024) {
    toast('That file is over 20 MB. Is it really a diff?', true);
    return;
  }
  load(await file.text(), file.name);
}

// ---------------------------------------------------------------------------- treemap

function renderMap(host: HTMLElement, r: Report, interactive: boolean) {
  const draw = () => {
    const w = host.clientWidth;
    const hh = host.clientHeight;
    if (!w || !hh) return;
    const items = r.files.map((f) => ({
      value: Math.max(3, f.file.additions + f.file.deletions) * (f.level === 'skip' ? 0.25 : 1) + (f.level === 'skip' ? 0 : LEVEL_RANK[f.level] * 6),
      data: f,
    }));
    const rects = squarify(items, w, hh);
    host.replaceChildren(
      ...rects.map((rc) => {
        const f = rc.data;
        const big = rc.w > 84 && rc.h > 34;
        const tile = h(
          interactive ? 'button' : 'div',
          {
            className: `tile lvl-bg-${f.level}${f.file.path === selected && interactive ? ' on' : ''}${reviewed.has(f.file.path) ? ' done' : ''}`,
            style: `left:${rc.x}px;top:${rc.y}px;width:${Math.max(0, rc.w - 3)}px;height:${Math.max(0, rc.h - 3)}px`,
            title: `${f.file.path}: ${LEVEL_LABEL[f.level]}, ${f.findings.length} flag${f.findings.length === 1 ? '' : 's'}, +${f.file.additions} −${f.file.deletions}`,
            ...(interactive ? { type: 'button' as const } : {}),
          },
          big ? h('span', { className: 'tile-name' }, base(f.file.path)) : null,
          big && rc.h > 52 && f.findings.length ? h('span', { className: 'tile-meta' }, `${f.findings.length} flag${f.findings.length === 1 ? '' : 's'}`) : null,
        );
        if (interactive) tile.addEventListener('click', () => select(f.file.path));
        return tile;
      }),
    );
  };
  draw();
  const ro = new ResizeObserver(() => (host.isConnected ? draw() : ro.disconnect()));
  ro.observe(host);
}

// ---------------------------------------------------------------------------- home

/** The example on the home page is a real check of the sample app. It never changes, so it runs once. */
let exampleReport: ShipReport | undefined;

function renderHome() {
  document.body.classList.add('home-mode');
  document.title = 'Review Map: check your app before you launch';
  const area = h('textarea', {
    className: 'paste',
    spellcheck: false,
    placeholder: 'Paste a diff here.\n\ngit diff main > changes.diff, a .patch file, or GitHub’s “Files changed” as .diff all work.',
    'aria-label': 'Diff to analyse',
  });
  const go = h('button', { className: 'btn primary', type: 'button' }, 'Map it');
  go.addEventListener('click', () => load(area.value, 'Pasted diff'));
  area.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') load(area.value, 'Pasted diff');
  });
  area.addEventListener('paste', () => setTimeout(() => area.value.length > 40 && load(area.value, 'Pasted diff'), 0));

  const url = h('input', { className: 'url', type: 'url', placeholder: 'https://github.com/owner/repo/pull/123', 'aria-label': 'Public GitHub pull request link' });
  const loadBtn = h('button', { className: 'btn', type: 'button' }, 'Load');
  loadBtn.addEventListener('click', () => void loadPR(url.value, loadBtn));
  url.addEventListener('keydown', (e) => e.key === 'Enter' && void loadPR(url.value, loadBtn));

  const fileInput = h('input', { type: 'file', accept: '.diff,.patch,.txt', hidden: true });
  fileInput.addEventListener('change', () => fileInput.files?.[0] && void loadFile(fileInput.files[0]));
  const fileBtn = h('button', { className: 'link', type: 'button' }, 'open a .diff file');
  fileBtn.addEventListener('click', () => fileInput.click());

  const samples = SAMPLES.map((s) => {
    const b = h('button', { className: 'sample', type: 'button' }, h('span', { className: 'sample-title' }, s.title), h('span', { className: 'sample-blurb' }, s.blurb));
    b.addEventListener('click', () => load(s.diff, `Sample: ${s.title}`));
    return b;
  });

  const preview = analyze(SAMPLES[0]!.diff);
  const previewMap = h('div', { className: 'map preview-map', 'aria-hidden': 'true' });

  const counts = new Map<Category, number>();
  for (const r of RULES) counts.set(r.category, (counts.get(r.category) ?? 0) + 1);
  counts.set('hygiene', (counts.get('hygiene') ?? 0) + 1); // copy-paste
  counts.set('size', (counts.get('size') ?? 0) + 1); // big blocks

  app.replaceChildren(
    launchHero(shipDeps, (exampleReport ??= runShip(vibeApp()))),
    h(
      'section',
      { className: 'home home-pr wrap', id: 'pr' },
      h(
        'div',
        { className: 'home-copy' },
        h('p', { className: 'label' }, 'For pull requests'),
        h('h2', {}, 'Know where to look', h('br'), 'before you read the diff.'),
        h(
          'p',
          { className: 'lede' },
          'Paste a pull request. Review Map ranks every change by risk and says why, so your attention goes to the parts that can actually hurt: a missing permission check, a migration that drops a column, a test someone switched off.',
        ),
        h('div', { className: 'input-card' }, area, h('div', { className: 'input-row' }, go, h('span', { className: 'muted small' }, 'or ', fileBtn, ' · Ctrl+Enter'), fileInput)),
        h('div', { className: 'url-row' }, h('span', { className: 'muted small' }, 'Public GitHub PR'), url, loadBtn),
        h('p', { className: 'fine' }, 'Runs in your browser. No AI and no account. Your code is not uploaded; PR links are downloaded straight from GitHub to this page.'),
        h(
          'a',
          { className: 'ship-callout', href: '#/cheat' },
          h('span', { className: 'label' }, 'For coding agents'),
          h('span', { className: 'ship-callout-title' }, 'Did the AI cheat?'),
          h('span', { className: 'muted small' }, 'Catch skipped tests, weakened checks and silenced errors in what your agent changed, and put a seatbelt on it.'),
        ),
      ),
      h(
        'div',
        { className: 'home-side' },
        h('p', { className: 'label' }, 'Example: “Add refund endpoint”'),
        previewMap,
        h(
          'p',
          { className: 'preview-caption muted small' },
          `${preview.totals.files} files. ${preview.files.filter((f) => f.level === 'critical').length} critical, ${preview.totals.skippedFiles} safe to skip. Bigger tile, more lines changed. Redder, more risk.`,
        ),
        h('p', { className: 'label' }, 'Try a sample'),
        h('div', { className: 'samples' }, samples),
      ),
    ),
    anywhereSection(copy),
    h(
      'section',
      { className: 'how wrap', id: 'how' },
      h('h2', {}, `${RULES.length + 3} checks for pull requests, all of them readable.`),
      h(
        'p',
        { className: 'muted' },
        'Every flag is a plain rule you can read in ',
        h('a', { href: 'https://github.com/yuvraj-ships/reviewmap/blob/main/src/core/rules.ts', target: '_blank', rel: 'noopener' }, 'rules.ts'),
        '. Same diff in, same result out. No model guessing.',
      ),
      h(
        'div',
        { className: 'cats' },
        [...counts].map(([c, n]) => h('div', { className: 'cat' }, h('span', { className: 'cat-n' }, String(n)), h('span', {}, CATEGORY_LABEL[c]))),
      ),
      h(
        'div',
        { className: 'examples' },
        RULES.filter((r) => r.severity >= 3)
          .slice(0, 9)
          .map((r) => h('div', { className: 'ex' }, sevChip(r.severity), h('p', { className: 'ex-title' }, r.title), h('p', { className: 'muted small' }, r.why))),
      ),
    ),
  );
  requestAnimationFrame(() => renderMap(previewMap, preview, false));
  // "#pr" and friends, also when coming from another page, where that section wasn't there yet.
  if (/^#\w+$/.test(location.hash)) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}

// ---------------------------------------------------------------------------- report

function select(path: string) {
  selected = path;
  view = 'files';
  renderReport();
  $('.file-panel')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

function toggleReviewed(path: string) {
  if (reviewed.has(path)) reviewed.delete(path);
  else reviewed.add(path);
  renderReport();
}

function renderReport() {
  const r = report;
  if (!r) return renderHome();
  document.title = `${LEVEL_LABEL[r.level]}: ${sourceLabel} · Review Map`;
  const review = r.files.filter((f) => f.level !== 'skip');
  const skipped = r.files.filter((f) => f.level === 'skip');
  const done = review.filter((f) => reviewed.has(f.file.path)).length;

  const copyBtn = h('button', { className: 'btn primary', type: 'button' }, 'Copy checklist');
  copyBtn.addEventListener('click', () => void copy(checklistMarkdown(r), 'Checklist'));
  const newBtn = embedded
    ? embedded.url && h('a', { className: 'btn', href: embedded.url, target: '_blank', rel: 'noopener' }, words('Open pull request'))
    : h('button', { className: 'btn', type: 'button' }, 'New diff');
  if (newBtn && !embedded)
    newBtn.addEventListener('click', () => {
      report = undefined;
      location.hash = '#/';
    });

  const verdict = verdictText(r);

  const map = h('div', { className: 'map' });
  const legend = h(
    'div',
    { className: 'legend' },
    (['critical', 'high', 'medium', 'low', 'skip'] as Level[])
      .map((l) => [l, r.files.filter((f) => f.level === l).length] as const)
      .filter(([, n]) => n > 0)
      .map(([l, n]) => h('span', { className: 'legend-item' }, h('i', { className: `lvl-bg-${l}` }), `${LEVEL_LABEL[l]} ${n}`)),
  );

  const row = (f: FileReport) => {
    const box = h('input', { type: 'checkbox', checked: reviewed.has(f.file.path), 'aria-label': `Mark ${f.file.path} as reviewed` });
    box.addEventListener('click', (e) => e.stopPropagation());
    box.addEventListener('change', () => toggleReviewed(f.file.path));
    const b = h(
      'li',
      { className: `q-row${f.file.path === selected ? ' on' : ''}${reviewed.has(f.file.path) ? ' done' : ''}` },
      h('span', { className: `q-dot lvl-bg-${f.level}`, title: LEVEL_LABEL[f.level] }),
      h('button', { className: 'q-main', type: 'button' }, pathEl(f.file.path), h('span', { className: 'q-meta' }, h('span', { className: 'add' }, `+${f.file.additions}`), h('span', { className: 'del' }, `−${f.file.deletions}`), f.findings.length ? h('span', {}, `${f.findings.length} flag${f.findings.length === 1 ? '' : 's'}`) : null, f.noise ? h('span', {}, f.noise) : null)),
      f.level !== 'skip' ? box : null,
    );
    $('.q-main', b).addEventListener('click', () => select(f.file.path));
    return b;
  };

  const tabs = h(
    'div',
    { className: 'tabs', role: 'tablist' },
    (['files', ...(embedded?.checks ? (['checks'] as const) : []), 'checklist', 'describe', 'split', 'scope'] as const).map((v) => {
      const name = { files: 'Files', checks: `Launch check (${embeddedProblems.length})`, checklist: `Checklist (${r.checklist.length})`, describe: words('PR description'), split: 'Split', scope: 'Scope' }[v];
      const t = h('button', { type: 'button', role: 'tab', className: view === v ? 'on' : '', 'aria-selected': String(view === v) }, name);
      t.addEventListener('click', () => {
        view = v;
        renderReport();
      });
      return t;
    }),
  );

  app.replaceChildren(
    h(
      'section',
      { className: 'report wrap' },
      h(
        'header',
        { className: 'summary' },
        h('div', { className: 'summary-main' }, levelChip(r.level), h('div', {}, h('h1', { className: 'verdict' }, verdict), h('p', { className: 'muted small mono' }, `${sourceLabel} · ${r.totals.files} file${r.totals.files === 1 ? "" : "s"} · +${r.totals.additions} −${r.totals.deletions} · about ${r.minutes} min to review${skipped.length ? ` · ${skipped.length} skipped (${r.totals.skippedLines} lines)` : ''}`))),
        h('div', { className: 'summary-actions' }, copyBtn, newBtn),
      ),
      embedded && blockedBanner(embedded.blocked),
      sinceBanner(),
      r.ownRules ? h('p', { className: 'muted small own-rules' }, OWN_RULES_TEXT) : null,
      cheatBanner(),
      r.prFindings.length ? h('ul', { className: 'pr-flags' }, r.prFindings.map((f) => h('li', {}, sevChip(f.severity), h('b', {}, f.title), h('span', { className: 'muted' }, ` ${f.why}`)))) : null,
      h(
        'div',
        { className: 'layout' },
        h(
          'aside',
          { className: 'queue' },
          h('div', { className: 'q-head' }, h('span', { className: 'label' }, 'Review order'), h('span', { className: 'mono small muted' }, `${done}/${review.length} done`)),
          h('div', { className: 'progress' }, h('span', { style: `width:${review.length ? (done / review.length) * 100 : 100}%` })),
          h('ol', { className: 'q-list' }, review.map(row)),
          skipped.length
            ? h('details', { className: 'skipped' }, h('summary', {}, `Safe to skip (${skipped.length})`), h('ol', { className: 'q-list' }, skipped.map(row)))
            : null,
          h('p', { className: 'keys muted small' }, h('kbd', {}, 'j'), h('kbd', {}, 'k'), ' move  ', h('kbd', {}, 'x'), ' reviewed  ', h('kbd', {}, 'c'), ' copy checklist'),
        ),
        h('div', { className: 'main' }, h('div', { className: 'map-head' }, h('span', { className: 'label' }, 'Risk map'), legend), map, tabs, panelFor(r)),
      ),
    ),
  );
  requestAnimationFrame(() => renderMap(map, r, true));
}

/** "N files changed since the last review", with a switch to show only those. */
function sinceBanner(): HTMLElement | null {
  if (!since) return null;
  const s = since;
  const text = sinceOnly
    ? `Showing only what changed since ${s.who} review (${s.sha}).`
    : s.files
      ? `${s.files} file${s.files === 1 ? '' : 's'} changed since ${s.who} review (${s.sha}), ${s.unchanged} unchanged.`
      : `Nothing new since ${s.who} review (${s.sha}). A rebase or merge from the base branch doesn’t count.`;
  if (!sinceOnly && !s.files) return h('p', { className: 'since-banner' }, h('b', {}, 'Since the last review: '), h('span', {}, text));
  const go = h('button', { className: 'since-banner-go', type: 'button' }, sinceOnly ? 'Show everything' : 'Show only these →');
  go.addEventListener('click', toggleSince);
  return h('p', { className: 'since-banner' }, h('b', {}, 'Since the last review: '), h('span', {}, text), go);
}

/** A link to "Did the AI cheat?" when this diff has shortcuts in it. */
function cheatBanner(): HTMLElement | null {
  const c = detectCheats(reportDiff, reportConfig);
  if (c.verdict === 'clean') return null;
  const a = h(
    'a',
    { className: `cheat-banner cheat-${c.verdict}`, href: '#/cheat/report' },
    h('b', {}, 'Did the AI cheat? '),
    h('span', {}, c.headline),
    h('span', { className: 'cheat-banner-go' }, 'See what it did →'),
  );
  a.addEventListener('click', (e) => {
    e.preventDefault();
    checkCheat(reportDiff, sourceLabel, undefined, reportConfig);
  });
  return a;
}

function filePanel(r: Report): HTMLElement {
  const f = r.files.find((x) => x.file.path === selected) ?? r.files[0]!;
  const marks = new Map<string, Finding[]>();
  for (const fd of f.findings) {
    if (fd.line === undefined) continue;
    const key = `${fd.lineType === 'del' ? 'del' : 'add'}:${fd.line}`;
    marks.set(key, [...(marks.get(key) ?? []), fd]);
  }
  const doneBtn = h('button', { className: 'btn small', type: 'button' }, reviewed.has(f.file.path) ? 'Reviewed ✓' : 'Mark reviewed');
  doneBtn.addEventListener('click', () => toggleReviewed(f.file.path));

  const findings = f.findings.length
    ? h(
        'ul',
        { className: 'why' },
        f.findings.map((fd) => {
          const li = h(
            'li',
            {},
            sevChip(fd.severity),
            h('div', {}, h('p', { className: 'why-title' }, titleText(fd), fd.line ? h('span', { className: 'mono muted small' }, `  line ${fd.line}`) : null), h('p', { className: 'muted small' }, fd.why), h('p', { className: 'why-check small' }, '→ ', fd.check)),
          );
          if (fd.line !== undefined) {
            li.classList.add('jump');
            li.addEventListener('click', () => document.getElementById(`L-${fd.lineType === 'del' ? 'del' : 'add'}-${fd.line}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
          }
          return li;
        }),
      )
    : h('p', { className: 'muted why-none' }, f.noise ? `Skipped: ${f.noise === 'formatting' ? 'only whitespace and formatting changed' : f.noise === 'rename' ? 'the file was renamed, the content is the same' : `${f.noise} file`}.` : 'Nothing flagged. Read it normally.');

  const moved = movesText(r.moves, f.file.path);
  const cameFrom = r.moves.filter((m) => m.to === f.file.path);
  const wentTo = r.moves.filter((m) => m.from === f.file.path);
  const movedLine = (l: DiffLine) => (l.type === 'add' ? cameFrom.some((m) => l.newNo! >= m.start && l.newNo! <= m.end) : l.type === 'del' && wentTo.some((m) => l.oldNo! >= m.oldStart && l.oldNo! <= m.oldEnd));

  const hunks = f.file.binary
    ? h('p', { className: 'muted' }, 'Binary file. Nothing to show.')
    : h(
        'div',
        { className: 'diff' },
        f.file.hunks.map((hk) =>
          h(
            'div',
            { className: 'hunk' },
            h('div', { className: 'hunk-head mono' }, hk.header),
            h(
              'table',
              { className: 'lines' },
              h(
                'tbody',
                {},
                hk.lines.map((l) => {
                  const key = l.type === 'del' ? `del:${l.oldNo}` : `add:${l.newNo}`;
                  const flags = l.type === 'ctx' ? undefined : marks.get(key);
                  const top = flags?.reduce((m, x) => Math.max(m, x.severity), 0);
                  return h(
                    'tr',
                    { className: `ln ln-${l.type}${movedLine(l) ? ' moved' : ''}${top ? ` flag sev-row-${top}` : ''}`, ...(flags ? { id: `L-${key.replace(':', '-')}` } : {}) },
                    h('td', { className: 'no' }, l.oldNo ?? ''),
                    h('td', { className: 'no' }, l.newNo ?? ''),
                    h('td', { className: 'code' }, h('span', { className: 'sign' }, l.type === 'add' ? '+' : l.type === 'del' ? '−' : ' '), l.text, flags ? h('span', { className: 'tags' }, [...new Set(flags.map((x) => titleText(x)))].map((t) => h('span', { className: 'tag' }, t))) : null),
                  );
                }),
              ),
            ),
          ),
        ),
      );

  return h(
    'section',
    { className: 'file-panel' },
    h('header', { className: 'fp-head' }, h('div', {}, levelChip(f.level), ' ', pathEl(f.file.path)), h('div', { className: 'fp-actions' }, h('span', { className: 'muted small mono' }, `${f.language} · ${f.kind} · ${f.file.status}`), f.level !== 'skip' ? doneBtn : null)),
    findings,
    moved.length ? h('div', { className: 'moved-note' }, h('b', {}, 'Moved code'), h('span', { className: 'muted' }, ' Already in the project before, so compare instead of reading it as new.'), h('ul', {}, moved.map((m) => h('li', {}, m)))) : null,
    hunks,
  );
}

function panelFor(r: Report): HTMLElement {
  switch (view) {
    case 'checks':
      return checksPanel(embedded!.checks!, copy, (path) => (r.files.some((f) => f.file.path === path) ? () => select(path) : undefined), words);
    case 'checklist':
      return checklistPanel(r);
    case 'describe':
      return describePanel(r, copy);
    case 'split':
      return splitPanel(r, copy, prBranches);
    case 'scope':
      return scopePanel(r, copy, scopeTask, (t) => {
        scopeTask = t;
        renderReport();
      });
    default:
      return filePanel(r);
  }
}

function checklistPanel(r: Report): HTMLElement {
  const copyBtn = h('button', { className: 'btn small', type: 'button' }, 'Copy as Markdown');
  copyBtn.addEventListener('click', () => void copy(checklistMarkdown(r), 'Checklist'));
  return h(
    'section',
    { className: 'file-panel checklist' },
    h('header', { className: 'fp-head' }, h('p', { className: 'muted small' }, words('Things to verify before approving. Paste it into the PR so the author can tick them off too.')), copyBtn),
    r.checklist.length
      ? h(
          'ul',
          { className: 'checks' },
          r.checklist.map((c, i) => {
            const box = h('input', { type: 'checkbox', checked: checked.has(i), id: `chk-${i}` });
            box.addEventListener('change', () => (box.checked ? checked.add(i) : checked.delete(i)));
            return h(
              'li',
              {},
              box,
              h('label', { htmlFor: `chk-${i}` }, h('span', { className: 'chk-cat' }, CATEGORY_LABEL[c.category]), c.check, c.paths.length ? h('span', { className: 'chk-paths mono' }, c.paths.slice(0, 4).join('  ')) : null),
            );
          }),
        )
      : h('p', { className: 'muted' }, 'Nothing to check beyond a normal read.'),
  );
}

// ---------------------------------------------------------------------------- launch check

let shipReport: ShipReport | undefined;
let shipShareUrl: string | undefined;
let shipProject: Project | undefined;
/** Every finding as first found, so a "this is fine" can be undone. */
let shipOriginal: ShipFinding[] = [];

const FINE_REASON = 'Checked by hand and marked as fine.';
const fineStoreKey = (r: ShipReport) => `reviewmap.fine.${r.source}.${r.project}`;
function loadFine(r: ShipReport): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(fineStoreKey(r)) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
function saveFine(r: ShipReport, keys: string[]) {
  try {
    if (keys.length) localStorage.setItem(fineStoreKey(r), JSON.stringify(keys));
    else localStorage.removeItem(fineStoreKey(r));
  } catch {
    /* private mode: marks last until the page closes */
  }
}

const shipDeps: ShipDeps = {
  copy,
  onFolder: (list) => void checkProject(fromFileList(list, shipBusy)),
  onRepo: (url) => {
    const r = parseRepo(url);
    if (!r) return toast('Use a link like https://github.com/owner/repo', true);
    location.hash = `#/ship/gh/${r.owner}/${r.repo}`;
  },
  onExample: () => (location.hash = '#/ship/example'),
  onAppExample: () => (location.hash = '#/ship/example-app'),
};

function shipBusy(text: string) {
  renderShipHome(app, shipDeps, text);
}

async function checkProject(loading: Promise<Project>, shareUrl?: string) {
  document.body.classList.remove('home-mode');
  document.body.classList.add('ship-mode');
  shipBusy('Reading your project…');
  try {
    const project = await loading;
    shipBusy(`Checking ${project.files.length} files…`);
    await new Promise((r) => setTimeout(r, 30));
    shipReport = await checkRegistries(runShip(project), project, {
      progress: (done, total) => done % 5 === 0 && shipBusy(`Asking npm and PyPI about ${total} package names… ${done}/${total}`),
    });
    shipShareUrl = shareUrl;
    shipProject = project;
    shipOriginal = [...shipReport.findings];
    const marked = loadFine(shipReport);
    if (marked.length) markFine(shipReport, marked.map((key) => ({ key, reason: FINE_REASON })));
    toReport('#/ship/report');
    renderShip();
    scrollTo({ top: 0 });
  } catch (err) {
    toast(err instanceof Error ? err.message : 'Couldn’t read that project.', true);
    history.replaceState(null, '', '#/ship');
    renderShipHome(app, shipDeps);
  }
}

function renderShip() {
  if (!shipReport) return renderShipHome(app, shipDeps);
  const r = shipReport;
  const marked = loadFine(r).filter((k) => shipOriginal.some((f) => findingKey(f) === k));
  renderShipReport(app, r, {
    ...shipDeps,
    shareUrl: shipShareUrl,
    again: () => (location.hash = '#/ship'),
    markedHere: new Set(marked),
    project: shipProject,
    notify: (msg, bad) => toast(msg, bad),
    onProbe: async () => {
      const project = shipProject!;
      const http = project.source === 'sample' ? (await import('./samples/probedemo.js')).demoHttp : fetchHttp;
      await checkProbe(r, project, http);
      const found = r.findings.filter((f) => f.check === 'break-in');
      shipOriginal.push(...found.filter((f) => !shipOriginal.includes(f)));
      renderShip();
      toast(found.length ? `Break-in test: ${found.length} way${found.length === 1 ? '' : 's'} in. They’re in the list, sorted by how bad they are.` : 'Break-in test: a stranger couldn’t read anything. Nice.', found.length > 0);
    },
    download: (name, text) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/x-diff' }));
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      toast(`Saved ${name}. In your project folder, run: git apply ${name}`);
    },
    onFine: (f) => {
      const key = findingKey(f);
      saveFine(r, [...new Set([...marked, key])]);
      markFine(r, [{ key, reason: FINE_REASON }]);
      renderShip();
      toast('Marked as fine. It no longer counts against the score.');
    },
    onUnfine: (key) => {
      saveFine(r, marked.filter((k) => k !== key));
      unmarkFine(r, [key], shipOriginal);
      renderShip();
    },
  });
}

// ---------------------------------------------------------------------------- did the AI cheat?

let cheatReport: CheatReport | undefined;
let cheatLabel = '';
let cheatShareUrl: string | undefined;

const cheatDeps: CheatDeps = {
  copy,
  onDiff: (text, label) => void checkCheat(text, label),
  onPR: (url) => {
    const m = PR_URL.exec(url.trim());
    if (!m) return toast('Use a link like https://github.com/owner/repo/pull/123', true);
    location.hash = `#/cheat/pr/${m[1]}/${m[2]}/${m[3]}`;
  },
  onExample: () => (location.hash = '#/cheat/example'),
};

function checkCheat(diffText: string, label: string, shareUrl?: string, config: LoadedConfig = NO_CONFIG) {
  if (!/^(diff --git|---\s|\+\+\+\s|@@\s)/m.test(diffText)) {
    toast('That doesn’t look like a diff. Paste the output of git diff, or a .patch file.', true);
    return;
  }
  cheatReport = detectCheats(diffText, config);
  cheatLabel = label;
  cheatShareUrl = shareUrl;
  toReport('#/cheat/report');
  renderCheat();
  scrollTo({ top: 0 });
}

function renderCheat() {
  if (!cheatReport) return renderCheatHome(app, cheatDeps);
  renderCheatReport(app, cheatReport, cheatLabel, { ...cheatDeps, shareUrl: cheatShareUrl, again: () => (location.hash = embedded ? '#/report' : '#/cheat'), ...(embedded ? { againLabel: 'Back to the report' } : {}) });
}

async function cheatPR(owner: string, repo: string, num: string) {
  renderCheatHome(app, cheatDeps, 'Loading…');
  try {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/pulls/${num}`, { headers: { Accept: 'application/vnd.github.v3.diff' } });
    if (res.status === 404) throw new Error('Not found. Only public repositories work with links; for private ones, paste the diff.');
    if (res.status === 403 || res.status === 429) throw new Error('GitHub’s rate limit was hit (60 requests an hour without signing in). Paste the diff instead, or try later.');
    if (!res.ok) throw new Error(`GitHub answered ${res.status}.`);
    checkCheat(await res.text(), `${owner}/${repo}#${num}`, `${SITE}#/cheat/pr/${owner}/${repo}/${num}`);
  } catch (err) {
    toast(err instanceof Error ? err.message : 'Couldn’t load that pull request.', true);
    history.replaceState(null, '', '#/cheat');
    renderCheatHome(app, cheatDeps);
  }
}

// ---------------------------------------------------------------------------- why was my app rejected?

let rejectMessage = '';
let rejectStore: Store | undefined;
let rejectReport: RejectReport | undefined;

const rejectedDeps: RejectedDeps = {
  copy,
  onMessage: (text) => (rejectMessage = text),
  onStore: (s) => (rejectStore = s),
  onExplain: () => {
    if (!rejectMessage.trim()) return toast('Paste the rejection message first, or add your app’s code.', true);
    explain();
  },
  onFolder: (list) => void rejectedCode(fromFileList(list, rejectBusy)),
  onRepo: (url) => {
    if (!parseRepo(url)) return toast('That doesn’t look like a GitHub repo link. It should look like https://github.com/you/your-app', true);
    void rejectedCode(fromGitHub(url, rejectBusy));
  },
  onExample: () => (location.hash = '#/rejected/example'),
};

function explain(project?: Project) {
  rejectReport = explainRejection({ message: rejectMessage, project, store: rejectStore });
  toReport('#/rejected/report');
  renderRejected();
  scrollTo({ top: 0 });
}

function renderRejected(busy?: string) {
  // While the code loads, stay on the page it was added from.
  if (rejectReport && location.hash === '#/rejected/report') return renderRejectedReport(app, rejectReport, { ...rejectedDeps, again: () => (location.hash = '#/rejected') }, busy);
  renderRejectedHome(app, { message: rejectMessage, store: rejectStore }, rejectedDeps, busy);
}

function rejectBusy(text: string) {
  if (location.hash.startsWith('#/rejected')) renderRejected(text);
}

async function rejectedCode(loading: Promise<Project>) {
  rejectBusy('Reading your project…');
  try {
    const project = await loading;
    if (location.hash.startsWith('#/rejected')) explain(project);
  } catch (err) {
    toast(err instanceof Error ? err.message : 'Couldn’t read that project.', true);
    if (location.hash.startsWith('#/rejected')) renderRejected();
  }
}

// ---------------------------------------------------------------------------- routing & keys

function route() {
  const hash = location.hash;
  if (embedded) {
    document.body.classList.toggle('cheat-mode', hash === '#/cheat/report');
    if (hash === '#/cheat/report' && cheatReport) return renderCheat();
    return renderReport();
  }
  document.body.classList.remove('home-mode');
  document.body.classList.toggle('ship-mode', hash.startsWith('#/ship') || hash.startsWith('#/rejected') || hash.startsWith(SHARE_PREFIX));
  document.body.classList.toggle('cheat-mode', hash.startsWith('#/cheat'));
  if (hash.startsWith('#/cheat')) {
    const pr = /^#\/cheat\/pr\/([\w.-]+)\/([\w.-]+)\/(\d+)$/.exec(hash);
    if (pr) return void cheatPR(pr[1]!, pr[2]!, pr[3]!);
    if (hash === '#/cheat/example') return checkCheat(cheatSample, CHEAT_SAMPLE_TITLE, `${SITE}#/cheat/example`);
    if (hash === '#/cheat/report' && cheatReport) return renderCheat();
    return renderCheatHome(app, cheatDeps);
  }
  if (hash.startsWith('#/rejected')) {
    if (hash === '#/rejected/example') {
      renderRejectedReport(app, explainRejection({ message: rejectionSample, project: flutterApp() }), { ...rejectedDeps, again: () => (location.hash = '#/rejected') });
      return scrollTo({ top: 0 });
    }
    if (hash === '#/rejected/report' && rejectReport) return renderRejected();
    return renderRejectedHome(app, { message: rejectMessage, store: rejectStore }, rejectedDeps);
  }
  if (hash.startsWith(SHARE_PREFIX)) {
    void decodeShared(hash.slice(SHARE_PREFIX.length)).then((s) => {
      if (location.hash !== hash) return;
      if (!s) {
        toast('That share link is broken or cut off. Ask for it again, or check your own app.', true);
        return void (location.hash = '#/ship');
      }
      renderSharedShip(app, s, { checkMine: () => (location.hash = '#/ship') });
      scrollTo({ top: 0 });
    });
    return;
  }
  if (hash.startsWith('#/ship')) {
    const gh = /^#\/ship\/gh\/([\w.-]+)\/([\w.-]+)$/.exec(hash);
    if (gh) return void checkProject(fromGitHub(`https://github.com/${gh[1]}/${gh[2]}`, shipBusy), `${SITE}${hash}`);
    if (hash === '#/ship/example') return void checkProject(Promise.resolve(vibeApp()), `${SITE}#/ship/example`);
    if (hash === '#/ship/example-app') return void checkProject(Promise.resolve(flutterApp()), `${SITE}#/ship/example-app`);
    if (hash === '#/ship/report' && shipReport) return renderShip();
    return renderShipHome(app, shipDeps);
  }
  const sample = /^#\/sample\/(\w+)/.exec(hash);
  if (sample) {
    const s = SAMPLES.find((x) => x.id === sample[1]);
    if (s) {
      load(s.diff, `Sample: ${s.title}`);
      return;
    }
  }
  // #/pr/owner/repo/123: used by the GitHub Action comment and the browser extension.
  const pr = /^#\/pr\/([\w.-]+)\/([\w.-]+)\/(\d+)$/.exec(hash);
  if (pr) {
    renderHome();
    void loadPR(`https://github.com/${pr[1]}/${pr[2]}/pull/${pr[3]}`);
    return;
  }
  if (hash === '#/report' && report) renderReport();
  else renderHome();
}
addEventListener('hashchange', route);

addEventListener('keydown', (e) => {
  if (!report || location.hash !== '#/report') return;
  const t = e.target as HTMLElement;
  if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || e.ctrlKey || e.metaKey || e.altKey) return;
  const order = report.files.filter((f) => f.level !== 'skip').map((f) => f.file.path);
  const i = order.indexOf(selected ?? '');
  if (e.key === 'j' || e.key === 'k') {
    const next = order[Math.min(order.length - 1, Math.max(0, i + (e.key === 'j' ? 1 : -1)))];
    if (next) select(next);
  } else if (e.key === 'x' && selected) toggleReviewed(selected);
  else if (e.key === 'c') void copy(checklistMarkdown(report), 'Checklist');
});

// Drop a .diff anywhere. On the home page, anything else is a project for the launch check.
addEventListener('dragover', (e) => {
  if (embedded) return;
  e.preventDefault();
  document.body.classList.add('dragging');
});
addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) document.body.classList.remove('dragging');
});
addEventListener('drop', (e) => {
  if (embedded) return;
  e.preventDefault();
  document.body.classList.remove('dragging');
  const home = document.body.classList.contains('home-mode');
  const one = e.dataTransfer?.files.length === 1 ? e.dataTransfer.files[0] : undefined;
  if (location.hash.startsWith('#/ship') || location.hash.startsWith('#/rejected') || (home && !(one && /\.(diff|patch|txt)$/i.test(one.name)))) {
    // Entries must be taken synchronously, inside the drop event.
    const roots = [...(e.dataTransfer?.items ?? [])].map((i) => i.webkitGetAsEntry()).filter((x): x is FileSystemEntry => !!x);
    if (roots.length && location.hash.startsWith('#/rejected')) void rejectedCode(fromEntries(roots, rejectBusy));
    else if (roots.length) void checkProject(fromEntries(roots, shipBusy));
    return;
  }
  const f = e.dataTransfer?.files?.[0];
  if (f && location.hash.startsWith('#/cheat')) void f.text().then((t) => checkCheat(t, f.name));
  else if (f) void loadFile(f);
});

/** The HTML export: show its one report. */
function openEmbedded(e: EmbeddedReport) {
  document.body.classList.add('embedded');
  const ok = load(e.diff, e.label, { config: loadConfig(JSON.stringify(e.config)), watched: e.watched, since: e.since, task: e.task, branches: e.branches });
  if (!ok) app.replaceChildren(h('section', { className: 'report wrap' }, h('h1', { className: 'verdict' }, words('This pull request changes no files.'))));
}

if (embedded) openEmbedded(embedded);
else route();
