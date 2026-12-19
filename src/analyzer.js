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
