/**
 * Sample pull requests for the "Try a sample" buttons and the tests.
 * The code is invented for this demo; it does not come from any real project.
 */

type Line = string; // ' ' context, '+' added, '-' removed
interface HunkSpec {
  at: [number, number];
  section?: string;
  lines: Line[];
}
interface FileSpec {
  path: string;
  status?: 'added' | 'deleted' | 'modified' | 'renamed';
  from?: string;
  hunks?: HunkSpec[];
  /** Shortcut for new files: every line is added. */
  content?: string[];
}

/** Build a valid git-style unified diff (hunk counts computed automatically). */
export function diff(files: FileSpec[]): string {
  const out: string[] = [];
  for (const f of files) {
    const status = f.status ?? (f.content ? 'added' : 'modified');
    const oldPath = f.from ?? f.path;
    out.push(`diff --git a/${oldPath} b/${f.path}`);
    if (status === 'added') out.push('new file mode 100644');
    if (status === 'deleted') out.push('deleted file mode 100644');
    if (status === 'renamed') out.push('similarity index 92%', `rename from ${oldPath}`, `rename to ${f.path}`);
    out.push('index 3f2a1c9..8b7d4e0 100644');
    out.push(`--- ${status === 'added' ? '/dev/null' : `a/${oldPath}`}`);
    out.push(`+++ ${status === 'deleted' ? '/dev/null' : `b/${f.path}`}`);
    const hunks = f.content ? [{ at: [0, 1] as [number, number], lines: f.content.map((l) => `+${l}`) }] : (f.hunks ?? []);
    for (const h of hunks) {
      const oldCount = h.lines.filter((l) => l[0] !== '+').length;
      const newCount = h.lines.filter((l) => l[0] !== '-').length;
      out.push(`@@ -${h.at[0]},${oldCount} +${h.at[1]},${newCount} @@${h.section ? ` ${h.section}` : ''}`);
      out.push(...h.lines);
    }
  }
  return out.join('\n') + '\n';
}

// ------------------------------------------------------------------ sample 1

const refund = diff([
  {
    path: 'src/api/payments/refund.ts',
    content: [
      "import { Router } from 'express';",
      "import { db } from '../../db';",
      "import { formatMoney } from 'money-utilz';",
      '',
      'export const refundRouter = Router();',
      '',
      "refundRouter.post('/refund', async (req, res) => {",
      '  const orderId = req.body.orderId;',
      '  if (!orderId) return res.status(400).json({ error: \'missing order\' });',
      '  const amount = parseFloat(req.body.amount) * 100;',
      '  console.log("refund request", req.body);',
      '  try {',
      '    const order = await db.query("SELECT * FROM orders WHERE id = " + orderId);',
      '    const charge = order.rows[0] as any;',
      '    // TODO: check the refund is not bigger than the charge',
      "    const result = await fetch('https://api.example-pay.test/v1/refunds', {",
      "      method: 'POST',",
      '      body: JSON.stringify({ charge: charge.provider_id, amount }),',
      '    });',
      '    await db.query(`UPDATE orders SET status = \'refunded\' WHERE id = ${orderId}`);',
      '    res.json({ ok: true, refunded: formatMoney(amount) });',
      '  } catch (e) {}',
      '});',
      '',
      "refundRouter.post('/refund/partial', async (req, res) => {",
      '  const orderId = req.body.orderId;',
      '  if (!orderId) return res.status(400).json({ error: \'missing order\' });',
      '  const amount = parseFloat(req.body.amount) * 100;',
      '  console.log("refund request", req.body);',
      '  try {',
      '    const order = await db.query("SELECT * FROM orders WHERE id = " + orderId);',
      '    const charge = order.rows[0] as any;',
      '    res.json({ ok: true, partial: true, charge: charge.id, amount });',
      '  } catch (e) {}',
      '});',
    ],
  },
  {
    path: 'src/middleware/auth.ts',
    hunks: [
      {
        at: [14, 14],
        section: 'export function requireUser(req: Request, res: Response, next: NextFunction) {',
        lines: [
          '   const session = readSession(req);',
          '   if (!session) return res.status(401).end();',
          '-  if (req.path.startsWith(\'/refund\') && session.role !== \'admin\') {',
          '-    return res.status(403).end();',
          '-  }',
          '+  // @ts-ignore',
          '+  req.user = session.user;',
          '   next();',
          ' }',
        ],
      },
    ],
  },
  {
    path: 'db/migrations/20261203_add_refunds.sql',
    content: [
      'ALTER TABLE orders ADD COLUMN refunded_at TIMESTAMP NOT NULL;',
      'ALTER TABLE orders DROP COLUMN legacy_status;',
      'CREATE INDEX idx_orders_refunded_at ON orders (refunded_at);',
    ],
  },
  {
    path: 'tests/payments.test.ts',
    hunks: [
      {
        at: [40, 40],
        section: "describe('payments', () => {",
        lines: [
          "-  it('rejects refunds larger than the charge', async () => {",
          "+  it.skip('rejects refunds larger than the charge', async () => {",
          '     const res = await refund({ orderId: 7, amount: 999 });',
          '-    expect(res.status).toBe(400);',
          '   });',
        ],
      },
    ],
  },
  {
    path: 'package.json',
    hunks: [
      {
        at: [6, 6],
        lines: [
          '   "scripts": {',
          '     "build": "tsc",',
          '+    "postinstall": "node scripts/setup.js",',
          '     "test": "vitest run"',
          '   },',
          '   "dependencies": {',
          '     "express": "^4.21.0",',
          '+    "money-utilz": "^0.0.3",',
          '     "pg": "^8.13.0"',
        ],
      },
    ],
  },
  {
    path: 'package-lock.json',
    hunks: [
      {
        at: [2001, 2001],
        lines: Array.from({ length: 60 }, (_, i) => `+    "node_modules/dep-${i}": { "version": "1.0.${i}" },`),
      },
    ],
  },
  {
    path: 'README.md',
    hunks: [{ at: [12, 12], lines: [' ## API', '+', '+`POST /refund` issues a refund for an order.', ''] }],
  },
]);

// ------------------------------------------------------------------ sample 2

const login = diff([
  {
    path: 'server/auth/session.py',
    hunks: [
      {
        at: [1, 1],
        lines: [
          ' import jwt',
          '-import secrets',
          '+import hashlib',
          '+import random',
          ' from .models import User',
        ],
      },
      {
        at: [20, 21],
        section: 'def create_session(user):',
        lines: [
          '-    token = secrets.token_urlsafe(32)',
          '+    session_token = str(random.random())',
          '+    digest = hashlib.md5(session_token.encode()).hexdigest()',
          '     store_session(user.id, digest)',
          '-    return token',
          '+    return session_token',
        ],
      },
      {
        at: [40, 41],
        section: 'def read_session(raw):',
        lines: [
          '-    try:',
          '-        payload = jwt.decode(raw, SECRET, algorithms=["HS256"])',
          '-    except jwt.InvalidTokenError:',
          '-        return None',
          '+    payload = jwt.decode(raw, SECRET, algorithms=["HS256"], options={"verify_exp": False})',
          '     return User.get(payload["sub"])',
        ],
      },
    ],
  },
  {
    path: 'server/app.py',
    hunks: [
      {
        at: [8, 8],
        lines: [
          ' app = FastAPI()',
          '-app.add_middleware(CORSMiddleware, allow_origins=["https://app.example.test"])',
          '+app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_credentials=True)',
          ' ',
        ],
      },
    ],
  },
  {
    path: 'server/views/profile.py',
    hunks: [
      {
        at: [30, 30],
        section: 'def avatar(request, user_id):',
        lines: [
          '     user = User.get(user_id)',
          '-    return render(request, "avatar.html", {"bio": user.bio})',
          '+    return render(request, "avatar.html", {"bio": mark_safe(user.bio)})',
        ],
      },
    ],
  },
  {
    path: '.github/workflows/deploy.yml',
    hunks: [
      {
        at: [1, 1],
        lines: [' name: deploy', ' on:', '-  pull_request:', '+  pull_request_target:', '     branches: [main]'],
      },
    ],
  },
]);

// ------------------------------------------------------------------ sample 3

const tidy = diff([
  {
    path: 'src/utils/format.ts',
    hunks: [
      {
        at: [3, 3],
        lines: [
          '-export function title(s:string){return s.charAt(0).toUpperCase()+s.slice(1)}',
          '+export function title(s: string) { return s.charAt(0).toUpperCase() + s.slice(1) }',
        ],
      },
    ],
  },
  { path: 'src/components/Card.tsx', from: 'src/components/Box.tsx', status: 'renamed' },
  {
    path: 'src/components/Header.tsx',
    hunks: [
      {
        at: [10, 10],
        section: 'export function Header({ title }: Props) {',
        lines: ['   return (', '-    <h1 className="header">{title}</h1>', '+    <h1 className="header header--sticky">{title}</h1>', '   );'],
      },
    ],
  },
  {
    path: 'pnpm-lock.yaml',
    hunks: [{ at: [100, 100], lines: [...Array.from({ length: 40 }, (_, i) => `-  /left-pad@1.0.${i}:`), ...Array.from({ length: 40 }, (_, i) => `+  /left-pad@1.1.${i}:`)] }],
  },
  { path: 'docs/CHANGELOG.md', hunks: [{ at: [1, 1], lines: [' # Changelog', '+', '+## 2.4.1', '+- Sticky header'] }] },
]);

export interface Sample {
  id: string;
  title: string;
  blurb: string;
  diff: string;
}

export const SAMPLES: Sample[] = [
  { id: 'refund', title: 'Add refund endpoint', blurb: 'An AI agent’s first try at refunds. Lots to catch.', diff: refund },
  { id: 'login', title: 'Speed up login', blurb: 'A “small” auth change with big consequences.', diff: login },
  { id: 'tidy', title: 'Tidy-up and dependency bump', blurb: 'Mostly noise. See how much you can skip.', diff: tidy },
];
