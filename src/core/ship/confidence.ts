/**
 * How sure each finding is. Rules read code, they can't run it, so some findings are certain
 * (a key in a known format, a table with Row Level Security off) and some depend on code we
 * can't see (a check done in middleware, a price looked up in another file). Saying which is
 * which is what lets people trust the rest.
 */
import type { Confidence, ShipFinding } from './types.js';

export const CONFIDENCE_LABEL: Record<Confidence, string> = { sure: 'Certain', likely: 'Likely', maybe: 'Worth a look' };

export const CONFIDENCE_TEXT: Record<Confidence, string> = {
  sure: 'The code plainly does this.',
  likely: 'Very probably a problem. Read the line to be sure.',
  maybe: 'Depends on code or settings we can’t see. Check it, and mark it as fine if it is.',
};

/** Checks whose findings are certain unless a title rule below says otherwise. */
const BY_CHECK: Record<string, Confidence> = {
  secrets: 'sure',
  'public-env': 'likely',
  'env-files': 'sure',
  'database-rules': 'sure',
  'api-auth': 'likely',
  idor: 'likely',
  webhooks: 'sure',
  money: 'likely',
  'mass-assign': 'likely',
  'brute-force': 'likely',
  'ai-cost': 'sure',
  'prompt-injection': 'likely',
  bills: 'likely',
  packages: 'likely',
  injection: 'likely',
  uploads: 'likely',
  'auth-basics': 'likely',
  config: 'likely',
  'data-files': 'sure',
  'live-site': 'sure',
  agent: 'likely',
  'break-in': 'sure',
};

/** Exceptions, by check and title. First match wins. */
const BY_TITLE: [string, RegExp, Confidence][] = [
  ['secrets', /^Possible secret|looks like a password|hard-coded/i, 'likely'],
  ['ai-cost', /No rate limit/, 'likely'],
  ['packages', /doesn’t exist|is deprecated/, 'sure'],
  ['packages', /isn’t installed|isn’t in package\.json|brand new|Almost nobody uses|installed straight from/, 'maybe'],
  ['injection', /raw HTML/, 'maybe'],
  ['auth-basics', /“no signature”|without checking it|signed with a secret written/, 'sure'],
  ['auth-basics', /only in the browser/, 'maybe'],
  ['prompt-injection', /instructions/, 'maybe'],
  ['database-rules', /isn’t turned on|not turned on/, 'sure'],
  ['live-site', /source code/, 'sure'],
];

export function confidenceOf(f: ShipFinding): Confidence {
  if (f.confidence) return f.confidence;
  for (const [check, re, c] of BY_TITLE) if (check === f.check && re.test(f.title)) return c;
  // "Your middleware may already protect it" lowers an auth finding.
  if (f.check === 'api-auth' && /may already protect it/.test(f.what)) return 'maybe';
  return BY_CHECK[f.check] ?? 'likely';
}
