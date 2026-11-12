# Clipper

Internal desktop app: paste a YouTube link, mark the exact section, save only that part in up to 4K.
Runs on Windows and macOS. Everything happens on the editor's own computer.

## Try it on your computer

Needs [Node.js 22+](https://nodejs.org).

```bash
npm install
```

```bash
npm start
```

On first launch the app downloads its download engine (yt-dlp) into its own data folder. ffmpeg is bundled.

## Build the Windows installer

Push this folder to a GitHub repository, then in the repository open **Actions → Build installers → Run workflow**.
When it finishes, download `Clipper-Windows` from the run page; it contains the `.exe` installer.
(Building a Windows installer on a Mac directly is unreliable, which is why this uses GitHub's Windows machines.)

The installer is not code-signed, so Windows SmartScreen shows a warning the first time:
choose **More info → Run anyway**.

## Options in the app

- **Cut: Exact** starts and ends on the chosen frame (re-encodes; slower). **Fast** snaps to keyframes.
- **File: MP4 (H.264)** opens in every editor; 4K sources are converted. **Original** keeps YouTube's VP9/AV1 in an MKV.
- **Settings → Update engine**: do this first whenever downloads stop working.

## Code

| File | What it does |
| --- | --- |
| `src/core.js` | Link parsing, yt-dlp and ffmpeg calls, file naming |
| `src/engine.js` | Downloads and updates yt-dlp; locates the bundled ffmpeg |
| `src/main.js` | App window and the bridge between interface and core |
| `src/ui/` | The interface |
| `test/core.test.js` | `npm test` |

Only download videos you own or have the right to use.
