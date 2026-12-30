# reviewmap

Know where to look before you read the diff.

Review Map ranks every change in a pull request by risk and tells you why: a removed permission check,
a migration that drops a column, a test someone switched off, a secret in the code. No AI, no account,
and your code isn't uploaded anywhere.

It also has a **launch check** (is your app safe to put online?), **Did the AI cheat?** (did your coding agent
skip tests or weaken checks to finish?) and a **seatbelt** that stops coding agents from running commands you can't take back.

**[Try it in the browser](https://yuvraj-ships.github.io/reviewmap/)** · [VS Code extension](https://marketplace.visualstudio.com/items?itemName=yuvraj-ships.reviewmap) · [Launch check](https://yuvraj-ships.github.io/reviewmap/#/ship) · [Did the AI cheat?](https://yuvraj-ships.github.io/reviewmap/#/cheat/example)

[![CI](https://github.com/yuvraj-ships/reviewmap/actions/workflows/ci.yml/badge.svg)](https://github.com/yuvraj-ships/reviewmap/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/reviewmap?color=ffd60a)](https://www.npmjs.com/package/reviewmap)
[![VS Code](https://img.shields.io/badge/VS%20Code-install-ffd60a)](https://marketplace.visualstudio.com/items?itemName=yuvraj-ships.reviewmap)
[![License: MIT](https://img.shields.io/badge/license-MIT-ffd60a.svg)](LICENSE)

<p align="center"><img src="docs/demo.gif" width="480" alt="Review Map checking a project: 27 problems found, score 0/100, four critical findings, then a ready-made fix and one prompt to fix everything" /></p>

## Why

Code now gets written faster than people can review it. In 2026 surveys, 38% of developers say AI-written code is harder
to review than a colleague's, and 38% of reviewers say they don't know which changes need a closer look.
Review Map answers one question: where should I spend my attention?

## Launch check: is your app safe to put online?

Built your app with Lovable, Bolt, Cursor, Claude or by hand? The launch check reads the whole project and finds
the mistakes behind most "my app got hacked" and "my API bill is $4,000" stories:

- **Leaked keys.** OpenAI, Anthropic, Stripe, Supabase, AWS, GitHub and 15 more, in code or in public env vars like `NEXT_PUBLIC_` and `VITE_`
- **.env files** committed to git, or not covered by .gitignore
- **Open databases.** Supabase tables without Row Level Security, policies that let anyone write, Firebase rules left in test mode
- **Unprotected API routes** that change data, send email or call paid AI with no login check
- **Fake payments.** Stripe webhooks that don't check the signature
- **Paying less.** Prices and totals taken from the browser, quantities that can be −1, coupons that work a hundred times
- **Making yourself admin.** Sign-up and profile routes that save whatever the browser sends, including `role`, `plan` or `credits`
- **Other people's data.** Routes that load an order or a message by the ID in the URL without checking whose it is
- **Guessable logins.** Login, one-time code and password checks with no limit on tries
- **Talking the AI round.** User text pasted into the system prompt, and AI answers run as code or SQL
- **Uploads.** File uploads with no type check or no size limit
- **Supabase, Next.js and Stripe details.** Views that skip Row Level Security, `security definer` functions anyone can call, roles kept in `user_metadata` (users can edit it), `getSession()` trusted on the server, a Next.js version whose middleware can be skipped with one header, and paid plans unlocked by the "thanks for paying" page instead of the webhook
- **Small tricks.** Secrets compared with `===`, JWTs checked against a public key without pinning the algorithm, IP allow lists that trust `X-Forwarded-For`
- **Surprise AI bills.** AI calls from the browser, AI routes with no rate limit
- **Surprise cloud bills.** A `useEffect` that makes a request on every render, fast polling, Firebase triggers that set themselves off forever, every-minute cron jobs, an image optimiser open to the whole internet
- **Made-up packages.** AI tools sometimes invent package names, and attackers register those names with malware inside ("slopsquatting"). It flags packages that don't exist on npm or PyPI, are brand new with almost no users, or are one letter off a popular one (`axois`, `requets`), plus imports of packages that aren't installed
- **Injection, logins and settings.** SQL built from user input, raw HTML, hard-coded passwords, browser-only admin checks, debug mode, open CORS
- **Data in the wrong place.** Database files, dumps and private keys in the repo or in a public folder
- **Phone apps (Flutter, React Native / Expo, native Android and iOS).** Everything inside an app can be downloaded and read, so it flags secret keys and AI calls in the app, `.env` files packed in by `flutter_dotenv` or `react-native-config`, HTTPS certificate checks turned off, plain `http://` allowed (Android and iOS), login tokens kept in SharedPreferences / AsyncStorage / UserDefaults, paid features unlocked on the phone without verifying the purchase, WebViews that let pages call into the app or read its files, providers and services other apps can use, debuggable builds, user certificates trusted in release, and signing passwords in git
- **What your AI agent can break.** Coding agents have deleted live databases, and the backups next to them, in seconds. It reads your Claude Code, Cursor, Codex and VS Code settings and flags database, cloud and payment tools (MCP servers) with full access to live data, settings that let the agent run any command without asking, live keys in your local `.env` that the agent can read, and reset scripts aimed at a live database. Read-only and local-database setups are recognised as fine
- **Python apps (Django, Flask, FastAPI).** Hard-coded `SECRET_KEY`, `ALLOWED_HOSTS = ["*"]`, CORS open to every site with cookies, Django REST Framework views left on `AllowAny`, `@csrf_exempt`, routes with no login check, and user input passed to `eval`, `pickle`, `shell=True`, `render_template_string` or `send_file`

Every problem is explained in plain words, with steps to fix it and **a prompt you can paste into your AI tool**.
One button copies a single prompt that fixes everything, most important first. Secret values are always masked.

Three ways to run it:

- **In the browser:** [drop your project folder](https://yuvraj-ships.github.io/reviewmap/#/ship) or paste a public GitHub repo link. Nothing is uploaded.
- **In a terminal:** `npx reviewmap ship` (add `--fix` to apply the ready-made fixes, `--format prompt` to get the fix-everything prompt, or `--fail-on high` for CI)
- **From your coding agent:** the MCP server's `check_launch` and `check_launch_ready` tools

**Check your live site too.** `npx reviewmap ship --url your-site.com` asks your deployed site for the files bots look for
all day (`/.env`, `/.env.local`, `/.git/HEAD` and a few more) and reads the JavaScript your home page loads for secret keys.
It's a handful of ordinary requests, the same as opening those URLs in a browser, and it only reports a file when the
response proves it's really there (a single-page app that answers every URL with its home page doesn't count).
Only use it on sites you own.

The [launch check page](https://yuvraj-ships.github.io/reviewmap/#/ship) lists the 14 things people try on a new app
the day it goes online, and which check covers each one.

### How sure it is, and "this is fine"

Rules read code; they can't run it. So every problem says how sure it is:

- **Certain:** the code plainly does it (a Stripe secret key in the code, a table with Row Level Security off).
- **Likely:** very probably a problem. Read the line to be sure.
- **Worth a look:** depends on code or settings it can't see (a check in your middleware, HTML that may be cleaned elsewhere).

When you've checked one and it's fine, mark it, with a reason, so it stops counting against your score and the next person knows why:

- **Web:** click **It's fine** on the problem. It's remembered in that browser, and **Copy for .reviewmap.json** gives you the lines to commit.
- **Terminal:** `npx reviewmap ship --fine 3 --reason "prices are looked up again in priceOf()"` marks problem 3 in `.reviewmap.json`.
- **VS Code:** use the quick fix (the light bulb) on the line.

Marked problems are listed under "Marked as fine" in every report, so nothing is hidden silently.

### Ready-made fixes

Some problems have one safe fix, so the check writes it for you instead of only giving you a prompt:

- `.env` files git doesn't ignore: adds `.env*` and `!.env.example` to `.gitignore`
- Supabase tables without Row Level Security: turns it on, with policies so each user sees and changes only their own rows (only when it can tell which column holds the owner)
- Policies that let anyone write: replaces them with owner-only ones, and keeps reads as they were
- Views that skip Row Level Security: `security_invoker = true`
- `security definer` functions anyone can call: only the server can call them now
- A Next.js version whose middleware can be skipped: the fixed version of the same major release
- Misspelled packages: the real name, in `package.json` and in your imports

Database fixes go into one new migration file; your old migrations are never edited. Everything else still has a prompt
for your AI tool.

- **Web:** open **Ready-made fix** on a problem to see the change, or **Download fixes** for one `.patch` file, then run `git apply reviewmap-fixes.patch`.
- **Terminal:** `npx reviewmap ship --fix` applies them and tells you what to do next (like `npm install` or `supabase db push`). `--format patch` prints them without changing anything.

Read the change before you commit it, like any other change.

### What will the AI cost?

`npx reviewmap bill` finds every AI call in your app (OpenAI, Anthropic, Gemini, the Vercel AI SDK and more), works out
which model it uses, and gives you a rough monthly bill:

```text
Rough monthly AI bill: $335
At 1,000 users a day, each using every AI feature 2 times a day.

app/api/generate/route.ts:7  gpt-5
   $4.66 per 1,000 calls · $279 a month

If someone abuses it: up to $482 a day (one script, one request a second)
   app/api/generate/route.ts:7 has no rate limit, so one person with a script can call it as often as they like.
```

Change the traffic with `--users 1000 --calls 2`. The web report shows the same estimate with boxes you can change.
It's a rough number: it assumes about 500 tokens in and 400 out per call, at standard prices (the date they were
checked is printed with it). Models it doesn't know are listed, not guessed.

### Will it break?

Some problems don't get your app hacked, they just break it for real people on real phones. `npx reviewmap break`
(and the "Will it break?" section of the web report) looks for:

- **Double charges.** Stripe payments, refunds and transfers created without an idempotency key, so a retry charges twice
- **Webhooks that run twice.** Stripe resends webhooks; a handler that adds credits every time gives them twice
- **Double taps.** A pay or order button that stays clickable while its request runs
- **Time limits.** AI routes that wait for the whole answer, on hosts that stop requests after a time limit
- **Bad connections.** Pages that fetch with no error handling, so they spin forever or crash on weak signal
- **No timeout.** Server code that waits forever when another service is slow
- **Work that silently doesn't happen.** Database writes and emails not awaited in serverless handlers
- **Out-of-order answers.** Requests in useEffect that aren't cancelled, so an old answer can replace a new one

It also gives you a short list to try by hand before launch (slow 4G, airplane mode mid-submit, pay and lock your
phone, resend a webhook), picked for your app. `--format markdown` prints it as a checklist for an issue or PR. These
don't change the launch check score.

### Ready to launch?

Not security: the things people notice in the first minute. `npx reviewmap ready` (and the "Ready to launch?" section
of the web report) gives you a percentage and checks for:

- **A real page title**, not "Vite + React" or "Create Next App", and a description that isn't "Generated by create next app"
- **A picture when the link is shared** (`og:image`), so posts on X, WhatsApp and LinkedIn don't show a plain grey link
- **Your own favicon**, a viewport tag so it works on phones, and a friendly "page not found"
- **A privacy policy** when you collect logins, emails, payments or analytics, and **terms** when you take payments
- **Error tracking**, so you hear about errors your users hit, and **analytics**, so you know if anyone came
- **robots.txt or a sitemap**, an **.env.example**, and **a way to reach you**

`--format prompt` gives one prompt that adds everything missing; `--fail-under 80` fails CI below 80%. Website-only
items are skipped for APIs. It doesn't change the launch check score.

### Ready for the app stores?

For phone apps, `npx reviewmap ready` checks what Google Play and App Review reject most often:

- **A real app ID**, not `com.example` (Play refuses it, and it can never change after release)
- **Release builds signed with your own key**, not the debug key new Flutter and React Native projects use
- **Google Play's target API level** (Android 16, API 36, for new apps and updates since 31 August 2026)
- **A real name under the icon** (not `my_app`) and **your own icon**
- **Account deletion inside the app** when people can sign up (Apple 5.1.1(v), and Google Play)
- **Sign in with Apple** when the iOS app offers Google or Facebook login (Apple 4.8)
- **iOS permission messages** for the camera, photos, location, microphone, contacts and Face ID packages you use (missing ones crash the app and get it rejected)
- **An iOS privacy manifest** (`PrivacyInfo.xcprivacy`)
- **A privacy policy**, crash reporting, analytics, a way to reach you, and a friendly message when there's no internet

The [launch check page](https://yuvraj-ships.github.io/reviewmap/#/ship) has a Flutter example report next to the web one.

### Why was my app rejected?

App Review or Google Play said no, and the message is hard to read. Open
[Why was my app rejected?](https://yuvraj-ships.github.io/reviewmap/#/rejected), paste the message and add your app's
folder or public GitHub link. For each point you get:

- **what it means** in plain words, with a link to the official page
- **where it comes from**: *Found in your code*, *Probably this* (the code fits the message, but check it), or *Not in your code* (screenshots, test accounts, forms), with the steps to do by hand
- **the file and line**, a fix, and a prompt for your AI tool
- **a draft answer to the reviewer**, with [brackets] for you to fill in

It also lists other things in the code that could be the next rejection. It knows both stores, and Flutter, React Native,
Expo, Android and iOS apps: payments and restore buttons, paywalls, account deletion, login, permission messages,
restricted Android permissions, tracking, AI data sharing, placeholder text, website-only apps, and report and block for
apps where people post. The rules were written from the official policies, last read on 21 December 2026. Only the
reviewer knows the reason for sure, so nothing here promises an approval.

```sh
npx reviewmap rejected                            # what in the code could get it rejected
npx reviewmap rejected --message message.txt      # explain the message and look for the cause
npx reviewmap rejected -m message.txt -f reply    # a draft answer to the reviewer
```

No AI, and your message and code stay on your computer.

### Can a stranger read your data? (break-in test)

Reading code can only guess whether your database is open. The break-in test asks it. If your project has a Supabase URL
and public key, or a Firebase config, click **Try to break in** on the report (or run `npx reviewmap ship --probe`). It
asks your database, not logged in, what a stranger could get with the public key your app already ships:

- each table: how many rows anyone can read, and which personal columns (email, phone, address…) they include
- storage buckets anyone can list
- Firebase: an open Realtime Database, readable Firestore collections, a listable storage bucket
- sign-ups that don't need a confirmed email

It only counts. Rows are counted with HEAD requests and count queries, so no data is downloaded, and nothing is written
or deleted. The requests go straight from your browser or terminal to your database. Only run it on projects you own;
the website asks you to confirm that first. The example report uses a pretend database.

### Share your result

**Copy share link** on the report makes a link that opens your result for anyone: the score, each problem and the checks.
The result is packed into the part of the link after the `#`, which browsers never send to a server, so nothing is
uploaded and the link works forever. It never has code in it. File paths and routes are left out unless you tick
"Include file names", which is meant for sending to your team, not for posting. **Post on X** opens a post with the
link ready.

**Save image** (or **Copy image**) makes a 1200×630 picture of your score for X, Threads or LinkedIn: the score, the
verdict, how many problems of each kind, and whether your AI agent can break anything. It's drawn in your browser and
has no code, file names or keys in it. It says "My app" unless you tick the box to include the project name.

### Badge

`npx reviewmap ship --format badge` (or **Copy badge** on the web report) gives you Markdown for your README:

[![Launch check: passed 100/100](https://img.shields.io/badge/launch_check-passed_100%2F100-brightgreen)](https://yuvraj-ships.github.io/reviewmap/#/ship)

It shows what the check found when you ran it. It isn't a guarantee, and it doesn't update by itself.

**A badge that keeps itself up to date.** Add this workflow to a public repo. On every push to your main branch it runs
the launch check on the whole project and saves the result to a branch called `reviewmap-badge` (one small file, replaced
each time, so it never adds to your history):

```yaml
# .github/workflows/launch-badge.yml
name: Launch check badge
on:
  push:
    branches: [main]
permissions:
  contents: write
jobs:
  badge:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: yuvraj-ships/reviewmap@v1
        with:
          badge: true
```

Then put this in your README, with your own name and repo:

```markdown
[![Launch check](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2FOWNER%2FREPO%2Freviewmap-badge%2Fbadge.json)](https://yuvraj-ships.github.io/reviewmap/#/ship)
```

The first run prints the exact line in the job summary. To host the badge file yourself, use
`npx reviewmap ship --format badge-json`.

### Block a deploy that isn't safe

Run the launch check before your build, so a leaked key or an open database stops the deploy instead of reaching users.

**Vercel or Netlify:** set the build command to

```bash
npx reviewmap ship --offline --fail-on critical && npm run build
```

**GitHub Actions:**

```yaml
- uses: actions/checkout@v4
- uses: actions/setup-node@v4
  with: { node-version: 22 }
- run: npx reviewmap ship --fail-on high
```

`--fail-on` takes `low`, `medium`, `high` or `critical`. Problems marked as fine in `.reviewmap.json` don't count.
Add `--url https://your-site.com` to a job that runs after the deploy to check the live site too.

**GitHub's Security tab.** `--format sarif` writes the launch check as SARIF, so every problem shows up under
Security → Code scanning, with its severity, next to the other tools your team uses:

```yaml
permissions:
  security-events: write
steps:
  - uses: actions/checkout@v4
  - uses: actions/setup-node@v4
    with: { node-version: 22 }
  - run: npx reviewmap ship --format sarif > launch-check.sarif
  - uses: github/codeql-action/upload-sarif@v3
    with: { sarif_file: launch-check.sarif }
```

### Stop a secret before it's committed

```bash
npx reviewmap precommit --install
```

adds a pre-commit hook (it keeps any hook you already have, and works with Husky's `core.hooksPath`). Every commit then
checks the staged files, offline, in about a second, and stops if it would add a secret key, a filled-in `.env` file, a
private key or a database file. Nothing has left your machine yet, so there's nothing to rotate. `--uninstall` takes it
out; `git commit --no-verify` skips it once.

It also knows what *looks* scary but is fine, like the Supabase anon key or the Firebase web API key, and tells you
what it can't see (like the variables in your hosting dashboard) so you can check those by hand.
To silence a line on purpose, add a comment with `reviewmap-ignore` and a reason on that line or the line above.

## Did the AI cheat?

Coding agents want the tests to go green. Sometimes they get there the wrong way. `npx reviewmap cheat` checks what
your agent changed for:

- **Tests switched off:** `.skip`, `xit`, `@pytest.mark.skip`, deleted test files, tests excluded in the runner config
- **Tests that check less:** `toEqual` swapped for `toBeTruthy`, assertions deleted, `expect(true).toBe(true)`
- **Tests edited to match a bug:** the expected value changed instead of the code
- **Code that knows it's being tested:** `if (NODE_ENV === 'test')`, or returning the exact value a test checks for
- **Errors hidden:** `@ts-ignore`, `eslint-disable`, empty `catch` blocks, `any` everywhere
- **Checks turned off:** `"strict": false`, `ignoreBuildErrors`, lint rules set to off, a lower coverage bar
- **CI made to pass:** `|| true`, `continue-on-error`, test steps removed, `--no-verify`, hooks deleted
- **Placeholders:** "simplified for now", "in a real app you would…", not implemented

```bash
npx reviewmap cheat                    # uncommitted work and this branch
npx reviewmap cheat --format prompt    # a message to paste back into your agent
npx reviewmap cheat --fail-on high     # for a pre-commit hook or CI
```

Or [paste a diff or a PR link in the browser](https://yuvraj-ships.github.io/reviewmap/#/cheat). The GitHub Action adds
a "Did the AI cheat?" section to its comment when it finds something, and agents can check themselves with the
MCP tool `check_my_work`. If a finding is intended, add a `reviewmap-ignore` comment on that line or the line above.

## Seatbelt for Claude Code

```bash
npx reviewmap seatbelt --install
```

This adds two hooks to `.claude/settings.json` in your project (`--user` for every project):

- **Before every command or file write**, it blocks the few things that can't be undone or that leak secrets:
  `rm -rf` on the project, home folder or `.git`, force pushes, `git reset --hard`, `git clean`, `--no-verify`,
  `DROP TABLE` and database resets, `terraform destroy`, `npm publish` and production deploys, `curl | bash`, `sudo`,
  reading `.env` or SSH keys into the chat, writing a real API key into code, and writing `.env` when it isn't in `.gitignore`.
  It also stops `npm install` / `pip install` of packages that don't exist, were published in the last few weeks
  with almost no users, or are a misspelling of a popular package.
  The agent is told why and asked to hand the step to you.
- **When the agent says it's done**, it runs the cheat check on the uncommitted changes. If the agent skipped a test,
  weakened an assertion or loosened CI, it is sent back to fix it (once, so it never loops).

Everything else runs as normal. Try a command with `npx reviewmap seatbelt --try "git push -f"`, and remove it with
`npx reviewmap seatbelt --uninstall`. Installing reviewmap as a dev dependency makes the hooks start faster.

## Pull request helpers

Three things for the person opening the pull request, all worked out from the diff:

- **Did it stay on task?** Give it what the change was meant to do (the issue, or the prompt you gave your agent) and it lists
  files that share nothing with the task and that nothing related uses: the drive-by refactor, the reformatted file,
  the config tweak nobody asked for. Tests, imports and dependency files that go with the work are not flagged.
- **A PR description.** What changed in each area, new and removed functions, dependency updates with versions,
  database changes, tests, and where reviewers should look first. It leaves a "Why" section for you.
- **Split it.** Past about 400 lines, reviewers skim. It proposes smaller pull requests in a sensible order
  (moves and formatting, dependencies, database, shared code, each area with its tests, config, docs)
  and gives you the git commands to make them as stacked branches.

```bash
npx reviewmap scope --task "let support staff refund an order"
npx reviewmap describe            # Markdown, ready for the PR body
npx reviewmap describe --title    # a suggested title
npx reviewmap split               # is it too big? how to split it
npx reviewmap split --commands    # git commands that make the branches
```

With the GitHub CLI: `gh pr create --title "$(npx reviewmap describe --title)" --body "$(npx reviewmap describe)"`.

They're also tabs in the web app, MCP tools for agents (`check_scope`, `describe_changes`, `plan_split`), and part of
the Action's comment. Scope is checked against the pull request's own title and description.
It's word matching, not AI, so it explains every call and won't flag anything when the task matches no file at all.

## Seven ways to use it

| | Good for |
| --- | --- |
| [Web app](#web-app) | Pasting a diff or a public PR link and clicking around the map |
| [VS Code](#vs-code) | Your branch in review order while you work, with flags on the lines |
| [GitHub Action](#github-action) | A comment on every pull request, so reviewers start in the right place |
| [GitLab](#gitlab) | The same comment on merge requests, self-hosted too, with the map as a pipeline artifact |
| [Command line](#command-line) | Checking your own branch before you push, or failing CI on critical changes |
| [MCP server](#mcp-server) | Letting Claude Code, Cursor and other agents check their own work |
| [Browser extension](#browser-extension) | A button on GitHub PR pages that opens the map |

### Web app

Paste the output of `git diff`, drop a `.patch` file, or paste a public GitHub PR link. You get:

- **A risk map.** Every changed file is a tile. Bigger means more lines changed, redder means more risk.
- **A review order.** Riskiest files first, with a checkbox for each. `j` / `k` to move, `x` to mark reviewed.
- **Reasons, not scores.** Every flag says what it is, why it matters and what to check.
- **The diff, annotated**, with risky lines highlighted.
- **A checklist** you can copy as Markdown into the PR.
- **PR description, Split and Scope tabs.** See [Pull request helpers](#pull-request-helpers).
- **Noise skipped.** Lockfiles, generated files, renames and whitespace-only changes are folded away.

Link straight to a public PR with `https://yuvraj-ships.github.io/reviewmap/#/pr/OWNER/REPO/NUMBER`.
For PR links it also reads the repo's [`.reviewmap.json`](#your-own-settings-reviewmapjson), and if someone already reviewed the PR,
it offers to show only what changed since that review.

### VS Code

**[Install Review Map for VS Code](https://marketplace.visualstudio.com/items?itemName=yuvraj-ships.reviewmap)**, or search "Review Map by Ships Free" in the Extensions panel.

A **Review Map** sidebar lists the files your branch changes, riskiest first, with each flag on the line it's about
(squiggles and the Problems panel). "Did the AI cheat?" findings sit at the top. The status bar shows the overall level,
and the command palette has the scope check, PR description, split plan, checklist, "since my last review",
the launch check and the Claude Code seatbelt. It updates when you save. See [vscode/](vscode/).

To build it yourself, run `npm run package:vscode` and `code --install-extension vscode/reviewmap-<version>.vsix`.

### GitHub Action

```yaml
# .github/workflows/reviewmap.yml
name: Review Map
on: pull_request

permissions:
  contents: read
  pull-requests: write

jobs:
  map:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: yuvraj-ships/reviewmap@v1
```

It posts one comment with the review order and checklist and updates the same comment on every push.
It marks the riskiest lines in the Files changed tab and writes the report to the job summary.

With `actions/checkout` before it, the comment also has the launch check, "Will it break?" and the AI calls (with a
rough cost) for the files the pull request changes, so a leaked key or an open database is caught in review, not after
launch. Problems in files the pull request doesn't touch are left out. The files are only read, never run. Without
checkout it still works from the diff alone.

| Input | Default | |
| --- | --- | --- |
| `fail-on` | `none` | Fail the check at this level: `low`, `medium`, `high` or `critical` |
| `comment` | `true` | Post the comment |
| `annotations` | `true` | Mark risky lines in the diff |
| `sarif` | | Also write a SARIF file to this path, for `github/codeql-action/upload-sarif` |
| `map` | | Also write the full map to this path, as one HTML file (see below) |
| `scope` | `true` | List files that don't look related to the PR title and description |
| `split` | `true` | Suggest how to split pull requests that are too big to review well |
| `describe` | `true` | When the PR has no description, include a drafted one in the comment |
| `launch-check` | `true` | Launch check, "Will it break?" and AI costs for the changed files (needs `actions/checkout`) |
| `token` | `github.token` | |

Outputs: `level`, `minutes`, `files-to-review`, `flags`, `out-of-scope`, `launch-findings`, `blocked`.

**The full map as a file.** Private repositories can't use the web app's map link, and maybe you don't want another website
involved. Set `map` and upload the file, and the comment links to it in the run's artifacts:

```yaml
      - uses: yuvraj-ships/reviewmap@v1
        with:
          map: review-map.html
      - uses: actions/upload-artifact@v7
        if: ${{ !cancelled() }}
        with:
          path: review-map.html
          archive: false
```

It's one HTML file with everything inside, and its Content-Security-Policy blocks every connection, so it works offline
and sends nothing. It contains the pull request's diff, so anyone who can download the run's artifacts can read that.
`archive: false` lets it open in the browser instead of downloading as a zip.

Pull requests from forks get a read-only token, so there's no comment for those. The report is still in the job summary.

**Since the last review.** Once someone has reviewed the pull request, the comment starts with what changed after that review,
file by file. It compares the reviewed changes with the current ones, so a rebase or a merge from main doesn't show up as new work.

The Action reads `.reviewmap.json` from the base branch, not from the pull request, so a pull request can't loosen its own checks.

### GitLab

Works on gitlab.com and on your own GitLab. Every merge request gets one comment that is updated on every push, with the same
parts as the GitHub Action's, following the [`.reviewmap.json`](#your-own-settings-reviewmapjson) on the target branch. The
full map is kept as an offline HTML file in the job's artifacts, so nothing points to an outside web app.

**1. A token to comment with.** GitLab's own `CI_JOB_TOKEN` can't post comments. Create a project access token (or a group one,
for many projects) with the `api` scope and the Reporter role, or Developer if you use `team.reviewers`. Save it as the CI/CD
variable `REVIEWMAP_TOKEN`: **masked**, and **not protected**, because protected variables are hidden from most merge requests.
Anyone who can push a branch can use the variables its pipeline gets, so don't reuse a token that can do more.

**2. The job.** In your `.gitlab-ci.yml`:

```yaml
include:
  - remote: https://raw.githubusercontent.com/yuvraj-ships/reviewmap/v1/gitlab/template.yml
```

It adds a `reviewmap` job in the `test` stage that clones this repository and runs [`gitlab/index.mjs`](gitlab/index.mjs). There's nothing to install.
If your GitLab or its runners can't reach GitHub, or you'd rather decide yourself when to update, mirror this repository
into your GitLab and use that:

```yaml
include:
  - project: tools/reviewmap
    file: gitlab/template.yml

reviewmap:
  variables:
    REVIEWMAP_REPO: https://gitlab-ci-token:${CI_JOB_TOKEN}@gitlab.example.com/tools/reviewmap.git
```

For a private mirror, add your projects to its job token allowlist (Settings → CI/CD → Job token permissions).

| Variable | Default | |
| --- | --- | --- |
| `REVIEWMAP_TOKEN` | | The token from step 1. Without it there's no comment, but the report and the rules still work |
| `REVIEWMAP_REPO`, `REVIEWMAP_REF` | this repository, `v1` | Where the job gets Review Map, and which branch or tag |
| `REVIEWMAP_ARGS` | | `--fail-on high`, `--no-comment`, or `--skip` with any of `since,scope,split,describe,launch-check,reviewers` |

**The full map.** The comment links to it, and it's listed as "Review Map" on the merge request. It's one file that works everything out in your
browser and may not connect to anything. With GitLab Pages on your instance it opens directly (for private projects, Pages
access control has to be on too). Otherwise GitLab offers it as a download, and it works the same from disk. It contains the diff, so
whoever can see the job's artifacts can read that code.

**When the job fails.** It fails when the [team rules](#team-rules) block the merge request. If something else went wrong, like a comment
that couldn't be posted, it ends with a warning (exit code 2) and doesn't stop the merge. To enforce the rules, turn on "Pipelines must succeed" in the project's
merge request settings.

Good to know: GitLab Free allows one reviewer per merge request, and groups can't be reviewers, so they are only mentioned.
Only people who may edit the bot's comment (Maintainers) can tick the checklist. Merge requests from forks don't get the token, so there's no comment for those.

### Team rules

Put the rules your team agrees on in `.reviewmap.json`, and the GitHub Action and the GitLab job apply them to every pull or merge request:

```json
{
  "team": {
    "reviewers": [
      { "paths": ["src/billing/**"], "people": ["alice", "acme/payments"], "when": "high" }
    ],
    "checklists": [
      { "paths": ["db/migrations/**"], "items": ["Tried the migration on a copy of production", "Has a way back"] }
    ],
    "block": { "level": "critical", "launch": "high", "cheat": "high", "breaks": "high" }
  }
}
```

- **reviewers:** when a file matching `paths` changes and is rated at least `when` (default `high`), the Action asks those
  people to review and names them in the comment. Use a GitHub or GitLab username, or `org/team` for a team. The author is never asked.
- **checklists:** things to check by hand when matching files change. They show as tick boxes in the comment, and ticks
  stay ticked when the comment updates.
- **block:** fail the check when the change is rated at least `level`, or the launch check, "Did the AI cheat?" or
  "Will it break?" finds a problem at least that bad in the changed files. The comment says why. Make the check required
  in branch protection to stop the merge.

Asking for reviewers needs `pull-requests: write`, and the people need access to the repo. Teams need a token that can read the org.

### Command line

```bash
npx reviewmap                    # this branch vs the default branch, including uncommitted and new files
npx reviewmap --staged           # only what's staged
npx reviewmap --base v1.2.0      # compare with any branch, tag or commit
git show | npx reviewmap -       # any diff on stdin
npx reviewmap --pr https://github.com/owner/repo/pull/123
npx reviewmap ship               # launch check for the whole project
npx reviewmap ship --url my.app  # ...and check the live site for an exposed .env, .git or keys
npx reviewmap cheat              # did the AI cheat?
npx reviewmap seatbelt --install # seatbelt for Claude Code
npx reviewmap scope --task "..." # files that don't look related to the task
npx reviewmap describe           # a PR description
npx reviewmap split              # how to split a big change
npx reviewmap --mark             # review, then remember this commit as reviewed
npx reviewmap --since last       # only what changed since you ran --mark
npx reviewmap --since abc1234    # only what changed since that commit
```

`--format markdown|json|sarif` changes the output. `--fail-on high` exits with code 1 when the change reaches that level,
which makes a useful pre-push hook:

```bash
npx reviewmap --fail-on critical
```

Needs Node 22.13 or newer. No dependencies.

### MCP server

Coding agents can run Review Map on their own changes before handing them to you.

```bash
claude mcp add reviewmap -- npx -y reviewmap mcp
```

For Cursor, VS Code and other clients, add this to their MCP config:

```json
{ "mcpServers": { "reviewmap": { "command": "npx", "args": ["-y", "reviewmap", "mcp"] } } }
```

Tools: `review_changes` (the current repo, like the CLI, with an optional `since` commit), `review_diff` (any diff text), `check_launch` (the launch check for the whole project), `check_launch_ready` (title, link preview, privacy policy and the rest), `check_will_it_break`, `estimate_bill` (a rough monthly AI bill), `check_my_work` (did I cheat?), `check_scope` (did I stay on task?), `describe_changes` (a PR title and description), `plan_split` and `list_rules`.

### Browser extension

Adds a **Review map** button to GitHub pull requests. It needs no permissions and only reads the page URL.
See [extension/](extension/) to load it in Chrome, Edge or Firefox.

## Your own settings: .reviewmap.json

Put a `.reviewmap.json` in the root of your repo. Every part is optional.

```json
{
  "ignore": ["docs/**", "*.snap", "vendor/"],
  "rules": { "todo-added": "off", "new-dependency": "high", "placeholder": "off" },
  "watch": {
    "db/migrations/**": "high",
    "src/billing/refund.ts#refund": { "level": "critical", "note": "Nobody can be refunded twice" }
  },
  "custom": [
    {
      "id": "no-direct-db",
      "title": "Talks to the database directly",
      "why": "Routes should go through the repository layer so permissions are checked.",
      "pattern": "db\\.query\\(",
      "paths": ["src/routes/**"],
      "severity": "high"
    }
  ],
  "allow": [
    { "check": "money", "path": "app/api/checkout/route.ts", "reason": "Prices are looked up again in priceOf()" }
  ],
  "team": { "block": { "launch": "critical" } }
}
```

| Setting | What it does |
| --- | --- |
| `onlyMyRules` | `true` rates changes by this file alone. See [Only your own rules](#only-your-own-rules). |
| `ignore` | Paths to skip everywhere. Patterns work like `.gitignore`. |
| `rules` | Turn a check `off`, or set it to `low`, `medium`, `high` or `critical`. Works for review checks, "Did the AI cheat?" and the launch check. |
| `watch` | Paths, functions and classes your team cares about. Any change there is rated at least this level. See [Watch one function](#watch-one-function). |
| `custom` | Your own checks: a regular expression tested on each added line (`"on": "del"` for removed lines), optionally only in some `paths`. |
| `allow` | Launch check problems you've checked and marked as fine: a `check` id, optionally a `path` (pattern) and part of the `title`, and a `reason` (required). |
| `team` | Reviewers to ask, checklists and block rules for pull requests. See [Team rules](#team-rules). |

Rule ids are in [`src/core/rules.ts`](src/core/rules.ts) and [`src/core/cheat.ts`](src/core/cheat.ts), and every finding shows its id in `--format json`. Mistakes in the file are
reported as warnings and the rest still applies. The CLI, MCP server, Action, GitLab job and web app all read it.

### Watch one function

Add `#name` to a path in `watch` to follow one function, class or constant instead of the whole file, and a `note` to say what to check when it changes:

```json
{
  "watch": {
    "src/billing/refund.ts#refund": { "level": "critical", "note": "Nobody can be refunded twice" },
    "app/orders.py#Orders.cancel": "high",
    "src/**#isAdmin": "critical",
    "src/billing/**": { "level": "high", "note": "Ask the payments team" }
  }
}
```

- `Orders.cancel` is one method of a class. `src/**#isAdmin` finds the function in any file under `src`.
- Changes to the rest of the file don't count. A changed decorator or annotation right above the function does.
- If watched code moves to another file, it's flagged in its new place too, with how much of it changed on the way. Once that's merged, update the path in `watch`.
- If the name isn't in the file any more, you get a small notice instead of silence.

It works by name in most languages with functions (JavaScript, TypeScript, Python, Go, Java, Kotlin, C#, C and C++, Rust, Ruby, PHP, Swift, SQL), without a full parser, so unusual formatting can be missed.
With a pasted diff there's no file to read, and a change deep inside a long method can be missed.

### Only your own rules

Already know which parts of your project are dangerous? Turn the built-in checks off and let your own list decide:

```json
{
  "onlyMyRules": true,
  "watch": {
    "src/billing/**": "critical",
    "src/auth/session.ts#createSession": { "level": "high", "note": "Sessions must expire" }
  },
  "rules": { "secret-in-code": "critical" }
}
```

Only `watch`, `custom` and the built-in checks you list under `rules` count. A file gets the level of the strictest one that matches, and everything else is "Glance".
The report says that it was rated this way, so nobody mistakes a quiet report for a full check. "Did the AI cheat?" and the launch check still run and are shown separately, but don't change the rating.

### Moved code

When a block of code moves to another file, or to another place in the same file, the report says where it came from and how many lines changed on the way, so you can compare it instead of reading it as new.
It needs at least 4 lines that say something: imports, comments and brackets don't count. It never lowers a rating, because code that was fine in one place can be wrong in another.

## What it checks

50 checks across security, data, money, tests, error handling, dependencies, CI and config, API changes and code hygiene.
A few examples:

| Check | Why |
| --- | --- |
| Looks like a secret | Keys and tokens in code stay in git history for good |
| SQL built from strings | How SQL injection happens |
| Changes login or permission code | Small mistakes here let the wrong people in |
| Deletes data or tables | `DROP` and unfiltered `DELETE` can't be undone |
| A test was switched off | Skipped tests stop protecting you |
| Errors are silently ignored | Empty catch blocks hide failures |
| Install script added | Runs on every machine that installs the package |
| `pull_request_target` trigger | Runs fork code with access to your secrets |
| Repeated block of code | Copies drift apart; a common trait of generated code |

Documents such as `README.md` are only checked for secrets and new TODOs, because mentioning something risky isn't doing it.

Every rule is plain data in [`src/core/rules.ts`](src/core/rules.ts). The same diff always gives the same result,
everywhere: the web app, the Action, the CLI and the MCP server share one engine.

## Privacy

The web app runs in your browser. Its Content-Security-Policy only allows connections to itself, GitHub, npm and PyPI
(for PR and repo links, and package-name lookups), so your code can't be sent anywhere else. The launch check (web and CLI) and the seatbelt look package names up on npm and PyPI to catch made-up packages; only the names are sent, and `--offline` turns it off. `ship --url` sends ordinary GET requests to the site you name, and nothing else. Otherwise the CLI and MCP server only call GitHub when you pass `--pr`.
The Action talks only to the GitHub API of your own repository, and the GitLab job only to your own GitLab.

## Develop

```bash
git clone https://github.com/yuvraj-ships/reviewmap.git
cd reviewmap
npm install
npm run dev          # web app
npm test
npm run build:node   # CLI to lib/, Action to action/, GitLab job to gitlab/
npm run package:vscode   # the VS Code extension as a .vsix in vscode/
```

## Next

- [ ] VS Code: apply the ready-made fixes, and show the AI bill and "Will it break?" in the editor

Ideas and bug reports are welcome in [issues](https://github.com/yuvraj-ships/reviewmap/issues).

## About

Made by [Ships Free](https://github.com/yuvraj-ships), who also made [OpenStatement](https://github.com/yuvraj-ships/Openstatement)
and [Unwrapped](https://github.com/yuvraj-ships/Unwrapped). MIT licence.
