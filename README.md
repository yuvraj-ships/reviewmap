# reviewmap

Know where to look before you read the diff.

Review Map ranks every change in a pull request by risk and tells you why: a removed permission check,
a migration that drops a column, a test someone switched off, a secret in the code. No AI, no account,
and your code isn't uploaded anywhere.

It also has a **launch check**: drop your whole project and find out if it's safe to put online.

**[Try it in the browser](https://yuvraj-ships.github.io/reviewmap/)** · [Launch check](https://yuvraj-ships.github.io/reviewmap/#/ship) · [Example launch report](https://yuvraj-ships.github.io/reviewmap/#/ship/example)

[![CI](https://github.com/yuvraj-ships/reviewmap/actions/workflows/ci.yml/badge.svg)](https://github.com/yuvraj-ships/reviewmap/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/reviewmap?color=ffd60a)](https://www.npmjs.com/package/reviewmap)
[![License: MIT](https://img.shields.io/badge/license-MIT-ffd60a.svg)](LICENSE)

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
- **Surprise AI bills.** AI calls from the browser, AI routes with no rate limit
- **Injection, logins and settings.** SQL built from user input, raw HTML, hard-coded passwords, browser-only admin checks, debug mode, open CORS
- **Data in the wrong place.** Database files, dumps and private keys in the repo or in a public folder

Every problem is explained in plain words, with steps to fix it and **a prompt you can paste into your AI tool**.
One button copies a single prompt that fixes everything, most important first. Secret values are always masked.

Three ways to run it:

- **In the browser:** [drop your project folder](https://yuvraj-ships.github.io/reviewmap/#/ship) or paste a public GitHub repo link. Nothing is uploaded.
- **In a terminal:** `npx reviewmap ship` (add `--format prompt` to get the fix-everything prompt, or `--fail-on high` for CI)
- **From your coding agent:** the MCP server's `check_launch` tool

It also knows what *looks* scary but is fine, like the Supabase anon key or the Firebase web API key, and tells you
what it can't see (like the variables in your hosting dashboard) so you can check those by hand.
To silence a line on purpose, add a comment with `reviewmap-ignore` and a reason on that line or the line above.

## Five ways to use it

| | Good for |
| --- | --- |
| [Web app](#web-app) | Pasting a diff or a public PR link and clicking around the map |
| [GitHub Action](#github-action) | A comment on every pull request, so reviewers start in the right place |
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
- **Noise skipped.** Lockfiles, generated files, renames and whitespace-only changes are folded away.

Link straight to a public PR with `https://yuvraj-ships.github.io/reviewmap/#/pr/OWNER/REPO/NUMBER`.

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
      - uses: yuvraj-ships/reviewmap@v1
```

It posts one comment with the review order and checklist and updates the same comment on every push.
It marks the riskiest lines in the Files changed tab and writes the report to the job summary.
It reads the diff through the GitHub API, so it never runs code from the pull request.

| Input | Default | |
| --- | --- | --- |
| `fail-on` | `none` | Fail the check at this level: `low`, `medium`, `high` or `critical` |
| `comment` | `true` | Post the comment |
| `annotations` | `true` | Mark risky lines in the diff |
| `sarif` | | Also write a SARIF file to this path, for `github/codeql-action/upload-sarif` |
| `token` | `github.token` | |

Outputs: `level`, `minutes`, `files-to-review`, `flags`.

Pull requests from forks get a read-only token, so there's no comment for those. The report is still in the job summary.

### Command line

```bash
npx reviewmap                    # this branch vs the default branch, including uncommitted and new files
npx reviewmap --staged           # only what's staged
npx reviewmap --base v1.2.0      # compare with any branch, tag or commit
git show | npx reviewmap -       # any diff on stdin
npx reviewmap --pr https://github.com/owner/repo/pull/123
npx reviewmap ship               # launch check for the whole project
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

Tools: `review_changes` (the current repo, like the CLI), `review_diff` (any diff text), `check_launch` (the launch check for the whole project) and `list_rules`.

### Browser extension

Adds a **Review map** button to GitHub pull requests. It needs no permissions and only reads the page URL.
See [extension/](extension/) to load it in Chrome, Edge or Firefox.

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

Every rule is plain data in [`src/core/rules.ts`](src/core/rules.ts). The same diff always gives the same result,
everywhere: the web app, the Action, the CLI and the MCP server share one engine.

## Privacy

The web app runs in your browser. Its Content-Security-Policy only allows connections to itself and GitHub
(for PR and repo links), so your code can't be sent anywhere else. The CLI and MCP server only call GitHub when you pass `--pr`.
The Action talks only to the GitHub API of your own repository.

## Develop

```bash
git clone https://github.com/yuvraj-ships/reviewmap.git
cd reviewmap
npm install
npm run dev          # web app
npm test
npm run build:node   # CLI to lib/, Action to action/
```

## Next

- [ ] Custom rules and weights per repo (`.reviewmap.json`)
- [ ] "What changed since my last review"
- [ ] Share a report by link, with nothing uploaded
- [ ] More rule packs for specific languages and frameworks

## About

Made by [Ships Free](https://github.com/yuvraj-ships), who also made [OpenStatement](https://github.com/yuvraj-ships/Openstatement)
and [Unwrapped](https://github.com/yuvraj-ships/Unwrapped). MIT licence.
