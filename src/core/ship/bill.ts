/**
 * A rough monthly bill for the AI calls in a project: which model each call uses, what one call
 * costs, what that comes to at your traffic, and what it costs if someone scripts it. Rule-based,
 * so every number comes with the assumption behind it.
 */
import { AI_USE, RATE_LIMIT } from './signals.js';
import { detectStack, isDocs, isEnvFile, isTest, sideOf } from './project.js';
import type { Project } from './types.js';

/** When the prices below were last checked. */
export const PRICES_CHECKED = '2026-12-06';

export interface Price {
  provider: 'OpenAI' | 'Anthropic' | 'Google';
  /** Dollars per million input tokens, or per image / per minute for those kinds. */
  input: number;
  output: number;
  unit?: 'tokens' | 'image' | 'minute';
  page: string;
}

const OPENAI = 'https://openai.com/api/pricing';
const ANTHROPIC = 'https://claude.com/pricing#api';
const GOOGLE = 'https://ai.google.dev/gemini-api/docs/pricing';
const o = (input: number, output: number): Price => ({ provider: 'OpenAI', input, output, page: OPENAI });
const a = (input: number, output: number): Price => ({ provider: 'Anthropic', input, output, page: ANTHROPIC });
const g = (input: number, output: number): Price => ({ provider: 'Google', input, output, page: GOOGLE });

/** Standard prices per million tokens. A model name matches an entry, or the entry plus a date or version suffix. */
export const PRICES: Record<string, Price> = {
  'gpt-5': o(1.25, 10),
  'gpt-5-mini': o(0.25, 2),
  'gpt-5-nano': o(0.05, 0.4),
  'gpt-4.1': o(2, 8),
  'gpt-4.1-mini': o(0.4, 1.6),
  'gpt-4.1-nano': o(0.1, 0.4),
  'gpt-4o': o(2.5, 10),
  'gpt-4o-mini': o(0.15, 0.6),
  o3: o(2, 8),
  'o4-mini': o(1.1, 4.4),
  o1: o(15, 60),
  'gpt-3.5-turbo': o(0.5, 1.5),
  'text-embedding-3-small': o(0.02, 0),
  'text-embedding-3-large': o(0.13, 0),
  'dall-e-3': { ...o(0.04, 0), unit: 'image' },
  'gpt-image-1': { ...o(0.04, 0), unit: 'image' },
  'whisper-1': { ...o(0.006, 0), unit: 'minute' },

  'claude-fable-5-2': a(8, 40),
  'claude-fable-5-1': a(10, 50),
  'claude-fable-5': a(10, 50),
  'claude-opus-5-5': a(4, 20),
  'claude-opus-5': a(5, 25),
  'claude-opus-4-8': a(5, 25),
  'claude-opus-4-7': a(5, 25),
  'claude-opus-4-6': a(5, 25),
  'claude-opus-4-5': a(5, 25),
  'claude-opus-4-1': a(15, 75),
  'claude-opus-4': a(15, 75),
  'claude-sonnet-5-5': a(2, 10),
  'claude-sonnet-5': a(2, 10),
  'claude-sonnet-4-6': a(3, 15),
  'claude-sonnet-4-5': a(3, 15),
  'claude-sonnet-4': a(3, 15),
  'claude-haiku-5-5': a(0.1, 0.5),
  'claude-haiku-4-5': a(1, 5),
  'claude-3-5-haiku': a(0.8, 4),
  'claude-3-haiku': a(0.25, 1.25),

  'gemini-3.1-pro': g(2, 12),
  'gemini-3-flash': g(0.5, 3),
  'gemini-2.5-pro': g(1.25, 10),
  'gemini-2.5-flash': g(0.3, 2.5),
  'gemini-2.5-flash-lite': g(0.1, 0.4),
  'gemini-2.0-flash': g(0.1, 0.4),
};

/** The price for a model name like "gpt-4o-mini-2024-07-18", "openai/gpt-5" or "claude-opus-4-1@20250805". */
export function priceOf(model: string): { key: string; price: Price } | undefined {
  const name = model.toLowerCase().replace(/^[\w-]+\//, '').replace(/^models\//, '');
  let best: string | undefined;
  for (const key of Object.keys(PRICES)) {
    if (name === key || new RegExp(`^${key.replace(/[.]/g, '\\.')}(-\\d|@|-latest$|-preview|-exp)`).test(name)) {
      if (!best || key.length > best.length) best = key;
    }
  }
  return best ? { key: best, price: PRICES[best]! } : undefined;
}

export interface BillCall {
  path: string;
  line: number;
  /** The model name as written, or how it is chosen when we can't see it. */
  model?: string;
  /** Where the model name came from when it isn't written at the call. */
  modelFrom?: string;
  priced?: string;
  provider?: string;
  kind: 'text' | 'embedding' | 'image' | 'audio';
  inTokens: number;
  outTokens: number;
  /** Dollars for one call. Undefined when the model's price is unknown. */
  perCall?: number;
  /** Runs once per item in a list. */
  loop: boolean;
  /** Runs in the browser, so the key is public and anyone can call it. */
  browser: boolean;
  /** A route with nothing that limits how often one person can call it. */
  unlimited: boolean;
  notes: string[];
}

export interface BillEstimate {
  calls: BillCall[];
  usersPerDay: number;
  callsPerUser: number;
  /** Per call site, per month, at the given traffic. */
  monthly: number;
  /** Per day, if one script calls every unlimited route once a second. */
  abusePerDay: number;
  unknownModels: string[];
  pricesChecked: string;
}

const lineAt = (text: string, index: number) => text.slice(0, index).split('\n').length;
const JS = /\.(m?[jt]sx?|c[jt]s|vue|svelte|astro)$/;
const CODE = /\.(m?[jt]sx?|c[jt]s|vue|svelte|astro|py|rb|go|php)$/;
const KIND_CALL = /\b(images\.generate|images\.edit|embeddings\.create|embed\(|embedMany\(|audio\.transcriptions\.create|audio\.speech\.create|generateImage\(|experimental_generateImage\()/;
const CALL = new RegExp(`${AI_USE.source}|${KIND_CALL.source}`, 'gi');
const MODEL_LIT = /\bmodel(?:Name|Id)?\s*[:=]\s*(['"`])([\w.:/@-]+)\1/;
const MODEL_FN = /\b(openai|anthropic|google|gemini|mistral|groq|xai|azure)(?:\.\w+)?\s*\(\s*(['"`])([\w.:/@-]+)\2/;
const MODEL_REF = /\bmodel(?:Name|Id)?\s*[:=]\s*(process\.env\.(\w+)|os\.environ(?:\.get)?\s*[[(]\s*['"](\w+)['"]|[A-Za-z_]\w*)/;
const MAX_OUT = /\b(max_tokens|maxTokens|max_output_tokens|maxOutputTokens|max_completion_tokens|maxCompletionTokens)\s*[:=]\s*(\d[\d_]*)/;

function envValue(project: Project, name: string): string | undefined {
  for (const f of project.files) {
    if (!isEnvFile(f.path)) continue;
    const m = new RegExp(`^\\s*${name}\\s*=\\s*['"]?([\\w.:/@-]+)`, 'm').exec(f.text);
    if (m) return m[1];
  }
  return undefined;
}

/** Finds every AI call and what one call costs. */
export function findAiCalls(project: Project): BillCall[] {
  const stack = detectStack(project.files);
  const out: BillCall[] = [];
  for (const f of project.files) {
    if (!CODE.test(f.path) || isTest(f.path) || isDocs(f.path) || !f.text) continue;
    const side = sideOf(f.path, f.text, stack);
    const limited = RATE_LIMIT.test(f.text);
    const seen = new Set<number>();
    for (const m of f.text.matchAll(CALL)) {
      const line = lineAt(f.text, m.index!);
      if (seen.has(line)) continue;
      seen.add(line);
      const after = f.text.slice(m.index!, m.index! + 900);
      const before = f.text.slice(Math.max(0, m.index! - 300), m.index!);
      const call = m[0];
      const kind: BillCall['kind'] = /image/i.test(call) ? 'image' : /embed/i.test(call) ? 'embedding' : /audio/i.test(call) ? 'audio' : 'text';
      const notes: string[] = [];

      let model = MODEL_LIT.exec(after)?.[2] ?? MODEL_FN.exec(after)?.[3] ?? MODEL_FN.exec(before)?.[3];
      let modelFrom: string | undefined;
      if (!model) {
        const ref = MODEL_REF.exec(after);
        const env = ref?.[2] ?? ref?.[3];
        if (env) {
          model = envValue(project, env);
          modelFrom = model ? `${env} in your .env` : `the ${env} setting`;
        } else if (ref?.[1] && !/^(model|undefined|null|None)$/.test(ref[1])) {
          const lit = new RegExp(`\\b${ref[1]}\\s*[:=]\\s*(['"\`])([\\w.:/@-]+)\\1`).exec(f.text);
          model = lit?.[2];
          if (model) modelFrom = ref[1];
          else modelFrom = ref[1];
        }
      }

      const found = model ? priceOf(model) : undefined;
      const unit = found?.price.unit ?? 'tokens';
      const prompt = [...after.matchAll(/content\s*:\s*(['"`])([\s\S]*?)\1/g)].reduce((n, x) => n + x[2]!.length, 0) + (/system\s*[:=]\s*(['"`])([\s\S]*?)\1/.exec(after)?.[2]?.length ?? 0);
      const inTokens = kind === 'text' ? Math.min(8000, 500 + Math.round(prompt / 4)) : kind === 'embedding' ? 300 : 0;
      const max = Number(MAX_OUT.exec(after)?.[2]?.replace(/_/g, '') ?? NaN);
      const outTokens = kind === 'text' ? (Number.isFinite(max) ? Math.min(max, 400) : 400) : 0;
      if (kind === 'text' && !Number.isFinite(max)) notes.push('No output limit (max_tokens), so one long answer can cost much more than this.');
      if (found && /^(gpt-5|o\d|claude-(fable|opus|sonnet)-[45]|gemini-(2\.5|3))/.test(found.key) && kind === 'text') notes.push('This model also bills its thinking as output, which can add a lot on hard questions.');

      let perCall: number | undefined;
      if (found) {
        if (unit === 'image') perCall = found.price.input;
        else if (unit === 'minute') perCall = found.price.input * 1;
        else perCall = (inTokens * found.price.input + outTokens * found.price.output) / 1_000_000;
      }
      if (unit === 'minute') notes.push('Priced for one minute of audio.');

      const loop = /\b(for\s*\(|for\s+\w+\s+in\b|while\s*\(|\.map\(|\.forEach\(|Promise\.all(Settled)?\()/.test(before.split('\n').slice(-3).join('\n'));
      if (loop) notes.push('Runs once per item in a list, so one request can mean many calls.');
      const browser = side === 'client' && JS.test(f.path);
      const unlimited = !browser && side !== 'client' && !limited;
      out.push({ path: f.path, line, model, modelFrom, priced: found?.key, provider: found?.price.provider, kind, inTokens, outTokens, perCall, loop, browser, unlimited, notes });
    }
  }
  return out;
}

/** One call site's monthly cost. A call inside a loop is counted as 10 calls. */
export const callMonthly = (c: BillCall, usersPerDay: number, callsPerUser: number) => (c.perCall ?? 0) * (c.loop ? 10 : 1) * usersPerDay * callsPerUser * 30;

/** The monthly estimate at a given traffic. callsPerUser is per call site, per active user, per day. */
export function estimateBill(project: Project, o: { usersPerDay?: number; callsPerUser?: number } = {}): BillEstimate {
  const usersPerDay = Math.max(0, o.usersPerDay ?? 100);
  const callsPerUser = Math.max(0, o.callsPerUser ?? 3);
  const calls = findAiCalls(project);
  let monthly = 0;
  let abusePerDay = 0;
  for (const c of calls) {
    if (c.perCall === undefined) continue;
    const each = c.perCall * (c.loop ? 10 : 1);
    monthly += each * usersPerDay * callsPerUser * 30;
    if (c.unlimited || c.browser) abusePerDay += each * 86_400;
  }
  const unknownModels = [...new Set(calls.filter((c) => c.perCall === undefined).map((c) => c.model ?? `unknown model (${c.path}:${c.line})`))];
  return { calls, usersPerDay, callsPerUser, monthly, abusePerDay, unknownModels, pricesChecked: PRICES_CHECKED };
}

/** "$1,234" or "$0.42" or "less than a cent". */
export function money(n: number): string {
  if (n === 0) return '$0';
  if (n < 0.01) return 'less than a cent';
  if (n < 10) return `$${n.toFixed(2)}`;
  return `$${Math.round(n).toLocaleString('en-US')}`;
}
