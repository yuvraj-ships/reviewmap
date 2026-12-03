import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { analyze } from '../core/analyze.js';
import type { Level } from '../core/types.js';
import { atLeast } from '../core/summary.js';
import { formatJson, formatMarkdown, formatSarif, formatText } from './format.js';
import { changes, fetchPullRequest, type Changes } from './git.js';
import { serve } from './mcp.js';
import { allFixesPrompt, runShip, type ShipSeverity } from '../core/ship/index.js';
import { collectProject, formatShipMarkdown, formatShipText, shipJson } from './ship.js';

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
  reviewmap ship [folder]      launch check: is this app safe to put online?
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

Launch check options (reviewmap ship)
  -f, --format <name>    text (default), markdown, json, or prompt (one prompt to fix
                         everything with an AI coding tool)
      --fail-on <level>  exit with code 1 if anything is at this level or above:
                         low, medium, high or critical
  -a, --all              show every problem, not just the first 15
`;

const LEVELS: Level[] = ['low', 'medium', 'high', 'critical'];
const FORMATS = ['text', 'markdown', 'json', 'sarif'] as const;

function readStdin(): string {
  return readFileSync(0, 'utf8');
}

async function main(argv: string[]): Promise<number> {
  if (argv[0] === 'mcp') {
    serve(VERSION);
    return -1; // keep running
  }
  if (argv[0] === 'ship') return ship(argv.slice(1));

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

  const r = analyze(input.diff);
  const color = values['no-color'] ? false : values.color ? true : process.stdout.isTTY === true && !process.env.NO_COLOR;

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
      process.stdout.write(formatText(r, { color, all: values.all, label: input.label }));
  }

  if (failOn && r.files.length && atLeast(r, failOn)) {
    if (format === 'text') process.stderr.write(`\nreviewmap: this change is at "${r.level}", which meets --fail-on ${failOn}.\n`);
    return 1;
  }
  return 0;
}

class UsageError extends Error {}

const SHIP_LEVELS: ShipSeverity[] = ['low', 'medium', 'high', 'critical'];

function ship(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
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
  if (!['text', 'markdown', 'json', 'prompt'].includes(format)) throw new UsageError(`Unknown format "${format}". Use text, markdown, json or prompt.`);
  const failOn = values['fail-on'] as ShipSeverity | undefined;
  if (failOn && !SHIP_LEVELS.includes(failOn)) throw new UsageError(`Unknown level "${failOn}". Use ${SHIP_LEVELS.join(', ')}.`);
  if (positionals.length > 1) throw new UsageError('Give one folder at most.');

  const r = runShip(collectProject(positionals[0] ?? '.'));
  const color = values['no-color'] ? false : values.color ? true : process.stdout.isTTY === true && !process.env.NO_COLOR;
  if (format === 'json') process.stdout.write(shipJson(r));
  else if (format === 'markdown') process.stdout.write(formatShipMarkdown(r));
  else if (format === 'prompt') process.stdout.write(allFixesPrompt(r) + '\n');
  else process.stdout.write(formatShipText(r, { color, all: values.all }));

  if (failOn && r.findings.some((f) => SHIP_LEVELS.indexOf(f.severity) >= SHIP_LEVELS.indexOf(failOn))) return 1;
  return 0;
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
