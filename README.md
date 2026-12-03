# reviewmap

Know where to look before you read the diff.

Paste a pull request and Review Map ranks every change by risk and tells you why: a removed permission check,
a migration that drops a column, a test someone switched off, a secret in the code. It runs in your browser.
No AI, no account, and your code isn't uploaded.

**[Try it](https://yuvraj-ships.github.io/reviewmap/)** · [See a sample report](https://yuvraj-ships.github.io/reviewmap/#/sample/refund)

[![CI](https://github.com/yuvraj-ships/reviewmap/actions/workflows/ci.yml/badge.svg)](https://github.com/yuvraj-ships/reviewmap/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-ffd60a.svg)](LICENSE)

## Why

Code now gets written faster than people can review it. In 2026 surveys, 38% of developers say AI-written code is harder
to review than a colleague's, and 38% of reviewers say they don't know which changes need a closer look.
Review Map answers that one question: where should I spend my attention?

## What you get

- **A risk map.** Every changed file is a tile. Bigger means more lines changed, redder means more risk.
- **A review order.** Riskiest files first, with a checkbox for each one. `j` / `k` to move, `x` to mark reviewed.
- **Reasons, not scores.** Every flag says what it is, why it matters and what to check.
- **The diff, annotated.** Risky lines are highlighted with a tag next to them.
- **A checklist** you can copy as Markdown and paste into the PR.
- **Noise skipped.** Lockfiles, generated files, renames and whitespace-only changes are folded away.

## What it checks

50 checks across security, data, money, tests, error handling, dependencies, CI and config, API changes and code hygiene.
A few examples:

| Rule | Why |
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

Every rule is plain data in [`src/core/rules.ts`](src/core/rules.ts). The same diff always gives the same result.

## Inputs

- Paste the output of `git diff`, `git show` or a `.patch` file
- Drop a `.diff` file anywhere on the page
- Paste a public GitHub pull request link. The diff is downloaded straight from api.github.com to your browser.

## Privacy

The analysis happens in your browser. The live site's Content-Security-Policy only allows connections to itself and
api.github.com (for PR links), so your code can't be sent anywhere else.

## Run it yourself

```bash
git clone https://github.com/yuvraj-ships/reviewmap.git
cd reviewmap
npm install
npm run dev
npm test
```

## Next

- [ ] Custom rules and weights per repo (`.reviewmap.json`)
- [ ] "What changed since my last review"
- [ ] Share a report by link, with nothing uploaded
- [ ] Export to SARIF for GitHub code scanning
- [ ] A GitHub Action that posts the map on every PR
- [ ] `npx reviewmap` for the terminal and pre-push hooks
- [ ] An MCP server so coding agents can check their own work before handing it over

## About

Made by [Ships Free](https://github.com/yuvraj-ships), who also made [OpenStatement](https://github.com/yuvraj-ships/Openstatement)
and [Unwrapped](https://github.com/yuvraj-ships/Unwrapped). MIT licence.
