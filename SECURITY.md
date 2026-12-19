# Security

## Data handling

- Media Capture Suite runs entirely in the browser. It makes **no network requests of its
  own**: no analytics, no telemetry, no remote configuration.
- Captured media URLs are stored only in `chrome.storage.local` on the local machine
  (at most 300 entries across 30 pages). Nothing is uploaded.
- Saved files are written to the location chosen by the user in the browser's save dialog.
- The bundled `vendor/mux.min.js` (mux.js 7.0.3) is served from the extension package and
  contains no `eval`, `new Function` or source-map references.

## Permissions

| Permission | Why |
|---|---|
| `webRequest` | Observe media requests (non-blocking listener only) |
| `<all_urls>` | Let the capture layers see media on any site; let the saver fetch playlist segments |
| `storage` | Keep the captured-URL list between popup openings |
| `downloads` | Save direct files, playlist files |
| `activeTab` | Identify the current tab's captured media |
| `clipboardWrite` | Copy link / ffmpeg command |

## Scope and limits

- The extension does not bypass paywalls, authentication or DRM. `SAMPLE-AES` / DRM streams
  are detected and refused.
- It cannot forge request headers; cookies are sent by the browser as usual for the fetch
  context.
- It does not inject remote scripts into pages; the page-world hook is injected inline from
  the packaged content script and only reads JSON responses already loaded by the page.

## Reporting a vulnerability

Open a **private security advisory** on this repository (Security → Report a vulnerability).
Please include reproduction steps and the affected version. Non-security issues belong in
the issue tracker.
