/*
 * PersonalBrowser media detector (written for this project).
 *
 * Injected into every frame at document start. It looks for playable media
 * in three places and reports the candidates to the native side through
 * `PBMediaBridge`:
 *
 *   { type: "items", frameId, frameUrl, frameTitle,
 *     items: [{ elementId, type, title, frameUrl, frameId, duration, time,
 *               sources: [{ url, title, type, mimeType }] }] }
 *
 *   { type: "media_item_removed", elementId }
 *
 * 1. Live <video>/<audio> elements (currentSrc, src, <source>, lazy data-*).
 * 2. Network requests seen through fetch, XHR and PerformanceObserver.
 * 3. Page metadata: Open Graph, Twitter cards and JSON-LD.
 *
 * No DRM stream can be fetched this way (blob:/MSE and FairPlay never expose
 * a URL), which matches every iOS browser.
 */
(function () {
  "use strict";

  var bridge = window.webkit &&
               window.webkit.messageHandlers &&
               window.webkit.messageHandlers.PBMediaBridge;
  if (!bridge || window.__pbMediaDetector) { return; }
  window.__pbMediaDetector = true;

  var FRAME_ID = "pb" + Math.floor(Math.random() * 1e9).toString(36);
  var MEDIA_URL = /^https?:\/\/[^?#\s]+\.(m3u8|mp4|webm|mov|m4v|mp3|m4a|aac|ogg|oga|opus|flac|wav)(?:[?#]|$)/i;
  var AUDIO_URL = /\.(mp3|m4a|aac|ogg|oga|opus|flac|wav)(?:[?#]|$)/i;
  var MEDIA_MIME = /^(?:video|audio)\/|^application\/(?:vnd\.apple\.mpegurl|x-mpegurl|ogg)$/i;
  var SEGMENT_URL = /\.(?:ts|m4s|cmfv|cmfa)(?:[?#]|$)|[\/_-](?:seg|segment|chunk|frag)[-_]?\d+/i;
  var SKIP_HOST = /(^|\.)(?:doubleclick\.net|googlesyndication\.com|googleadservices\.com|google-analytics\.com|googletagmanager\.com|scorecardresearch\.com|adnxs\.com|criteo\.com)$/i;
  var MIME_BY_EXT = {
    m3u8: "application/vnd.apple.mpegurl",
    mp4: "video/mp4",
    m4v: "video/mp4",
    webm: "video/webm",
    mov: "video/quicktime",
    mp3: "audio/mpeg",
    m4a: "audio/mp4",
    aac: "audio/aac",
    ogg: "audio/ogg",
    oga: "audio/ogg",
    opus: "audio/ogg",
    flac: "audio/flac",
    wav: "audio/wav"
  };
  var LAZY_ATTRIBUTES = ["data-src", "data-url", "data-hls", "data-mp4", "data-video-src", "data-video-url"];
  var MAX_ITEMS = 40;
  var MAX_NETWORK = 80;

  var elementIds = new WeakMap();
  var elementCounter = 0;
  var network = [];
  var networkSeen = Object.create(null);
  var lastSignature = "";
  var scanTimer = 0;
  var harvestedStructuredData = false;

  // ---------------------------------------------------------------- helpers

  function post(payload) {
    try { bridge.postMessage(JSON.stringify(payload)); } catch (e) {}
  }

  function absolute(value) {
    if (!value) { return ""; }
    try { return new URL(String(value), document.baseURI || location.href).href; } catch (e) { return ""; }
  }

  function extensionOf(url) {
    var match = /\.([a-z0-9]{2,5})(?:[?#]|$)/i.exec(url || "");
    return match ? match[1].toLowerCase() : "";
  }

  function guessMime(url) {
    return MIME_BY_EXT[extensionOf(url)] || "";
  }

  function isAudioUrl(url) {
    return AUDIO_URL.test(url || "");
  }

  function looksLikeSegment(url) {
    return SEGMENT_URL.test(url || "");
  }

  function hostOf(url) {
    try { return new URL(url).hostname; } catch (e) { return ""; }
  }

  function isBlockedHost(url) {
    return SKIP_HOST.test(hostOf(url));
  }

  function hashUrl(url) {
    var hash = 5381;
    for (var i = 0; i < url.length; i += 1) {
      hash = ((hash << 5) + hash + url.charCodeAt(i)) | 0;
    }
    return "pb-" + (hash >>> 0).toString(36);
  }

  function nameFromUrl(url) {
    try {
      var path = new URL(url).pathname.split("/").filter(Boolean).pop() || "";
      return decodeURIComponent(path);
    } catch (e) {
      return "";
    }
  }

  function metaContent(selector) {
    var node = document.querySelector(selector);
    if (!node) { return ""; }
    return node.getAttribute("content") || node.getAttribute("href") || "";
  }

  function elementId(el) {
    var id = elementIds.get(el);
    if (!id) {
      elementCounter += 1;
      id = FRAME_ID + "-" + elementCounter;
      elementIds.set(el, id);
    }
    return id;
  }

  function titleFor(el) {
    var title = "";
    if (el) {
      title = el.getAttribute("title") || el.getAttribute("aria-label") || "";
    }
    if (!title && el) {
      var labelledBy = el.getAttribute("aria-labelledby");
      if (labelledBy) {
        var parts = [];
        labelledBy.split(/\s+/).forEach(function (id) {
          var node = document.getElementById(id);
          if (node && node.textContent) { parts.push(node.textContent); }
        });
        title = parts.join(" ").trim();
      }
    }
    if (!title && el) {
      try {
        var section = el.closest("figure, section, article, [class*=player], [class*=video], [id*=player]");
        if (section) {
          var heading = section.querySelector("h1, h2, h3, figcaption, [class*=title]");
          if (heading && heading !== el && !heading.contains(el)) {
            title = (heading.textContent || "").trim();
          }
        }
      } catch (e) {}
    }
    if (!title) { title = metaContent('meta[property="og:title"]'); }
    if (!title) { title = document.title || ""; }
    title = title.replace(/\s+/g, " ").trim();
    if (title.length > 160) { title = title.slice(0, 160); }
    return title;
  }

  // ------------------------------------------------------------ scheduling

  function schedule(delay) {
    if (scanTimer) { clearTimeout(scanTimer); }
    scanTimer = setTimeout(function () {
      scanTimer = 0;
      flush();
    }, delay || 400);
  }

  // ------------------------------------------------------- network capture

  function record(url, mime) {
    try {
      url = absolute(url);
      if (!url || !/^https?:/i.test(url)) { return; }
      if (!MEDIA_URL.test(url) && !(mime && MEDIA_MIME.test(mime))) { return; }
      if (looksLikeSegment(url) || isBlockedHost(url)) { return; }
      var key = url.split("#")[0];
      if (networkSeen[key]) { return; }
      networkSeen[key] = true;
      network.push({
        url: url,
        mime: mime || guessMime(url),
        type: isAudioUrl(url) ? "audio" : "video"
      });
      if (network.length > MAX_NETWORK) {
        network.splice(0, network.length - MAX_NETWORK);
      }
      schedule(600);
    } catch (e) {}
  }

  function installNetworkHooks() {
    try {
      var nativeFetch = window.fetch;
      if (typeof nativeFetch === "function") {
        window.fetch = function (input) {
          var requestUrl = "";
          try {
            requestUrl = typeof input === "string" ? input : (input && input.url) || "";
          } catch (e) {}
          var promise = nativeFetch.apply(this, arguments);
          try {
            promise.then(function (response) {
              try {
                var contentType = response && response.headers && response.headers.get
                  ? response.headers.get("content-type") || ""
                  : "";
                record(requestUrl || (response && response.url), contentType);
              } catch (e) {}
            }, function () {});
          } catch (e) {}
          return promise;
        };
      }
    } catch (e) {}

    try {
      var nativeOpen = XMLHttpRequest.prototype.open;
      var nativeSend = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.open = function (method, url) {
        try { this.__pbUrl = url; } catch (e) {}
        return nativeOpen.apply(this, arguments);
      };
      XMLHttpRequest.prototype.send = function () {
        try {
          var xhr = this;
          if (!xhr.__pbHooked) {
            xhr.__pbHooked = true;
            xhr.addEventListener("load", function () {
              try {
                record(xhr.responseURL || xhr.__pbUrl, xhr.getResponseHeader("content-type") || "");
              } catch (e) {}
            });
          }
        } catch (e) {}
        return nativeSend.apply(this, arguments);
      };
    } catch (e) {}

    try {
      if (window.PerformanceObserver) {
        var observer = new PerformanceObserver(function (list) {
          var entries = list.getEntries();
          for (var i = 0; i < entries.length; i += 1) {
            record(entries[i].name, "");
          }
        });
        observer.observe({ entryTypes: ["resource"] });
      }
    } catch (e) {}
  }

  function harvestPageMetadata() {
    if (harvestedStructuredData) { return; }
    harvestedStructuredData = true;
    [
      'meta[property="og:video"]',
      'meta[property="og:video:url"]',
      'meta[property="og:video:secure_url"]',
      'meta[name="twitter:player:stream"]',
      'link[rel="preload"][as="video"]',
      'link[rel="preload"][as="audio"]'
    ].forEach(function (selector) {
      record(metaContent(selector), "");
    });

    var scripts = document.querySelectorAll('script[type="application/ld+json"]');
    for (var i = 0; i < scripts.length && i < 12; i += 1) {
      var text = scripts[i].textContent || "";
      var pattern = /"(?:contentUrl|embedUrl)"\s*:\s*"([^"]+)"/g;
      var match;
      var found = 0;
      while ((match = pattern.exec(text)) && found < 6) {
        found += 1;
        record(match[1].replace(/\\\//g, "/"), "");
      }
    }
  }

  // ------------------------------------------------------- element capture

  function sourcesFor(el) {
    var raw = [];

    function push(value, mime) {
      var url = absolute(value);
      if (!url || !/^https?:/i.test(url)) { return; }
      if (!MEDIA_URL.test(url) && !(mime && /^(?:video|audio)\//i.test(mime))) { return; }
      if (looksLikeSegment(url)) { return; }
      for (var i = 0; i < raw.length; i += 1) {
        if (raw[i].url === url) { return; }
      }
      raw.push({ url: url, mime: mime || guessMime(url) });
    }

    push(el.currentSrc, "");
    push(el.src, "");

    var nested = el.querySelectorAll ? el.querySelectorAll("source[src]") : [];
    for (var i = 0; i < nested.length; i += 1) {
      var sourceType = nested[i].getAttribute("type") || nested[i].type || "";
      push(nested[i].src || nested[i].getAttribute("src"), sourceType);
    }

    for (i = 0; i < LAZY_ATTRIBUTES.length; i += 1) {
      push(el.getAttribute(LAZY_ATTRIBUTES[i]), "");
    }

    var tag = el.tagName ? el.tagName.toLowerCase() : "";
    return raw.map(function (item) {
      return {
        url: item.url,
        title: "",
        type: tag === "audio" || isAudioUrl(item.url) ? "audio" : "video",
        mimeType: item.mime
      };
    });
  }

  function collectItems() {
    var items = [];
    var usedUrls = Object.create(null);
    var nodes = document.querySelectorAll("video,audio");

    for (var i = 0; i < nodes.length; i += 1) {
      var el = nodes[i];
      var sources = sourcesFor(el);
      if (!sources.length) { continue; }

      for (var s = 0; s < sources.length; s += 1) {
        usedUrls[sources[s].url] = true;
      }

      var duration = 0;
      var time = 0;
      try {
        if (isFinite(el.duration) && el.duration > 0) { duration = el.duration; }
        if (isFinite(el.currentTime) && el.currentTime > 0) { time = el.currentTime; }
      } catch (e) {}

      var tag = el.tagName ? el.tagName.toLowerCase() : "";
      items.push({
        elementId: elementId(el),
        type: tag === "audio" ? "audio" : "video",
        title: titleFor(el),
        frameUrl: location.href,
        frameId: FRAME_ID,
        duration: duration,
        time: time,
        sources: sources
      });
    }

    var pageTitle = titleFor(null);
    for (var n = 0; n < network.length; n += 1) {
      var entry = network[n];
      if (usedUrls[entry.url]) { continue; }
      items.push({
        elementId: "net-" + hashUrl(entry.url),
        type: entry.type,
        title: nameFromUrl(entry.url) || pageTitle,
        frameUrl: location.href,
        frameId: FRAME_ID,
        duration: 0,
        time: 0,
        sources: [{ url: entry.url, title: "", type: entry.type, mimeType: entry.mime }]
      });
    }

    return items.slice(0, MAX_ITEMS);
  }

  function signatureOf(items) {
    return items.map(function (item) {
      var urls = item.sources.map(function (source) { return source.url; }).join(",");
      return item.elementId + "|" + item.title + "|" + urls;
    }).join(";");
  }

  function flush() {
    try {
      var items = collectItems();
      if (!items.length) { return; }
      var signature = signatureOf(items);
      if (signature === lastSignature) { return; }
      lastSignature = signature;
      post({
        type: "items",
        frameId: FRAME_ID,
        frameUrl: location.href,
        frameTitle: document.title || "",
        items: items
      });
    } catch (e) {}
  }

  // ------------------------------------------------ DOM changes and removal

  function watchRemoved(node) {
    if (!node || node.nodeType !== 1) { return; }
    var candidates = [];
    try {
      if (node.tagName && /^(video|audio)$/i.test(node.tagName)) { candidates.push(node); }
      if (node.querySelectorAll) {
        var nested = node.querySelectorAll("video,audio");
        for (var i = 0; i < nested.length; i += 1) { candidates.push(nested[i]); }
      }
    } catch (e) {
      return;
    }
    candidates.forEach(function (el) {
      var id = elementIds.get(el);
      if (!id) { return; }
      setTimeout(function () {
        try {
          if (!el.isConnected) {
            post({ type: "media_item_removed", elementId: id });
          }
        } catch (e) {}
      }, 2500);
    });
  }

  function watchDom() {
    if (!("MutationObserver" in window)) { return; }
    var root = document.documentElement || document.body;
    if (!root) {
      document.addEventListener("DOMContentLoaded", watchDom, { once: true });
      return;
    }
    var observer = new MutationObserver(function (records) {
      var changed = false;
      for (var i = 0; i < records.length; i += 1) {
        var entry = records[i];
        if (entry.type === "childList") {
          if (entry.addedNodes && entry.addedNodes.length) { changed = true; }
          if (entry.removedNodes) {
            for (var r = 0; r < entry.removedNodes.length; r += 1) {
              watchRemoved(entry.removedNodes[r]);
            }
          }
        } else {
          changed = true;
        }
      }
      if (changed) { schedule(500); }
    });
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["src", "data-src", "data-mp4", "data-hls"]
    });
  }

  // ------------------------------------------------------------------ start

  function onMediaActivity() {
    schedule(300);
  }

  ["loadedmetadata", "durationchange", "play", "playing", "loadstart"].forEach(function (name) {
    document.addEventListener(name, onMediaActivity, true);
  });

  installNetworkHooks();
  watchDom();

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      harvestPageMetadata();
      schedule(0);
    }, { once: true });
  } else {
    harvestPageMetadata();
    schedule(0);
  }

  window.addEventListener("load", function () {
    harvestPageMetadata();
    schedule(300);
  }, { once: true });

  [1500, 4000, 9000].forEach(function (delay) {
    setTimeout(function () {
      harvestPageMetadata();
      schedule(0);
    }, delay);
  });

  setInterval(function () { flush(); }, 8000);
})();
