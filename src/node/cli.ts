import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { analyze } from '../core/analyze.js';
import { CONFIG_FILE, loadConfig, NO_CONFIG, type LoadedConfig } from '../core/config.js';
import { sinceReview } from '../core/interdiff.js';
import type { Level } from '../core/types.js';
import { atLeast } from '../core/summary.js';
import { formatJson, formatMarkdown, formatSarif, formatText } from './format.js';
import { changes, fetchPullRequest, lastReviewed, markReviewed, patchAt, repoRoot, type Changes } from './git.js';
import { serve } from './mcp.js';
import { allFixesPrompt, badgeJson, badgeMarkdown, checkProbe, checkRegistries, checkSite, fetchHttp, fixFindings, runShip, unifiedDiff, type Fetched, type ShipSeverity } from '../core/ship/index.js';
import { estimateBill } from '../core/ship/bill.js';
import { checkResilience } from '../core/ship/resilience.js';
import { breakPrompt, formatBreakMarkdown, formatBreakText } from './resilience.js';
import { formatBillMarkdown, formatBillText } from './bill.js';
import { addAllowRule, allowRuleFor, applyFixes, collectProject, formatShipMarkdown, formatShipText, shipJson } from './ship.js';
import { formatShipSarif } from './ship-sarif.js';
import { checkReadiness, readyPrompt } from '../core/ship/ready.js';
import { formatReadyMarkdown, formatReadyText } from './ready.js';
import { explainRejection, rejectionPrompt, type Store } from '../core/ship/rejected.js';
import { formatRejectedMarkdown, formatRejectedText } from './rejected.js';
import { formatPrecommit, installPrecommit, precommitFindings, stagedProject, uninstallPrecommit } from './precommit.js';
import { cheatPrompt, detectCheats, type CheatSeverity } from '../core/cheat.js';
import { checkCommand } from '../core/seatbelt.js';
import { checkInstall, formatCheatMarkdown, formatCheatText, installHooks, runHook, settingsPath } from './seatbelt.js';
import { describeChanges, suggestTitle } from '../core/describe.js';
import { planSplit, splitCommands } from '../core/split.js';
import { checkScope, scopePrompt } from '../core/scope.js';
import { formatScopeMarkdown, formatScopeText, formatSplitMarkdown, formatSplitText } from './extras.js';
import { currentBranch, defaultBase, fetchPullInfo } from './git.js';

declare const __VERSION__: string;
const VERSION = typeof __VERSION__ === 'string' ? __VERSION__ : '0.0.0-dev';

const HELP = `reviewmap ${VERSION}
See which changes need a careful look before you read the diff.

Usage
  reviewmap                    this branch vs the default branch (commits + uncommitted edits)
  reviewmap --staged           only what's staged for the next commit
  reviewmap --base v1.2.0      compare with any branch, tag or commit
  reviewmap changes.diff       read a diff or .patch file
  git show | reviewmap -       read a diff from stdin
  reviewmap --pr <url>         a GitHub pull request (set GITHUB_TOKEN for private repos)
  reviewmap --mark             review as usual, then remember this commit as reviewed
  reviewmap --since last       only what changed since you ran --mark (rebases are fine)
  reviewmap --since <commit>   only what changed since that commit's version of the branch
  reviewmap ship [folder]      launch check: is this app safe to put online?
  reviewmap bill [folder]      a rough monthly bill for the AI calls in your app
  reviewmap break [folder]     will it break? double taps, repeated webhooks, slow networks
  reviewmap ready [folder]     is it ready to launch? title, preview image, privacy page, 404…
  reviewmap rejected [folder]  why the App Store or Google Play said no, and what to fix
  reviewmap precommit --install  stop commits that contain secret keys or .env files
  reviewmap cheat              did the AI cheat? (skipped tests, weakened checks, loosened CI)
  reviewmap seatbelt --install stop Claude Code from running dangerous commands or cheating
  reviewmap describe           write a pull request description from the changes
  reviewmap split              is it too big to review? how to split it into smaller PRs
  reviewmap scope --task "..." files that don't look related to the task
  reviewmap mcp                start the MCP server for coding agents

Options
  -f, --format <name>    text (default), markdown, json or sarif
      --fail-on <level>  exit with code 1 if the change is at this level or above:
                         low, medium, high or critical
  -a, --all              show every flag, not just the first four per file
      --no-color         plain output
  -h, --help
  -v, --version

Pre-push hook:  npx reviewmap --fail-on critical
Settings:       .reviewmap.json in the repo root (ignore paths, turn rules off, watch paths, your own rules)

Launch check options (reviewmap ship)
  -f, --format <name>    text (default), markdown, json, sarif (GitHub's Security
                         tab), prompt (one prompt to fix
                         everything with an AI coding tool), patch (the ready-made
                         fixes, for git apply), badge (Markdown for your README)
                         or badge-json (shields.io endpoint JSON for a live badge)
      --fix              apply the ready-made fixes to your files. Review them with
                         git diff before you commit
      --fail-on <level>  exit with code 1 if anything is at this level or above:
                         low, medium, high or critical
  -a, --all              show every problem, not just the first 15
      --offline          don't look package names up on npm and PyPI
      --fine <n>         mark problem number n as fine (add --reason "why"). It's saved
                         in .reviewmap.json, so it stays fine for everyone
      --url <site>       also check your deployed site: can anyone download its .env or
                         .git folder, and is a secret key in its JavaScript? Only use
                         this on sites you own
      --probe            break-in test: ask your own Supabase or Firebase, not logged
                         in, what a stranger could read with the public key in your
                         code. It only counts rows, never downloads or changes data.
                         Only use this on projects you own

AI bill (reviewmap bill)
      --users <n>        active users a day (default 100)
      --calls <n>        times each user uses each AI feature a day (default 3)
  -f, --format <name>    text (default), markdown or json

Ready to launch? (reviewmap ready)
  -f, --format <name>    text (default), markdown (a checklist), json, or prompt (one
                         prompt that adds everything missing)
      --fail-under <n>   exit with code 1 if less than n% is done

Why was my app rejected? (reviewmap rejected)
  -m, --message <file>   the rejection message, saved in a file (- for stdin). Without it
                         you get everything in the code that could cause a rejection
      --store <name>     apple or google, if it can't tell from the message
  -f, --format <name>    text (default), markdown, json, reply (a draft answer to the
                         reviewer) or prompt (one prompt to fix everything)

Pre-commit hook (reviewmap precommit)
      --install          add it to this repo's pre-commit hook (keeps any hook you have)
      --uninstall        take it out again
  Without options it checks the staged files and exits with 1 if a commit would add a
  secret key, a filled-in .env file, a private key or a database file. Offline and fast.

Will it break? (reviewmap break)
  -f, --format <name>    text (default), markdown (with a checklist), json, or prompt
      --fail-on <level>  exit with code 1 at this level or above: low, medium or high

Did the AI cheat? (reviewmap cheat)
  Takes the same inputs as reviewmap: --base, --staged, a .diff file, - for stdin, --pr <url>
  -f, --format <name>    text (default), markdown, json, or prompt (a message to send
                         back to the agent)
      --fail-on <level>  exit with code 1 at this level or above: low, medium or high

Describe, split and scope take the same inputs as reviewmap: --base, --staged, a .diff
file, - for stdin, --pr <url>
  describe --title       print only a suggested title
  split --commands       print git commands that build the parts as stacked branches
  scope --task "<text>"  what the change was meant to do (an issue, a prompt you gave an agent)
  scope --task-file <f>  read the task from a file (- for stdin)
                         With --pr, the pull request's title and description are used.
  scope --fail           exit with code 1 if any file looks unrelated
  -f, --format <name>    text (default), markdown, json; scope also takes prompt

Seatbelt (reviewmap seatbelt)
      --install          add the hooks to .claude/settings.json in this project
      --uninstall        remove them
      --user             use ~/.claude/settings.json instead (every project)
      --try "<command>"  see whether a shell command would be blocked
  With hook JSON on stdin it runs as a Claude Code hook.
`;

const LEVELS: Level[] = ['low', 'medium', 'high', 'critical'];
const FORMATS = ['text', 'markdown', 'json', 'sarif'] as const;

function readStdin(): string {
  return readFileSync(0, 'utf8');
}

/** .reviewmap.json from the repository root, if there is one. Problems are printed, not fatal. */
function readConfig(cwd: string): LoadedConfig {
  const file = join(repoRoot(cwd), CONFIG_FILE);
  if (!existsSync(file)) return NO_CONFIG;
  const c = loadConfig(readFileSync(file, 'utf8'));
  for (const e of c.errors) process.stderr.write(`reviewmap: ${e}\n`);
  return c;
}

async function main(argv: string[]): Promise<number> {
  if (argv[0] === 'mcp') {
    serve(VERSION);
    return -1; // keep running
  }
  if (argv[0] === 'ship') return ship(argv.slice(1));
  if (argv[0] === 'bill') return bill(argv.slice(1));
  if (argv[0] === 'break') return breaks(argv.slice(1));
  if (argv[0] === 'precommit') return precommit(argv.slice(1));
  if (argv[0] === 'ready') return ready(argv.slice(1));
  if (argv[0] === 'rejected') return rejected(argv.slice(1));
  if (argv[0] === 'cheat') return cheat(argv.slice(1));
  if (argv[0] === 'seatbelt') return seatbelt(argv.slice(1));
  if (argv[0] === 'describe' || argv[0] === 'split' || argv[0] === 'scope') return extra(argv[0], argv.slice(1));

  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      format: { type: 'string', short: 'f', default: 'text' },
      'fail-on': { type: 'string' },
      base: { type: 'string', short: 'b' },
      staged: { type: 'boolean', short: 's' },
      pr: { type: 'string' },
      since: { type: 'string' },
      mark: { type: 'boolean' },
      all: { type: 'boolean', short: 'a' },
      color: { type: 'boolean' },
      'no-color': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });

  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (values.version) {
    process.stdout.write(VERSION + '\n');
    return 0;
  }
  const format = values.format as (typeof FORMATS)[number];
  if (!FORMATS.includes(format)) throw new UsageError(`Unknown format "${values.format}". Use ${FORMATS.join(', ')}.`);
  const failOn = values['fail-on'] as Level | undefined;
  if (failOn && !LEVELS.includes(failOn)) throw new UsageError(`Unknown level "${failOn}". Use ${LEVELS.join(', ')}.`);
  if (positionals.length > 1) throw new UsageError('Give one file at most.');

  let input: Changes;
  const file = positionals[0];
  if (values.pr) input = await fetchPullRequest(values.pr);
  else if (file === '-') input = { diff: readStdin(), label: 'stdin' };
  else if (file) input = { diff: readFileSync(file, 'utf8'), label: file };
  else input = changes({ cwd: process.cwd(), base: values.base, staged: values.staged });

  const config = readConfig(process.cwd());
  let diff = input.diff;
  let label = input.label;
  if (values.since) {
    if (values.pr || file) throw new UsageError('--since works on the local repository, not with --pr or a diff file.');
    const ref = values.since === 'last' ? lastReviewed(process.cwd()) : values.since;
    if (!ref) throw new UsageError('No review marked on this branch yet. Run reviewmap --mark after you review, then --since last next time.');
    const s = sinceReview(patchAt(process.cwd(), ref, values.base), input.diff);
    diff = s.diff;
    label = `since your review at ${ref.slice(0, 7)} · ${s.files.length} file${s.files.length === 1 ? '' : 's'} changed, ${s.unchanged.length} unchanged${s.dropped.length ? `, ${s.dropped.length} dropped` : ''}`;
  }
  const r = analyze(diff, config);
  const color = values['no-color'] ? false : values.color ? true : process.stdout.isTTY === true && !process.env.NO_COLOR;
  if (values.since && !r.files.length && format === 'text') {
    process.stdout.write(`Nothing new ${label.replace(/ · .*/, '')}. Everything is as you reviewed it.\n`);
    return 0;
  }

  switch (format) {
    case 'markdown':
      process.stdout.write(formatMarkdown(r));
      break;
    case 'json':
      process.stdout.write(formatJson(r));
      break;
    case 'sarif':
      process.stdout.write(formatSarif(r, VERSION));
      break;
    default:
      process.stdout.write(formatText(r, { color, all: values.all, label }));
  }
  if (values.mark) {
    const sha = markReviewed(process.cwd());
    if (format === 'text') process.stdout.write(`\nMarked ${sha.slice(0, 7)} as reviewed. Next time, run reviewmap --since last to see only what changed.\n`);
  }

  if (failOn && r.files.length && atLeast(r, failOn)) {
    if (format === 'text') process.stderr.write(`\nreviewmap: this change is at "${r.level}", which meets --fail-on ${failOn}.\n`);
    return 1;
  }
  return 0;
}

class UsageError extends Error {}

const SHIP_LEVELS: ShipSeverity[] = ['low', 'medium', 'high', 'critical'];
const MAX_PAGE = 8 * 1024 * 1024;

/** One GET, like a browser would make. Gives up after 10 seconds and reads at most 8 MB. */
async function fetchPage(url: string): Promise<Fetched | undefined> {
  const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(10_000), headers: { 'user-agent': 'reviewmap-launch-check (+https://github.com/yuvraj-ships/reviewmap)' } });
  const type = res.headers.get('content-type') ?? '';
  if (Number(res.headers.get('content-length') ?? 0) > MAX_PAGE) return { status: res.status, url: res.url, type, text: '' };
  return { status: res.status, url: res.url, type, text: (await res.text()).slice(0, MAX_PAGE) };
}

async function ship(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      offline: { type: 'boolean' },
      url: { type: 'string' },
      probe: { type: 'boolean' },
      fine: { type: 'string' },
      reason: { type: 'string' },
      fix: { type: 'boolean' },
      format: { type: 'string', short: 'f', default: 'text' },
      'fail-on': { type: 'string' },
      all: { type: 'boolean', short: 'a' },
      color: { type: 'boolean' },
      'no-color': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }
  const format = values.format!;
  if (!['text', 'markdown', 'json', 'sarif', 'prompt', 'patch', 'badge', 'badge-json'].includes(format)) throw new UsageError(`Unknown format "${format}". Use text, markdown, json, sarif, prompt, patch, badge or badge-json.`);
  const failOn = values['fail-on'] as ShipSeverity | undefined;
  if (failOn && !SHIP_LEVELS.includes(failOn)) throw new UsageError(`Unknown level "${failOn}". Use ${SHIP_LEVELS.join(', ')}.`);
  if (positionals.length > 1) throw new UsageError('Give one folder at most.');

  const project = collectProject(positionals[0] ?? '.');
  let r = runShip(project);
  if (!values.offline) {
    if (process.stderr.isTTY) process.stderr.write('Checking package names with npm and PyPI… (--offline to skip)\r');
    r = await checkRegistries(r, project);
    if (process.stderr.isTTY) process.stderr.write(' '.repeat(70) + '\r');
  }
  if (values.url) {
    if (process.stderr.isTTY) process.stderr.write(`Checking ${values.url}…\r`);
    try {
      r = await checkSite(r, values.url, fetchPage);
    } catch (e) {
      throw new UsageError((e as Error).message);
    }
    if (process.stderr.isTTY) process.stderr.write(' '.repeat(70) + '\r');
  }
  if (values.probe) {
    if (process.stderr.isTTY) process.stderr.write('Break-in test: asking your database what a stranger could read (counts only)…\r');
    r = await checkProbe(r, project, fetchHttp);
    if (process.stderr.isTTY) process.stderr.write(' '.repeat(80) + '\r');
  }
  if (values.fine !== undefined) {
    const n = Number(values.fine);
    const f = Number.isInteger(n) && n >= 1 ? r.findings[n - 1] : undefined;
    if (!f) throw new UsageError(r.findings.length ? `There's no problem number "${values.fine}". Use a number from 1 to ${r.findings.length}.` : 'There are no problems to mark as fine.');
    const reason = values.reason?.trim();
    if (!reason) throw new UsageError('Say why it’s fine with --reason "…", so the next person knows.');
    const file = addAllowRule(positionals[0] ?? '.', allowRuleFor(f, reason));
    process.stdout.write(`Marked as fine: ${f.title.replace(/\`/g, '')}${f.path ? ` (${f.path})` : ''}\nSaved in ${file}. Commit it so it stays fine for everyone.\n`);
    return 0;
  }
  const fixes = fixFindings(project, r.findings);
  if (values.fix) {
    if (!fixes.changes.length) {
      process.stdout.write(r.findings.length ? 'None of these problems has a ready-made fix. Use npx reviewmap ship --format prompt to fix them with AI.\n' : 'Nothing to fix.\n');
      return 0;
    }
    const { written, skipped } = applyFixes(positionals[0] ?? '.', fixes.changes);
    const lines = [`Fixed ${fixes.fixed.length} problem${fixes.fixed.length === 1 ? '' : 's'}:`, ...fixes.fixed.map((f) => `  ✓ ${f.title.replace(/\`/g, '')}`), '', 'Changed:', ...written.map((w) => `  ${w}`)];
    if (skipped.length) lines.push('', 'Not changed, because the file changed since the check read it (run the check again):', ...skipped.map((w) => `  ${w}`));
    if (fixes.after.length) lines.push('', 'Next:', ...fixes.after.map((a, i) => `  ${i + 1}. ${a}`));
    lines.push('', 'Read the changes with git diff before you commit them.');
    process.stdout.write(lines.join('\n') + '\n');
    return skipped.length ? 1 : 0;
  }
  const color = values['no-color'] ? false : values.color ? true : process.stdout.isTTY === true && !process.env.NO_COLOR;
  if (format === 'patch') process.stdout.write(unifiedDiff(fixes.changes));
  else if (format === 'json') process.stdout.write(shipJson(r));
  else if (format === 'sarif') process.stdout.write(formatShipSarif(r, VERSION));
  else if (format === 'markdown') process.stdout.write(formatShipMarkdown(r));
  else if (format === 'prompt') process.stdout.write(allFixesPrompt(r) + '\n');
  else if (format === 'badge') process.stdout.write(badgeMarkdown(r) + '\n');
  else if (format === 'badge-json') process.stdout.write(badgeJson(r));
  else process.stdout.write(formatShipText(r, { color, all: values.all, fixable: new Set(fixes.fixed) }));

  if (failOn && r.findings.some((f) => SHIP_LEVELS.indexOf(f.severity) >= SHIP_LEVELS.indexOf(failOn))) return 1;
  return 0;
}

function ready(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      format: { type: 'string', short: 'f', default: 'text' },
      'fail-under': { type: 'string' },
      color: { type: 'boolean' },
      'no-color': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }
  const format = values.format!;
  if (!['text', 'markdown', 'json', 'prompt'].includes(format)) throw new UsageError(`Unknown format "${format}". Use text, markdown, json or prompt.`);
  if (positionals.length > 1) throw new UsageError('Give one folder at most.');
  const r = checkReadiness(collectProject(positionals[0] ?? '.'));
  const color = values['no-color'] ? false : values.color ? true : process.stdout.isTTY === true && !process.env.NO_COLOR;
  if (format === 'json') process.stdout.write(JSON.stringify(r, null, 2) + '\n');
  else if (format === 'markdown') process.stdout.write(formatReadyMarkdown(r));
  else if (format === 'prompt') process.stdout.write(readyPrompt(r) + '\n');
  else process.stdout.write(formatReadyText(r, { color }));
  const under = values['fail-under'] === undefined ? undefined : Number(values['fail-under']);
  if (under !== undefined && !(under >= 0 && under <= 100)) throw new UsageError('--fail-under takes a number from 0 to 100.');
  return under !== undefined && r.percent < under ? 1 : 0;
}

function rejected(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      message: { type: 'string', short: 'm' },
      store: { type: 'string' },
      format: { type: 'string', short: 'f', default: 'text' },
      color: { type: 'boolean' },
      'no-color': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }
  const format = values.format!;
  if (!['text', 'markdown', 'json', 'reply', 'prompt'].includes(format)) throw new UsageError(`Unknown format "${format}". Use text, markdown, json, reply or prompt.`);
  if (values.store && !['apple', 'google'].includes(values.store)) throw new UsageError(`Unknown store "${values.store}". Use apple or google.`);
  if (positionals.length > 1) throw new UsageError('Give one folder at most. The message goes in a file: --message message.txt');
  const file = values.message;
  if (file !== undefined && file !== '-' && !existsSync(file)) throw new UsageError(`There's no file called "${file}". Save the rejection message in a text file and give its name.`);
  const message = file === undefined ? undefined : file === '-' ? readStdin() : readFileSync(file, 'utf8');
  if (message !== undefined && !message.trim()) throw new UsageError('The rejection message is empty.');
  const r = explainRejection({ message, project: collectProject(positionals[0] ?? '.'), store: values.store as Store | undefined });
  const color = values['no-color'] ? false : values.color ? true : process.stdout.isTTY === true && !process.env.NO_COLOR;
  if (format === 'json') process.stdout.write(JSON.stringify(r, null, 2) + '\n');
  else if (format === 'markdown') process.stdout.write(formatRejectedMarkdown(r));
  else if (format === 'reply') {
    if (!r.reply) throw new UsageError(message ? 'No reason was recognised in the message, so there is nothing to answer yet.' : 'Give the rejection message with --message to get a draft answer.');
    process.stdout.write(r.reply + '\n');
  } else if (format === 'prompt') process.stdout.write((rejectionPrompt(r) || 'Nothing to fix was found in the code.') + '\n');
  else process.stdout.write(formatRejectedText(r, { color }));
  return 0;
}

function precommit(argv: string[]): number {
  const { values } = parseArgs({
    args: argv,
    options: {
      install: { type: 'boolean' },
      uninstall: { type: 'boolean' },
      color: { type: 'boolean' },
      'no-color': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (values.install) {
    const res = installPrecommit(process.cwd());
    const msg = {
      installed: `Installed. Every commit in this repo is now checked for secret keys, .env files and private keys.\nHook: ${res.file}`,
      added: `Added to your existing pre-commit hook: ${res.file}`,
      already: `Already installed: ${res.file}`,
    }[res.status];
    process.stdout.write(msg + '\n');
    return 0;
  }
  if (values.uninstall) {
    const file = uninstallPrecommit(process.cwd());
    process.stdout.write(file ? `Removed from ${file}\n` : 'The hook isn’t installed.\n');
    return 0;
  }
  const color = values['no-color'] ? false : values.color ? true : process.stderr.isTTY === true && !process.env.NO_COLOR;
  const found = precommitFindings(stagedProject(process.cwd()), readConfig(process.cwd()));
  if (!found.length) return 0;
  process.stderr.write(formatPrecommit(found, { color }));
  return 1;
}

function breaks(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      format: { type: 'string', short: 'f', default: 'text' },
      'fail-on': { type: 'string' },
      color: { type: 'boolean' },
      'no-color': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }
  const format = values.format!;
  if (!['text', 'markdown', 'json', 'prompt'].includes(format)) throw new UsageError(`Unknown format "${format}". Use text, markdown, json or prompt.`);
  const failOn = values['fail-on'] as ShipSeverity | undefined;
  if (failOn && !SHIP_LEVELS.includes(failOn)) throw new UsageError(`Unknown level "${failOn}". Use low, medium or high.`);
  if (positionals.length > 1) throw new UsageError('Give one folder at most.');
  const r = checkResilience(collectProject(positionals[0] ?? '.'));
  const color = values['no-color'] ? false : values.color ? true : process.stdout.isTTY === true && !process.env.NO_COLOR;
  if (format === 'json') process.stdout.write(JSON.stringify(r, null, 2) + '\n');
  else if (format === 'markdown') process.stdout.write(formatBreakMarkdown(r));
  else if (format === 'prompt') process.stdout.write(breakPrompt(r) + '\n');
  else process.stdout.write(formatBreakText(r, { color }));
  if (failOn && r.findings.some((f) => SHIP_LEVELS.indexOf(f.severity) >= SHIP_LEVELS.indexOf(failOn))) return 1;
  return 0;
}

function bill(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      users: { type: 'string', default: '100' },
      calls: { type: 'string', default: '3' },
      format: { type: 'string', short: 'f', default: 'text' },
      color: { type: 'boolean' },
      'no-color': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }
  const num = (v: string | undefined, name: string) => {
    const x = Number(v?.replace(/[_,]/g, ''));
    if (!Number.isFinite(x) || x < 0) throw new UsageError(`--${name} needs a number, like --${name} 500.`);
    return x;
  };
  const format = values.format!;
  if (!['text', 'markdown', 'json'].includes(format)) throw new UsageError(`Unknown format "${format}". Use text, markdown or json.`);
  if (positionals.length > 1) throw new UsageError('Give one folder at most.');
  const b = estimateBill(collectProject(positionals[0] ?? '.'), { usersPerDay: num(values.users, 'users'), callsPerUser: num(values.calls, 'calls') });
  const color = values['no-color'] ? false : values.color ? true : process.stdout.isTTY === true && !process.env.NO_COLOR;
  if (format === 'json') process.stdout.write(JSON.stringify(b, null, 2) + '\n');
  else if (format === 'markdown') process.stdout.write(formatBillMarkdown(b));
  else process.stdout.write(formatBillText(b, { color }));
  return 0;
}

const CHEAT_LEVELS: CheatSeverity[] = ['low', 'medium', 'high'];

async function cheat(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      format: { type: 'string', short: 'f', default: 'text' },
      'fail-on': { type: 'string' },
      base: { type: 'string', short: 'b' },
      staged: { type: 'boolean', short: 's' },
      pr: { type: 'string' },
      all: { type: 'boolean', short: 'a' },
      color: { type: 'boolean' },
      'no-color': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }
  const format = values.format!;
  if (!['text', 'markdown', 'json', 'prompt'].includes(format)) throw new UsageError(`Unknown format "${format}". Use text, markdown, json or prompt.`);
  const failOn = values['fail-on'] as CheatSeverity | undefined;
  if (failOn && !CHEAT_LEVELS.includes(failOn)) throw new UsageError(`Unknown level "${failOn}". Use low, medium or high.`);
  const file = positionals[0];
  let input: Changes;
  if (values.pr) input = await fetchPullRequest(values.pr);
  else if (file === '-') input = { diff: readStdin(), label: 'stdin' };
  else if (file) input = { diff: readFileSync(file, 'utf8'), label: file };
  else input = changes({ cwd: process.cwd(), base: values.base, staged: values.staged });

  const r = detectCheats(input.diff, readConfig(process.cwd()));
  const color = values['no-color'] ? false : values.color ? true : process.stdout.isTTY === true && !process.env.NO_COLOR;
  if (format === 'json') process.stdout.write(JSON.stringify(r, null, 2) + '\n');
  else if (format === 'markdown') process.stdout.write(formatCheatMarkdown(r));
  else if (format === 'prompt') process.stdout.write(cheatPrompt(r) + '\n');
  else process.stdout.write(formatCheatText(r, { color, label: input.label, all: values.all }));
  if (failOn && r.findings.some((f) => CHEAT_LEVELS.indexOf(f.severity) >= CHEAT_LEVELS.indexOf(failOn))) return 1;
  return 0;
}

async function extra(cmd: 'describe' | 'split' | 'scope', argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      format: { type: 'string', short: 'f', default: cmd === 'describe' ? 'markdown' : 'text' },
      base: { type: 'string', short: 'b' },
      staged: { type: 'boolean', short: 's' },
      pr: { type: 'string' },
      title: { type: 'boolean' },
      commands: { type: 'boolean' },
      task: { type: 'string', short: 't' },
      'task-file': { type: 'string' },
      fail: { type: 'boolean' },
      color: { type: 'boolean' },
      'no-color': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }
  const format = values.format!;
  const formats = cmd === 'scope' ? ['text', 'markdown', 'json', 'prompt'] : cmd === 'describe' ? ['markdown', 'json'] : ['text', 'markdown', 'json'];
  if (!formats.includes(format)) throw new UsageError(`Unknown format "${format}". Use ${formats.join(', ')}.`);
  const file = positionals[0];
  if (positionals.length > 1) throw new UsageError(cmd === 'scope' ? 'Give the task with --task "..." (in quotes).' : 'Give one file at most.');

  // Read the task before the diff, so a missing task fails fast.
  let task = values.task ?? (values['task-file'] ? (values['task-file'] === '-' ? readStdin() : readFileSync(values['task-file'], 'utf8')) : undefined);
  if (cmd === 'scope' && !task && values.pr) {
    const info = await fetchPullInfo(values.pr);
    task = `${info.title}\n${info.body}`;
  }
  if (cmd === 'scope' && !task?.trim()) throw new UsageError('Say what the change was meant to do: reviewmap scope --task "add a refund button to orders".');

  let input: Changes;
  if (values.pr) input = await fetchPullRequest(values.pr);
  else if (file === '-') input = { diff: readStdin(), label: 'stdin' };
  else if (file) input = { diff: readFileSync(file, 'utf8'), label: file };
  else input = changes({ cwd: process.cwd(), base: values.base, staged: values.staged });
  const r = analyze(input.diff, readConfig(process.cwd()));
  if (!r.files.length) {
    process.stdout.write(`No changes found (${input.label}).\n`);
    return 0;
  }
  const color = values['no-color'] ? false : values.color ? true : process.stdout.isTTY === true && !process.env.NO_COLOR;

  if (cmd === 'describe') {
    const title = suggestTitle(r);
    if (values.title) process.stdout.write(title + '\n');
    else if (format === 'json') process.stdout.write(JSON.stringify({ title, body: describeChanges(r) }, null, 2) + '\n');
    else process.stdout.write(describeChanges(r));
    return 0;
  }

  if (cmd === 'split') {
    const plan = planSplit(r);
    if (values.commands) {
      const local = !values.pr && !file;
      const base = local ? (values.base ?? defaultBase(process.cwd()) ?? 'main') : 'BASE';
      const head = local ? (currentBranch(process.cwd()) ?? 'HEAD') : 'YOUR_BRANCH';
      if (local && !values.staged) {
        const dirty = changes({ cwd: process.cwd(), base: 'HEAD' }).diff.trim();
        if (dirty) process.stderr.write('reviewmap: you have uncommitted changes. The commands copy files from the last commit, so commit first.\n');
      }
      process.stdout.write(splitCommands(plan, base, head) + '\n');
    } else if (format === 'json') process.stdout.write(JSON.stringify(plan, null, 2) + '\n');
    else if (format === 'markdown') process.stdout.write(formatSplitMarkdown(plan));
    else process.stdout.write(formatSplitText(plan, { color, label: input.label }));
    return 0;
  }

  const s = checkScope(r, task!);
  if (format === 'json') process.stdout.write(JSON.stringify(s, null, 2) + '\n');
  else if (format === 'markdown') process.stdout.write(formatScopeMarkdown(s));
  else if (format === 'prompt') process.stdout.write((scopePrompt(s) || 'Every changed file looks related to the task.') + '\n');
  else process.stdout.write(formatScopeText(s, { color, label: input.label }));
  return values.fail && s.unrelated.length ? 1 : 0;
}

async function seatbelt(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      install: { type: 'boolean' },
      uninstall: { type: 'boolean' },
      user: { type: 'boolean' },
      try: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.try !== undefined) {
    const stop = checkCommand(values.try) ?? (await checkInstall(values.try));
    process.stdout.write(stop ? `Blocked (${stop.rule}).
${stop.reason}
` : 'Allowed.\n');
    return stop ? 1 : 0;
  }
  if (values.install || values.uninstall) {
    const file = settingsPath(process.cwd(), values.user === true);
    const result = installHooks(file, values.uninstall === true);
    const msg = {
      installed: `Seatbelt on. Hooks added to ${file}.
Claude Code will now refuse dangerous commands (rm -rf, force push, DROP TABLE, publishing, reading .env...) and will be sent back if it skips tests or weakens checks to finish.
Restart Claude Code (or run /hooks) to load them. Turn off with: npx reviewmap seatbelt --uninstall${values.user ? ' --user' : ''}
`,
      already: `The seatbelt is already in ${file}.
`,
      removed: `Seatbelt removed from ${file}.
`,
      absent: `No seatbelt hooks found in ${file}.
`,
    }[result];
    process.stdout.write(msg);
    return 0;
  }
  if (values.help || process.stdin.isTTY) {
    process.stdout.write(HELP);
    return 0;
  }
  const res = await runHook(readStdin());
  if (res.stderr) process.stderr.write(res.stderr + '\n');
  if (res.stdout) process.stdout.write(res.stdout);
  return res.code;
}

main(process.argv.slice(2)).then(
  (code) => {
    if (code >= 0) process.exitCode = code;
  },
  (err: unknown) => {
    const usage = err instanceof UsageError || (err instanceof Error && 'code' in err && String(err.code).startsWith('ERR_PARSE_ARGS'));
    process.stderr.write(`reviewmap: ${err instanceof Error ? err.message : String(err)}\n${usage ? 'Run reviewmap --help to see the options.\n' : ''}`);
    process.exitCode = 2;
  },
);
