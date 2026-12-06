import { describe, expect, it } from 'vitest';
import { estimateBill, findAiCalls, money, priceOf } from '../src/core/ship/bill.js';
import type { Project, ProjectFile } from '../src/core/ship/types.js';
import { vibeApp } from '../src/samples/vibeapp.js';

const app = (files: ProjectFile[]): Project => ({ name: 't', files: [{ path: 'package.json', text: '{"dependencies":{"next":"16.0.0"}}' }, ...files], gitKnown: false, source: 'folder' });

describe('prices', () => {
  it('matches model names with dates, prefixes and versions', () => {
    expect(priceOf('gpt-4o-mini-2024-07-18')?.key).toBe('gpt-4o-mini');
    expect(priceOf('gpt-4o')?.key).toBe('gpt-4o');
    expect(priceOf('openai/gpt-5-mini')?.key).toBe('gpt-5-mini');
    expect(priceOf('claude-opus-4-1@20250805')?.key).toBe('claude-opus-4-1');
    expect(priceOf('claude-sonnet-4-5-20250929')?.key).toBe('claude-sonnet-4-5');
    expect(priceOf('models/gemini-2.5-flash-lite')?.key).toBe('gemini-2.5-flash-lite');
    expect(priceOf('gpt-5.4')).toBeUndefined();
    expect(priceOf('my-finetune')).toBeUndefined();
  });
  it('formats money', () => {
    expect([money(0), money(0.004), money(3.456), money(12345.6)]).toEqual(['$0', 'less than a cent', '$3.46', '$12,346']);
  });
});

describe('the example app', () => {
  const b = estimateBill(vibeApp(), { usersPerDay: 1000, callsPerUser: 2 });
  it('finds both AI calls with their models', () => {
    expect(b.calls.map((c) => [c.path, c.model, c.browser, c.unlimited])).toEqual([
      ['components/ChefChat.tsx', 'gpt-5-mini', true, false],
      ['app/api/generate/route.ts', 'gpt-5', false, true],
    ]);
  });
  it('adds up a monthly bill and a worst case', () => {
    const per = b.calls.map((c) => c.perCall!);
    expect(b.monthly).toBeCloseTo((per[0]! + per[1]!) * 1000 * 2 * 30, 6);
    expect(b.abusePerDay).toBeCloseTo((per[0]! + per[1]!) * 86_400, 6);
    expect(b.unknownModels).toEqual([]);
  });
});

describe('calls', () => {
  const route = (text: string, path = 'app/api/ai/route.ts'): ProjectFile => ({ path, text });
  it('reads the model from a constant or the .env', () => {
    const c1 = findAiCalls(app([route("const MODEL = 'claude-sonnet-4-5';\nexport async function POST() {\n  await anthropic.messages.create({ model: MODEL, max_tokens: 200, messages: [] });\n}\n")]));
    expect(c1[0]).toMatchObject({ model: 'claude-sonnet-4-5', modelFrom: 'MODEL', outTokens: 200, priced: 'claude-sonnet-4-5' });
    const c2 = findAiCalls(app([{ path: '.env', text: 'AI_MODEL=gpt-4.1-mini\n' }, route('await openai.chat.completions.create({ model: process.env.AI_MODEL, messages });\n')]));
    expect(c2[0]).toMatchObject({ model: 'gpt-4.1-mini', modelFrom: 'AI_MODEL in your .env' });
  });
  it('Vercel AI SDK, loops, images, rate limits', () => {
    const c = findAiCalls(
      app([
        route("import { ratelimit } from '@/lib/rl';\nawait ratelimit.limit(ip);\nconst { text } = await generateText({ model: openai('gpt-4o-mini'), prompt });\n"),
        route("for (const doc of docs) {\n  await openai.embeddings.create({ model: 'text-embedding-3-small', input: doc });\n}\n", 'app/api/index/route.ts'),
        route("const img = await openai.images.generate({ model: 'dall-e-3', prompt });\n", 'app/api/img/route.ts'),
      ]),
    );
    expect(c.map((x) => [x.priced, x.kind, x.loop, x.unlimited])).toEqual([
      ['gpt-4o-mini', 'text', false, false],
      ['text-embedding-3-small', 'embedding', true, true],
      ['dall-e-3', 'image', false, true],
    ]);
    expect(c[2]!.perCall).toBe(0.04);
  });
  it('unknown models are listed, not guessed', () => {
    const b = estimateBill(app([route("await openai.chat.completions.create({ model: 'my-finetune', messages });\n")]));
    expect(b.unknownModels).toEqual(['my-finetune']);
    expect(b.monthly).toBe(0);
  });
});
