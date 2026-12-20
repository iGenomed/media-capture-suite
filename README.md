# Media Capture Suite

**One click turns a web video into a single playable MP4 — merged inside the browser. No ffmpeg, no command line, no folder of `.ts` files.**

English | [简体中文](README.zh-CN.md)

![Popup: one video, one button](docs/screenshots/popup-en.png)
![Saving: merged to one MP4](docs/screenshots/saver-done-en.png)

Works in Edge / Chrome (Manifest V3) and Firefox (Manifest V2, temporary load).

---

## Why v2 exists

v1 listed every media URL it saw and offered six equal buttons (copy link, copy ffmpeg
command, download file, download playlist, open in tab, …). On HLS sites that meant
hundreds of `.ts` segment links and no obvious way to get a video that plays.
Users picked a button at random; saving the *playlist* produced a `.m3u8` text file
and "downloading" segments produced a pile of `.ts` files.

v2 removes the choice instead of documenting it:

| | v1.0.1 | v2.0.0 |
|---|---|---|
| Items listed | playlist + every `.ts` request | playlist only; `.ts` dropped at capture |
| Actions offered | 6 equal buttons | 1 primary button: **Save as MP4** |
| Result | `.m3u8` / `.ts` pile / needs ffmpeg | one finished `.mp4` |
| Requires ffmpeg | yes | no (built-in merger) |
| Progress / cancel | none | progress bar + cancel |
| Language | Chinese only | English + 简体中文 |
| Technical tools | front and centre | folded under **Advanced** |

## Features

- **Single action** — select a detected video, press **Save as MP4**, choose a file.
- **In-browser merge** (no re-encode, no ffmpeg):
  - MPEG-TS HLS → fragmented MP4 via [mux.js](https://github.com/videojs/mux.js) 7.0.3 (Apache-2.0);
  - fMP4 HLS (`#EXT-X-MAP`) → straight concatenation;
  - AES-128 playlists → decrypted with WebCrypto before packaging.
- **Streams to disk** in Chromium (File System Access API) so a 1+ GB video never has to fit in memory; without the picker (Firefox, or disabled) it streams to browser-managed storage (OPFS) and then downloads automatically. An in-memory Blob is the last resort only.
- **Master playlists** are resolved automatically (highest-bandwidth rendition).
- **Progress and cancel** on a dedicated tab, so closing the popup does not interrupt the merge.
- **Honest fallback** — DRM / SAMPLE-AES, live streams, network errors and unknown formats show a copyable `ffmpeg` command instead of failing silently.
- **Bilingual UI** — English and 简体中文, selected by the browser locale.
- **Generic capture** — three generic layers (`webRequest`, page-world `fetch`/`XHR` JSON scan, DOM `<video>/<source>`); no host-, path- or filename-specific rules.
- **Advanced** (collapsed by default): copy direct link, copy ffmpeg command, open in new tab, save playlist file.

## Install

Release assets are on the [Releases](../../releases) page.

### Edge / Chrome (Manifest V3)

1. Download `media-capture-suite-v2.0.1-chromium.zip` and unzip it to a folder.
2. Open `edge://extensions` (or `chrome://extensions`) and enable **Developer mode**.
3. Click **Load unpacked** and select the folder that contains `manifest.json`.
4. Pin the extension to the toolbar.

### Firefox (Manifest V2)

1. Download `media-capture-suite-v2.0.1-firefox.xpi` and unzip it.
2. Open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** → select `manifest.json`.

Firefox temporary add-ons are removed when the browser restarts; Mozilla signing is required
for permanent installation in release Firefox. The Firefox build has been statically validated
but not run in a browser — see [Status](#status).

## Usage

1. Play the video on the page once, so the player requests its playlist.
2. Click the toolbar icon. If several videos exist, pick the one you want — playlist entries are listed first.
3. Press **Save as MP4**, choose where to save. The progress bar fills as the MP4 is written; double-click the file when it finishes.

The page title is used as the default filename; you can change it in the save dialog.

## What is supported

| Input | Behaviour |
|---|---|
| HLS, MPEG-TS segments | Transmuxed to fragmented MP4, one `.mp4` out |
| HLS, fMP4 segments (`#EXT-X-MAP`) | Init segment + segments concatenated |
| AES-128 encrypted HLS (TS or fMP4) | Decrypted in the browser (explicit IV or media sequence number) |
| Master playlist (`#EXT-X-STREAM-INF`) | Highest-bandwidth variant chosen automatically |
| Direct file (`mp4`, `mp3`, `webm`, `mov`, `m4a`, `aac`, `flv`) | Handed to the browser's download manager |
| SAMPLE-AES / DRM, live streams, separate audio renditions (`EXT-X-MEDIA`) | Not merged; a ready-to-paste `ffmpeg` command is shown |

## Status

| Platform | State |
|---|---|
| Edge 159.0.4402.55, Windows (x64) | End-to-end verified: capture, popup, merge, ffprobe output checks, en + zh UI |
| Chrome | Expected to work (same Chromium MV3 APIs); not separately tested |
| Firefox | Manifest, JS and locale files validated; runtime not exercised (no Firefox on the test machine) |
| macOS / Linux | Not tested |

Automated end-to-end evidence lives in [`tests/reports/`](tests/reports) and can be
reproduced with `tests/e2e.js` (see [Development](#development)).

## How it works

```
capture (background.js)        popup (popup.js)              saver tab (saver.js)
─────────────────────────      ────────────────────         ───────────────────────────
webRequest onBeforeRequest  →  list playlists (not .ts)  →  saver.html?url=…
content.js fetch/XHR hook       show duration/segments      resolve playlist + metadata
DOM <video> scan                one button: Save as MP4      pick file → HlsMerge.save
                                                              TS: mux.js | fMP4: concat
                                                              AES-128: WebCrypto
                                                              sink: disk or Blob
```

Details, error codes and design constraints: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Project layout

```
src/                  shared source (analyzer, merge, sink, popup, saver, background)
src/vendor/           mux.js 7.0.3 (Apache-2.0) + license
src/_locales/         en, zh_CN message catalogs
chromium/             built unpacked Manifest V3 extension
firefox/              built unpacked Manifest V2 extension
dist/                 release archives (not committed; attached to Releases)
tests/                fixture generator, Playwright E2E, recorded reports
docs/                 architecture, screenshots
```

## Development

Requirements: Python 3.9+ (Pillow optional, for icons), Node 18+, Playwright with the `msedge`
channel, ffmpeg/ffprobe for fixtures and output checks.

```bash
# 1. Build both extensions (rewrites chromium/, firefox/, dist/)
python src/build.py

# 2. Generate the three small HLS fixtures (TS, AES-128, fMP4; ~1 MB)
python tests/make_fixtures.py

# 3. Run the end-to-end test in real Edge
NODE_PATH=<playwright node_modules> node tests/e2e.js
E2E_LOCALE=en-US NODE_PATH=<playwright node_modules> node tests/e2e.js
```

`tests/e2e.js` starts a local HTTP server for the fixtures, loads `chromium/` into Edge,
checks that only the playlist is captured (no `.ts`), parses metadata in the popup, then runs
`saver.html` for each fixture and validates the resulting MP4 with `ffprobe`
(h264 + aac streams, duration within ±1.5 s, `ftyp` box present).

## Limitations

- Only completed (VOD) playlists are merged. Live streams are refused with an explanation and an ffmpeg fallback.
- DRM (`SAMPLE-AES`, Widevine, FairPlay) is not and will not be bypassed.
- Separate audio renditions (`#EXT-X-MEDIA:TYPE=AUDIO`) are not muxed; only the video variant is fetched.
- Chromium writes straight to the chosen file; without the picker the MP4 is written to browser-managed storage (OPFS) and downloaded automatically (Firefox supports this too). Only browsers without both APIs hold the whole MP4 in memory.
- If a site checks `Referer` or cookies on media requests, the extension sends the browser's own cookies but cannot forge headers; the ffmpeg fallback includes the page origin as `-referer`.
- Saved files use whatever filename you choose; the default is derived from the page title.
- Downloading content you do not have the right to save may violate the site's terms or copyright law. This extension does not bypass paywalls or authentication; use it responsibly.

## License

Project code: [MIT](LICENSE).
Bundled [mux.js](https://github.com/videojs/mux.js) 7.0.3: Apache-2.0 (see `src/vendor/mux.LICENSE`).
