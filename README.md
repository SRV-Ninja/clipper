# SRV Studio

Internal desktop app for downloading and trimming videos from YouTube, Instagram, TikTok, X, Facebook and Pinterest,
saving pictures, and converting files.
Runs on Windows and macOS. Everything happens on the editor's own computer.

- Paste one link or many; several download at the same time
- Trim an exact section of a single video (with a preview player for YouTube)
  - A trimmed section can be saved as a vertical 9:16 video: framed on whoever is speaking, as a split screen
    of two people, or cropped to the centre
- Up to 4K, saved as MP4 (H.264), in the site's original format, or as an MP3 of the sound
- Shorts tab: paste a link to a full podcast or interview (or choose a file) and get several captioned
  9:16 clips, plus a captions.txt of titles and post text and a transcript
  - Formats: Fit, Fill, Follow speaker (keeps the main face centred), Split screen (two speakers stacked)
    and Gameplay (streamer camera above the game)
  - Captions: 24 presets over 26 open-licensed fonts, with weight, italic, size, one or two lines, colours,
    gradient, outline, shadow, a solid bar, position and five animations
- Images tab: YouTube thumbnails, YouTube channel and Instagram profile pictures, and pictures from Google Images,
  Instagram posts, Pinterest pins or any picture link
- Convert tab: turn files on the computer into MP4, MOV, ProRes, MKV, WebM, GIF, MP3, WAV, M4A, JPG, PNG or WebP
- Tabs for what is in progress and what is done, with "Show in folder"
- Four skins, switchable in Settings

## Run it on your computer

Needs [Node.js 22+](https://nodejs.org).

```bash
npm install
```

```bash
npm start
```

On first launch the app downloads its download engine (yt-dlp) into its own data folder. ffmpeg is bundled.

## Release new installers

Push a tag that starts with `v` (for example `v0.6.1`). GitHub builds the Windows installer and the Mac disk
images and attaches them to a release on the repository's Releases page:

- `SRV-Studio-Setup-<version>.exe` for Windows
- `SRV-Studio-<version>-arm64.dmg` for Macs with Apple Silicon (M1 and later)
- `SRV-Studio-<version>-x64.dmg` for Intel Macs

Neither is signed with a paid certificate.

- **Windows** shows a SmartScreen warning the first time: choose **More info → Run anyway**.
- **macOS** refuses to open the app the first time. Drag it to Applications, try to open it once, then go to
  **System Settings → Privacy & Security**, scroll down and click **Open Anyway**. If macOS says the app is
  damaged, run this once in Terminal and open it again:

  ```bash
  xattr -cr "/Applications/SRV Studio.app"
  ```

## Settings worth knowing

- **Use logins from**: Instagram and some other sites only serve videos to signed-in visitors. Pick the browser
  on that computer where the editor is signed in. Firefox is the most reliable.
- **Transcription key (Deepgram)** and **Clip-picking key (Anthropic)**: used only by Shorts. The first is required;
  without the second, clips are taken at even intervals. Both are stored in the app's settings file on that computer.
- **Update engine**: do this first whenever downloads stop working.

## Code

| File | What it does |
| --- | --- |
| `src/core.js` | Link recognition, yt-dlp and ffmpeg calls, file naming |
| `src/queue.js` | Simultaneous downloads and the finished-downloads history |
| `src/shorts.js` | Transcribes a long recording, picks passages, renders captioned vertical clips |
| `src/captions.js` | Caption presets and the styling engine that writes the subtitle file |
| `src/fonts.js` | Caption font list; downloads each font from Google Fonts on first use |
| `src/vertical.js` | Turns a trimmed clip into a framed 1080x1920 video |
| `src/reframe.js` | Face finding and the crop plans for Follow speaker, Split screen and Gameplay |
| `src/models/facefinder` | The face-finding model, from the pico project by Nenad Markus (MIT licence) |
| `src/images.js` | Finds and saves the picture for a link |
| `src/convert.js` | File conversion presets |
| `src/engine.js` | Downloads and updates yt-dlp; locates the bundled ffmpeg |
| `src/main.js` | App window, settings, and the bridge between interface and core |
| `src/ui/` | The interface and skins |
| `design/` | Logo marks and the options page generator |
| `test/core.test.js` | `npm test` |

Only download videos you own or have the right to use.
