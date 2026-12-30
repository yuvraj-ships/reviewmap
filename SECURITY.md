# Security

Review Map runs entirely in your browser. Pasted diffs are never uploaded, and the site's Content-Security-Policy
only allows connections to itself and api.github.com (used when you paste a public PR link).

If you find a way to make the site send code somewhere else, run scripts from a pasted diff, or otherwise break that
promise, please report it privately through
[GitHub's private vulnerability reporting](https://github.com/yuvraj-ships/reviewmap/security/advisories/new)
rather than opening a public issue.

The GitHub Action reads the pull request diff through the API and never checks out or runs code from the pull request.
The GitLab job reads the merge request with git and never runs code from it. It sends its token only to the API address of the
GitLab it runs on. The HTML map they can write may not connect to anything (its Content-Security-Policy says `default-src 'none'`).
The CLI and MCP server only read your local git repository, and only contact GitHub when you pass a PR link.

A rule that misses a risky pattern is not a security issue in Review Map itself. Open a normal issue for those.
