# Architecture

Media Capture Suite v2.0.1 has four runtime layers plus a pure-logic analyzer.

```
src/analyzer.js      pure: URL detection, playlist parsing, naming, ffmpeg command builder
src/content.js       page-world hook (fetch/XHR JSON scan) + DOM scan
src/background.js    capture store (webRequest + content messages), badge
src/popup.html/.js   choose a video, one button, advanced disclosure
src/saver.html/.js   preflight metadata, progress, cancel, fallback command
src/merge.js         HlsMerge: playlist → bytes (TS transmux / fMP4 concat / AES-128)
src/sink.js          MediaSink: File System Access stream, OPFS stream, or in-memory Blob
src/i18n.js          thin chrome.i18n wrapper + data-i18n application
src/vendor/mux.js    mux.js 7.0.3 (TS → fMP4), Apache-2.0
src/_locales/{en,zh_CN}/messages.json
```

## 1. Capture (`content.js`, `background.js`)

Three generic channels feed one store (`chrome.storage.local`, key `mc_media_store_v2`):

| Channel | What it sees |
|---|---|
| `webRequest.onBeforeRequest` (`<all_urls>`) | any request whose URL ends in a media extension |
| `content.js` main-world hook | media URLs inside JSON responses of `fetch` / `XMLHttpRequest` |
| `content.js` DOM scan | `<video src>`, `<audio src>`, `<source src>` |

`MediaAnalyzer.isMediaUrl` matches `m3u8|mp4|mp3|webm|mov|m4a|aac|flv` — **`.ts` is deliberately not a
media type**. Playlist segments are parts of one video; listing them was the main v1 failure.
The store keeps at most 300 items across at most 30 pages and never leaves the machine.

A `webRequest` entry is keyed by the tab's last known URL; a content-script message carries its
own page URL and title.

## 2. Popup (`popup.js`)

1. Query the active tab, ask the background for that page's bucket plus the global bucket, merge
   and deduplicate, sort playlists first, then single files, then others (newest first).
2. Auto-select the first item.
3. If it is `.m3u8`, fetch and parse it (master playlists are resolved to their best variant),
   then display duration, segment count, resolution, encryption.
4. The only primary button is **Save as MP4** (or *Save file* for direct files).
   - HLS → opens `saver.html?url=…&title=…&page=…` in a tab and closes the popup.
   - Direct file → `chrome.downloads.download`.
5. Everything technical is inside a collapsed `<details>` block: copy link, copy ffmpeg command,
   open in new tab, save playlist.

The popup never merges: it is destroyed as soon as it loses focus.

## 3. Saver tab (`saver.js`, `sink.js`, `merge.js`)

`saver.html` is an extension page opened in a normal tab.

```
preflight: HlsMerge.resolvePlaylist(url)         → metadata table
           DRM / live / empty segments           → ffmpeg command, no Start button
click Start:
  MediaSink.create(name)                         → mode(): 'file' | 'opfs' | 'memory'
    'file'   Chromium: FileSystemWritableFileStream  → write() streams to chosen file
    'opfs'   no picker (Firefox / disabled): temporary file in OPFS → stream writes
             → on close(): getFile() → blob URL → <a download> → cleanup
    'memory' last resort: chunks[] in memory         → Blob + <a download> on close()
  HlsMerge.save(url, { sink, signal, onProgress })
    fMP4 path: GET init (#EXT-X-MAP) → write; for each segment: GET → (AES-128?) → write
    TS path:   mux.js Transmuxer; per segment: GET (prefetch 4) → (AES-128?) → push.
               mux.js only emits on flush(), so flush at the first segment, every 32 MB,
               and at the last segment (keeps peak memory at one batch; timestamps stay
               continuous because timelineStartInfo is per track). 'data' gives
               { initSegment, data }; init written once, fragments appended.
    close() → done
  Cancel: AbortController.abort() + sink.abort() → partial file is not kept
```

### Merge details

- **No re-encode.** TS segments are remuxed to fMP4 by mux.js; fMP4 segments are already
  ISO-BMFF and are concatenated after their init segment.
- **Prefetch window of 4** (`parallel` option, capped at 8) keeps the network busy while
  preserving strict segment order.
- **AES-128** (RFC 8216 §5.2): key fetched once per URI and imported as WebCrypto `AES-CBC`;
  IV is the explicit `IV=` attribute when present, otherwise the segment's media sequence
  number as a big-endian 128-bit value (`#EXT-X-MEDIA-SEQUENCE` is honoured).
- **Primary output** is the exact byte stream written to the sink; `bytes`, `segments`,
  `duration`, `kind` (`ts` | `fmp4`) are returned for the result line.

### Error codes

`HlsMerge.save` rejects with `Error(message)` where `message` is one of:

| Code | Meaning | UI response |
|---|---|---|
| `NOT_HLS` / `EMPTY_MASTER` | playlist unusable | ffmpeg fallback |
| `DRM` | `METHOD` other than `NONE` / `AES-128` | ffmpeg fallback |
| `LIVE` | media playlist without `ENDLIST` / `VOD` | ffmpeg fallback |
| `NO_SEGMENTS` | nothing to merge | ffmpeg fallback |
| `NO_TRANSMUXER` | mux.js missing | error + fallback |
| `NO_OUTPUT` | transmuxer produced no init segment | error + fallback |
| `CANCELLED` / `AbortError` | user pressed Cancel | "Cancelled, no file kept", Start re-enabled |
| anything else | network / HTTP error | error text + fallback |

## 4. Analyzer (`analyzer.js`)

Pure functions, loadable in a window, a service worker (`self`) or Node:

- `isMediaUrl`, `typeOf`, `isHls`, `absolute`
- `extractMediaUrls(value)` — recursive walk of arbitrary JSON, depth ≤ 8
- `parsePlaylist(text, baseUrl)` — master and media playlists; returns
  `{ master, encrypted, drm, fmp4, live, vod, initUrl, targetDuration, duration, resolution,
     variants[], segments[{ url, duration, key, sequence }] }`
- `pickVariant(variants)` — highest `BANDWIDTH`
- `ffmpegCommand(url, referer, outputName)` — uses `-referer` (not `-headers`), `-y`,
  `-loglevel error -stats`, `-multiple_requests 1`
- `suggestName(title, ext)` — browser save-dialog name (keeps CJK, strips path-illegal characters)
- `safeFilename(title, ext)` — ASCII-only name for pasted shell commands
- `humanBytes`, `humanDuration`, `timestamp`

## 5. Internationalisation

`manifest.json` declares `default_locale: "en"`; `name`/`description`/`default_title` use
`__MSG_appName__` / `__MSG_extDesc__`. UI strings live in `_locales/en` and `_locales/zh_CN`
(71 keys each, key sets verified equal by `tests/e2e.js` runs and a static check).

`build.py` injects `extDesc` into both catalogs at build time, so the description is not
duplicated in the source catalogs.

## 6. Build and packaging

`src/build.py`:

1. copies shared files (including `vendor/` and `_locales/`) into `chromium/` and `firefox/`;
2. writes `background.js` as `analyzer.js` + `background.js` (service workers and MV2
   background pages have no shared window for `MediaAnalyzer`);
3. writes target-specific manifests (MV3 `service_worker` + `action` + `host_permissions`;
   MV2 `background.scripts` + `browser_action` + `<all_urls>` in `permissions` + Gecko id);
4. draws icons with Pillow (falls back to a 1×1 PNG without Pillow);
5. zips the folder contents (flat: `manifest.json` at archive root) to `dist/`.

## Constraints kept from v1

- No host-, hash- or filename-specific branches anywhere in `src/`.
- No remote code: `vendor/mux.min.js` is local, contains no `eval` / `new Function` /
  `sourceMappingURL` (checked before packaging), so MV3's default CSP is satisfied as is.
- Permissions: `webRequest`, `storage`, `downloads`, `activeTab`, `clipboardWrite`, `<all_urls>`.
  `webRequest` is used for observation only (non-blocking listener, no `blocking` permission).
