/** Terminal and Markdown output for the AI bill estimate. */
import { callMonthly, money, PRICES, type BillCall, type BillEstimate } from '../core/ship/bill.js';
import { paint, wrap } from './ship.js';

const n = (x: number) => x.toLocaleString('en-US');
const per1000 = (c: BillCall) => (c.perCall === undefined ? 'price unknown' : `${money(c.perCall * 1000)} per 1,000 calls`);
const where = (c: BillCall) => `${c.path}:${c.line}`;
const modelText = (c: BillCall) => (c.model ? `${c.model}${c.modelFrom ? ` (from ${c.modelFrom})` : ''}` : c.modelFrom ? `set by ${c.modelFrom}` : 'model not found');

function risks(b: BillEstimate): string[] {
  const out: string[] = [];
  for (const c of b.calls) {
    if (c.browser) out.push(`${where(c)} calls the AI from the browser, so the key is public. Anyone can copy it and use it for anything, billed to you.`);
    else if (c.unlimited) out.push(`${where(c)} has no rate limit, so one person with a script can call it as often as they like.`);
  }
  return out;
}

function pages(b: BillEstimate): string[] {
  const providers = new Set(b.calls.map((c) => c.provider).filter(Boolean));
  return [...new Set(Object.values(PRICES).filter((p) => providers.has(p.provider)).map((p) => p.page))];
}

export function formatBillText(b: BillEstimate, o: { color: boolean }): string {
  const bold = paint(o.color, '1');
  const dim = paint(o.color, '2');
  const red = paint(o.color, '31');
  const out: string[] = [];
  if (!b.calls.length) {
    out.push(bold('No AI calls found.'), dim('Looked for OpenAI, Anthropic, Gemini, the Vercel AI SDK, Replicate and similar calls.'));
    return out.join('\n') + '\n';
  }
  out.push(`${bold(`Rough monthly AI bill: ${money(b.monthly)}`)}`);
  out.push(dim(`At ${n(b.usersPerDay)} users a day, each using every AI feature ${n(b.callsPerUser)} time${b.callsPerUser === 1 ? '' : 's'} a day. Change it with --users and --calls.`));
  for (const c of b.calls) {
    out.push('');
    out.push(`${bold(where(c))}  ${modelText(c)}`);
    out.push(`   ${per1000(c)}${c.perCall !== undefined ? ` · ${money(callMonthly(c, b.usersPerDay, b.callsPerUser))} a month` : ''}`);
    for (const note of c.notes) out.push(dim(wrap(note, 88, '   ')));
  }
  const r = risks(b);
  if (r.length) {
    out.push('', red(bold(`If someone abuses it: up to ${money(b.abusePerDay)} a day`)) + dim(' (one script, one request a second)'));
    for (const line of r) out.push(wrap(line, 88, '   '));
    out.push(dim(wrap('Fix: call AI only from your server, check the user is logged in, add a rate limit per user, and set a monthly spending limit with your AI provider.', 88, '   ')));
  }
  if (b.unknownModels.length) out.push('', `No price for: ${b.unknownModels.join(', ')}. Check the provider's pricing page.`);
  out.push('', dim(`Assumes about 500 tokens in (more with long prompts) and 400 out per call. Standard prices, checked ${b.pricesChecked}; caching and batch discounts aren't counted.`));
  for (const p of pages(b)) out.push(dim(`Prices: ${p}`));
  return out.join('\n') + '\n';
}

export function formatBillMarkdown(b: BillEstimate): string {
  if (!b.calls.length) return '## AI bill estimate\n\nNo AI calls found.\n';
  const out = [
    '## AI bill estimate',
    '',
    `**About ${money(b.monthly)} a month** at ${n(b.usersPerDay)} users a day, each using every AI feature ${n(b.callsPerUser)} times a day.`,
    '',
    '| Where | Model | Cost | Per month |',
    '| --- | --- | --- | --- |',
    ...b.calls.map((c) => `| \`${where(c)}\` | ${modelText(c)} | ${per1000(c)} | ${c.perCall !== undefined ? money(callMonthly(c, b.usersPerDay, b.callsPerUser)) : '?'} |`),
  ];
  const r = risks(b);
  if (r.length) out.push('', `**If someone abuses it: up to ${money(b.abusePerDay)} a day** (one script, one request a second).`, '', ...r.map((x) => `- ${x}`));
  const notes = [...new Set(b.calls.flatMap((c) => c.notes))];
  if (notes.length) out.push('', ...notes.map((x) => `- ${x}`));
  out.push('', `Standard prices checked ${b.pricesChecked}. Assumes about 500 tokens in and 400 out per call.`);
  return out.join('\n') + '\n';
}
