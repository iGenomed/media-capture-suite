/*
 * Saver page v2.0.0
 * Runs in its own tab so the merge survives popup focus loss.
 * Flow: read playlist -> show metadata -> one click -> pick file -> stream-merge
 * -> write MP4 as segments arrive. Fallback: ffmpeg command is shown whenever
 * the browser cannot finish the job (DRM, live, error).
 */
(function () {
  'use strict';

  var t = window.MCI18n ? window.MCI18n.t : function (k) { return k; };
  var A = window.MediaAnalyzer;
  var M = window.HlsMerge;
  var Sink = window.MediaSink;

  var params = new URLSearchParams(location.search);
  var url = params.get('url') || '';
  var title = params.get('title') || '';
  var pageUrl = params.get('page') || '';

  var el = {
    title: document.getElementById('title'),
    subtitle: document.getElementById('subtitle'),
    kv: document.getElementById('kv'),
    progressWrap: document.getElementById('progressWrap'),
    bar: document.getElementById('bar'),
    statLeft: document.getElementById('statLeft'),
    statRight: document.getElementById('statRight'),
    msg: document.getElementById('msg'),
    cmd: document.getElementById('cmd'),
    start: document.getElementById('start'),
    cancel: document.getElementById('cancel'),
    copyCmd: document.getElementById('copyCmd'),
    close: document.getElementById('close')
  };

  if (window.MCI18n) window.MCI18n.apply(document);

  if (Sink && Sink.cleanupStale) {
    try { Sink.cleanupStale(); } catch (e) {}
  }

  var state = { running: false, controller: null, sink: null, startedAt: 0 };

  function msg(text, kind) {
    el.msg.textContent = text || '';
    el.msg.className = 'msg' + (kind ? ' ' + kind : '');
  }

  function kv(pairs) {
    el.kv.innerHTML = '';
    pairs.forEach(function (p) {
      var k = document.createElement('span');
      k.textContent = p[0];
      var v = document.createElement('span');
      v.textContent = p[1];
      el.kv.appendChild(k);
      el.kv.appendChild(v);
    });
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
    return new Promise(function (resolve, reject) {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy') ? resolve() : reject(new Error('copy failed')); }
      catch (e) { reject(e); }
      document.body.removeChild(ta);
    });
  }

  function ffmpegFor() {
    var ref = '';
    try { ref = new URL(pageUrl || url).origin + '/'; } catch (e) {}
    return A.ffmpegCommand(url, ref, A.safeFilename(title || 'video', 'mp4'));
  }

  function showCmd(note) {
    el.cmd.textContent = ffmpegFor();
    el.cmd.classList.remove('hidden');
    el.copyCmd.classList.remove('hidden');
    if (note) msg(note + '\n' + t('cmdTitle'), 'warn');
  }

  function closeTab() {
    try {
      if (typeof browser !== 'undefined' && browser.tabs && browser.tabs.getCurrent) {
        browser.tabs.getCurrent().then(function (tab) {
          if (tab) browser.tabs.remove(tab.id); else window.close();
        }).catch(function () { window.close(); });
      } else if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.getCurrent) {
        chrome.tabs.getCurrent(function (tab) {
          if (tab) chrome.tabs.remove(tab.id); else window.close();
        });
      } else {
        window.close();
      }
    } catch (e) { window.close(); }
  }

  function setBar(pct) {
    el.bar.style.width = Math.max(0, Math.min(100, pct)) + '%';
  }

  var started = Date.now();
  function onProgress(p) {
    if (p.phase === 'playlist') {
      el.statLeft.textContent = '…';
      el.statRight.textContent = '';
      return;
    }
    if (!p.total) return;
    var pct = p.done / p.total * 100;
    setBar(pct);
    el.statLeft.textContent = p.done + ' / ' + p.total + ' (' + pct.toFixed(0) + '%)';
    var sec = Math.max(0.1, (Date.now() - started) / 1000);
    var speed = p.bytes / sec;
    el.statRight.textContent = A.humanBytes(p.bytes) + ' · ' + A.humanBytes(speed) + '/s';
  }

  el.subtitle.textContent = title || url;

  if (!url) {
    msg(t('errNoUrl'), 'error');
    return;
  }

  /* ---------- preflight: show what we are about to merge ---------- */
  kv([[t('kvFile'), t('kvFileHls')], [t('kvDuration'), '…']]);
  msg(t('msgReading'));

  var pre = new AbortController();
  var preTimer = setTimeout(function () { pre.abort(); }, 20000);

  M.resolvePlaylist(url, pre.signal).then(function (res) {
    clearTimeout(preTimer);
    var pl = res.playlist;

    var pairs = [
      [t('kvFile'), t('kvFileHls')],
      [t('kvDuration'), A.humanDuration(pl.duration)],
      [t('kvSegments'), String(pl.segments.length)]
    ];
    if (pl.resolution) pairs.push([t('kvResolution'), pl.resolution]);
    pairs.push([t('kvEncryption'), pl.drm ? t('encDrm') : (pl.encrypted ? t('encAes') : t('encNone'))]);
    if (pageUrl) pairs.push([t('kvSource'), pageUrl]);
    kv(pairs);

    if (pl.drm) { showCmd(t('errDrm')); return; }
    if (pl.live) { showCmd(t('errLive')); return; }
    if (!pl.segments.length) { showCmd(t('errNoSegments')); return; }

    el.start.classList.remove('hidden');
    el.start.disabled = false;
    var sinkMode = Sink.mode ? Sink.mode() : (Sink.supportsFilePicker() ? 'file' : 'memory');
    if (sinkMode === 'file') {
      msg(t('msgReady'), 'ok');
    } else if (sinkMode === 'opfs') {
      el.start.textContent = t('startSaveOnly');
      msg(t('msgReadyOpfs'), 'ok');
    } else {
      el.start.textContent = t('startSaveOnly');
      msg(t('msgReadyMemory'), 'warn');
    }
  }).catch(function (e) {
    clearTimeout(preTimer);
    kv([[t('kvFile'), t('kvFileHls')], [t('kvDuration'), '-']]);
    showCmd(t('errNetwork') + ' ' + (e && e.message ? e.message : String(e)));
  });

  /* ---------- start: file picker + merge ---------- */
  el.start.addEventListener('click', function () {
    if (state.running) return;
    var name = A.suggestName(title || 'video', 'mp4');

    /* The picker must be opened inside the click gesture, so call Sink.create
       before any await. User dismissing the dialog rejects as AbortError. */
    var sinkPromise;
    try {
      sinkPromise = Sink.create(name);
    } catch (e) {
      msg(t('errUnknown') + ' ' + (e && e.message ? e.message : String(e)), 'error');
      return;
    }

    state.running = true;
    state.controller = new AbortController();
    state.sink = null;
    state.startedAt = Date.now();

    el.start.classList.add('hidden');
    el.start.disabled = true;
    el.cancel.classList.remove('hidden');
    el.cancel.disabled = false;
    el.cmd.classList.add('hidden');
    el.copyCmd.classList.add('hidden');
    el.close.classList.add('hidden');
    setBar(0);
    el.statLeft.textContent = '0%';
    el.statRight.textContent = '';
    msg(t('msgWorking'));

    sinkPromise.then(function (sink) {
      state.sink = sink;
      return M.save(url, {
        sink: sink,
        signal: state.controller.signal,
        parallel: 4,
        onProgress: onProgress
      });
    }).then(function (res) {
      state.running = false;
      state.sink = null;
      var sec = Math.max(1, Math.round((Date.now() - state.startedAt) / 1000));
      setBar(100);
      el.statLeft.textContent = '100%';
      el.statRight.textContent = A.humanBytes(res.bytes) + ' · ' + sec + 's';
      msg(t('msgDone') + ' ' + A.humanBytes(res.bytes) + ' · ' + res.segments + ' ' + t('segWord') + ' · ' + sec + 's', 'ok');
      el.cancel.classList.add('hidden');
      el.close.classList.remove('hidden');
    }).catch(function (e) {
      state.running = false;
      el.cancel.classList.add('hidden');
      if (state.sink && state.sink.abort) {
        try { state.sink.abort(); } catch (err) {}
      }
      state.sink = null;

      var code = e && e.message ? e.message : String(e);
      var name = e && e.name ? e.name : '';
      if (code === 'CANCELLED' || name === 'AbortError') {
        msg(t('msgCancelled'), 'warn');
      } else if (/array buffer allocation|allocation failed|out of memory/i.test(code)) {
        showCmd(t('errMemory'));
      } else if (name === 'QuotaExceededError' || /quota/i.test(code)) {
        showCmd(t('errQuota'));
      } else {
        var map = {
          DRM: 'errDrm', LIVE: 'errLive', NO_SEGMENTS: 'errNoSegments',
          NOT_HLS: 'errNoSegments', EMPTY_MASTER: 'errNoSegments',
          NO_TRANSMUXER: 'errNoTransmuxer', NO_OUTPUT: 'errNoOutput'
        };
        var key = map[code];
        if (key) showCmd(t(key));
        else showCmd(t('errUnknown') + ' ' + code);
      }
      el.start.classList.remove('hidden');
      el.start.disabled = false;
    });
  });

  el.cancel.addEventListener('click', function () {
    if (!state.running) return;
    el.cancel.disabled = true;
    msg(t('msgCancelling'));
    if (state.controller) state.controller.abort();
    if (state.sink && state.sink.abort) {
      try { state.sink.abort(); } catch (e) {}
    }
  });

  el.copyCmd.addEventListener('click', function () {
    copyText(ffmpegFor()).then(function () {
      msg(t('cmdCopied'), 'ok');
    }).catch(function () {
      msg(t('copyFail'), 'error');
    });
  });

  el.close.addEventListener('click', closeTab);
})();
