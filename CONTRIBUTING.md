# Contributing

The most useful contributions are **new rules**, **fixes for false positives**, and **rules for your language or framework**.

## Add a rule

Rules live in [`src/core/rules.ts`](src/core/rules.ts). A line rule looks like this:

```ts
{
  scope: 'line',
  id: 'unsafe-redirect',
  category: 'security',
  severity: 3,                 // 1 glance · 2 look · 3 careful · 4 critical
  title: 'Redirects to a URL from the request',
  why: 'Attackers can send users to their own site through yours.',
  check: 'Only allow redirects to known paths or domains.',
  test: /res\.redirect\(\s*req\.(query|body|params)/,
  where: (c) => c.kind === 'code',   // optional: which files
  unless: /safeRedirect/,            // optional: skip obvious false positives
},
```

File rules use `scope: 'file'` and a `test(file, ctx)` function instead of a regex.

Then add a test in [`test/core.test.ts`](test/core.test.ts): one diff that should be flagged and, ideally, one that shouldn't.

## Guidelines

- Write `title`, `why` and `check` in plain language. Someone new to the codebase should understand them.
- Prefer missing a few cases over flagging lots of harmless code. A noisy rule gets ignored.
- Never include real code from private projects in issues, tests or samples.
- Keep everything running in the browser, with no network calls except fetching public PR diffs from GitHub.

```bash
npm install
npm test
npm run typecheck
npm run dev
```

## Where things live

- `src/core`: the engine (diff parser, rules, scoring). Shared by everything else, with no browser or Node APIs.
- `src/main.ts`: the web app.
- `src/node`: the CLI, MCP server, GitHub Action and GitLab job.
- `gitlab`: what the GitLab job runs: the built script and the CI template. The map page it fills in is `action/report.html`.
- `extension`: the browser extension, plain JavaScript with no build step.

If you change anything the Action, the GitLab job or the web app uses, run `npm run build:node` and commit `action/` and `gitlab/` too. CI checks that they're up to date.
