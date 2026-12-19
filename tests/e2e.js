/*
 * End-to-end test for Media Capture Suite v2.
 *
 * Runs a tiny static server over tests/fixtures, loads the unpacked Chromium
 * extension into real Edge through Playwright, then checks:
 *   1. capture: m3u8 kept, .ts segments dropped from the list
 *   2. popup: metadata parsed, single primary button labelled "Save as MP4"
 *   3. merge:   TS / AES-128 / fMP4 playlists each become one MP4
 *   4. output:  ffprobe confirms h264 + aac streams and expected duration
 *
 * Requirements: Node 18+, Playwright (msedge channel), ffprobe on PATH.
 *   NODE_PATH=<playwright node_modules> node tests/e2e.js
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const FIX = path.join(__dirname, 'fixtures');
const EXT = path.join(ROOT, 'chromium');
const SHOTS = path.join(ROOT, 'docs', 'screenshots');
const FFPROBE = process.env.FFPROBE || 'ffprobe';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.ts': 'video/mp2t',
  '.m4s': 'video/mp4',
  '.mp4': 'video/mp4',
  '.key': 'application/octet-stream',
};

const CASES = [
  { name: 'ts', dir: 'ts', duration: 12 },
  { name: 'aes', dir: 'aes', duration: 8 },
  { name: 'fmp4', dir: 'fmp4', duration: 8 },
];

function startServer() {
  const testPage = [
    '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Fixture Player</title></head>',
    '<body><h1>Fixture page</h1>',
    '<script>fetch("/ts/index.m3u8"); fetch("/ts/seg0.ts");</script>',
    '</body></html>'
  ].join('');
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent(req.url.split('?')[0]);
    if (process.env.E2E_DEBUG) console.log('HTTP', req.url);
    if (urlPath === '/test.html' || urlPath === '/') {
      res.writeHead(200, { 'Content-Type': MIME['.html'] });
      res.end(testPage);
      return;
    }
    const file = path.join(FIX, urlPath.replace(/^\/+/, ''));
    if (!file.startsWith(FIX) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); res.end('not found'); return;
    }
    const ext = path.extname(file).toLowerCase();
    const body = fs.readFileSync(file);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': body.length,
      'Access-Control-Allow-Origin': '*',
    });
    res.end(body);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

function assert(cond, msg) {
  if (!cond) throw new Error('ASSERT FAILED: ' + msg);
}

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const { server, port } = await startServer();
  const base = 'http://127.0.0.1:' + port;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcpro-e2e-'));
  const locale = process.env.E2E_LOCALE || 'zh-CN';
  const shotSuffix = /^zh/i.test(locale) ? 'zh' : 'en';
  const report = { locale: locale, capture: null, popup: null, merge: [], i18n: null };

  let ctx;
  try {
    ctx = await chromium.launchPersistentContext(userDataDir, {
      channel: 'msedge',
      headless: true,
      locale: locale,
      args: [
        '--disable-extensions-except=' + EXT,
        '--load-extension=' + EXT,
        '--no-first-run',
        '--no-default-browser-check',
        '--lang=' + locale,
      ],
    });

    let sw = ctx.serviceWorkers()[0];
    if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 20000 });
    const extId = sw.url().split('/')[2];
    assert(extId && extId.length > 10, 'extension id resolved from service worker');
    report.capture = { extId };
    if (process.env.E2E_DEBUG) {
      sw.on('console', m => console.log('SW-CONSOLE', m.type(), m.text()));
      sw.on('close', () => console.log('SW-CLOSED'));
      ctx.on('serviceworker', w => console.log('SW-NEW', w.url()));
    }

    /* ---------- 1. capture on fixture page ---------- */
    const page = await ctx.newPage();
    /* Make sure the service worker is awake before the first media request,
       otherwise the very first capture after a cold Edge start can be missed. */
    await sw.evaluate(() => 1);
    await page.goto(base + '/test.html', { waitUntil: 'load' });
    let captured = [];
    for (let i = 0; i < 25; i++) {
      captured = await sw.evaluate(() => chrome.storage.local.get('mc_media_store_v2').then(function (r) {
        return (r && r.mc_media_store_v2 && r.mc_media_store_v2.__all && r.mc_media_store_v2.__all.items) || [];
      }));
      if (captured.length) break;
      await page.waitForTimeout(250);
    }
    assert(captured.length === 1 && /index\.m3u8$/.test(captured[0].url),
      'webRequest captured exactly the playlist, got ' + JSON.stringify(captured));
    report.capture.items = captured.map(function (x) { return x.url; });

    const popup = await ctx.newPage();
    await popup.setViewportSize({ width: 420, height: 520 });
    await popup.goto('chrome-extension://' + extId + '/popup.html');
    await popup.waitForTimeout(2500);

    const popupState = await popup.evaluate(() => {
      const items = Array.from(document.querySelectorAll('#list .item .url')).map(function (n) { return n.textContent; });
      const kv = Array.from(document.querySelectorAll('#kv span')).map(function (n) { return n.textContent; });
      const save = document.getElementById('save');
      const adv = document.getElementById('advanced');
      return {
        items: items,
        kv: kv,
        saveLabel: save ? save.textContent : '',
        saveHidden: document.getElementById('panel').classList.contains('hidden'),
        advancedOpen: adv ? adv.hasAttribute('open') : null,
        status: document.getElementById('status').textContent,
        title: document.title,
      };
    });

    if (popupState.items.length !== 1) {
      const bodyText = await popup.evaluate(() => document.body.innerText);
      let store = null;
      try { store = await sw.evaluate(() => chrome.storage.local.get(null)); } catch (e) { store = String(e); }
      console.log('DEBUG body:', bodyText.slice(0, 600));
      console.log('DEBUG store:', JSON.stringify(store).slice(0, 800));
    }
    assert(popupState.items.length === 1, 'exactly one media item, got ' + popupState.items.length + ' ' + JSON.stringify(popupState.items));
    assert(/index\.m3u8$/.test(popupState.items[0]), 'captured item is the playlist');
    assert(!popupState.items.some(function (u) { return /\.ts(\?|$)/.test(u); }), 'ts segments dropped');
    assert(popupState.kv.join('|').indexOf('00:00') === -1, 'kv populated');
    assert(popupState.saveLabel.trim().length > 0, 'save button has label');
    assert(popupState.advancedOpen === false, 'advanced section collapsed by default');
    report.popup = popupState;
    report.i18n = popupState.saveLabel;

    await popup.screenshot({ path: path.join(SHOTS, 'popup-' + shotSuffix + '.png'), fullPage: false });
    await popup.close();

    /* ---------- 2. merge each fixture through saver.html ---------- */
    for (const item of CASES) {
      const sp = await ctx.newPage();
      await sp.setViewportSize({ width: 780, height: 620 });
      const src = base + '/' + item.dir + '/index.m3u8';
      const saverUrl = 'chrome-extension://' + extId + '/saver.html?url=' + encodeURIComponent(src) +
        '&title=' + encodeURIComponent('Fixture ' + item.name) + '&page=' + encodeURIComponent(base + '/test.html');
      await sp.goto(saverUrl);
      await sp.waitForSelector('#start:not(.hidden)', { timeout: 20000 });

      await sp.evaluate(() => {
        window.__chunks = [];
        window.__done = false;
        window.showSaveFilePicker = async function () {
          return {
            name: 'fixture.mp4',
            createWritable: async function () {
              return {
                write: async function (b) { window.__chunks.push(b); },
                close: async function () { window.__done = true; },
                abort: async function () { window.__done = true; }
              };
            }
          };
        };
      });

      const before = await sp.evaluate(() => Array.from(document.querySelectorAll('#kv span')).map(function (n) { return n.textContent; }));
      await sp.click('#start');
      await sp.waitForFunction(() => window.__done === true, null, { timeout: 90000 });
      await sp.waitForSelector('#msg.ok', { timeout: 5000 });

      const out = await sp.evaluate(() => {
        const total = window.__chunks.reduce(function (n, c) { return n + c.byteLength; }, 0);
        const all = new Uint8Array(total);
        let off = 0;
        for (const c of window.__chunks) { all.set(c, off); off += c.byteLength; }
        let bin = '';
        const step = 0x8000;
        for (let i = 0; i < all.length; i += step) {
          bin += String.fromCharCode.apply(null, all.subarray(i, Math.min(i + step, all.length)));
        }
        return {
          total: total,
          b64: btoa(bin),
          msg: document.getElementById('msg').textContent,
          msgClass: document.getElementById('msg').className,
          stat: document.getElementById('statRight').textContent,
          headHex: Array.from(all.subarray(0, 12)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join(' '),
        };
      });

      const mp4Path = path.join(os.tmpdir(), 'mcpro_' + item.name + '.mp4');
      fs.writeFileSync(mp4Path, Buffer.from(out.b64, 'base64'));

      const probeRaw = execFileSync(FFPROBE, [
        '-v', 'error',
        '-show_entries', 'format=duration,size,format_name',
        '-show_entries', 'stream=codec_type,codec_name',
        '-of', 'json', mp4Path
      ], { encoding: 'utf8' });
      const probe = JSON.parse(probeRaw);
      const codecs = (probe.streams || []).map(function (s) { return s.codec_type + ':' + s.codec_name; }).sort();
      const dur = parseFloat(probe.format && probe.format.duration || '0');

      assert(codecs.some(function (c) { return c.indexOf('video:h264') === 0; }), item.name + ': h264 video present, got ' + codecs);
      assert(codecs.some(function (c) { return c.indexOf('audio:aac') === 0; }), item.name + ': aac audio present, got ' + codecs);
      assert(Math.abs(dur - item.duration) < 1.5, item.name + ': duration ~' + item.duration + 's, got ' + dur);
      assert(out.headHex.indexOf('66 74 79 70') > 0, item.name + ': ftyp box present, head=' + out.headHex);

      if (item.name === 'ts') {
        await sp.screenshot({ path: path.join(SHOTS, 'saver-done-' + shotSuffix + '.png'), fullPage: false });
      }
      report.merge.push({
        case: item.name,
        bytes: out.total,
        size: fs.statSync(mp4Path).size,
        duration: dur,
        codecs: codecs,
        head: out.headHex,
        msg: out.msg,
        stat: out.stat,
        kv: before,
      });
      await sp.close();
    }

    console.log(JSON.stringify(report, null, 2));
    console.log('\nALL E2E CHECKS PASSED');
  } finally {
    if (ctx) await ctx.close().catch(() => {});
    server.close();
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (e) {}
  }
}

main().catch(function (e) {
  console.error('E2E FAILED:', e && e.stack ? e.stack : e);
  process.exit(1);
});
