import { describe, expect, it } from 'vitest';
import { loadConfig, NO_CONFIG } from '../src/core/config.js';
import { blockReasons, prChecks, prChecksMarkdown, reviewerRequest, teamMarkdown, teamPlan } from '../src/node/prcomment.js';
import type { ShipFinding } from '../src/core/ship/types.js';
import { vibeApp } from '../src/samples/vibeapp.js';

const cfg = (team: unknown) => loadConfig(JSON.stringify({ team }));

describe('team settings in .reviewmap.json', () => {
  it('reads reviewers, checklists and block rules', () => {
    const c = cfg({
      reviewers: [{ paths: ['src/billing/**'], people: ['@alice', 'acme/payments'] }],
      checklists: [{ paths: ['db/**'], items: ['Tried it on a copy of production'] }],
      block: { level: 'critical', cheat: 'high' },
    });
    expect(c.errors).toEqual([]);
    expect(c.team.reviewers[0]!.people).toEqual(['alice', 'acme/payments']);
    expect(c.team.reviewers[0]!.when).toBe('high');
    expect(c.team.reviewers[0]!.where('src/billing/charge.ts')).toBe(true);
    expect(c.team.reviewers[0]!.where('src/ui/button.tsx')).toBe(false);
    expect(c.team.block).toEqual({ level: 'critical', cheat: 'high' });
  });

  it('explains mistakes instead of failing', () => {
    const c = cfg({ reviewers: [{ paths: ['a/**'] }], block: { level: 'huge', speed: 'high' }, extra: 1 });
    expect(c.errors).toEqual(
      expect.arrayContaining([
        'Unknown team setting "extra" (use reviewers, checklists or block).',
        'team.reviewers[0] needs "paths" and "people".',
        'team.block.level should be low, medium, high or critical.',
        expect.stringContaining('Unknown team.block setting "speed"'),
      ]),
    );
    expect(c.team.reviewers).toEqual([]);
    expect(c.team.block).toEqual({});
  });

  it('has no team rules without a config', () => {
    expect(NO_CONFIG.team.reviewers).toEqual([]);
  });
});

describe('team plan for a pull request', () => {
  const team = cfg({
    reviewers: [
      { paths: ['src/billing/**'], people: ['alice', 'acme/payments'], when: 'medium' },
      { paths: ['**/*.sql'], people: ['bob'] },
    ],
    checklists: [{ paths: ['db/**'], items: ['Tried it on a copy of production', 'Has a way back'] }],
  }).team;
  const files = [
    { path: 'src/billing/charge.ts', level: 'high' as const },
    { path: 'db/001.sql', level: 'medium' as const },
    { path: 'README.md', level: 'skip' as const },
  ];

  it('asks the right people, only when the files are risky enough', () => {
    const plan = teamPlan(team, files);
    expect([...plan.reviewers.keys()]).toEqual(['alice', 'acme/payments']);
    expect(plan.reviewers.get('alice')).toEqual(['src/billing/charge.ts']);
    expect(reviewerRequest(plan)).toEqual({ reviewers: ['alice'], team_reviewers: ['payments'] });
  });

  it("doesn't ask the author to review their own pull request", () => {
    expect([...teamPlan(team, files, 'Alice').reviewers.keys()]).toEqual(['acme/payments']);
  });

  it('builds the checklist and keeps ticks from the last comment', () => {
    const plan = teamPlan(team, files);
    expect(plan.checklist.map((c) => c.item)).toEqual(['Tried it on a copy of production', 'Has a way back']);
    const first = teamMarkdown(plan, []);
    expect(first).toContain('- [ ] Tried it on a copy of production (`db/001.sql`)');
    expect(first).toContain('- @alice for `src/billing/charge.ts`');
    const again = teamMarkdown(plan, [], first.replace('- [ ] Has a way back', '- [x] Has a way back'));
    expect(again).toContain('- [x] Has a way back');
    expect(again).toContain('- [ ] Tried it on a copy of production');
  });

  it('says nothing when no rule matches', () => {
    expect(teamMarkdown(teamPlan(team, [{ path: 'README.md', level: 'low' }]), [])).toBe('');
  });
});

describe('block rules', () => {
  const f = (severity: ShipFinding['severity']) => ({ check: 'x', severity, title: 't', what: '', fix: [], prompt: '' }) as ShipFinding;
  it('blocks at or above the chosen level', () => {
    const block = { level: 'critical' as const, launch: 'high' as const, cheat: 'high' as const, breaks: 'critical' as const };
    expect(blockReasons(block, { level: 'high', launch: [f('medium')], cheat: [{ severity: 'medium' }], breaks: [f('high')] })).toEqual([]);
    const why = blockReasons(block, { level: 'critical', launch: [f('low'), f('critical')], cheat: [{ severity: 'high' }], breaks: [] });
    expect(why).toHaveLength(3);
    expect(why[1]).toContain('launch check found a critical problem');
  });
  it('blocks nothing without rules', () => {
    expect(blockReasons({}, { level: 'critical', launch: [f('critical')], cheat: [], breaks: [] })).toEqual([]);
  });
});

describe('launch check in the pull request comment', () => {
  it('only reports files the pull request changes', () => {
    const app = vibeApp();
    const all = prChecks(app, NO_CONFIG, new Set(app.files.map((f) => f.path)));
    expect(all.launch.length).toBeGreaterThan(0);
    const one = all.launch[0]!.path!;
    const some = prChecks(app, NO_CONFIG, new Set([one]));
    expect(some.launch.every((x) => x.path === one)).toBe(true);
    expect(prChecks(app, NO_CONFIG, new Set(['README.md'])).launch).toEqual([]);
  });
  it('lists AI calls with a rough cost', () => {
    const app = vibeApp();
    const c = prChecks(app, NO_CONFIG, new Set(app.files.map((f) => f.path)));
    const md = prChecksMarkdown(c, { blobBase: 'https://github.com/o/r/blob/abc/' });
    expect(md).toContain('#### Launch check: files in this pull request');
    if (c.ai.length) expect(md).toContain('per 1,000 calls');
    expect(md).toContain('](https://github.com/o/r/blob/abc/');
  });
});
