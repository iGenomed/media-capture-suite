/* Minimal i18n shim: chrome.i18n messages + data-i18n attributes. */
(function (root) {
  'use strict';

  function t(key, subs) {
    try {
      var api = (typeof browser !== 'undefined' && browser.i18n) ? browser.i18n : chrome.i18n;
      var msg = api.getMessage(key, subs || undefined);
      return msg || key;
    } catch (e) {
      return key;
    }
  }

  function lang() {
    try {
      var api = (typeof browser !== 'undefined' && browser.i18n) ? browser.i18n : chrome.i18n;
      return api.getUILanguage() || 'en';
    } catch (e) {
      return 'en';
    }
  }

  function apply(scope) {
    var nodes = (scope || document).querySelectorAll('[data-i18n]');
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].textContent = t(nodes[i].getAttribute('data-i18n'));
    }
    var ph = (scope || document).querySelectorAll('[data-i18n-ph]');
    for (var j = 0; j < ph.length; j++) {
      ph[j].setAttribute('placeholder', t(ph[j].getAttribute('data-i18n-ph')));
    }
    var html = document.documentElement;
    if (html) html.lang = lang().replace('_', '-');
  }

  root.MCI18n = { t: t, lang: lang, apply: apply };
})(window);
