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
