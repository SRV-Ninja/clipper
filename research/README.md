# SRV Studio Research

Saves what a competitor's Etsy or Amazon listing shows into a folder: pictures, videos, price, description,
and reviews. Paste several links and each listing gets its own folder.

## What each listing folder contains

| File | Contents |
| --- | --- |
| `listing.md` | Title, shop, price, rating, description, details, tags and a review breakdown, readable at a glance |
| `reviews.csv` | One row per review: rating, date, headline, text, verified purchase. Opens in Excel or Numbers |
| `images/`, `videos/` | The listing's pictures at full size and its videos |
| `listing.json` | Everything above as data |
| `page.html` | A copy of the page, only when "Also save a copy of the page" is ticked |

`_summary.csv` in the save folder has one line per saved listing, for comparing them side by side.
Reviewer names are not saved.

## How it works

The app opens each listing in its own browser window, hidden while it works, and reads the page the way a
visitor's browser would. When a site asks for a human check or a sign-in, the window appears; complete it and
the app continues. "Open browser" in the top bar shows that window so you can sign in beforehand: Amazon only
shows more than the first reviews to signed-in visitors.

Listings are read one at a time with pauses in between.

## When something comes out empty

Both sites change their page layout from time to time. If a price, description or the reviews come out empty,
tick "Also save a copy of the page", run that listing again, and use the saved `page.html` to update
`src/page-extract.js`, where every value is looked for.

## Use

Both sites' terms restrict automated collection, so keep this to research on a modest number of listings.
The saved pictures, videos and text belong to their owners: study them, don't reuse them in your own listings.

## Run it

Needs [Node.js 22+](https://nodejs.org).

```bash
npm install
```

```bash
npm start
```

## Release installers

Push a tag that starts with `research-v` (for example `research-v0.1.0`). GitHub builds the Mac disk images
(arm64 for Apple Silicon, x64 for Intel) and a Windows installer and attaches them to a release.

The Mac app is not signed with a paid certificate. The first time, drag it to Applications, try to open it,
then go to **System Settings → Privacy & Security** and click **Open Anyway**. If macOS says it is damaged:

```bash
xattr -cr "/Applications/SRV Studio Research.app"
```

## Code

| File | What it does |
| --- | --- |
| `src/sites.js` | Recognises listing links |
| `src/page-extract.js` | Runs inside the listing page and reads its contents |
| `src/collect.js` | Turns one listing into a folder |
| `src/main.js` | The browser window, the batch and settings |
| `src/ui/` | The interface |
| `test/` | `npm test`, against stand-in pages (needs Playwright for the browser part) |
