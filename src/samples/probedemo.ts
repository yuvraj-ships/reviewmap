/**
 * A pretend Supabase for the example app, so the example report can show the break-in test without
 * asking a real database. Its answers match the example's mistakes: "profiles" has Row Level Security
 * off, "recipes" has a policy that lets anyone in, and sign-ups don't need a confirmed email.
 */
import type { Http } from '../core/ship/probe.js';

const ROWS: Record<string, number> = { profiles: 1284, recipes: 5310, recipe_counts: 0 };

export const demoHttp: Http = async (url, init) => {
  const path = new URL(url).pathname;
  const reply = (status: number, body: unknown, headers: Record<string, string> = {}) => ({ status, header: (n: string) => headers[n.toLowerCase()] ?? null, json: async () => body });
  await new Promise((r) => setTimeout(r, 60));
  if (path === '/rest/v1/') return reply(401, { message: 'Access to schema is forbidden' });
  const table = /^\/rest\/v1\/(\w+)$/.exec(path)?.[1];
  if (table && init?.method === 'HEAD') {
    const n = ROWS[table];
    return n === undefined ? reply(404, null) : reply(200, null, { 'content-range': n ? `0-0/${n}` : '*/0' });
  }
  if (path === '/storage/v1/bucket') return reply(200, []);
  if (path === '/auth/v1/settings') return reply(200, { disable_signup: false, mailer_autoconfirm: true });
  return reply(404, null);
};
