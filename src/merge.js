/*
 * HlsMerge v2.0.0
 * Turn an HLS playlist into ONE playable MP4 file, inside the browser.
 *
 * Two paths, chosen from the playlist itself:
 *  - fMP4 playlists (#EXT-X-MAP): init segment + media segments are already
 *    ISO-BMFF, so they are concatenated verbatim.
 *  - MPEG-TS playlists: every segment is transmuxed to fragmented MP4 with
 *    mux.js (no re-encode), init written once, fragments appended.
 *
 * AES-128 (RFC 8216) is decrypted with WebCrypto. SAMPLE-AES / DRM, live
 * playlists and playlists without segments are refused with a stable code so
 * the UI can explain the fallback instead of failing silently.
 *
 * Requires: window.MediaAnalyzer, window.muxjs (TS path only), and a sink
 * ({ write(Uint8Array): Promise, close(): Promise, abort(): Promise }).
 */
(function (root) {
  'use strict';

  var A = root.MediaAnalyzer;

  function aborted(signal) {
    return !!(signal && signal.aborted);
  }

  async function fetchBuffer(url, signal) {
    var r = await fetch(url, { signal: signal, credentials: 'include', cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return new Uint8Array(await r.arrayBuffer());
  }

  async function fetchText(url, signal) {
    var r = await fetch(url, { signal: signal, credentials: 'include', cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.text();
  }

  function hexToBytes(hex) {
    var h = String(hex || '').replace(/^0x/i, '');
    if (!h) return new Uint8Array(16);
    if (h.length % 2) h = '0' + h;
    var out = new Uint8Array(h.length / 2);
    for (var i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
    return out;
  }

  /* Media sequence number as a big-endian 128-bit IV (RFC 8216 5.2). */
  function sequenceIV(n) {
    var iv = new Uint8Array(16);
    var v = Math.max(0, Number(n) || 0);
    for (var i = 15; i >= 8 && v > 0; i--) {
      iv[i] = v % 256;
      v = Math.floor(v / 256);
    }
    return iv;
  }

  function makeDecryptor(signal) {
    var keys = {};
    return async function decryptSegment(raw, seg, fallbackSeq) {
      if (!seg.key || seg.key.method !== 'AES-128' || !seg.key.uri) return raw;
      if (!keys[seg.key.uri]) {
        var rawKey = await fetchBuffer(seg.key.uri, signal);
        keys[seg.key.uri] = await crypto.subtle.importKey('raw', rawKey, { name: 'AES-CBC' }, false, ['decrypt']);
      }
      var iv = seg.key.iv ? hexToBytes(seg.key.iv) : sequenceIV(seg.sequence != null ? seg.sequence : fallbackSeq);
      return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv: iv }, keys[seg.key.uri], raw));
    };
  }

  async function resolvePlaylist(url, signal) {
    var text = await fetchText(url, signal);
    var pl = A.parsePlaylist(text, url);
    if (!pl.ok) throw new Error('NOT_HLS');
    if (pl.master) {
      var best = A.pickVariant(pl.variants);
      if (!best) throw new Error('EMPTY_MASTER');
      url = best.url;
      text = await fetchText(url, signal);
      pl = A.parsePlaylist(text, url);
      if (!pl.ok) throw new Error('NOT_HLS');
    }
    return { url: url, playlist: pl };
  }

  /*
   * opts = { sink, signal, parallel, onProgress }
   * Resolves to { bytes, segments, duration, kind }.
   */
  async function save(playlistUrl, opts) {
    opts = opts || {};
    var signal = opts.signal;
    var sink = opts.sink;
    var parallel = Math.max(1, Math.min(opts.parallel || 4, 8));
    var report = opts.onProgress || function () {};

    if (!sink) throw new Error('NO_SINK');

    report({ phase: 'playlist', done: 0, total: 0, bytes: 0 });
    var resolved = await resolvePlaylist(playlistUrl, signal);
    var pl = resolved.playlist;

    if (pl.drm) throw new Error('DRM');
    if (pl.live) throw new Error('LIVE');
    if (!pl.segments.length) throw new Error('NO_SEGMENTS');

    var total = pl.segments.length;
    var bytes = 0;
    var i;
    var decryptSegment = makeDecryptor(signal);

    /* ---------- fMP4: straight concatenation ---------- */
    if (pl.fmp4) {
      if (pl.initUrl) {
        var init = await fetchBuffer(pl.initUrl, signal);
        await sink.write(init);
        bytes += init.byteLength;
      }
      for (i = 0; i < total; i++) {
        if (aborted(signal)) throw new Error('CANCELLED');
        var rawPart = await fetchBuffer(pl.segments[i].url, signal);
        var part = await decryptSegment(rawPart, pl.segments[i], i);
        await sink.write(part);
        bytes += part.byteLength;
        report({ phase: 'merge', done: i + 1, total: total, bytes: bytes });
      }
      await sink.close();
      return { bytes: bytes, segments: total, duration: pl.duration, kind: 'fmp4' };
    }

    /* ---------- MPEG-TS: incremental transmux ---------- */
    if (!root.muxjs || !root.muxjs.mp4 || !root.muxjs.mp4.Transmuxer) {
      throw new Error('NO_TRANSMUXER');
    }

    /*
     * mux.js buffers everything until flush() and then allocates ONE
     * Uint8Array the size of the whole video (hundreds of MB to GBs).
     * Flushing in bounded batches keeps the peak at one batch while the
     * timestamps stay continuous (timelineStartInfo is per track).
     */
    var FLUSH_BYTES = 32 * 1024 * 1024;
    var transmuxer = new root.muxjs.mp4.Transmuxer({ remux: true });
    var pending = [];
    var wroteInit = false;

    transmuxer.on('data', function (part) { pending.push(part); });

    async function drain() {
      while (pending.length) {
        var p = pending.shift();
        if (p.initSegment && !wroteInit) {
          wroteInit = true;
          var initBytes = p.initSegment instanceof Uint8Array ? p.initSegment : new Uint8Array(p.initSegment);
          await sink.write(initBytes);
          bytes += initBytes.byteLength;
        }
        if (p.data && p.data.byteLength) {
          var dataBytes = p.data instanceof Uint8Array ? p.data : new Uint8Array(p.data);
          await sink.write(dataBytes);
          bytes += dataBytes.byteLength;
        }
      }
    }

    var inflight = new Map();

    function prefetch(idx) {
      if (idx >= total || inflight.has(idx)) return;
      inflight.set(idx, fetchBuffer(pl.segments[idx].url, signal).catch(function (e) {
        inflight.delete(idx);
        throw e;
      }));
    }

    var batchBytes = 0;
    for (i = 0; i < total; i++) {
      if (aborted(signal)) throw new Error('CANCELLED');

      for (var k = i; k < Math.min(i + parallel, total); k++) prefetch(k);

      var raw = await inflight.get(i);
      inflight.delete(i);

      var payload = await decryptSegment(raw, pl.segments[i], i);

      transmuxer.push(payload);
      batchBytes += payload.byteLength;
      if (i === 0 || i === total - 1 || batchBytes >= FLUSH_BYTES) {
        transmuxer.flush();
        await drain();
        batchBytes = 0;
      }
      report({ phase: 'merge', done: i + 1, total: total, bytes: bytes });
    }

    await sink.close();

    if (!wroteInit) throw new Error('NO_OUTPUT');
    return { bytes: bytes, segments: total, duration: pl.duration, kind: 'ts' };
  }

  root.HlsMerge = { save: save, resolvePlaylist: resolvePlaylist };
})(typeof window !== 'undefined' ? window : globalThis);
