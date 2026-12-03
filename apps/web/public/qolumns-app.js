/*! Qolumns website app (qolumns-app.js) · T-227
 *
 * Puts a business's instant-quote form on any website. No libraries, one global (QolumnsWidget), no cookies,
 * no storage, no tracking, no eval. Safe to paste twice or load again: nothing is ever doubled.
 *
 * FLOATING BUTTON (one per page)
 *   <script src="https://qolumns.com/qolumns-app.js" data-tenant-key="KEY" data-mode="floating" async></script>
 *   Options: data-button-text, data-color (#hex or rgb()), data-text-color, data-side (right|left),
 *   data-offset (px from the bottom), data-offset-x (px from the side), data-size (small|medium|large),
 *   data-z-index, data-service-id (opens on that service), data-display-mode (form|conversational).
 *
 * FORM ON A PAGE (as many as you like)
 *   <div data-qolumns-form data-tenant-key="KEY"></div>
 *   <script src="https://qolumns.com/qolumns-app.js" async></script>
 *   Options on the div: data-service-id, data-display-mode, data-height (px kept free while it loads).
 *   A div without a key uses the key of a script tag on the page. Anything inside the div (a plain link to
 *   the quote page, say) is replaced by the form once the form can be shown, and kept if it cannot.
 *   Older snippets (data-mode="inline" data-container="#id" on the script tag) still work.
 *
 * FROM CODE
 *   QolumnsWidget.init({ tenantKey, mode: 'floating' | 'inline', container: '#id' | element, ...options })
 *   QolumnsWidget.open() / .close() / .refresh() (look for new placements now) / .destroy()
 *   QolumnsWidget.on('opened' | 'closed' | 'submitted', fn) / .off(name, fn)
 *   Also as events on document: 'qolumns:opened', 'qolumns:closed', 'qolumns:submitted'
 *   ('submitted' carries { quoteId, quoteViewUrl, tenantKey }).
 *
 * A wrong key, a business that is gone or switched off: nothing is shown, one console warning.
 * Content-Security-Policy: allow this script's host (https://qolumns.com) in script-src, frame-src and
 * connect-src. Nothing else is needed (no inline script or style is added to the page).
 * The floating button is in a closed shadow root; the form is always in a frame, so neither the page's CSS
 * nor its scripts reach it, and "Powered by" is drawn inside the frame.
 */
(function () {
  'use strict';

  var GLOBAL = 'QolumnsWidget';
  var previous = window[GLOBAL];
  if (previous && previous.__qolumns) {
    // loaded again (pasted twice, a tag manager firing twice): the first copy looks for new placements
    previous.refresh();
    return;
  }

  var FILE = /\/(?:qolumns-app|widget)\.js(?:[?#]|$)/;
  var PREFIX = '[qolumns]';
  var Z_DEFAULT = 2147483000;
  var current = document.currentScript;
  var ORIGIN = originOf(current && FILE.test(current.src) ? current.src : null) || findOrigin();
  var HOST_ORIGIN = /^https?:\/\//.test(window.location.origin) ? window.location.origin : '';

  var listeners = { opened: [], closed: [], submitted: [] };
  var frames = []; // { iframe, kind: 'inline' | 'floating', onResize, onReady, onGone }
  var mounted = typeof WeakSet === 'function' ? new WeakSet() : null;
  var mountedList = []; // fallback when WeakSet is missing
  var fromCode = []; // configs given to init()
  var statusByKey = {};
  var warned = {};
  var floating = null;
  var pendingOpen = false;
  var observer = null;
  var stopped = false;

  function originOf(src) {
    if (!src) return null;
    try { return new URL(src, window.location.href).origin; } catch (e) { return null; }
  }
  function findOrigin() {
    var tags = document.getElementsByTagName('script');
    for (var i = 0; i < tags.length; i++) if (FILE.test(tags[i].src)) return originOf(tags[i].src);
    return window.location.origin;
  }
  function warnOnce(key, text) {
    if (warned[key]) return;
    warned[key] = true;
    if (window.console && console.warn) console.warn(PREFIX + ' ' + text);
  }
  function isMounted(el) { return mounted ? mounted.has(el) : mountedList.indexOf(el) !== -1; }
  function markMounted(el) { if (mounted) mounted.add(el); else mountedList.push(el); }
  function unmark(el) {
    if (mounted) mounted.delete(el);
    else { var i = mountedList.indexOf(el); if (i !== -1) mountedList.splice(i, 1); }
  }

  /* ---------- options ---------- */

  function num(value, min, max, fallback) {
    var n = parseInt(value, 10);
    return isNaN(n) ? fallback : Math.min(max, Math.max(min, n));
  }
  function colour(value) {
    if (typeof value !== 'string') return null;
    value = value.trim();
    if (/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)) return value;
    if (/^(?:rgb|hsl)a?\([\d.,%\s/]+\)$/i.test(value)) return value;
    return null;
  }
  function textOn(bg) {
    var m = /^#([0-9a-f]{3}|[0-9a-f]{6})/i.exec(bg);
    if (!m) return '#ffffff';
    var h = m[1].length === 3 ? m[1].replace(/(.)/g, '$1$1') : m[1];
    var c = [0, 2, 4].map(function (i) {
      var v = parseInt(h.substr(i, 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    var lum = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    return lum > 0.4 ? '#1B2823' : '#ffffff';
  }
  function fromElement(el) {
    function a(name) { var v = el.getAttribute('data-' + name); return v === null ? undefined : v; }
    return {
      tenantKey: a('tenant-key'),
      mode: a('mode'),
      container: a('container'),
      serviceId: a('service-id'),
      displayMode: a('display-mode'),
      buttonText: a('button-text') || a('button-label'),
      accent: a('color') || a('accent'),
      textColor: a('text-color'),
      side: a('side'),
      offset: a('offset'),
      offsetX: a('offset-x'),
      size: a('size'),
      zIndex: a('z-index'),
      height: a('height')
    };
  }
  function validKey(key) { return typeof key === 'string' && /^[A-Za-z0-9_-]{4,80}$/.test(key); }

  /* ---------- can this key's form be shown? (asked once per key) ---------- */

  function available(key) {
    if (!statusByKey[key]) {
      statusByKey[key] = (typeof fetch === 'function'
        ? fetch(ORIGIN + '/api/public/widget/status?tenantKey=' + encodeURIComponent(key), { credentials: 'omit', mode: 'cors' })
            .then(function (r) { return r.json(); })
            .then(function (j) { return j && j.available === true; })
        : Promise.resolve(true)
      ).catch(function () {
        warnOnce('net:' + key, 'Could not reach ' + ORIGIN + '. If this site has a Content-Security-Policy, allow it in script-src, frame-src and connect-src.');
        delete statusByKey[key];
        return false;
      }).then(function (ok) {
        if (!ok) warnOnce('key:' + key, 'Nothing is shown: the key "' + key + '" is not active. Copy the code again from "Get it live" in your ' + 'Qolumns' + ' dashboard.');
        return ok;
      });
    }
    return statusByKey[key];
  }

  function frameUrl(cfg) {
    var q = [];
    if (HOST_ORIGIN) q.push('parentOrigin=' + encodeURIComponent(HOST_ORIGIN));
    if (cfg.serviceId) q.push('serviceId=' + encodeURIComponent(cfg.serviceId));
    if (cfg.displayMode === 'conversational') q.push('mode=conversational');
    return ORIGIN + '/embed/' + encodeURIComponent(cfg.tenantKey) + (q.length ? '?' + q.join('&') : '');
  }
  function makeFrame(cfg) {
    var f = document.createElement('iframe');
    f.src = frameUrl(cfg);
    f.title = 'Get a quote';
    f.setAttribute('frameborder', '0');
    f.setAttribute('allowtransparency', 'true');
    return f;
  }
  function important(el, styles) {
    for (var k in styles) if (Object.prototype.hasOwnProperty.call(styles, k)) el.style.setProperty(k, styles[k], 'important');
  }

  /* ---------- form on a page ---------- */

  function mountInline(container, cfg) {
    if (!container || isMounted(container)) return;
    if (!validKey(cfg.tenantKey)) { warnOnce('nokey', 'A form has no valid data-tenant-key.'); return; }
    markMounted(container);
    available(cfg.tenantKey).then(function (ok) {
      if (!ok) { unmark(container); return; }
      if (!container.isConnected) { unmark(container); return; }
      var reserve = num(cfg.height, 200, 2000, 620);
      while (container.firstChild) container.removeChild(container.firstChild);
      var box = document.createElement('div');
      important(box, { display: 'block', position: 'relative', width: '100%', 'min-height': reserve + 'px', margin: '0', padding: '0', border: '0' });
      container.appendChild(box);
      var load = function () {
        var f = makeFrame(cfg);
        f.setAttribute('scrolling', 'no');
        important(f, { display: 'block', width: '100%', height: reserve + 'px', border: '0', margin: '0', padding: '0', opacity: '0', transition: 'opacity .2s ease', background: 'transparent' });
        var entry = {
          iframe: f, kind: 'inline',
          onReady: function () { f.style.setProperty('opacity', '1', 'important'); },
          onResize: function (h) {
            f.style.setProperty('height', h + 'px', 'important');
            box.style.setProperty('min-height', '0px', 'important');
          },
          onGone: function () { if (box.parentNode) box.parentNode.removeChild(box); }
        };
        frames.push(entry);
        box.appendChild(f);
      };
      if (typeof IntersectionObserver === 'function') {
        var io = new IntersectionObserver(function (seen) {
          for (var i = 0; i < seen.length; i++) if (seen[i].isIntersecting) { io.disconnect(); load(); return; }
        }, { rootMargin: '800px 0px' });
        io.observe(box);
      } else load();
    });
  }

  /* ---------- floating button ---------- */

  var SIZES = { small: ['10px 16px', '14px'], medium: ['14px 22px', '15px'], large: ['17px 28px', '17px'] };

  function css(o) {
    var side = o.side, gap = o.offsetX + 'px';
    return [
      ':host{all:initial}',
      '*{box-sizing:border-box}',
      '.launch{position:fixed;' + side + ':' + gap + ';bottom:' + o.offset + 'px;padding:' + o.pad + ';border:0;border-radius:999px;cursor:pointer;',
      'background:' + o.accent + ';color:' + o.text + ';font:600 ' + o.font + '/1.2 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;',
      'box-shadow:0 6px 24px rgba(27,40,35,.28);transition:transform .15s ease;max-width:calc(100vw - 32px)}',
      '.launch:hover{transform:translateY(-2px)}',
      '.launch:focus-visible,.close:focus-visible{outline:3px solid #1B2823;outline-offset:3px}',
      '.back{position:fixed;inset:0;background:rgba(27,40,35,.4)}',
      '.panel{position:fixed;' + side + ':24px;bottom:24px;width:440px;max-width:calc(100vw - 48px);height:560px;max-height:calc(100vh - 48px);',
      'background:#fff;border-radius:16px;overflow:hidden;display:flex;flex-direction:column;box-shadow:0 24px 64px rgba(27,40,35,.35)}',
      '.bar{flex:none;height:44px;display:flex;justify-content:flex-end;align-items:center;padding:0 6px;background:#fff}',
      '.close{width:36px;height:36px;border:0;border-radius:999px;cursor:pointer;background:rgba(27,40,35,.07);color:#1B2823;font:400 22px/1 sans-serif}',
      '.wait{position:absolute;top:44px;left:0;right:0;padding:32px;text-align:center;color:#626C66;font:400 14px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}',
      'iframe{flex:1;width:100%;border:0;display:block;opacity:0;transition:opacity .2s ease;background:#fff}',
      'iframe.on{opacity:1}',
      '[hidden]{display:none!important}',
      '.edge{position:absolute;width:1px;height:1px;overflow:hidden;opacity:0}',
      '@media (max-width:640px){.panel{inset:0;width:100%;max-width:none;height:100%!important;max-height:none;border-radius:0}}',
      '@media (prefers-reduced-motion:reduce){.launch,iframe{transition:none}.launch:hover{transform:none}}'
    ].join('');
  }

  function addStyles(root, text) {
    try {
      var sheet = new CSSStyleSheet();
      sheet.replaceSync(text);
      root.adoptedStyleSheets = [sheet];
    } catch (e) {
      var s = document.createElement('style'); // older browsers (a strict CSP may refuse it there)
      s.textContent = text;
      root.appendChild(s);
    }
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }

  function mountFloating(cfg) {
    if (floating) {
      if (floating.key !== cfg.tenantKey) warnOnce('two-floating', 'Only one floating button is shown on a page; a second one was left out.');
      return;
    }
    if (!validKey(cfg.tenantKey)) { warnOnce('nokey', 'The floating button has no valid data-tenant-key.'); return; }
    floating = { key: cfg.tenantKey, pending: true };
    available(cfg.tenantKey).then(function (ok) {
      if (!ok) { floating = null; return; }
      buildFloating(cfg);
      if (pendingOpen) { pendingOpen = false; floating.open(); }
    });
  }

  function buildFloating(cfg) {
    var accent = colour(cfg.accent) || '#205E56';
    var size = SIZES[cfg.size] || SIZES.medium;
    var label = (cfg.buttonText || 'Get an instant quote').slice(0, 60);
    var host = document.createElement('div');
    important(host, { all: 'initial', position: 'fixed', top: '0', left: '0', width: '0', height: '0', 'z-index': String(num(cfg.zIndex, 0, 2147483647, Z_DEFAULT)) });
    var root = host.attachShadow({ mode: 'closed' });
    addStyles(root, css({
      side: cfg.side === 'left' ? 'left' : 'right',
      offset: num(cfg.offset, 0, 600, 24),
      offsetX: num(cfg.offsetX, 0, 600, 24),
      accent: accent,
      text: colour(cfg.textColor) || textOn(accent),
      pad: size[0],
      font: size[1]
    }));

    var launch = el('button', 'launch', label);
    launch.type = 'button';
    launch.setAttribute('aria-haspopup', 'dialog');
    var back = el('div', 'back');
    var panel = el('div', 'panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', label);
    var first = el('div', 'edge'), last = el('div', 'edge');
    first.tabIndex = 0; last.tabIndex = 0;
    var bar = el('div', 'bar');
    var close = el('button', 'close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Close');
    var wait = el('div', 'wait', 'Loading…');
    bar.appendChild(close);
    panel.appendChild(first);
    panel.appendChild(bar);
    panel.appendChild(wait);
    panel.appendChild(last);
    back.hidden = true;
    panel.hidden = true;
    root.appendChild(launch);
    root.appendChild(back);
    root.appendChild(panel);

    var state = { key: cfg.tenantKey, host: host, iframe: null, isOpen: false };
    function onKey(e) { if (e.key === 'Escape' || e.key === 'Esc') state.close(); }

    state.open = function () {
      if (state.isOpen) return;
      if (!state.iframe) {
        var f = makeFrame(cfg);
        state.iframe = f;
        frames.push({
          iframe: f, kind: 'floating',
          onReady: function () { f.className = 'on'; wait.hidden = true; },
          onResize: function (h) { panel.style.height = (44 + h) + 'px'; },
          onEscape: function () { state.close(); },
          onGone: function () { state.remove(); }
        });
        panel.insertBefore(f, last);
      }
      back.hidden = false;
      panel.hidden = false;
      launch.hidden = true;
      state.isOpen = true;
      document.addEventListener('keydown', onKey, true);
      close.focus();
      emit('opened', { tenantKey: cfg.tenantKey });
    };
    state.close = function () {
      if (!state.isOpen) return;
      back.hidden = true;
      panel.hidden = true;
      launch.hidden = false;
      state.isOpen = false;
      document.removeEventListener('keydown', onKey, true);
      launch.focus();
      emit('closed', { tenantKey: cfg.tenantKey });
    };
    state.remove = function () {
      if (state.isOpen) { state.isOpen = false; document.removeEventListener('keydown', onKey, true); }
      if (host.parentNode) host.parentNode.removeChild(host);
      floating = null;
    };

    launch.addEventListener('click', state.open);
    close.addEventListener('click', state.close);
    back.addEventListener('click', state.close);
    root.addEventListener('keydown', onKey);
    // focus stays in the panel while it is open
    first.addEventListener('focus', function () { if (state.iframe) state.iframe.focus(); else close.focus(); });
    last.addEventListener('focus', function () { close.focus(); });

    floating = state;
    document.body.appendChild(host);
  }

  /* ---------- messages from our frames: our origin, and one of the frames we made ---------- */

  window.addEventListener('message', function (event) {
    if (event.origin !== ORIGIN) return;
    var d = event.data;
    if (!d || typeof d !== 'object' || typeof d.type !== 'string') return;
    var entry = null;
    for (var i = 0; i < frames.length; i++) if (frames[i].iframe.contentWindow === event.source) { entry = frames[i]; break; }
    if (!entry) return;
    if (d.type === 'qolumns-resize' && typeof d.height === 'number' && d.height > 0) entry.onResize(Math.ceil(Math.min(d.height, 20000)));
    else if (d.type === 'qolumns-ready') entry.onReady();
    else if (d.type === 'qolumns-escape' && entry.onEscape) entry.onEscape();
    else if (d.type === 'qolumns-unavailable') {
      warnOnce('gone:' + d.tenantKey, 'Nothing is shown: this business\'s form is not available.');
      frames.splice(i, 1);
      entry.onGone();
    } else if (d.type === 'qolumns-submitted') {
      emit('submitted', { quoteId: String(d.quoteId || ''), quoteViewUrl: String(d.quoteViewUrl || ''), tenantKey: String(d.tenantKey || '') });
    }
  });

  function emit(name, detail) {
    var list = listeners[name].slice();
    for (var i = 0; i < list.length; i++) {
      try { list[i](detail); } catch (e) { if (window.console) console.error(PREFIX, e); }
    }
    try { document.dispatchEvent(new CustomEvent('qolumns:' + name, { detail: detail })); } catch (e) { /* very old browsers */ }
  }

  /* ---------- finding placements: now, and whenever the page changes (single-page apps) ---------- */

  function place(cfg, fallbackSpot) {
    var mode = cfg.mode || 'floating';
    if (mode === 'floating') return mountFloating(cfg);
    if (mode === 'inline' || mode === 'iframe') {
      var c = cfg.container;
      var node = c && typeof c === 'object' && c.nodeType === 1 ? c : null;
      if (!node && typeof c === 'string') { try { node = document.querySelector(c); } catch (e) { node = null; } }
      if (!node) node = fallbackSpot || null;
      if (node) mountInline(node, cfg);
      return;
    }
    warnOnce('mode:' + mode, 'Unknown data-mode "' + mode + '" (use floating or inline).');
  }

  function refresh() {
    if (stopped || !document.body) return;
    var pageKey = null;
    var tags = document.getElementsByTagName('script');
    for (var i = 0; i < tags.length; i++) {
      var t = tags[i];
      if (!FILE.test(t.src) || originOf(t.src) !== ORIGIN) continue;
      var cfg = fromElement(t);
      if (!cfg.tenantKey) continue;
      if (!pageKey) pageKey = cfg.tenantKey;
      // an older inline snippet without a container: the div called qolumns-widget
      if ((cfg.mode === 'inline' || cfg.mode === 'iframe') && !cfg.container) cfg.container = '#qolumns-widget';
      place(cfg);
    }
    for (var j = 0; j < fromCode.length; j++) {
      if (!pageKey) pageKey = fromCode[j].tenantKey;
      place(fromCode[j]);
    }
    var divs = document.querySelectorAll('[data-qolumns-form]');
    for (var k = 0; k < divs.length; k++) {
      var dc = fromElement(divs[k]);
      dc.tenantKey = dc.tenantKey || pageKey;
      dc.mode = 'inline';
      mountInline(divs[k], dc);
    }
    // frames whose place was taken away by the page
    for (var m = frames.length - 1; m >= 0; m--) {
      if (frames[m].kind === 'inline' && !frames[m].iframe.isConnected) frames.splice(m, 1);
    }
    // a page that redraws its body: the floating button goes back
    if (floating && floating.host && !floating.host.isConnected) document.body.appendChild(floating.host);
  }

  var timer = null;
  function soon() {
    if (timer) return;
    timer = setTimeout(function () { timer = null; refresh(); }, 60);
  }

  function start() {
    refresh();
    if (typeof MutationObserver === 'function') {
      observer = new MutationObserver(function (records) {
        for (var i = 0; i < records.length; i++) if (records[i].addedNodes.length || records[i].removedNodes.length) { soon(); return; }
      });
      observer.observe(document.documentElement, { childList: true, subtree: true });
    }
    window.addEventListener('popstate', soon);
  }

  window[GLOBAL] = {
    __qolumns: true,
    version: '2.0.0',
    init: function (cfg) {
      if (!cfg || !validKey(cfg.tenantKey)) { warnOnce('nokey', 'QolumnsWidget.init needs a valid tenantKey.'); return; }
      fromCode.push(cfg);
      if (document.body) place(cfg); else soon();
    },
    open: function () { if (floating && floating.open) floating.open(); else pendingOpen = true; },
    close: function () { pendingOpen = false; if (floating && floating.close) floating.close(); },
    on: function (name, fn) { if (listeners[name] && typeof fn === 'function') listeners[name].push(fn); },
    off: function (name, fn) {
      if (!listeners[name]) return;
      var i = listeners[name].indexOf(fn);
      if (i !== -1) listeners[name].splice(i, 1);
    },
    refresh: refresh,
    /** Take everything away (the floating button, the forms' frames) and stop watching the page */
    destroy: function () {
      stopped = true;
      if (observer) observer.disconnect();
      window.removeEventListener('popstate', soon);
      if (floating && floating.remove) floating.remove();
      floating = null;
      for (var i = 0; i < frames.length; i++) frames[i].onGone();
      frames = [];
      if (window[GLOBAL] && window[GLOBAL].__qolumns) delete window[GLOBAL];
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
