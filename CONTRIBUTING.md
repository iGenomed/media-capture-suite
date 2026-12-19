# Contributing

Thanks for taking the time to improve Media Capture Suite.

## Ground rules

- **Generic only.** `src/` must not contain host names, URL hashes, filenames or other
  site-specific branches. Fixes belong in the generic layers (capture, playlist parsing,
  merge, UI).
- **No remote code.** Everything runs from the extension package; `vendor/mux.min.js` is
  the only bundled library and must stay free of `eval`, `new Function` and `sourceMappingURL`
  (MV3 CSP).
- **No new permissions** without a clear justification in the pull request; `webRequest` is
  observation-only and must never be blocking.
- **ES5-compatible syntax** in `src/*.js` (`var`, `function`; `async/await` only in
  `merge.js` and `sink.js` which run on modern browsers). No build step, no bundler.
- Keep user-facing text in both `src/_locales/en/messages.json` and
  `src/_locales/zh_CN/messages.json`.

## Workflow

```bash
python src/build.py            # rewrites chromium/, firefox/, dist/
python tests/make_fixtures.py  # needs ffmpeg on PATH
NODE_PATH=<playwright node_modules> node tests/e2e.js
E2E_LOCALE=en-US NODE_PATH=<playwright node_modules> node tests/e2e.js
```

`tests/e2e.js` must pass in both locales. If you add a merge feature, add or extend a
fixture in `tests/make_fixtures.py` and a case in `CASES` inside `tests/e2e.js`.

## Pull request checklist

- [ ] `python src/build.py` runs clean; `node --check` passes on every JS file in `chromium/`.
- [ ] Locale key sets are identical in `en` and `zh_CN`.
- [ ] `tests/e2e.js` passes (zh-CN and en-US).
- [ ] `CHANGELOG.md` has an entry under the new version.
- [ ] No site-specific strings, credentials, or personal paths in the diff.

## Reporting bugs

Use the bug report issue template. Include browser and version, the kind of page (HLS TS /
HLS fMP4 / encrypted / direct file), the popup or saver message, and whether the ffmpeg
fallback worked. Screenshots of the extension UI are welcome; please do not paste URLs that
contain access tokens.
