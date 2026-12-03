# Review Map for GitHub (browser extension)

Adds a **Review map** button to the corner of every GitHub pull request. Click it to open that PR in
[Review Map](https://yuvraj-ships.github.io/reviewmap/), with every change ranked by risk.

It asks for no permissions. It only runs on github.com, only reads the page URL, and sends nothing anywhere.
The map itself downloads the public diff from api.github.com in your browser. Private repos don't work through
the button. For those, use `npx reviewmap` or the GitHub Action.

## Install from source

**Chrome, Edge, Brave, Arc:** open `chrome://extensions`, turn on Developer mode, click **Load unpacked** and pick this `extension` folder.

**Firefox:** open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on** and pick `manifest.json`.
