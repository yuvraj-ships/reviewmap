# Security

Review Map runs entirely in your browser. Pasted diffs are never uploaded, and the site's Content-Security-Policy
only allows connections to itself and api.github.com (used when you paste a public PR link).

If you find a way to make the site send code somewhere else, run scripts from a pasted diff, or otherwise break that
promise, please report it privately through
[GitHub's private vulnerability reporting](https://github.com/yuvraj-ships/reviewmap/security/advisories/new)
rather than opening a public issue.

A rule that misses a risky pattern is not a security issue in Review Map itself. Open a normal issue for those.
