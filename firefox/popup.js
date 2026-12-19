/*
 * Popup v2.0.0: pick one video, press one button.
 * Everything technical lives behind the "Advanced" disclosure.
 */
(function () {
  'use strict';

  var isFF = typeof browser !== 'undefined' && browser.runtime;
  var api = isFF ? browser : chrome;
  var A = window.MediaAnalyzer;
  var t = window.MCI18n ? window.MCI18n.t : function (k) { return k; };

  var el = {
    list: document.getElementById('list'),
    count: document.getElementById('count'),
    panel: document.getElementById('panel'),
    kv: document.getElementById('kv'),
    save: document.getElementById('save'),
    status: document.getElementById('status'),
    clear: document.getElementById('clear'),
    copyUrl: document.getElementById('copyUrl'),
    copyCmd: document.getElementById('copyCmd'),
    openTab: document.getElementById('openTab'),
    downloadPlaylist: document.getElementById('downloadPlaylist')
  };

  var state = { items: [], selected: null, meta: null, pageUrl: '', title: '' };

  if (window.MCI18n) window.MCI18n.apply(document);
  document.title = t('appName');

  function status(msg, kind) {
    el.status.textContent = msg || '';
    el.status.className = kind || '';
  }

  function send(msg, cb) {
    try {
      if (isFF) {
        browser.runtime.sendMessage(msg).then(cb).catch(function () { cb(null); });
      } else {
        chrome.runtime.sendMessage(msg, function (r) { cb(r); });
      }
    } catch (e) { cb(null); }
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

  function activeTab(cb) {
    try {
      if (isFF) {
        browser.tabs.query({ active: true, currentWindow: true })
          .then(function (r) { cb(r && r[0] || null); }).catch(function () { cb(null); });
      } else {
        chrome.tabs.query({ active: true, currentWindow: true }, function (r) { cb(r && r[0] || null); });
      }
    } catch (e) { cb(null); }
  }

  function openTab(url) {
    try {
      if (isFF) browser.tabs.create({ url: url });
      else chrome.tabs.create({ url: url });
      window.close();
    } catch (e) { status(t('tabOpenFail'), 'error'); }
  }

  function mergeItems(page, all) {
    var seen = {};
    var out = [];
    function add(bucket) {
      if (!bucket || !bucket.items) return;
      bucket.items.forEach(function (it) {
        if (!it.url || seen[it.url]) return;
        seen[it.url] = true;
        out.push(it);
      });
    }
    add(page);
    add(all);
    function rank(it) {
      var type = A.typeOf(it.url);
      if (type === 'm3u8') return 0;
      if (type === 'mp4' || type === 'webm') return 1;
      return 2;
    }
    out.sort(function (a, b) {
      var d = rank(a) - rank(b);
      return d !== 0 ? d : (b.ts || 0) - (a.ts || 0);
    });
    return out;
  }

  function renderList() {
    el.count.textContent = state.items.length;
    el.list.innerHTML = '';
    if (!state.items.length) {
      var empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = t('empty');
      el.list.appendChild(empty);
      el.panel.classList.add('hidden');
      return;
    }
    state.items.forEach(function (it) {
      var row = document.createElement('div');
      row.className = 'item' + (state.selected && state.selected.url === it.url ? ' active' : '');

      var top = document.createElement('div');
      top.className = 'item-top';
      var badge = document.createElement('span');
      badge.className = 'badge ' + (it.type || A.typeOf(it.url) || '');
      badge.textContent = it.type || A.typeOf(it.url) || 'media';
      var url = document.createElement('span');
      url.className = 'url';
      url.textContent = it.url;
      url.title = it.url;
      top.appendChild(badge);
      top.appendChild(url);

      var meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = new Date(it.ts || Date.now()).toLocaleTimeString();

      row.appendChild(top);
      row.appendChild(meta);
      row.addEventListener('click', function () { select(it); });
      el.list.appendChild(row);
    });
  }

  function kv(pairs) {
    el.kv.innerHTML = '';
    pairs.forEach(function (p) {
      var k = document.createElement('span');
      k.textContent = p[0];
      var v = document.createElement('span');
      if (p[2]) v.className = 'mono';
      v.textContent = p[1];
      el.kv.appendChild(k);
      el.kv.appendChild(v);
    });
  }

  function baseInfo(item, extra) {
    var pairs = [
      [t('metaFile'), A.typeOf(item.url) === 'm3u8' ? t('fileHls') : (item.type || 'media').toUpperCase()]
    ];
    return pairs.concat(extra || []);
  }

  function select(item) {
    state.selected = item;
    state.meta = null;
    renderList();
    el.panel.classList.remove('hidden');
    el.save.disabled = true;
    el.save.textContent = t(A.isHls(item.url) ? 'saveMp4' : 'saveFile');

    if (A.isHls(item.url)) {
      kv([
        [t('metaFile'), t('fileHls')],
        [t('metaDuration'), t('parsing')],
        [t('metaSegments'), '-'],
        [t('metaEncrypted'), '-']
      ]);
      status(t('parsing'));
      probe(item.url);
    } else {
      kv([
        [t('metaFile'), (item.type || A.typeOf(item.url) || 'media').toUpperCase()],
        [t('metaLink'), item.url, true]
      ]);
      el.save.disabled = false;
      status(t('directReady'), 'ok');
    }
  }

  function fetchText(url) {
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 15000);
    return fetch(url, { signal: controller.signal, credentials: 'include', cache: 'no-store' })
      .then(function (r) {
        clearTimeout(timer);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.text();
      })
      .catch(function (e) { clearTimeout(timer); throw e; });
  }

  function probe(url) {
    fetchText(url).then(function (text) {
      var pl = A.parsePlaylist(text, url);
      if (!pl.ok) { status(t('parseFail'), 'error'); el.save.disabled = false; return; }
      if (pl.master) {
        var best = A.pickVariant(pl.variants);
        if (!best) { status(t('parseFail'), 'error'); el.save.disabled = false; return; }
        return fetchText(best.url).then(function (t2) {
          var sub = A.parsePlaylist(t2, best.url);
          finish(sub, best);
        });
      }
      finish(pl, null);
    }).catch(function (e) {
      status(t('parseFail') + ' (' + e.message + ')', 'error');
      el.save.disabled = false;
    });
  }

  function finish(pl, variant) {
    state.meta = pl;
    var pairs = [
      [t('metaFile'), t('fileHls')],
      [t('metaDuration'), A.humanDuration(pl.duration)],
      [t('metaSegments'), String(pl.segments.length)]
    ];
    if (pl.resolution || (variant && variant.resolution)) {
      pairs.push([t('metaResolution'), pl.resolution || variant.resolution]);
    }
    pairs.push([t('metaEncrypted'), pl.drm ? t('encDrm') : (pl.encrypted ? t('encAes') : t('encNone'))]);

    kv(pairs);
    el.save.disabled = false;
    if (pl.drm) status(t('drmWarn'), 'warn');
    else if (pl.live) status(t('liveWarn'), 'warn');
    else if (pl.encrypted) status(t('aesNote'), 'ok');
    else status(t('readyToSave'), 'ok');
  }

  function pageTitle(tab) {
    var raw = (state.pageUrl || (tab && tab.title) || '').toString();
    var fromTab = tab && tab.title ? tab.title : '';
    return fromTab || raw || document.title || 'video';
  }

  el.save.addEventListener('click', function () {
    var item = state.selected;
    if (!item) { status(t('noSelection'), 'error'); return; }

    if (!A.isHls(item.url)) {
      var name = A.suggestName(pageTitle(state.tab), A.typeOf(item.url) || 'mp4');
      try {
        var p = api.downloads.download({ url: item.url, filename: name, conflictAction: 'uniquify' });
        if (p && typeof p.then === 'function') {
          p.then(function () { status(t('downloadStarted'), 'ok'); })
            .catch(function (e) { status(t('downloadFail') + ': ' + e.message, 'error'); });
        } else {
          status(t('downloadStarted'), 'ok');
        }
      } catch (e) { status(t('downloadFail') + ': ' + e.message, 'error'); }
      return;
    }

    var params = [
      'url=' + encodeURIComponent(item.url),
      'title=' + encodeURIComponent(pageTitle(state.tab)),
      'page=' + encodeURIComponent(state.pageUrl || '')
    ];
    openTab(api.runtime.getURL('saver.html') + '?' + params.join('&'));
  });

  el.clear.addEventListener('click', function () {
    send({ type: 'MC_CLEAR' }, function () {
      state.items = [];
      state.selected = null;
      state.meta = null;
      el.panel.classList.add('hidden');
      renderList();
      status(t('clearDone'));
    });
  });

  el.copyUrl.addEventListener('click', function () {
    if (!state.selected) { status(t('noSelection'), 'error'); return; }
    copyText(state.selected.url)
      .then(function () { status(t('copied'), 'ok'); })
      .catch(function () { status(t('copyFail'), 'error'); });
  });

  el.copyCmd.addEventListener('click', function () {
    if (!state.selected) { status(t('noSelection'), 'error'); return; }
    var ref = '';
    try { ref = new URL(state.selected.url).origin + '/'; } catch (e) {}
    var name = A.safeFilename(pageTitle(state.tab), 'mp4');
    copyText(A.ffmpegCommand(state.selected.url, ref, name))
      .then(function () { status(t('cmdCopied'), 'ok'); })
      .catch(function () { status(t('copyFail'), 'error'); });
  });

  el.openTab.addEventListener('click', function () {
    if (!state.selected) { status(t('noSelection'), 'error'); return; }
    openTab(state.selected.url);
  });

  el.downloadPlaylist.addEventListener('click', function () {
    if (!state.selected) { status(t('noSelection'), 'error'); return; }
    if (!A.isHls(state.selected.url)) { status(t('notPlaylist'), 'error'); return; }
    fetchText(state.selected.url).then(function (text) {
      var blob = new Blob([text], { type: 'application/vnd.apple.mpegurl' });
      var url = URL.createObjectURL(blob);
      var name = A.safeFilename(pageTitle(state.tab), 'm3u8');
      var p = api.downloads.download({ url: url, filename: name, conflictAction: 'uniquify' });
      if (p && typeof p.then === 'function') {
        p.then(function () { setTimeout(function () { URL.revokeObjectURL(url); }, 60000); status(t('playlistSaved'), 'ok'); });
      } else {
        status(t('playlistSaved'), 'ok');
      }
    }).catch(function (e) { status(t('downloadFail') + ': ' + e.message, 'error'); });
  });

  activeTab(function (tab) {
    state.tab = tab;
    state.pageUrl = (tab && tab.url) || '';
    send({ type: 'MC_GET_PAGE', pageUrl: state.pageUrl }, function (data) {
      if (!data) { status(t('bgNoResponse'), 'error'); return; }
      state.items = mergeItems(data.page, data.all);
      renderList();
      if (state.items.length) {
        select(state.items[0]);
      } else {
        status(t('emptyHint'));
      }
    });
  });
})();
