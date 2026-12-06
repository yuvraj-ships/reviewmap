# Review Map for VS Code

See which of your changes need a careful look before you read the diff, right in the editor.
Rule-based, no AI, and nothing leaves your machine.

![Review Map in VS Code: files in review order, checks on the AI's work and flags on the lines](media/screenshot.jpg)

## What you get

- **Review order.** A sidebar with every changed file on your branch, riskiest first, with plain reasons:
  removed auth checks, SQL built from strings, destructive migrations, secrets, swallowed errors, disabled tests and more.
  Tick files off as you review them. A tick resets if the file changes again.
- **Flags on the lines.** Each flag shows as a squiggle on the line it's about and in the Problems panel.
- **Check the AI's work.** If your agent skipped a test, weakened an assertion, special-cased the test or loosened CI
  to make the work look done, it's at the top of the list. One click copies a message to send back to the agent.
- **Did it stay on task?** Paste what the change was meant to do and it lists files that don't look related.
- **Write a PR description** from the diff, and **split a big change** into smaller pull requests with the git commands to do it.
- **Launch check.** Leaked keys, open Supabase or Firebase rules, API routes with no login check, unverified webhooks,
  prices taken from the browser, records anyone can open by changing an ID, made-up packages and surprise-bill code,
  with fix steps and how sure each one is. Checked one and it’s fine? Use the quick fix on the line to mark it in
  `.reviewmap.json` with a reason.
- **Since my last review.** Mark what you've reviewed and later see only what changed after that. Rebases don't count as changes.
- **Seatbelt for Claude Code.** One command adds hooks that stop dangerous commands and send the agent back if it skips the work.

The status bar shows the overall level. Click it to open the list.

## Commands

All under **Review Map** in the command palette:

| Command | |
| --- | --- |
| Compare with… | Default branch, uncommitted only, staged only, or any branch, tag or commit |
| Check the AI's work | Shortcuts that make work look done |
| Did it stay on task? | Files unrelated to the task |
| Write a PR description | Copies a draft and opens it |
| Split a big change | Parts and git commands |
| Copy review checklist | Markdown for the PR |
| Mark as reviewed / Show only changes since my last review | |
| Launch check | Is this app safe to put online? |
| Mark a launch check problem as fine | Saves it in `.reviewmap.json` with your reason |
| Add the seatbelt for Claude Code | Writes `.claude/settings.json` after you confirm |

## Settings

| Setting | Default | |
| --- | --- | --- |
| `reviewmap.base` | default branch | What to compare with |
| `reviewmap.problems` | `medium` | Lowest level shown in the Problems panel, or `off` |
| `reviewmap.refreshOnSave` | `true` | Update when you save |
| `reviewmap.statusBar` | `true` | Show the level in the status bar |
| `reviewmap.onlinePackageChecks` | `true` | Launch check looks package names up on npm and PyPI (only names are sent) |

A `.reviewmap.json` in your repo (ignore paths, turn rules off, watch paths, your own rules) is used here too.
See the [main README](https://github.com/yuvraj-ships/reviewmap#your-own-settings-reviewmapjson).

## Privacy

Everything runs locally with git. The only network use is the launch check's package-name lookup, which you can turn off.

Review Map is also a [web app](https://yuvraj-ships.github.io/reviewmap/), a CLI (`npx reviewmap`), a GitHub Action and an MCP server.
Made by [Ships Free](https://github.com/yuvraj-ships). MIT licence.
