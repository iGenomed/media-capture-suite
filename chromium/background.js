/*
 * MediaAnalyzer v2.0.0
 * Generic media URL detection and HLS playlist parsing.
 * No host-, hash- or filename-specific logic.
 *
 * v2 changes:
 *  - .ts segment files are no longer treated as media. Listing hundreds of
 *    segments is the single biggest source of user confusion on HLS sites.
 *  - parsePlaylist() returns full segment list, key refs and fMP4 init map,
 *    which is what the in-browser merger needs.
 */
(function (root) {
  'use strict';

  var MEDIA_EXT = /\.(m3u8|mp4|mp3|webm|mov|m4a|aac|flv)(?:[?#]|$)/i;
  var HLS_RE = /\.m3u8(?:[?#]|$)/i;
  var ABSOLUTE_RE = /^(?:https?:)?\/\//i;

  function isMediaUrl(url) {
    return typeof url === 'string' && MEDIA_EXT.test(url);
  }

  function typeOf(url) {
    var m = MEDIA_EXT.exec(String(url || ''));
    return m ? m[1].toLowerCase() : '';
  }

  function isHls(url) {
    return HLS_RE.test(String(url || ''));
  }

  function absolute(u, base) {
    if (!u) return '';
    try { return new URL(u, base).href; } catch (e) { return String(u); }
  }

  /*
   * Recursively walk any JSON value and collect absolute media URLs.
   * Works with arbitrary API schemas: no hard-coded key names.
   */
  function extractMediaUrls(value, out, depth) {
    out = out || new Set();
    depth = depth || 0;
    if (value == null || depth > 8) return out;

    if (typeof value === 'string') {
      var s = value.trim();
      if (ABSOLUTE_RE.test(s) && MEDIA_EXT.test(s)) out.add(s.replace(/^http:/, 'https:'));
      return out;
    }
    if (Array.isArray(value)) {
      for (var i = 0; i < value.length; i++) extractMediaUrls(value[i], out, depth + 1);
      return out;
    }
    if (typeof value === 'object') {
      for (var k in value) {
        if (Object.prototype.hasOwnProperty.call(value, k)) {
          extractMediaUrls(value[k], out, depth + 1);
        }
      }
    }
    return out;
  }

  /* Parse `KEY=value,KEY="quoted",...` attribute lists. */
  function parseAttrs(text) {
    var out = {};
    var re = /([A-Za-z0-9-]+)=("[^"]*"|[^,]*)/g;
    var m;
    while ((m = re.exec(text))) {
      var v = m[2];
      if (v.charAt(0) === '"') v = v.slice(1, -1);
      out[m[1].toUpperCase()] = v;
    }
    return out;
  }

  /*
   * Parse a playlist (master or media) into a structure the merger can use.
   * baseUrl is required to resolve relative segment URIs.
   */
  function parsePlaylist(text, baseUrl) {
    var r = {
      ok: false,
      master: false,
      encrypted: false,
      drm: false,
      fmp4: false,
      vod: false,
      live: false,
      initUrl: '',
      targetDuration: 0,
      duration: 0,
      resolution: '',
      variants: [],
      segments: []
    };
    if (typeof text !== 'string' || text.indexOf('#EXTM3U') < 0) return r;

    r.ok = true;
    var lines = text.split(/\r?\n/);
    var variant = null;
    var key = null;
    var dur = 0;
    var nextSeq = 0;

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;

      if (line.indexOf('#EXT-X-STREAM-INF:') === 0) {
        r.master = true;
        variant = parseAttrs(line.slice(18));
        continue;
      }

      if (variant && line.charAt(0) !== '#') {
        r.variants.push({
          url: absolute(line, baseUrl),
          resolution: variant.RESOLUTION || '',
          bandwidth: parseInt(variant.BANDWIDTH || '0', 10) || 0,
          codecs: variant.CODECS || ''
        });
        variant = null;
        continue;
      }

      if (line.indexOf('#EXTINF:') === 0) {
        var d = parseFloat(line.slice(8).split(',')[0]);
        dur = isFinite(d) && d > 0 ? d : 0;
        continue;
      }

      if (line.indexOf('#EXT-X-KEY:') === 0) {
        var ka = parseAttrs(line.slice(11));
        if (ka.METHOD && ka.METHOD !== 'NONE') {
          r.encrypted = true;
          if (ka.METHOD !== 'AES-128') r.drm = true;
          key = {
            method: ka.METHOD,
            uri: ka.URI ? absolute(ka.URI, baseUrl) : '',
            iv: ka.IV || ''
          };
        } else {
          key = null;
        }
        continue;
      }

      if (line.indexOf('#EXT-X-MAP:') === 0) {
        var ma = parseAttrs(line.slice(11));
        if (ma.URI) {
          r.fmp4 = true;
          r.initUrl = absolute(ma.URI, baseUrl);
        }
        continue;
      }

      if (line.indexOf('#EXT-X-TARGETDURATION:') === 0) {
        r.targetDuration = parseFloat(line.slice(22)) || 0;
        continue;
      }

      if (line.indexOf('#EXT-X-MEDIA-SEQUENCE:') === 0) {
        nextSeq = parseInt(line.slice(22), 10) || 0;
        continue;
      }

      if (line.indexOf('#EXT-X-ENDLIST') === 0) {
        r.vod = true;
        continue;
      }

      if (line.indexOf('#EXT-X-PLAYLIST-TYPE:') === 0) {
        if (line.indexOf('VOD') > 0) r.vod = true;
        continue;
      }

      if (line.charAt(0) === '#') continue;

      r.segments.push({ url: absolute(line, baseUrl), duration: dur, key: key, sequence: nextSeq++ });
      r.duration += dur;
      dur = 0;
    }

    r.duration = Math.round(r.duration);
    if (r.variants.length) {
      r.resolution = r.variants
        .map(function (v) { return v.resolution; })
        .filter(Boolean)
        .join(' / ');
    }
    r.live = !r.vod && !r.master && r.targetDuration > 0;
    return r;
  }

  /* Backwards-compatible name used by v1 callers. */
  function parseHls(text) {
    var r = parsePlaylist(text, 'https://example.invalid/');
    return {
      ok: r.ok,
      master: r.master,
      encrypted: r.encrypted,
      segmented: r.fmp4,
      segments: r.segments.length,
      duration: r.duration,
      resolution: r.resolution,
      bandwidth: r.variants.reduce(function (m, v) { return Math.max(m, v.bandwidth); }, 0),
      variants: r.variants
    };
  }

  /* Pick the highest-bandwidth rendition; that is what viewers expect. */
  function pickVariant(variants) {
    if (!variants || !variants.length) return null;
    var best = variants[0];
    for (var i = 1; i < variants.length; i++) {
      if (variants[i].bandwidth > best.bandwidth) best = variants[i];
    }
    return best;
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function timestamp() {
    var d = new Date();
    return '' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) +
      '_' + pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds());
  }

  /*
   * Suggested filename for the Save dialog. Unlike v1 this keeps CJK: the
   * browser file picker handles Unicode fine, and a readable name is the
   * whole point of a one-click save. Only path-illegal characters go.
   */
  function suggestName(title, ext) {
    var base = String(title || '')
      .replace(/[\\/:*?"<>|\r\n\t]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);
    if (!base) base = 'video_' + timestamp();
    return base + '.' + (ext || 'mp4');
  }

  /*
   * ASCII-only, shell-safe name for the ffmpeg fallback command: CJK in a
   * pasted command breaks in cmd / PowerShell 5.1.
   */
  function safeFilename(title, ext) {
    var raw = String(title || 'media');
    var ascii = raw
      .replace(/[^\x20-\x7E]/g, ' ')
      .replace(/[\\/:*?"<>|]/g, ' ')
      .replace(/[^A-Za-z0-9._-]+/g, '_')
      .replace(/^[_.-]+|[_.-]+$/g, '')
      .slice(0, 40);
    if (ascii.replace(/[^A-Za-z0-9]/g, '').length < 3) ascii = 'video';
    return ascii + '_' + timestamp() + '.' + (ext || 'mp4');
  }

  /*
   * ffmpeg command for the advanced fallback. -referer instead of
   * -headers avoids the CRLF warning that PowerShell renders as an error.
   */
  function ffmpegCommand(url, referer, outputName) {
    var out = outputName || 'output.mp4';
    var ref = referer ? ' -referer "' + referer + '"' : '';
    return 'ffmpeg -hide_banner -loglevel error -stats' + ref +
      ' -reconnect 1 -reconnect_streamed 1 -reconnect_delay_max 5 -multiple_requests 1' +
      ' -i "' + url + '" -c copy -movflags +faststart -y "' + out + '"';
  }

  function humanBytes(n) {
    if (!isFinite(n) || n < 0) return '';
    var u = ['B', 'KB', 'MB', 'GB', 'TB'];
    var i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return n.toFixed(i === 0 ? 0 : 1) + ' ' + u[i];
  }

  function humanDuration(sec) {
    sec = Math.max(0, Math.round(sec || 0));
    var h = Math.floor(sec / 3600);
    var m = Math.floor((sec % 3600) / 60);
    var s = sec % 60;
    return (h ? h + 'h' : '') + (m || h ? m + 'm' : '') + s + 's';
  }

  var API = {
    isMediaUrl: isMediaUrl,
    typeOf: typeOf,
    isHls: isHls,
    absolute: absolute,
    extractMediaUrls: extractMediaUrls,
    parseAttrs: parseAttrs,
    parsePlaylist: parsePlaylist,
    parseHls: parseHls,
    pickVariant: pickVariant,
    ffmpegCommand: ffmpegCommand,
    suggestName: suggestName,
    safeFilename: safeFilename,
    humanBytes: humanBytes,
    humanDuration: humanDuration,
    timestamp: timestamp
  };

  root.MediaAnalyzer = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));

/*
 * Background v2.0.0: collect media URLs from webRequest and content scripts.
 * MediaAnalyzer is prepended by build.py so self.MediaAnalyzer exists.
 *
 * v2: .ts segments are dropped at the capture layer, not in the UI. They are
 * parts of a playlist, and listing hundreds of them is what made v1 unusable.
 */
(function () {
  'use strict';

  var api = (typeof browser !== 'undefined' && browser.runtime) ? browser : chrome;
  var A = (typeof self !== 'undefined' && self.MediaAnalyzer) ? self.MediaAnalyzer : null;
  var KEY = 'mc_media_store_v2';
  var MAX_PAGES = 30;
  var MAX_ITEMS = 300;
  var db = {};
  var tabUrls = {};

  function persist() {
    try { api.storage.local.set({ mc_media_store_v2: db }); } catch (e) {}
  }

  function load() {
    try {
      var p = api.storage.local.get(KEY);
      if (p && typeof p.then === 'function') {
        p.then(function (r) { db = (r && r[KEY]) || {}; updateBadge(); });
      } else {
        api.storage.local.get(KEY, function (r) { db = (r && r[KEY]) || {}; updateBadge(); });
      }
    } catch (e) { db = {}; }
  }

  function updateBadge() {
    var n = (db.__all && db.__all.items.length) || 0;
    var text = n ? String(n > 99 ? '99+' : n) : '';
    try {
      if (api.action && api.action.setBadgeText) api.action.setBadgeText({ text: text });
      else if (api.browserAction && api.browserAction.setBadgeText) api.browserAction.setBadgeText({ text: text });
    } catch (e) {}
  }

  function pushItem(bucket, url, source) {
    if (!url || !A || !A.isMediaUrl(url)) return;
    if (A.typeOf(url) === 'ts') return;
    for (var i = 0; i < bucket.items.length; i++) {
      if (bucket.items[i].url === url) return;
    }
    bucket.items.push({
      url: url,
      type: A.typeOf(url),
      ts: Date.now(),
      source: source || ''
    });
  }

  function addMedia(urls, pageUrl, title, source) {
    if (!urls || !urls.length) return;
    var key = pageUrl || 'unknown';
    var bucket = db[key] || { pageUrl: pageUrl, title: title || '', items: [] };
    if (title && !bucket.title) bucket.title = title;
    for (var i = 0; i < urls.length; i++) pushItem(bucket, urls[i], source);
    db[key] = bucket;

    if (!db.__all) db.__all = { pageUrl: '', title: 'All detected', items: [] };
    for (var j = 0; j < urls.length; j++) pushItem(db.__all, urls[j], source);
    if (db.__all.items.length > MAX_ITEMS) db.__all.items = db.__all.items.slice(-MAX_ITEMS);

    var keys = Object.keys(db).filter(function (k) { return k !== '__all'; });
    while (keys.length > MAX_PAGES) { delete db[keys.shift()]; }
    persist();
    updateBadge();
  }

  function mediaUrlFromRequest(details) {
    var u = details.url || '';
    return A && A.isMediaUrl(u) ? u : '';
  }

  try {
    api.webRequest.onBeforeRequest.addListener(function (details) {
      var u = mediaUrlFromRequest(details);
      if (!u) return;
      var page = '';
      if (details.tabId >= 0 && tabUrls[details.tabId]) page = tabUrls[details.tabId];
      else if (details.initiator) page = details.initiator;
      addMedia([u], page, '', 'webRequest');
    }, { urls: ['<all_urls>'] });
  } catch (e) {}

  try {
    if (api.tabs && api.tabs.onUpdated) {
      api.tabs.onUpdated.addListener(function (tabId, changeInfo, tab) {
        if (changeInfo.url || (tab && tab.url)) tabUrls[tabId] = changeInfo.url || tab.url;
      });
      api.tabs.onRemoved.addListener(function (tabId) { delete tabUrls[tabId]; });
    }
  } catch (e) {}

  api.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (!msg) return;
    if (msg.type === 'MC_MEDIA_FOUND') {
      addMedia(msg.urls, msg.pageUrl, msg.title, msg.source);
      return;
    }
    if (msg.type === 'MC_GET_PAGE') {
      var key = msg.pageUrl || (sender && sender.tab && sender.tab.url) || '';
      sendResponse({ page: db[key] || null, all: db.__all || null });
      return;
    }
    if (msg.type === 'MC_CLEAR') {
      db = {};
      persist();
      updateBadge();
      sendResponse({ ok: true });
      return;
    }
  });

  load();
})();
