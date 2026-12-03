/**
 * Qolumns widget iframe loader
 *
 * DEPRECATED: kept for existing customer snippets. New embeds should use
 * qolumns-app.js (T-227), which supports all mount modes.
 *
 * A lightweight script (~1KB) that creates and manages an iframe-embedded widget.
 * Handles auto-resizing based on content height.
 *
 * Usage:
 * <script
 *   src="https://your-domain.com/iframe-loader.js"
 *   data-tenant-key="tkey_xxx"
 *   data-container="#my-container"
 *   async
 * ></script>
 *
 * Or manually:
 * <div id="qolumns-widget"></div>
 * <script src="https://your-domain.com/iframe-loader.js"></script>
 * <script>
 *   QolumnsIframe.init({
 *     tenantKey: 'tkey_xxx',
 *     container: '#qolumns-widget'
 *   });
 * </script>
 */

(function() {
  'use strict';

  var WIDGET_ORIGIN = (function() {
    var scripts = document.getElementsByTagName('script');
    for (var i = 0; i < scripts.length; i++) {
      var src = scripts[i].src;
      if (src && src.indexOf('iframe-loader.js') !== -1) {
        var url = new URL(src);
        return url.origin;
      }
    }
    return window.location.origin;
  })();

  var iframes = {};

  function init(config) {
    if (!config.tenantKey) {
      console.error('[qolumns] tenantKey is required');
      return;
    }

    var containerId = config.container || '#qolumns-widget';
    var container = document.querySelector(containerId);

    if (!container) {
      console.error('[qolumns] Container not found:', containerId);
      return;
    }

    // Build iframe URL
    var iframeUrl = WIDGET_ORIGIN + '/embed/' + encodeURIComponent(config.tenantKey);
    var params = [];
    // T-227: the form speaks only to this page's origin
    if (/^https?:\/\//.test(window.location.origin)) {
      params.push('parentOrigin=' + encodeURIComponent(window.location.origin));
    }
    if (config.serviceId) {
      params.push('serviceId=' + encodeURIComponent(config.serviceId));
    }
    if (config.displayMode === 'conversational') {
      params.push('mode=conversational');
    }
    if (params.length > 0) {
      iframeUrl += '?' + params.join('&');
    }

    // Create iframe
    var iframe = document.createElement('iframe');
    iframe.src = iframeUrl;
    iframe.style.cssText = 'width:100%;border:none;overflow:hidden;min-height:200px;';
    iframe.setAttribute('scrolling', 'no');
    iframe.setAttribute('frameborder', '0');
    iframe.setAttribute('allowtransparency', 'true');
    iframe.setAttribute('title', 'Get a Quote');

    // Store reference
    iframes[config.tenantKey] = iframe;

    // Clear container and add iframe
    container.innerHTML = '';
    container.appendChild(iframe);

    return iframe;
  }

  // Handle messages from iframe
  function handleMessage(event) {
    // Verify origin
    if (event.origin !== WIDGET_ORIGIN) {
      return;
    }

    var data = event.data;
    if (!data || typeof data !== 'object') {
      return;
    }

    // Handle resize
    if (data.type === 'qolumns-resize' && data.tenantKey && data.height) {
      var iframe = iframes[data.tenantKey];
      if (iframe) {
        iframe.style.height = data.height + 'px';
      }
    }

    // Handle submission (optional callback)
    if (data.type === 'qolumns-submitted') {
      var submitEvent = new CustomEvent('qolumns:submitted', {
        detail: {
          quoteId: data.quoteId,
          quoteViewUrl: data.quoteViewUrl,
          tenantKey: data.tenantKey
        }
      });
      document.dispatchEvent(submitEvent);
    }
  }

  // Listen for messages
  window.addEventListener('message', handleMessage, false);

  // Auto-init from script tag
  function autoInit() {
    var scripts = document.getElementsByTagName('script');
    for (var i = 0; i < scripts.length; i++) {
      var script = scripts[i];
      if (script.src && script.src.indexOf('iframe-loader.js') !== -1) {
        var tenantKey = script.getAttribute('data-tenant-key');
        if (tenantKey) {
          init({
            tenantKey: tenantKey,
            container: script.getAttribute('data-container') || '#qolumns-widget',
            serviceId: script.getAttribute('data-service-id'),
            displayMode: script.getAttribute('data-display-mode')
          });
        }
        break;
      }
    }
  }

  // Run auto-init when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoInit);
  } else {
    autoInit();
  }

  // Expose API
  window.QolumnsIframe = {
    init: init,
    iframes: iframes
  };
})();
