/*
 * PersonalBrowser media detector (written for this project).
 *
 * Injected into every frame at document start. Reports playable media to the
 * native side through `PBMediaBridge`:
 *
 *   { type: "items", frameId, frameUrl, frameTitle,
 *     items: [{ elementId, type, title, frameUrl, frameId, duration, time,
 *               poster, subtitles: [{ url, label, lang, format }],
 *               sources: [{ url, title, type, mimeType, quality, audioUrl,
 *                           preferHlsAssembly }] }] }
 *
 *   { type: "media_item_removed", elementId }
 *   { type: "progress", url, pageUrl, title, time, duration }
 *
 * Sources of candidates:
 *   1. Live <video>/<audio> elements, <source>, lazy data-* attributes.
 *   2. Network requests seen through fetch, XHR and PerformanceObserver.
 *   3. Site adapters: YouTube, TikTok, Facebook, Instagram, X/Twitter, Vimeo.
 *   4. Generic JSON/script scraping for .mp4/.m3u8/.m4a URLs.
 *   5. Subtitles: <track> elements and .vtt/.srt network responses.
 *
 * DRM streams (a blob:/MSE pipeline with no exposed URL, FairPlay, Widevine)
 * cannot be fetched this way; that limit applies to every iOS browser.
 *
 * Native API: window.__pbMediaDetector.flush(), .snapshot(),
 *             window.__pbResumeVideo(seconds)
 */
(function () {
  "use strict";

  var bridge = window.webkit &&
               window.webkit.messageHandlers &&
               window.webkit.messageHandlers.PBMediaBridge;
  if (!bridge || window.__pbMediaDetectorActive) { return; }
  window.__pbMediaDetectorActive = true;

  var FRAME_ID = "pb" + Math.floor(Math.random() * 1e9).toString(36);
  var DIRECT_MEDIA = /\.(m3u8|mp4|webm|mov|m4v|mp3|m4a|aac|ogg|oga|opus|flac|wav)(?:[?#]|$)/i;
  var AUDIO_URL = /\.(mp3|m4a|aac|ogg|oga|opus|flac|wav)(?:[?#]|$)/i;
  var SUBTITLE_URL = /\.(vtt|srt)(?:[?#]|$)/i;
  var MEDIA_MIME = /^(?:video|audio)\/|^application\/(?:vnd\.apple\.mpegurl|x-mpegurl|ogg|octet-stream)$/i;
  var SUBTITLE_MIME = /text\/(?:vtt|x-?subrip)|application\/(?:vtt|x-subrip)/i;
  var SEGMENT_URL = /\.(?:ts|m4s|cmfv|cmfa)(?:[?#]|$)|[\/_-](?:seg|segment|chunk|frag)[-_]?\d+/i;
  var AD_HOST = /(^|\.)(?:doubleclick\.net|googlesyndication\.com|googleadservices\.com|google-analytics\.com|googletagmanager\.com|scorecardresearch\.com|adnxs\.com|criteo\.com|taboola\.com|outbrain\.com)$/i;
  /* Hosts that serve media without a file extension. */
  var MEDIA_HOST = /(^|\.)(?:googlevideo\.com|ytimg\.com|fbcdn\.net|tiktokcdn\.com|tiktokcdn-us\.com|ibytedtos\.com|twimg\.com|vimeocdn\.com|dmcdn\.net|akamaized\.net|cloudfront\.net)$/i;
  var YOUTUBE_HOST = /(^|\.)(?:youtube\.com|youtube-nocookie\.com|m\.youtube\.com|music\.youtube\.com)$/i;
  var TIKTOK_HOST = /(^|\.)(?:tiktok\.com|tiktokv\.com)$/i;
  var FACEBOOK_HOST = /(^|\.)(?:facebook\.com|fb\.watch|m\.facebook\.com)$/i;
  var INSTAGRAM_HOST = /(^|\.)instagram\.com$/i;
  var TWITTER_HOST = /(^|\.)(?:twitter\.com|x\.com)$/i;
  var VIMEO_HOST = /(^|\.)(?:vimeo\.com|player\.vimeo\.com)$/i;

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
    wav: "audio/wav",
    vtt: "text/vtt",
    srt: "text/plain"
  };
  var LAZY_ATTRIBUTES = [
    "data-src", "data-url", "data-hls", "data-mp4", "data-video-src",
    "data-video-url", "data-video", "data-stream", "data-file"
  ];
  var MAX_ITEMS = 40;
  var MAX_NETWORK = 80;
  var MAX_SCRIPT_BYTES = 2 * 1024 * 1024;

  var elementIds = new WeakMap();
  var elementCounter = 0;
  var network = [];
  var networkSeen = Object.create(null);
  var subtitleNetwork = [];
  var subtitleSeen = Object.create(null);
  var siteItems = [];
  var lastSignature = "";
  var scanTimer = 0;
  var harvestedStructuredData = false;
  var lastProgressAt = 0;
  var pendingResume = 0;

  // ---------------------------------------------------------------- helpers

  function post(payload) {
    try { bridge.postMessage(JSON.stringify(payload)); } catch (e) {}
  }

  function absolute(value) {
    if (!value) { return ""; }
    var text = decodeEscapes(String(value)).trim();
    try { return new URL(text, document.baseURI || location.href).href; } catch (e) { return ""; }
  }

  function decodeEscapes(value) {
    if (!value) { return ""; }
    return value
      .replace(/\\u002[fF]/g, "/")
      .replace(/\\u0026/g, "&")
      .replace(/\\u003[dD]/g, "=")
      .replace(/\\u003[fF]/g, "?")
      .replace(/\\\//g, "/")
      .replace(/&amp;/g, "&")
      .replace(/^["']|["']$/g, "");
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

  function isSubtitleUrl(url) {
    return SUBTITLE_URL.test(url || "");
  }

  function looksLikeSegment(url) {
    return SEGMENT_URL.test(url || "");
  }

  function hostOf(url) {
    try { return new URL(url).hostname; } catch (e) { return ""; }
  }

  function isAdHost(url) {
    return AD_HOST.test(hostOf(url));
  }

  function hostMatches(re, url) {
    return re.test(hostOf(url));
  }

  function isPlayable(url, mime) {
    if (!url || !/^https?:/i.test(url)) { return false; }
    if (DIRECT_MEDIA.test(url)) { return true; }
    if (mime && MEDIA_MIME.test(mime)) { return true; }
    return MEDIA_HOST.test(hostOf(url));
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

  function pageTitle() {
    var title = metaContent('meta[property="og:title"]') ||
                metaContent('meta[name="twitter:title"]') ||
                document.title || "";
    return title.replace(/\s+/g, " ").trim().slice(0, 160);
  }

  function pagePoster() {
    return absolute(metaContent('meta[property="og:image"]') ||
                    metaContent('meta[name="twitter:image"]') ||
                    "");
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
    if (!title) { title = pageTitle(); }
    title = title.replace(/\s+/g, " ").trim();
    if (title.length > 160) { title = title.slice(0, 160); }
    return title;
  }

  function makeSource(url, options) {
    options = options || {};
    var type = options.type || (isAudioUrl(url) ? "audio" : "video");
    return {
      url: url,
      title: options.title || "",
      type: type,
      mimeType: options.mimeType || guessMime(url),
      quality: options.quality || "",
      audioUrl: options.audioUrl || undefined,
      preferHlsAssembly: options.preferHlsAssembly || /\.m3u8(?:[?#]|$)/i.test(url)
    };
  }

  function pushSource(list, source) {
    if (!source || !source.url) { return; }
    for (var i = 0; i < list.length; i += 1) {
      if (list[i].url === source.url) {
        if (!list[i].audioUrl && source.audioUrl) { list[i].audioUrl = source.audioUrl; }
        if (!list[i].quality && source.quality) { list[i].quality = source.quality; }
        return;
      }
    }
    list.push(source);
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
      if (isSubtitleUrl(url) || (mime && SUBTITLE_MIME.test(mime))) {
        recordSubtitle(url);
        return;
      }
      if (!isPlayable(url, mime)) { return; }
      if (looksLikeSegment(url) || isAdHost(url)) { return; }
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

  function recordSubtitle(url) {
    try {
      url = absolute(url);
      if (!url || !/^https?:/i.test(url)) { return; }
      var key = url.split("#")[0];
      if (subtitleSeen[key]) { return; }
      subtitleSeen[key] = true;
      subtitleNetwork.push(url);
      if (subtitleNetwork.length > 12) { subtitleNetwork.shift(); }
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

  // ------------------------------------------------------- script scraping

  var scriptCache = "";
  var scriptCacheAt = 0;

  function scriptText() {
    var now = Date.now();
    if (scriptCache && now - scriptCacheAt < 5000) { return scriptCache; }
    var parts = [];
    var total = 0;
    var scripts = document.querySelectorAll("script:not([src])");
    for (var i = 0; i < scripts.length; i += 1) {
      var text = scripts[i].textContent || "";
      if (!text) { continue; }
      if (text.length > 800000) { text = text.slice(0, 800000); }
      parts.push(text);
      total += text.length;
      if (total > MAX_SCRIPT_BYTES) { break; }
    }
    scriptCache = parts.join("\n");
    scriptCacheAt = now;
    return scriptCache;
  }

  function addScriptUrls(text, matcher, list, cap) {
    var count = 0;
    var match;
    while ((match = matcher.exec(text)) && count < (cap || 10)) {
      var url = absolute(match[1] || match[0]);
      if (url && isPlayable(url, guessMime(url)) && !looksLikeSegment(url) && !isAdHost(url)) {
        pushSource(list, makeSource(url));
        count += 1;
      }
    }
    matcher.lastIndex = 0;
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

  // ------------------------------------------------------------ site items

  function addSiteItem(key, title, sources, options) {
    options = options || {};
    if (!sources.length) { return; }
    var id = "site-" + key;
    for (var i = 0; i < siteItems.length; i += 1) {
      if (siteItems[i].elementId === id) {
        sources.forEach(function (source) { pushSource(siteItems[i].sources, source); });
        if (options.poster && !siteItems[i].poster) { siteItems[i].poster = options.poster; }
        if (options.subtitles && options.subtitles.length) {
          siteItems[i].subtitles = mergeSubtitles(siteItems[i].subtitles, options.subtitles);
        }
        if (options.duration && !siteItems[i].duration) { siteItems[i].duration = options.duration; }
        if (options.time) { siteItems[i].time = options.time; }
        return;
      }
    }
    siteItems.push({
      elementId: id,
      type: options.type || (sources.every(function (s) { return s.type === "audio"; }) ? "audio" : "video"),
      title: title || pageTitle() || "Phương tiện",
      frameUrl: location.href,
      frameId: FRAME_ID,
      duration: options.duration || 0,
      time: options.time || 0,
      poster: options.poster || pagePoster(),
      subtitles: options.subtitles || [],
      sources: sources
    });
  }

  function mergeSubtitles(existing, incoming) {
    var result = existing || [];
    incoming.forEach(function (entry) {
      if (!entry || !entry.url) { return; }
      for (var i = 0; i < result.length; i += 1) {
        if (result[i].url === entry.url) { return; }
      }
      result.push(entry);
    });
    return result;
  }

  function subtitleEntry(url, label, lang) {
    url = absolute(url);
    if (!url || !/^https?:/i.test(url)) { return null; }
    var format = extensionOf(url) === "srt" ? "srt" : "vtt";
    return {
      url: url,
      label: (label || lang || "Phụ đề").slice(0, 80),
      lang: (lang || "").slice(0, 16),
      format: format
    };
  }

  // JSON walker used by the TikTok / Instagram / Vimeo adapters.
  function walkJson(root, visit, depth, budget) {
    depth = depth || 0;
    budget = budget || { count: 0 };
    if (!root || depth > 9 || budget.count > 20000) { return; }
    budget.count += 1;
    if (Array.isArray(root)) {
      for (var i = 0; i < root.length; i += 1) { walkJson(root[i], visit, depth + 1, budget); }
      return;
    }
    if (typeof root !== "object") { return; }
    for (var key in root) {
      if (!Object.prototype.hasOwnProperty.call(root, key)) { continue; }
      var value = root[key];
      if (typeof value === "string") {
        visit(key, value, root);
      } else if (value && typeof value === "object") {
        walkJson(value, visit, depth + 1, budget);
      }
    }
  }

  function parseJsonText(text) {
    if (!text || text.length > 4000000) { return null; }
    try { return JSON.parse(text); } catch (e) { return null; }
  }

  // ---------------------------------------------------------- YouTube

  function youtubePlayerResponse() {
    try {
      if (window.ytInitialPlayerResponse) { return window.ytInitialPlayerResponse; }
    } catch (e) {}
    try {
      var player = document.getElementById("movie_player") ||
                   document.querySelector(".html5-video-player");
      if (player && typeof player.getPlayerResponse === "function") {
        var response = player.getPlayerResponse();
        if (response) { return response; }
      }
    } catch (e) {}
    try {
      if (window.ytplayer && window.ytplayer.config && window.ytplayer.config.args) {
        var raw = window.ytplayer.config.args.raw_player_response;
        if (raw) { return typeof raw === "string" ? JSON.parse(raw) : raw; }
      }
    } catch (e) {}
    return null;
  }

  function youtubeTime() {
    try {
      var player = document.getElementById("movie_player") ||
                   document.querySelector(".html5-video-player");
      if (player && typeof player.getCurrentTime === "function") {
        return player.getCurrentTime() || 0;
      }
    } catch (e) {}
    var video = pickActiveVideo();
    return video && isFinite(video.currentTime) ? video.currentTime : 0;
  }

  var youtubeRequested = Object.create(null);

  function youtubeVideoIdFromUrl() {
    try {
      var url = new URL(location.href);
      var fromQuery = url.searchParams.get("v");
      if (fromQuery) { return fromQuery; }
      var match = url.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{6,})/);
      return match ? match[1] : "";
    } catch (e) {
      return "";
    }
  }

  function adapterYouTube() {
    if (!hostMatches(YOUTUBE_HOST, location.href)) { return; }
    var response = youtubePlayerResponse();
    var details = (response && response.videoDetails) || {};
    var videoId = details.videoId || youtubeVideoIdFromUrl();

    // SABR pages expose no direct URL in adaptiveFormats, and the muxed
    // format is signatureCipher-only. Ask the native InnerTube resolver
    // (IOS/ANDROID client) for playable URLs; retry after 90 s if it failed.
    if (videoId) {
      var requestedAt = Date.now();
      if (!youtubeRequested[videoId] || requestedAt - youtubeRequested[videoId] > 90000) {
        youtubeRequested[videoId] = requestedAt;
        post({ type: "youtube_resolve", videoId: videoId });
      }
    }

    if (!response || !response.streamingData) { return; }

    var streaming = response.streamingData;
    var formats = (streaming.formats || []).concat(streaming.adaptiveFormats || []);
    var sources = [];
    var bestAudio = null;
    var bestAudioBitrate = 0;

    formats.forEach(function (format) {
      if (!format.url) { return; }
      var mime = (format.mimeType || "").split(";")[0];
      if (/^audio\//i.test(mime)) {
        var bitrate = format.bitrate || format.averageBitrate || 0;
        if (bitrate > bestAudioBitrate) {
          bestAudioBitrate = bitrate;
          bestAudio = { url: decodeEscapes(format.url), mime: mime };
        }
      }
    });

    formats.forEach(function (format) {
      if (!format.url) { return; }
      var mime = (format.mimeType || "").split(";")[0];
      if (!/^video\//i.test(mime)) { return; }
      var quality = format.qualityLabel || "";
      var combined = !!format.audioQuality;
      pushSource(sources, makeSource(decodeEscapes(format.url), {
        type: "video",
        mimeType: mime,
        quality: combined ? (quality + " · có tiếng") : quality,
        audioUrl: combined ? undefined : (bestAudio ? bestAudio.url : undefined)
      }));
    });

    if (streaming.hlsManifestUrl) {
      pushSource(sources, makeSource(decodeEscapes(streaming.hlsManifestUrl), {
        type: "video",
        mimeType: "application/vnd.apple.mpegurl",
        quality: "HLS",
        preferHlsAssembly: true
      }));
    }

    var subtitles = [];
    try {
      var tracks = response.captions.playerCaptionsTracklistRenderer.captionTracks || [];
      tracks.forEach(function (track) {
        if (!track.baseUrl) { return; }
        var url = track.baseUrl.replace(/[&?]fmt=[^&]*/g, "") +
                  (track.baseUrl.indexOf("?") === -1 ? "?fmt=vtt" : "&fmt=vtt");
        var entry = subtitleEntry(url, track.name && track.name.simpleText, track.languageCode);
        if (entry) { subtitles.push(entry); }
      });
    } catch (e) {}

    var poster = "";
    try {
      var thumbs = details.thumbnail.thumbnails || [];
      if (thumbs.length) { poster = absolute(thumbs[thumbs.length - 1].url); }
    } catch (e) {}

    var sourcesList = sources.slice();
    // Adaptive audio alone is only useful as a companion stream; skip it as a
    // standalone item because playing it in AVPlayer is usually pointless.
    if (!sourcesList.length && bestAudio) {
      sourcesList.push(makeSource(bestAudio.url, { type: "audio", mimeType: bestAudio.mime }));
    }

    addSiteItem("yt-" + (details.videoId || hashUrl(location.href)),
      details.title || pageTitle(),
      sourcesList,
      {
        duration: Number(details.lengthSeconds) || 0,
        time: youtubeTime(),
        poster: poster,
        subtitles: subtitles
      });
  }

  // ---------------------------------------------------------- TikTok

  function collectTikTokFrom(value, sink) {
    if (!value) { return; }
    walkJson(value, function (key, text) {
      if (typeof text !== "string") { return; }
      var lowered = key.toLowerCase();
      if (lowered.indexOf("url") === -1 && lowered.indexOf("addr") === -1 &&
          lowered.indexOf("play") === -1 && lowered.indexOf("src") === -1) {
        return;
      }
      var url = absolute(text);
      if (url && isPlayable(url, guessMime(url))) {
        sink(url);
      }
    });
  }

  function adapterTikTok() {
    if (!hostMatches(TIKTOK_HOST, location.href)) { return; }
    var sources = [];
    var title = pageTitle();
    var poster = pagePoster();
    var duration = 0;

    function sink(url) {
      pushSource(sources, makeSource(url, {
        type: /\.mp3|\.m4a|audio/i.test(url) ? "audio" : "video",
        quality: /\bhd\b|hd_/i.test(url) ? "HD" : ""
      }));
    }

    collectTikTokFrom(window.SIGI_STATE, sink);
    collectTikTokFrom(window.__UNIVERSAL_DATA_FOR_REHYDRATION__, sink);
    collectTikTokFrom(parseJsonText((document.getElementById("__NEXT_DATA__") || {}).textContent), sink);

    walkJson(window.SIGI_STATE, function (key, value, parent) {
      if (key === "desc" && typeof value === "string" && value.length > title.length) {
        title = value;
      }
      if (key === "duration" && typeof value === "number") { duration = value; }
      if ((key === "originCover" || key === "cover") && typeof value === "string" && !poster) {
        poster = absolute(value);
      }
    });

    var text = scriptText();
    addScriptUrls(text, /"playAddr"\s*:\s*"([^"]+)"/g, sources, 6);
    addScriptUrls(text, /"downloadAddr"\s*:\s*"([^"]+)"/g, sources, 6);
    addScriptUrls(text, /"playAddrH264"\s*:\s*"([^"]+)"/g, sources, 6);
    addScriptUrls(text, /"url"\s*:\s*"(https:\\?\/\\?\/[^"]*(?:tiktokcdn|ibytedtos)[^"]*)"/g, sources, 10);

    addSiteItem("tt-" + hashUrl(location.href), title, sources, {
      duration: duration,
      poster: poster
    });
  }

  // ---------------------------------------------------------- Facebook

  function adapterFacebook() {
    if (!hostMatches(FACEBOOK_HOST, location.href)) { return; }
    var sources = [];
    var text = scriptText();

    addScriptUrls(text, /"playable_url(?:_quality_hd)?"\s*:\s*"([^"]+)"/g, sources, 8);
    addScriptUrls(text, /"browser_native_(?:hd|sd)_url"\s*:\s*"([^"]+)"/g, sources, 8);
    addScriptUrls(text, /"(?:hd|sd)_src(?:_no_ratelimit)?"\s*:\s*"([^"]+)"/g, sources, 8);
    addScriptUrls(text, /https?:\\?\/\\?\/[^"\s]+?fbcdn\.net[^"\s]*?\.mp4[^"\s]*/g, sources, 10);

    var stores = document.querySelectorAll("[data-store]");
    for (var i = 0; i < stores.length && i < 20; i += 1) {
      var store = stores[i].getAttribute("data-store") || "";
      if (store.indexOf("video") === -1 && store.indexOf("mp4") === -1) { continue; }
      addScriptUrls(store, /"playable_url(?:_quality_hd)?"\s*:\s*"([^"]+)"/g, sources, 4);
      addScriptUrls(store, /"(?:hd|sd)_src(?:_no_ratelimit)?"\s*:\s*"([^"]+)"/g, sources, 4);
    }

    addSiteItem("fb-" + hashUrl(location.href), pageTitle(), sources, {
      poster: pagePoster()
    });
  }

  // ---------------------------------------------------------- Instagram

  function adapterInstagram() {
    if (!hostMatches(INSTAGRAM_HOST, location.href)) { return; }
    var sources = [];
    var text = scriptText();

    addScriptUrls(text, /"video_url"\s*:\s*"([^"]+)"/g, sources, 6);
    addScriptUrls(text, /"video_versions"\s*:\s*\[\s*\{[^}]*?"url"\s*:\s*"([^"]+)"/g, sources, 6);
    addScriptUrls(text, /"src"\s*:\s*"(https:[^"]+\.mp4[^"]*)"/g, sources, 6);

    addSiteItem("ig-" + hashUrl(location.href), pageTitle(), sources, {
      poster: pagePoster()
    });
  }

  // ---------------------------------------------------------- X / Twitter

  function adapterTwitter() {
    if (!hostMatches(TWITTER_HOST, location.href)) { return; }
    var sources = [];
    var text = scriptText();

    addScriptUrls(text, /"url"\s*:\s*"([^"]*video\.twimg\.com[^"]*\.mp4[^"]*)"/g, sources, 12);
    addScriptUrls(text, /"url"\s*:\s*"([^"]*video\.twimg\.com[^"]*\.m3u8[^"]*)"/g, sources, 4);
    addScriptUrls(text, /(https?:\/\/video\.twimg\.com\/[^"\s]+?\.(?:mp4|m3u8)[^"\s]*)/g, sources, 12);

    addSiteItem("tw-" + hashUrl(location.href), pageTitle(), sources, {
      poster: pagePoster()
    });
  }

  // ---------------------------------------------------------- Vimeo

  function adapterVimeo() {
    if (!hostMatches(VIMEO_HOST, location.href)) { return; }
    var sources = [];
    var title = pageTitle();
    var poster = pagePoster();
    var duration = 0;

    function sink(url, quality, mime) {
      pushSource(sources, makeSource(url, {
        type: /audio/i.test(mime || "") ? "audio" : "video",
        quality: quality || "",
        mimeType: mime || ""
      }));
    }

    try {
      var config = window.playerConfig || (window.vimeo && window.vimeo.config);
      if (config) {
        var request = config.request || {};
        var files = request.files || {};
        (files.progressive || []).forEach(function (entry) {
          if (entry && entry.url) { sink(entry.url, entry.quality, entry.mime); }
        });
        try {
          var hls = files.hls || {};
          Object.keys(hls.cdns || {}).forEach(function (key) {
            var cdn = hls.cdns[key];
            if (cdn && cdn.url) { sink(cdn.url, "HLS", "application/vnd.apple.mpegurl"); }
          });
        } catch (e) {}
        var video = config.video || {};
        if (video.title) { title = video.title; }
        if (video.duration) { duration = Number(video.duration) || 0; }
        try {
          var thumbs = video.thumbs || {};
          var keys = Object.keys(thumbs);
          if (keys.length) { poster = absolute(thumbs[keys[0]]); }
        } catch (e) {}
      }
    } catch (e) {}

    var text = scriptText();
    addScriptUrls(text, /"progressive"\s*:\s*\[[^\]]{0,4000}?"url"\s*:\s*"([^"]+)"/g, sources, 8);
    addScriptUrls(text, /https?:\\?\/\\?\/[^"\s]+?vimeocdn\.com[^"\s]*?\.(?:mp4|m3u8)[^"\s]*/g, sources, 8);

    addSiteItem("vm-" + hashUrl(location.href), title, sources, {
      duration: duration,
      poster: poster
    });
  }

  // ---------------------------------------------------------- generic JSON

  function adapterGenericScripts() {
    var text = scriptText();
    if (!text) { return; }
    var sources = [];
    addScriptUrls(text,
      /(https?:\\?\/\\?\/[^"'\s<>]+?\.(?:mp4|m3u8|webm|m4v|mov|mp3|m4a|aac)(?:\?[^"'\s<>]*)?)/g,
      sources, 16);
    addScriptUrls(text, /"contentUrl"\s*:\s*"([^"]+)"/g, sources, 8);
    addScriptUrls(text, /"hlsManifestUrl"\s*:\s*"([^"]+)"/g, sources, 4);
    addScriptUrls(text, /"playable_url(?:_quality_hd)?"\s*:\s*"([^"]+)"/g, sources, 6);
    addScriptUrls(text, /"playAddr"\s*:\s*"([^"]+)"/g, sources, 6);

    if (sources.length) {
      addSiteItem("gen-" + hashUrl(location.href), pageTitle(), sources, {});
    }
  }

  function runAdapters() {
    var before = siteItems.length;
    [
      adapterYouTube,
      adapterTikTok,
      adapterFacebook,
      adapterInstagram,
      adapterTwitter,
      adapterVimeo
    ].forEach(function (adapter) {
      try { adapter(); } catch (e) {}
    });
    // Generic script scraping is a fallback: on a site with a dedicated
    // adapter it mostly duplicates the same URLs under another item.
    if (siteItems.length === before) {
      try { adapterGenericScripts(); } catch (e) {}
    }
  }

  // ------------------------------------------------------- element capture

  function subtitlesFor(el) {
    var result = [];
    var tracks = el.querySelectorAll ? el.querySelectorAll("track[src]") : [];
    for (var i = 0; i < tracks.length; i += 1) {
      var kind = (tracks[i].getAttribute("kind") || "").toLowerCase();
      if (kind && kind !== "subtitles" && kind !== "captions") { continue; }
      var entry = subtitleEntry(tracks[i].src || tracks[i].getAttribute("src"),
                                tracks[i].label,
                                tracks[i].srclang || tracks[i].getAttribute("srclang"));
      if (entry) { result.push(entry); }
    }
    return result;
  }

  function sourcesFor(el) {
    var raw = [];

    function push(value, mime) {
      var url = absolute(value);
      if (!url || !/^https?:/i.test(url)) { return; }
      if (!isPlayable(url, mime)) { return; }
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
      return makeSource(item.url, {
        type: tag === "audio" || isAudioUrl(item.url) ? "audio" : "video",
        mimeType: item.mime
      });
    });
  }

  function pickActiveVideo() {
    try {
      if (window.__pbLastVideo && window.__pbLastVideo.isConnected) {
        return window.__pbLastVideo;
      }
    } catch (e) {}
    var nodes = document.querySelectorAll("video");
    var best = null;
    var bestScore = -1;
    for (var i = 0; i < nodes.length; i += 1) {
      var node = nodes[i];
      var area = (node.clientWidth || 0) * (node.clientHeight || 0);
      var playing = !node.paused ? 1000000 : 0;
      var score = area + playing + (isFinite(node.duration) ? node.duration : 0);
      if (score > bestScore) { bestScore = score; best = node; }
    }
    return best;
  }

  function collectItems() {
    var items = [];
    var usedUrls = Object.create(null);
    var nodes = document.querySelectorAll("video,audio");
    var hasElementTracks = false;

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
      var subtitles = subtitlesFor(el);
      if (subtitles.length) { hasElementTracks = true; }
      var poster = "";
      try {
        if (el.poster) { poster = absolute(el.poster); }
      } catch (e) {}

      items.push({
        elementId: elementId(el),
        type: tag === "audio" ? "audio" : "video",
        title: titleFor(el),
        frameUrl: location.href,
        frameId: FRAME_ID,
        duration: duration,
        time: time,
        poster: poster,
        subtitles: subtitles,
        sources: sources
      });
    }

    siteItems.forEach(function (item) {
      items.push(item);
      item.sources.forEach(function (source) { usedUrls[source.url] = true; });
    });

    // Network and subtitle streams with no visible element.
    var pageTitleText = pageTitle();
    var networkSubtitles = subtitleNetwork.map(function (url) {
      return subtitleEntry(url, "Phụ đề mạng", "");
    }).filter(Boolean);

    for (var n = 0; n < network.length; n += 1) {
      var entry = network[n];
      if (usedUrls[entry.url]) { continue; }
      items.push({
        elementId: "net-" + hashUrl(entry.url),
        type: entry.type,
        title: nameFromUrl(entry.url) || pageTitleText,
        frameUrl: location.href,
        frameId: FRAME_ID,
        duration: 0,
        time: 0,
        poster: "",
        subtitles: (!hasElementTracks && n === 0) ? networkSubtitles : [],
        sources: [makeSource(entry.url, { type: entry.type, mimeType: entry.mime })]
      });
    }

    return items.slice(0, MAX_ITEMS);
  }

  function signatureOf(items) {
    return items.map(function (item) {
      var urls = item.sources.map(function (source) {
        return source.url + "|" + (source.audioUrl || "") + "|" + (source.quality || "");
      }).join(",");
      var subs = (item.subtitles || []).map(function (sub) { return sub.url; }).join(",");
      return item.elementId + "|" + item.title + "|" + (item.poster || "") + "|" + subs + "|" + urls;
    }).join(";");
  }

  function flush(force) {
    try {
      runAdapters();
      var items = collectItems();
      if (!items.length) { return; }
      var signature = signatureOf(items);
      if (!force && signature === lastSignature) { return; }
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

  // ------------------------------------------------------ view progress

  function reportProgress(force) {
    var now = Date.now();
    if (!force && now - lastProgressAt < 4000) { return; }
    var video = pickActiveVideo();
    if (!video) { return; }
    try {
      if (!isFinite(video.currentTime) || !isFinite(video.duration)) { return; }
      if (video.duration < 20 || video.currentTime < 3) { return; }
      if (video.currentTime > video.duration - 4) { return; }
      lastProgressAt = now;
      var source = absolute(video.currentSrc || video.src || "");
      if (!source || /^(blob:|data:)/i.test(source)) {
        // MSE players (YouTube, most SPA sites) expose only a blob: URL.
        // The page URL is the only stable key for saving progress.
        source = location.href;
      }
      post({
        type: "progress",
        url: source,
        pageUrl: location.href,
        title: document.title || "",
        time: video.currentTime,
        duration: video.duration
      });
    } catch (e) {}
  }

  function attemptResume() {
    if (!pendingResume) { return; }
    var video = pickActiveVideo();
    if (!video) { return; }
    try {
      var duration = video.duration;
      if (!isFinite(duration) || duration <= 0 || pendingResume >= duration - 3) { return; }
      if (Math.abs(video.currentTime - pendingResume) < 2) { pendingResume = 0; return; }
      video.currentTime = pendingResume;
      pendingResume = 0;
    } catch (e) {}
  }

  window.__pbResumeVideo = function (seconds) {
    var value = Number(seconds) || 0;
    if (value <= 0) { return; }
    pendingResume = value;
    attemptResume();
    var attempts = 0;
    var timer = setInterval(function () {
      attempts += 1;
      attemptResume();
      if (!pendingResume || attempts > 15) { clearInterval(timer); }
    }, 1000);
  };

  window.__pbMediaDetector = {
    flush: function () { flush(true); },
    snapshot: function () { try { return collectItems(); } catch (e) { return []; } }
  };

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
      attributeFilter: ["src", "data-src", "data-mp4", "data-hls", "poster"]
    });
  }

  // ------------------------------------------------------------------ start

  function onMediaActivity(event) {
    try {
      if (event && event.target && event.target.tagName &&
          event.target.tagName.toLowerCase() === "video") {
        window.__pbLastVideo = event.target;
        if (event.type === "play" || event.type === "playing") {
          attemptResume();
        }
      }
    } catch (e) {}
    if (event && event.type === "play") { reportProgress(true); }
    schedule(300);
  }

  ["loadedmetadata", "durationchange", "play", "playing", "loadstart"].forEach(function (name) {
    document.addEventListener(name, onMediaActivity, true);
  });
  ["yt-navigate-finish", "yt-page-data-updated"].forEach(function (name) {
    document.addEventListener(name, function () {
      lastSignature = "";
      schedule(200);
    }, true);
  });

  ["timeupdate", "pause", "seeked", "ended"].forEach(function (name) {
    document.addEventListener(name, function () { reportProgress(name !== "timeupdate"); }, true);
  });
  ["play", "playing"].forEach(function (name) {
    document.addEventListener(name, function () { schedule(0); }, true);
  });

  installNetworkHooks();
  watchDom();

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      harvestPageMetadata();
      runAdapters();
      schedule(0);
    }, { once: true });
  } else {
    harvestPageMetadata();
    runAdapters();
    schedule(0);
  }

  window.addEventListener("load", function () {
    harvestPageMetadata();
    runAdapters();
    schedule(300);
  }, { once: true });

  [1200, 3500, 8000, 16000].forEach(function (delay) {
    setTimeout(function () {
      harvestPageMetadata();
      runAdapters();
      schedule(0);
    }, delay);
  });

  setInterval(function () { flush(); }, 8000);
})();
