# Changelog

All notable changes to Media Capture Suite are recorded here.
Dates are local (UTC+8). Versions follow [SemVer](https://semver.org/).

## [2.0.1] — 2026-12-20

Fixes a memory blow-up on long HLS videos (e.g. a 1.5 h, 1 GB replay), which failed
at 100% with `Array buffer allocation failed`.

### Fixed
- **HLS merge no longer buffers the whole video in memory.** mux.js emits only on
  `flush()` and then allocates one `Uint8Array` the size of the entire stream. The TS
  path now flushes in bounded batches (first segment, every 32 MB, last segment), so
  peak memory is one batch. Measured on a 1.0 GB / 154-segment replay: 244 MB peak
  renderer heap (was 2.7 GB heap and a single 1.0 GB allocation), and the frames and
  timestamps of the output are identical to the one-shot path.
- **Streaming fallback via OPFS** when no file picker is available (Firefox, or
  `showSaveFilePicker` disabled): segments stream to a temporary file in the private
  file system, which is then handed to the download manager; the whole-file Blob
  path is only a last resort. Stale `mc-save-*` temp files are cleaned on next open.
- **Clearer errors**: memory allocation failures and storage quota errors are
  explained in plain language, with the ffmpeg fallback command shown alongside.

## [2.0.0] — 2026-12-19

Redesign of the user-facing flow: from "here are six technical buttons" to
"one video, one Save as MP4 button". Adds a built-in HLS merger so ffmpeg is no
longer required.

### Added
- **In-browser HLS → MP4 merger** (`HlsMerge`):
  - MPEG-TS segments transmuxed to fragmented MP4 with mux.js 7.0.3 (no re-encode);
  - fMP4 playlists (`#EXT-X-MAP`) concatenated directly;
  - AES-128 decryption with WebCrypto (explicit IV or media sequence number).
- **Streaming disk writes** through the File System Access API (`MediaSink`), with an
  in-memory Blob fallback for browsers without the API.
- **Saver tab** (`saver.html`) with playlist preflight, progress bar, byte counter and
  speed, cancel button, and clear result/error messages.
- **Automatic master-playlist resolution** — highest-bandwidth variant is merged.
- **Bilingual UI** — English and 简体中文, 71 message keys each, selected by browser locale.
- **Explicit fallback** — DRM/SAMPLE-AES, live streams, empty playlists and errors show a
  ready-to-copy `ffmpeg` command instead of failing silently.
- **Playwright end-to-end test** (`tests/e2e.js`) with fixture generator
  (`tests/make_fixtures.py`) and recorded reports (`tests/reports/`).
- Repository packaging: README (EN/中文), LICENSE (MIT), CONTRIBUTING, SECURITY,
  CHANGELOG, issue template, architecture notes.

### Changed
- Popup shows only the detected videos; technical actions moved into a collapsed
  **Advanced** section (copy link, copy ffmpeg command, open in new tab, save playlist).
- Primary button label is **Save as MP4** for HLS and **Save file** for direct files.
- Save dialog suggests the page title as filename (CJK preserved) instead of an ASCII slug.
- Storage key bumped to `mc_media_store_v2`.

### Fixed
- Playlist metadata is parsed before enabling Save, so encrypted / DRM / live streams are
  flagged before the user commits to a download.
- Re-running a save no longer risks a half-written file after cancel (partial sink is aborted).

## [1.0.1] — 2026-12-16

- Drop `.ts` segment records at the capture layer; list playlists first.
- `ffmpeg` command uses `-referer` instead of `-headers "Referer: ..."` (no CRLF warning that
  PowerShell rendered as an error), adds `-y`, `-loglevel error -stats`, `-multiple_requests 1`.
- ASCII-safe output filename with timestamp.

## [1.0.0] — 2026-12-02

- Initial release: Chromium MV3 + Firefox MV2 extensions; iterative (non-blocking)
  `webRequest` capture, content-script JSON scan, DOM scan; HLS metadata parsing; copy link,
  copy ffmpeg command, download file, download playlist.
