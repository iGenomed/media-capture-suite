/*
 * Content script: scans DOM and installs a MAIN-world hook for fetch/XHR.
 * The hook reports media URLs found in JSON responses back via postMessage.
 * It is generic: no host, hash or filename fingerprinting.
 */
(function () {
  'use strict';

  var api = (typeof browser !== 'undefined' && browser.runtime) ? browser : chrome;
  var A = window.MediaAnalyzer;

  function report(urls, source) {
    if (!urls || !urls.length || !api || !api.runtime) return;
    try {
      api.runtime.sendMessage({
        type: 'MC_MEDIA_FOUND',
        urls: Array.from(urls),
        source: source,
        pageUrl: location.href,
        title: document.title || ''
      });
    } catch (e) { /* context invalidated */ }
  }

  /* Injected verbatim into the page's MAIN world. */
  function mainHook() {
    if (window.__mcHookInstalled) return;
    window.__mcHookInstalled = true;

    var RE = /\.(m3u8|mp4|mp3|webm|mov|m4a|aac|ts|flv)(?:[?#]|$)/i;
    var ABS = /^(?:https?:)?\/\//i;

    function extract(value, out, depth) {
      out = out || new Set();
      depth = depth || 0;
      if (value == null || depth > 8) return out;
      if (typeof value === 'string') {
        var s = value.trim();
        if (ABS.test(s) && RE.test(s)) out.add(s.replace(/^http:/, 'https:'));
        return out;
      }
      if (Array.isArray(value)) {
        for (var i = 0; i < value.length; i++) extract(value[i], out, depth + 1);
        return out;
      }
      if (typeof value === 'object') {
        for (var k in value) {
          if (Object.prototype.hasOwnProperty.call(value, k)) extract(value[k], out, depth + 1);
        }
      }
      return out;
    }

    function emit(urls, source) {
      if (urls && urls.size) {
        window.postMessage({ __mc_media: true, urls: Array.from(urls), source: source }, '*');
      }
    }

    var nativeFetch = window.fetch;
    if (nativeFetch && !nativeFetch.__mc) {
      window.fetch = function () {
        var p = nativeFetch.apply(this, arguments);
        return p.then(function (resp) {
          try {
            var ct = (resp.headers && resp.headers.get && resp.headers.get('content-type')) || '';
            if (ct.indexOf('json') >= 0) {
              resp.clone().json().then(function (j) { emit(extract(j), 'fetch'); }).catch(function () {});
            }
          } catch (e) {}
          return resp;
        });
      };
      window.fetch.__mc = true;
    }

    var nativeOpen = XMLHttpRequest.prototype.open;
    var nativeSend = XMLHttpRequest.prototype.send;
    if (nativeOpen && !nativeOpen.__mc) {
      XMLHttpRequest.prototype.open = function (method, url) {
        this.__mcReqUrl = url;
        return nativeOpen.apply(this, arguments);
      };
      XMLHttpRequest.prototype.send = function () {
        var self = this;
        this.addEventListener('load', function () {
          try {
            var ct = self.getResponseHeader('content-type') || '';
            if (ct.indexOf('json') >= 0) {
              emit(extract(JSON.parse(self.responseText)), 'xhr');
            }
          } catch (e) {}
        });
        return nativeSend.apply(this, arguments);
      };
      XMLHttpRequest.prototype.open.__mc = true;
    }
  }

  function injectHook() {
    try {
      var script = document.createElement('script');
      script.textContent = '(' + mainHook.toString() + ')();';
      (document.head || document.documentElement).appendChild(script);
      script.remove();
    } catch (e) { /* CSP may block; webRequest still works */ }
  }

  function scanDom() {
    var found = new Set();
    var nodes = document.querySelectorAll('video[src], audio[src], source[src]');
    for (var i = 0; i < nodes.length; i++) {
      var src = nodes[i].getAttribute('src');
      if (src && A && A.isMediaUrl(src)) {
        try { found.add(new URL(src, location.href).href); } catch (e) { found.add(src); }
      }
    }
    if (found.size) report(found, 'dom');
  }

  window.addEventListener('message', function (e) {
    if (e.source === window && e.data && e.data.__mc_media) {
      report(e.data.urls, e.data.source || 'hook');
    }
  });

  if (document.documentElement) injectHook();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scanDom);
  } else {
    scanDom();
  }
  window.addEventListener('load', scanDom);
})();
