// App string-replaces these `var ...` substrings; keep them inside IIFEs so they
// are not visible via `name in window`.
let COCCOC_CONFIG_DOWNLOADS_ENABLED = (() => {
  var COCCOC_CONFIG_DOWNLOADS_ENABLED = true;
  return COCCOC_CONFIG_DOWNLOADS_ENABLED;
})();
let COCCOC_CONFIG_FIX_MEDIA_PANEL_PIN_CINEMA_REGISTRY = (() => {
  var COCCOC_CONFIG_FIX_MEDIA_PANEL_PIN_CINEMA_REGISTRY = false;
  return COCCOC_CONFIG_FIX_MEDIA_PANEL_PIN_CINEMA_REGISTRY;
})();
var elementIdAttribute = "ccbrmediaelementid";
var ccbrUtils = ccbrUtils || {};
if (typeof ccbrUtils.urlBelongsToDomain !== "function") {
  ccbrUtils.urlBelongsToDomain = function (url, domain) {
    if (!url || !domain) return false;
    try {
      var hostname = new URL(url).hostname;
      return (
        hostname === domain ||
        hostname.slice(-(domain.length + 1)) === "." + domain
      );
    } catch (e) {
      return false;
    }
  };
}
if (typeof ccbrUtils.isAbyssEmbedPage !== "function") {
  ccbrUtils.isAbyssEmbedPage = function (url) {
    var href =
      url || (typeof window !== "undefined" ? window.location.href : "");
    if (!href) return false;
    var domains = [
      "abysscdn.com",
      "playhydrax.com",
      "zplayer.io",
      "abyssplayer.com",
      "abyss.to",
      "freeplayervideo.com",
    ];
    for (var i = 0; i < domains.length; i++) {
      if (ccbrUtils.urlBelongsToDomain(href, domains[i])) return true;
    }
    return false;
  };
}

(function () {
  // Media candidate detector (all-frames). Sections:
  //   §1 Bootstrap — re-entry, frame ignore, frame-id handshake
  //   §2 Core pipeline — coalesce / dedupe → ranking / native bridge
  //   §3 Hooks — fetch / XHR / DOM / media element
  //   §4 Site policy — SITE_HOSTS + adapters + classify / post / scan
  //   §5 Domain units — `units.*` objects (helpers + registerAdapter per site)
  //   §6 Install — wire hooks, observers, domain unit boot
  // Function declarations are hoisted; var assignments run in section order.

  // ===========================================================================
  // §1 Bootstrap — re-entry, frame ignore, frame-id handshake
  // ===========================================================================

  // Opaque re-entry guard only (must live on window across reinjection).
  // Set after shouldIgnoreThisFrame so ignored frames can retry later.
  // All other detector-private state stays closed over — not on window.
  if (window.__gCrCd) return;

  var priv = {
    frameId: null,
    frameIdHandshakeInstalled: false,
    detachedMediaTrackingInstalled: false,
    resourceHooked: false,
    hlsHooked: false,
    mediaEventsHooked: false,
    touchListenerInstalled: false,
    touchStartVideo: null,
    touchStartXY: null,
    // Embed taps can race ahead of <video> mount (VK play button). Keep a
    // short window to flush a deferred panel-touch once media appears.
    pendingPanelTouchAt: 0,
    soTrymHooked: false,
    playerjsHooked: false,
    jwHooked: false,
    hh3dPollHooked: false,
    evtWebsiteRequiresTurnOffAdblockLogged: false,
    installed: false,
    blockSystemPlayerFullscreenInstalled: false,
  };

  function weakFlag(prop) {
    var set = typeof WeakSet === "function" ? new WeakSet() : null;
    return {
      mark: function (o) {
        if (set) set.add(o);
        else o[prop] = 1;
      },
      has: function (o) {
        return set ? set.has(o) : !!o[prop];
      },
    };
  }
  function weakSlot(prop) {
    var map = typeof WeakMap === "function" ? new WeakMap() : null;
    return {
      get: function (o) {
        return map ? map.get(o) : o[prop];
      },
      set: function (o, v) {
        if (map) map.set(o, v);
        else o[prop] = v;
      },
    };
  }

  var trackedMedia = weakFlag("__gCrCdT");
  var hooked = weakFlag("__gCrCdH");
  var wrapped = weakFlag("__gCrCdW");
  var trackedCtor = weakFlag("__gCrCdTC");
  var trackedCreate = weakFlag("__gCrCdTCr");
  var sourceHooked = weakFlag("__gCrCdSH");
  var responseHooked = weakFlag("__gCrCdRH");
  var setupHooked = weakFlag("__gCrCdSetup");
  var apiHooked = weakFlag("__gCrCdApi");
  var streamfreeHarvestHooked = weakFlag("__gCrCdSFH");
  var harvestRetry = weakFlag("__gCrCdHR");
  var assembledHarvest = weakFlag("__gCrCdAH");
  var panelListenersInstalled = weakFlag("__gCrCdPL");
  var readyListenersInstalled = weakFlag("__gCrCdRL");
  var lastSrc = weakSlot("__gCrCdLS");
  var mediaURL = weakSlot("__gCrCdMU");

  function markTracked(el) {
    trackedMedia.mark(el);
  }
  function isTracked(el) {
    return trackedMedia.has(el);
  }
  function markHooked(obj) {
    hooked.mark(obj);
  }
  function isHooked(obj) {
    return hooked.has(obj);
  }
  function markWrapped(obj) {
    wrapped.mark(obj);
  }
  function isWrapped(obj) {
    return wrapped.has(obj);
  }

  // All-frames handshake: publish own ccbrName to parent for panel positioning.
  // Nested frames never adopt a child's id; they forward as `frame_id_alias`
  // (BUGS.md MB-23413). Top: first `frame_id` wins; aliases accumulate.
  function generateIFrameId() {
    return "ccbrframe_" + Math.floor(Math.random() * 1000000);
  }

  function shouldIgnoreThisFrame() {
    var frameUrl = document.location.href;
    var ignoredHosts = [
      "about:blank",
      "googlesyndication.com",
      "gammaplatform.com",
      "ambientdsp.com",
      "trafficfactory.biz",
      "criteo.com",
    ];
    for (var i = 0; i < ignoredHosts.length; i++) {
      if (frameUrl.indexOf(ignoredHosts[i]) >= 0) return true;
    }
    return false;
  }

  function postFrameIdToParent(type, frameId) {
    if (window.parent === window || !frameId) return;
    try {
      window.parent.postMessage({ type: type, frame_id: frameId }, "*");
    } catch (e) {}
  }

  function publishFrameIdToParent() {
    postFrameIdToParent("frame_id", window.ccbrName);
  }

  // Top only: first primary stamps ccbrName; every other id becomes an alias.
  function acceptChildFrameId(frame, frameId, isPrimary) {
    if (!frame || !frameId) return;
    if (isPrimary && !frame.ccbrName) {
      frame.ccbrName = frameId;
      return;
    }
    if (frame.ccbrName === frameId) return;
    if (!frame.ccbrFrameIdAliases) {
      frame.ccbrFrameIdAliases = Object.create(null);
    }
    frame.ccbrFrameIdAliases[frameId] = 1;
  }

  function findIFrameByContentWindow(source) {
    var frames = document.getElementsByTagName("iframe");
    for (var i = 0; i < frames.length; i++) {
      try {
        if (frames[i].contentWindow === source) return frames[i];
      } catch (e) {}
    }
    return null;
  }

  // forwardOnly: ignored ad/blank shells still bubble aliases for double embeds.
  function installFrameIdHandshake(forwardOnly) {
    if (priv.frameIdHandshakeInstalled) return;
    priv.frameIdHandshakeInstalled = true;

    if (!forwardOnly && window.parent !== window) {
      if (!window.ccbrName) {
        window.ccbrName = generateIFrameId();
      }
      // Publish immediately so a later nested announce cannot win first-stamp;
      // retry once in case the parent listener is late.
      publishFrameIdToParent();
      setTimeout(publishFrameIdToParent, 100);
    }

    window.addEventListener("message", function (event) {
      var data = event.data;
      if (!data || !data.frame_id) return;
      var isPrimary = data.type === "frame_id";
      if (!isPrimary && data.type !== "frame_id_alias") return;

      var childFrame = findIFrameByContentWindow(event.source);
      if (!childFrame) return;

      if (window.parent !== window) {
        postFrameIdToParent("frame_id_alias", data.frame_id);
        return;
      }

      acceptChildFrameId(childFrame, data.frame_id, isPrimary);
    });
  }

  if (shouldIgnoreThisFrame()) {
    installFrameIdHandshake(true);
    return;
  }
  window.__gCrCd = 1;
  installFrameIdHandshake(false);

  // ===========================================================================
  // §2 Core pipeline — coalesce / dedupe → ranking / native bridge
  // ===========================================================================

  // Allow a trailing slash after the extension (KVS /get_file/…/file.mp4/).
  // Pathname-only: extension must end the path (optional trailing slash).
  var MEDIA_PATH_EXT_RE =
    /\.(m3u8|mpd|mp4|m4v|mov|webm|mp3|m4a|aac|oga|ogg|wav|flac)\/?$/i;
  // Player chrome / capability probes (not content). Basename-only across CDNs:
  // `blank.mp4` / `1s_blank.mp4` (Plyr/KVS), `check-airplay-video.mp4`.
  // Site-specific probes (fikfap `/assets/m.mp4`) live in units.*.isPlayerChromeURL.
  var PLAYER_CHROME_MEDIA_RE =
    /(?:^|\/)(?:(?:\d+(?:s|sec)?_)?blank|check-airplay-video)\.mp4(?:\/|\?|#|$)/i;
  var PREVIEW_MEDIA_RE = /(?:^|\/)preview\.mp4(?:\/|\?|#|$)/i;
  // cdnsolutions.media uses this dimensioned .t.mp4 shape for short thumbs
  // across multiple referring sites. It is a preview regardless of the page
  // that exposed it, so keep it out of the native bridge globally.
  var CDNSOLUTIONS_THUMB_RE =
    /^https?:\/\/(?:thumb|thumbnail)-v\d+\.cdnsolutions\.media\/[^?#]*\/\d+x\d+(?:\.\d+){1,3}\.t\.mp4(?:[/?#]|$)/i;
  var SHORT_MEDIA_DURATION_SECONDS = 10;
  var IMAGE_EXT_RE =
    /\.(?:jpg|jpeg|png|gif|webp|avif|svg|bmp|ico|tiff?)(?:\/|\?|#|$)/i;
  // Prefer concrete playlist/manifest names; avoid bare /stream|/hls path segments (API noise).
  // Allow signed stream APIs that omit a .m3u8 suffix (e.g. /api/stream?t=…).
  // Media extensions are matched on pathname only — a nested `?url=…index.m3u8`
  // must not make `/api/track/progress` look like media.
  var MEDIA_STREAM_API_RE = /\/videoplayback\b|\/api\/stream\?/i;
  var MEDIA_QUERY_RE =
    /[?&](?:mime_type|format|content[_-]?type)=[^&]*(?:video|audio|mp4|mpeg|hls)/i;
  // Wrapper/beacon endpoints often embed the real stream in these query keys.
  var NESTED_STREAM_QUERY_KEYS = {
    url: true,
    src: true,
    source: true,
    file: true,
    media: true,
    stream: true,
    link: true,
    path: true,
    playlist: true,
  };
  var mediaMatchers = [];
  // Candidates observed before the player mounts are retained in memory only;
  // they must not cross the native bridge until a media element exists.
  // Narrow exception: isConfigFirstPlaylist (VK/OK / PhimHDC Edge / ssplay).
  var pendingMediaCandidates = {};
  // Off-DOM / open-shadow players (SoundCloud, VK watch) keep WeakRefs so
  // panel discovery / pageHasMediaElement still see them.
  var trackedMediaElements = [];
  var supportsWeakRef = typeof WeakRef === "function";
  // Shared push; SoundCloud also flushes pending, VK does not (config-first).
  function rememberTrackedMediaElement(el) {
    if (!el || isTracked(el)) return false;
    markTracked(el);
    trackedMediaElements.push(supportsWeakRef ? new WeakRef(el) : el);
    return true;
  }

  function resolveTrackedMediaElement(entry) {
    if (!entry) return null;
    if (supportsWeakRef && typeof entry.deref === "function") {
      try {
        return entry.deref() || null;
      } catch (e) {
        return null;
      }
    }
    return entry;
  }
  // Cache expensive script parsing, but replay cached URLs on every scan so
  // callers such as scrape() still receive their own candidate results.
  var jsonLDScriptCache = typeof WeakMap === "function" ? new WeakMap() : null;
  var nextDataScriptCache =
    typeof WeakMap === "function" ? new WeakMap() : null;
  var inlineScriptCache = typeof WeakMap === "function" ? new WeakMap() : null;
  // Coalesce the short burst produced by a player and its inline configuration
  // first; otherwise the first low-quality/static URL can start a download
  // before the signed player URL is observed. A later, genuinely better
  // candidate still needs to reach native: signed URLs often arrive after this
  // initial burst.
  var unkeyedBestNativeCandidate = null;
  var nativeCandidateTimer = null;
  var lastPostedNativeCandidate = null;
  var lastPostedNativeCandidateElement = null;
  // HLS.js loadSource/attachMedia → the <video> that will play it. Multi-video
  // pages must not use page-best: blob currentSrc has no stream key, so the
  // panel otherwise keeps Download hidden while Savior still lists the playlist.
  var hlsLoadSourceByInstance =
    typeof WeakMap === "function" ? new WeakMap() : null;
  var panelCandidateByElement =
    typeof WeakMap === "function" ? new WeakMap() : null;
  // Per-URL candidate maps: coalesce quality upgrades for one stream while
  // keeping distinct page videos (forum attachments, multi-embed threads).
  var pendingNativeCandidatesBurst = {};
  var postedNativeCandidatesByUrl = {};
  var nativeCandidatesPageURL = null;
  var lastInteractedMediaElement = null;
  // Each bridge channel behaves like a distinct state stream: repeated payloads
  // are noise until that channel publishes something different.
  var lastNativePayloadByChannel = {};
  var sourcePriorities = {
    "media-src": 0,
    "media-play": 1,
    "media-event": 1,
    hlsjs: 1,
    jwplayer: 1,
    sotrym: 1,
    playerjs: 1,
    "video-element": 2,
    "audio-element": 2,
    "message-video": 2,
    "message-iframe": 3,
    "message-link": 3,
    "message-data": 4,
    iframe: 4,
    fetch: 5,
    xhr: 6,
    resource: 6,
    meta: 7,
    "json-ld": 7,
    response: 8,
    scrape: 9,
    "source-element": 10,
    "data-attr": 11,
    script: 12,
    link: 13,
    navigation: 14,
    "vietmup-direct": 0,
    "vietmup-direct-deferred": 0,
    "vietmup-stream": 1,
    "vietmup-stream-errored": 3,
    "vietmup-stream-deferred": 4,
    "next-data": 0,
    "webview-hls": 0,
  };
  var NETWORK_SOURCES = {
    fetch: true,
    xhr: true,
    resource: true,
    navigation: true,
  };
  var PROGRESSIVE_MEDIA_RE =
    /\.(?:mp4|m4v|mov|webm|mp3|m4a|aac|oga|ogg|wav|flac)\/?$/i;
  var QUALITY_NAMES = [
    "full_hd.mp4",
    "hd.mp4",
    "_720p.mp4",
    "sd.mp4",
    "_480p.mp4",
    "_360p.mp4",
  ];
  var QUALITY_LABELS = [
    ["full_hd.mp4", "1080p"],
    ["hd.mp4", "720p"],
    ["_720p.mp4", "720p"],
    ["sd.mp4", "480p"],
    ["_480p.mp4", "480p"],
    ["_360p.mp4", "360p"],
  ];
  // Progressive files whose URL encodes a quality (720p.mp4, twimg WxH, …).
  // familyKey -> { label -> candidate }. Family keeps renditions of one asset
  // together instead of mixing every 720p on the same host.
  var observedProgressiveQualities = {};

  // Ad / tracker hosts that embed .mp4 creatives in page scripts.
  var AD_HOST_RE =
    /(?:^|\.)(?:jads|playhubconnect|smadex|doubleclick|googlesyndication|googleadservices|googletagservices|adservice|adnxs|adsrvr|adtrafficquality|moatads|scorecardresearch|outbrain|taboola|disqus|criteo|pubmatic|rubiconproject|openx|casalemedia|bidswitch|amazon-adsystem|333xbet)\./i;
  // Ad creatives use `/media=hls*/multi=…/videos/…` (e.g. svacdn*). xHamster
  // content also has `/media=hls*/multi=` but under numeric id paths, not
  // `/videos/` — keep those candidates.
  var AD_FRAGMENT_RE =
    /mobile-68gb|\/images\/mobile-|adshow\.php|check\.html|poweredby\.jads|\/alternative\/|alt\.mp4|\/media=hls[^/]*\/multi=[^/]*\/videos\//i;
  // Cloudflare RUM is telemetry, not the media stream, even when the CDN host
  // is also used for the page's actual video.
  var TRACKING_PATH_RE = /\/cdn-cgi\/rum(?:\/|$)/i;
  // GCS hosts that 403 on download. AnimeVietsub DU playlist rejection
  // (SAMPLE-AES-CTR on googleapiscdn) lives in units.abyss.isDUPlaylistURL.
  // Abyss `/sora/` on sssrr.org remains downloadable.
  var FORBIDDEN_DOWNLOAD_GCS_HOST_RE = /(?:^|\.)storage\.googleapis\.com$/i;
  // AV1-only masters: AVPlayer cannot decode them except on A17 Pro / M3+.
  // Drop these shapes so an observed H.264/HEVC master can win. Do not forbid
  // rendition directories (`/av1_360p/`, `/av01/`). The media panel is bound
  // to the playing element; rejecting its only URL makes the download button
  // fall through to a different video on the page. Same-video codec swap is
  // preferPlayableSameVideoCandidate.
  var FORBIDDEN_DOWNLOAD_AV1_HLS_RE =
    /^https?:\/\/[^/?#]+\/[^?#]*(?:\.av1\.mp4\.m3u8|-av1(?:,|\.mp4\.urlset)[^?#]*\.m3u8)(?:[/?#]|$)/i;
  // Live / LL-HLS is not a finite download. Query markers are site-agnostic;
  // cam CDN hosts (doppiocdn) live in units.liveCam.
  var FORBIDDEN_DOWNLOAD_LIVE_HLS_QUERY_RE =
    /[?&](?:playlistType=lowLatency|_HLS_(?:msn|part)=)/i;
  // Next.js SSR may emit JSON-LD/API URLs with unhydrated placeholders.
  var SSR_PLACEHOLDER_PATH_RE = /\/(?:undefined|null|NaN)(?:[/?#]|$)/i;
  // Known media field names inside #__NEXT_DATA__ across Next.js sites.
  var NEXT_DATA_MEDIA_KEYS = {
    contentUrl: true,
    embedUrl: true,
    video_location: true,
    video_location2: true,
    initialM3u8: true,
    playAddr: true,
    downloadAddr: true,
    hlsUrl: true,
    streamUrl: true,
    videoUrl: true,
    mp4Url: true,
    manifestUrl: true,
  };

  function isSkippableURL(url) {
    return (
      !url ||
      typeof url !== "string" ||
      url.indexOf("blob:") === 0 ||
      (url.indexOf("data:") === 0 && !isInlineHLSDataURL(url))
    );
  }

  function isYoutubeHostPage() {
    return !!(
      window.ccbrYTUtils &&
      typeof window.ccbrYTUtils.isMatchYoutubeHost === "function" &&
      window.ccbrYTUtils.isMatchYoutubeHost(location.href)
    );
  }

  var INLINE_HLS_MAX_PLAYLIST_BYTES = 2 * 1024 * 1024;
  var INLINE_HLS_MAX_BASE64_CHARS =
    4 * Math.ceil(INLINE_HLS_MAX_PLAYLIST_BYTES / 3);

  function isInlineHLSDataURL(url) {
    if (typeof url !== "string") return false;
    var match =
      /^data:application\/(?:vnd\.apple\.mpegurl|x-mpegurl)(?:;[^,]*)?;base64,/i.exec(
        url
      );
    return (
      !!match && url.length - match[0].length <= INLINE_HLS_MAX_BASE64_CHARS
    );
  }

  function looksLikeHLSPlaylistText(text) {
    return (
      typeof text === "string" && /(?:^|\n)\s*#EXTM3U(?:\s|$)/i.test(text)
    );
  }

  function encodeInlineHLSPlaylist(text) {
    if (!text || text.length > INLINE_HLS_MAX_PLAYLIST_BYTES) return null;
    var binary;
    try {
      binary = unescape(encodeURIComponent(text));
    } catch (e) {
      return null;
    }
    if (typeof btoa !== "function") return null;
    return "data:application/vnd.apple.mpegurl;base64," + btoa(binary);
  }

  function ensureFrameId() {
    if (!priv.frameId) {
      priv.frameId =
        "vd-" +
        Math.random().toString(36).slice(2, 10) +
        Date.now().toString(36);
    }
    return priv.frameId;
  }

  // Prefer the handshake id (`ccbrframe_…` / `ccbrframe_origin`) so candidate
  // events, panel events, and ccbrMediaMenu.getFrameWithId share one namespace.
  function nativeFrameId() {
    var frameId = window.ccbrName || ensureFrameId();
    window.ccbrName = frameId;
    return frameId;
  }

  function stableElementId(url) {
    var s = String(url || "");
    var hash = 0;
    for (var i = 0; i < s.length; i++) {
      hash = ((hash << 5) - hash + s.charCodeAt(i)) | 0;
    }
    return "vd-" + (hash >>> 0).toString(36);
  }

  function nativeCandidatesNavigationKey(href) {
    try {
      var parsed = new URL(href || location.href);
      return parsed.origin + parsed.pathname + parsed.search;
    } catch (e) {
      return String(href || location.href || "").replace(/#.*$/, "");
    }
  }

  function mimeTypeForCandidate(candidate) {
    if (candidate && candidate.mediaType === "hls") {
      return "application/vnd.apple.mpegurl";
    }
    if (units.soundcloud.isAudioCandidate(candidate)) return "audio/mpeg";
    return "video/mp4";
  }

  // Drive adaptive pairs attach companionAudioURL on the candidate; copy it
  // onto each video source so Savior / CC download can remux A+V.
  function attachCompanionAudioToSources(sources, candidate) {
    if (!sources || !sources.length || !candidate || !candidate.companionAudioURL) {
      return sources || [];
    }
    var audioURL = candidate.companionAudioURL;
    // Never attach a forbidden companion (e.g. source=youtube sibling).
    if (isForbiddenDownloadURL(audioURL)) return sources;
    return sources.map(function (source) {
      if (!source || !source.url || source.type === "audio") return source;
      return Object.assign({}, source, { audioUrl: audioURL });
    });
  }

  // Shared isDownloadable guard for panel + Savior payloads.
  // isForbiddenDownloadURL already no-ops on missing urls.
  function sourceListHasForbiddenDownloadURL(sources) {
    return (sources || []).some(function (source) {
      return (
        !!source &&
        (isForbiddenDownloadURL(source.url) ||
          isForbiddenDownloadURL(source.audioUrl))
      );
    });
  }

  // Site-agnostic short-lived signed playlist shapes (rptstream stream-plain,
  // opaque t= on .m3u8). Bunny path-token expiry lives in units.bunnyStream.
  // Native keeps the same heuristic for non-panel starts.
  function looksLikeShortLivedSignedPlaylist(url) {
    if (!url || typeof url !== "string") return false;
    try {
      var parsed = new URL(url, location.href);
      var path = (parsed.pathname || "").toLowerCase();
      if (path.indexOf("stream-plain") !== -1) return true;
      var absolute = parsed.href.toLowerCase();
      var looksLikePlaylist =
        path.indexOf(".m3u8") !== -1 || absolute.indexOf(".m3u8") !== -1;
      if (!looksLikePlaylist) return false;
      var t = parsed.searchParams && parsed.searchParams.get("t");
      return !!(t && String(t).length >= 16);
    } catch (e) {
      return false;
    }
  }

  // streamc aesgcm-v2 paths, cliphot XOR `/api/media/data.png?t=`, and
  // ssplay `/ST/{id}.html` (text/html Content-Type, `#EXTM3U` body).
  // Assembly input: not a DOM currentSrc, and not something AVAsset can open.
  function isOpaquePlaylistURL(url) {
    return (
      units.streamc.isPlaylistURL(url) ||
      units.cliphot.isPlaylistURL(url) ||
      units.ssplay.isPlaylistURL(url) ||
      units.rophim.isPlaylistURL(url)
    );
  }

  // Re-apply CDN transport policy by URL after decorateSiteCandidate may have
  // returned early for another unit. Units use applyHints (not decorateCandidate)
  // so transport policy never short-circuits site ranking. Call every unit —
  // do not early-exit on a truthy applyHints return (jpeg-disguise returns true).
  function applyAssemblyDownloadHints(candidate) {
    if (!candidate || !candidate.url) return;
    forEachUnit(function (unit) {
      if (typeof unit.applyHints === "function") {
        unit.applyHints(candidate);
      }
    });
    if (isOpaquePlaylistURL(candidate.url)) {
      candidate.preferAssemblyBeforeAsset = true;
    }
    if (looksLikeShortLivedSignedPlaylist(candidate.url)) {
      candidate.preferAssemblyBeforeAsset = true;
    }
  }

  // Stamp sticky native hints onto each source from its URL. Used by
  // candidateToNativeEvent (after preferSite URL upgrades) and DOM
  // mediaElementToItem (never goes through classify). Omit false flags;
  // Swift decodeIfPresent defaults missing keys to false.
  function stampAssemblyHintsOnSourceList(sources) {
    if (!sources || !sources.length) return sources || [];
    return sources.map(function (source) {
      if (!source || !source.url) return source;
      var hints = {
        url: source.url,
        preferAssemblyBeforeAsset: source.preferHlsAssembly === true,
        treat403AsThrottle: source.treat403AsThrottle === true,
      };
      applyAssemblyDownloadHints(hints);
      if (
        hints.preferAssemblyBeforeAsset !== true &&
        hints.treat403AsThrottle !== true
      ) {
        return source;
      }
      var next = Object.assign({}, source);
      if (hints.preferAssemblyBeforeAsset) next.preferHlsAssembly = true;
      if (hints.treat403AsThrottle) next.treat403AsThrottle = true;
      return next;
    });
  }

  // Map a V2 detector candidate onto the CCBRWKMediaEvent / CCBRWKMediaItem
  // schema expected by CCBRWKMediaAllFramesBridge.
  function candidateToNativeEvent(candidate, eventType) {
    candidate = preferSiteDownloadCandidate(candidate) || candidate;
    var frameId = nativeFrameId();
    var frameUrl = candidate.pageURL || location.href;
    var title = pageSuggestedTitle();
    var mediaKind = units.soundcloud.isAudioCandidate(candidate)
      ? "audio"
      : "video";
    var sourceTitle = candidate.mediaType === "hls" ? "HLS" : "Auto";
    var sources = units.abyss.qualitySources(candidate.url);
    if (!sources.length) {
      sources = progressiveQualitySources(candidate.url);
    }
    if (!sources.length || candidate.mediaType === "hls") {
      var hlsSource = {
        url: candidate.url,
        title: sourceTitle,
        type: mediaKind,
        mimeType: mimeTypeForCandidate(candidate),
      };
      // Carry sticky hints from the candidate (URL heuristics in stamp
      // cannot see Streamfree shuffle `data:` playlists). Omit false flags.
      if (
        candidate.preferHlsAssembly === true ||
        candidate.preferAssemblyBeforeAsset === true
      ) {
        hlsSource.preferHlsAssembly = true;
      }
      if (candidate.treat403AsThrottle === true) {
        hlsSource.treat403AsThrottle = true;
      }
      sources = [hlsSource];
    }
    sources = attachCompanionAudioToSources(sources, candidate);
    // Re-stamp from final source URLs (preferSite may have upgraded the URL).
    sources = stampAssemblyHintsOnSourceList(sources);
    var item = {
      frameId: frameId,
      frameUrl: frameUrl,
      referer: candidate.refererHint || frameUrl,
      elementId: stableElementId(candidate.url),
      muted: false,
      sources: sources,
      type: mediaKind,
      title: title,
      time:
        typeof candidate.duration === "number" && isFinite(candidate.duration)
          ? candidate.duration
          : 0,
      isAdvertisement: false,
      supportAutoPip: false,
      // sources always include candidate.url (or upgraded preferSite URL);
      // companion audioUrl is covered by the same helper.
      isDownloadable:
        pageAllowsMediaDownload() &&
        !isLiveMediaDuration(candidate.duration) &&
        !sourceListHasForbiddenDownloadURL(sources),
    };
    return {
      type: eventType || "items",
      frameId: frameId,
      frameUrl: frameUrl,
      frameTitle: title,
      items: [item],
    };
  }

  function adaptMessageForNative(message) {
    if (!message || typeof message !== "object") return null;
    if (message.url) {
      return candidateToNativeEvent(message, "items");
    }
    return null;
  }

  function postBridgeEvent(event, dedupeKey) {
    var payload = null;
    try {
      payload = JSON.stringify(event);
    } catch (e) {
      return false;
    }
    if (lastNativePayloadByChannel[dedupeKey] === payload) return false;
    try {
      window.webkit.messageHandlers.CCBRWKMediaAllFramesBridge.postMessage(payload);
      lastNativePayloadByChannel[dedupeKey] = payload;
      return true;
    } catch (e) {
      return false;
    }
  }

  function postNativeItemsBatch(items) {
    return postBridgeEvent(
      {
        type: "items",
        frameId: nativeFrameId(),
        frameUrl: location.href,
        frameTitle: pageSuggestedTitle(),
        items: items || [],
      },
      "items:batch"
    );
  }

  function primaryItemSourceURL(item) {
    if (!item || !item.sources || !item.sources.length) return "";
    for (var i = 0; i < item.sources.length; i++) {
      var source = item.sources[i];
      if (source && source.url) return source.url;
    }
    return "";
  }

  function itemHasReplayableDownloadSource(item) {
    // Only the assembled inline playlist is a blob/MSE substitute. An ordinary
    // HTTP fallback must not list every MSE player in Savior.
    return isInlineHLSDataURL(primaryItemSourceURL(item));
  }

  // HTTPS HLS that native can fetch (opaque playlist or normal .m3u8) —
  // durable enough to bind to a blob/MSE <video> for the media-panel
  // download button.
  function itemHasDurableHlsSource(item) {
    var url = primaryItemSourceURL(item);
    if (!url || isSkippableURL(url)) return false;
    if (isOpaquePlaylistURL(url)) return true;
    if (/\.m3u8(?:[/?#]|$)/i.test(url)) return true;
    return false;
  }

  function mediaStreamKey(rawURL) {
    if (!rawURL) return "";
    // Align live ranged `/videoplayback` with the post-classify download URL.
    var cleaned = stripPlayerStreamingParams(rawURL) || rawURL;
    return normalizeURL(cleaned) || cleaned;
  }

  function rememberLiveMediaURL(urls, rawURL) {
    var key = mediaStreamKey(rawURL);
    if (!key || isSkippableURL(rawURL)) return;
    urls[key] = true;
  }

  function nativeItemStreamKey(item) {
    var sourceURL = primaryItemSourceURL(item);
    if (sourceURL) return mediaStreamKey(sourceURL);
    return item && item.elementId ? String(item.elementId) : "";
  }

  function resetNativeCandidatesForNavigation(keepHlsPanelBindings) {
    postedNativeCandidatesByUrl = {};
    pendingNativeCandidatesBurst = {};
    unkeyedBestNativeCandidate = null;
    lastPostedNativeCandidate = null;
    lastPostedNativeCandidateElement = null;
    lastInteractedMediaElement = null;
    delete lastNativePayloadByChannel["items:batch"];
    // keepHlsPanelBindings: first list sync (not a navigation) and
    // publishPanelCandidate after an SPA URL change (bind was just written).
    // Explicit resets and ordinary page-change syncs drop the bindings.
    if (!keepHlsPanelBindings && typeof WeakMap === "function") {
      hlsLoadSourceByInstance = new WeakMap();
      panelCandidateByElement = new WeakMap();
    }
    forEachUnit(function (unit) {
      if (typeof unit.resetForNavigation === "function") {
        unit.resetForNavigation();
      }
      return false;
    });
  }

  // Signed playlists that appear in player config / bootstrap before (or while)
  // DOM <video> is blob:/empty — VK/OK embed+watch, PhimHDC Edge, ssplay JW.
  function isConfigFirstPlaylist(url) {
    return (
      units.vk.isEmbedPlaylist(url) ||
      units.phimhdcEdge.isPlaylistURL(url) ||
      units.ssplay.isPlaylistURL(url)
    );
  }

  function shouldPruneNetworkCandidate(
    candidate,
    normalized,
    activePageMediaURLs,
    hasBlobOrDataMedia
  ) {
    if (
      candidate.pageURL &&
      nativeCandidatesNavigationKey(candidate.pageURL) !==
        nativeCandidatesNavigationKey()
    ) {
      return true;
    }
    // Assembled harvest is not a live DOM URL; Savior still needs it.
    if (isWebviewHlsCandidate(candidate)) return false;
    // Opaque playlists are not DOM srcs (streamc envelope, cliphot data.png).
    if (isOpaquePlaylistURL(candidate.url)) return false;
    // Inline HLS harvest (e.g. Loadvid resolve-token) is not a DOM src —
    // video.currentSrc stays on the API URL while Savior needs the data: playlist.
    if (isInlineHLSDataURL(candidate.url)) return false;
    // VK/OK / PhimHDC Edge / ssplay may advertise a playlist before a DOM media
    // element exists (or while <video> stays on blob:); keep that across sync.
    if (isConfigFirstPlaylist(candidate.url)) return false;
    // Cloudflare Stream VOD manifests come from segment rewrite — not a DOM
    // currentSrc. Keep them so the panel can bind download (PiP alone is not
    // enough when <video> stays on blob: / seg_N.mp4).
    if (units.cloudflareStream.isManifestURL(candidate.url)) return false;
    // Vimeo retained HLS while <video> is still on player page / demuxed leaf.
    if (units.vimeo.isRetainedPlaylistURL(candidate.url)) return false;
    // NJav's player can expose a magnet/HTML currentSrc while Surrit HLS is
    // observed on the network; keep that master for panel and Savior binding.
    if (units.njav.isRetainedPlaylistURL(candidate.url)) return false;
    if (!pageHasMediaElement()) return true;
    if (activePageMediaURLs[normalized]) return false;
    // Blob/MSE players expose the real stream via network hooks only.
    if (hasBlobOrDataMedia) return false;
    // Abyss JWPlayer duration is often 0 until metadata; decrypted /sora/
    // candidates must survive until the blob <video> becomes eligible.
    if (units.abyss.isOnEmbedPage()) return false;
    return true;
  }

  function collectNativeSyncState(preloadedElements) {
    var elements = preloadedElements || collectPageMediaElements();
    var domItems = [];
    var liveDomMediaURLs = {};
    var hasBlobOrDataMedia = false;

    elements.filter(isMediaElementEligible).forEach(function (el) {
      var isBlobOrData = isBlobOrDataMediaElement(el);
      if (isBlobOrData) hasBlobOrDataMedia = true;
      var directSrc = el.currentSrc || el.src || "";
      rememberLiveMediaURL(liveDomMediaURLs, directSrc);
      try {
        el.querySelectorAll("source[src]").forEach(function (sourceEl) {
          rememberLiveMediaURL(liveDomMediaURLs, sourceEl.src);
        });
      } catch (e) {}

      var item = mediaElementToItem(el);
      if (!item || item.isAdvertisement) return;
      if (!item.sources || !item.sources.length) return;
      // Blob/MSE currentSrc is skipped unless a harvest / Abyss fallback
      // attached a durable download URL. Do not list every MSE player globally.
      if (!directSrc || isSkippableURL(directSrc) || isBlobOrData) {
        if (
          !units.abyss.isOnEmbedPage() &&
          !itemHasReplayableDownloadSource(item) &&
          !itemHasDurableHlsSource(item)
        ) {
          return;
        }
      }
      domItems.push(item);
    });

    return {
      domItems: domItems,
      liveDomMediaURLs: liveDomMediaURLs,
      hasBlobOrDataMedia: hasBlobOrDataMedia,
    };
  }

  var ELEMENT_BOUND_CANDIDATE_SOURCES = {
    "video-element": true,
    "audio-element": true,
    "message-video": true,
    "media-src": true,
    "media-play": true,
    "media-event": true,
    "source-element": true,
  };

  var SCRAPED_FORUM_CANDIDATE_SOURCES = {
    "message-link": true,
    "message-data": true,
    "message-iframe": true,
  };

  function pruneStalePostedCandidates(
    liveDomMediaURLs,
    forumMediaURLs,
    activePageMediaURLs,
    hasBlobOrDataMedia
  ) {
    Object.keys(postedNativeCandidatesByUrl).forEach(function (mapKey) {
      var candidate = postedNativeCandidatesByUrl[mapKey];
      if (!candidate) return;

      var source = candidate.source || "";
      var shouldPrune = false;
      if (ELEMENT_BOUND_CANDIDATE_SOURCES[source]) {
        if (liveDomMediaURLs[mapKey]) return;
        shouldPrune = true;
      } else if (SCRAPED_FORUM_CANDIDATE_SOURCES[source]) {
        shouldPrune = !forumMediaURLs[mapKey];
      } else {
        // Network hooks, site adapters, and any future collector source.
        shouldPrune = shouldPruneNetworkCandidate(
          candidate,
          mapKey,
          activePageMediaURLs,
          hasBlobOrDataMedia
        );
      }
      if (!shouldPrune) return;

      delete postedNativeCandidatesByUrl[mapKey];
      if (lastPostedNativeCandidate) {
        var lastKey = mediaStreamKey(lastPostedNativeCandidate.url);
        if (lastKey === mapKey) {
          lastPostedNativeCandidate = null;
          lastPostedNativeCandidateElement = null;
        }
      }
    });
  }

  function syncNativeItemsList(preloadedElements, options) {
    var currentPageURL = nativeCandidatesNavigationKey();
    if (nativeCandidatesPageURL !== currentPageURL) {
      // The first sync also resets, before any page key existed. HLS.js will
      // not call loadSource again, so keep bindings captured during this load.
      // publishPanelCandidate also keeps bindings: its loadSource/attachMedia
      // just wrote the new page's map entries; wiping them here would drop the
      // bind before Savior can see it (SPA feed cards).
      var leavingPage = nativeCandidatesPageURL != null;
      var keepBindings =
        !leavingPage ||
        !!(options && options.keepHlsPanelBindings);
      nativeCandidatesPageURL = currentPageURL;
      resetNativeCandidatesForNavigation(keepBindings);
    }

    var syncState = collectNativeSyncState(preloadedElements);
    var domItems = syncState.domItems;
    var liveDomMediaURLs = syncState.liveDomMediaURLs;
    var forumMediaURLs = {};
    units.forum.forEachMediaReference(function (url, source) {
      if (source === "message-link" && !looksLikeMedia(url)) return;
      rememberLiveMediaURL(forumMediaURLs, url);
    });
    var activePageMediaURLs = Object.assign(
      {},
      liveDomMediaURLs,
      forumMediaURLs
    );
    pruneStalePostedCandidates(
      liveDomMediaURLs,
      forumMediaURLs,
      activePageMediaURLs,
      syncState.hasBlobOrDataMedia
    );

    // Key by normalized stream URL so a DOM element and a scraped candidate for
    // the same attachment do not produce duplicate savior entries. DOM items win
    // because their elementId matches touch/play bridge events.
    var itemsByStream = {};
    domItems.forEach(function (item) {
      var streamKey = nativeItemStreamKey(item);
      if (streamKey) itemsByStream[streamKey] = item;
    });
    Object.keys(postedNativeCandidatesByUrl).forEach(function (url) {
      var candidate = postedNativeCandidatesByUrl[url];
      var event = candidateToNativeEvent(candidate, "items");
      if (!event.items || !event.items[0]) return;
      var item = event.items[0];
      var streamKey = nativeItemStreamKey(item);
      if (!streamKey || itemsByStream[streamKey]) return;
      itemsByStream[streamKey] = item;
    });
    var items = Object.keys(itemsByStream)
      .sort()
      .map(function (key) {
        return itemsByStream[key];
      });
    postNativeItemsBatch(items);
    return items;
  }

  function hasUnresolvedNativeCandidateBurst() {
    return (
      nativeCandidateTimer !== null ||
      Object.keys(pendingNativeCandidatesBurst).length > 0 ||
      !!unkeyedBestNativeCandidate ||
      Object.keys(pendingMediaCandidates).length > 0
    );
  }

  function postNativeMessage(message, channel) {
    var channelKey = channel || "message";
    var events = [];
    var adapted = adaptMessageForNative(message);
    if (!adapted) return false;
    // Savior list is synced in one batch; individual candidates only notify
    // video_loaded so native can enable downloads on the active stream.
    if (channel !== "candidate") {
      events.push(adapted);
    } else if (message && message.url) {
      events.push(candidateToNativeEvent(message, "video_loaded"));
    }

    var posted = false;
    for (var i = 0; i < events.length; i++) {
      var event = events[i];
      var dedupeKey = channelKey + ":" + event.type;
      if (postBridgeEvent(event, dedupeKey)) posted = true;
    }
    return posted;
  }

  function isBetterNativeCandidate(candidate, current) {
    if (!current) return true;
    if (candidate.sitePriority !== current.sitePriority) {
      return candidate.sitePriority < current.sitePriority;
    }
    if (candidate.sameSite !== current.sameSite) return candidate.sameSite;
    if (candidate.preview !== current.preview) return !candidate.preview;
    var candidateIsHLS = candidate.mediaType === "hls";
    var currentIsHLS = current.mediaType === "hls";
    if (candidateIsHLS !== currentIsHLS) return !candidateIsHLS;
    if (candidate.priority !== current.priority) {
      return candidate.priority < current.priority;
    }
    if (candidate.qualityRank !== current.qualityRank) {
      return candidate.qualityRank < current.qualityRank;
    }
    return candidate.preferNewest;
  }

  // Early-exit when fn returns true. Avoids repeating Object.keys(units) loops.
  function forEachUnit(fn) {
    var names = Object.keys(units);
    for (var i = 0; i < names.length; i++) {
      var unit = units[names[i]];
      if (!unit) continue;
      if (fn(unit) === true) return true;
    }
    return false;
  }

  function decorateSiteCandidate(candidate, opts) {
    return forEachUnit(function (unit) {
      return (
        typeof unit.decorateCandidate === "function" &&
        unit.decorateCandidate(candidate, opts)
      );
    });
  }

  function postedCandidateSiblings() {
    var siblings = [];
    function pushFrom(map) {
      if (!map) return;
      Object.keys(map).forEach(function (key) {
        if (map[key]) siblings.push(map[key]);
      });
    }
    pushFrom(postedNativeCandidatesByUrl);
    pushFrom(pendingNativeCandidatesBurst);
    return siblings;
  }

  // Site units may upgrade the download URL (e.g. twimg demuxed → master).
  function preferSiteDownloadCandidate(candidate) {
    if (!candidate) return candidate;
    var siblings = postedCandidateSiblings();
    var current = candidate;
    forEachUnit(function (unit) {
      if (typeof unit.preferredDownloadCandidate !== "function") return false;
      current =
        unit.preferredDownloadCandidate(
          current,
          siblings,
          isBetterNativeCandidate
        ) || current;
      return false;
    });
    return preferPlayableSameVideoCandidate(current);
  }

  function parsedMediaURL(url) {
    if (!url || typeof url !== "string") return null;
    try {
      return new URL(url, location.href);
    } catch (e) {
      return null;
    }
  }

  // `/av1_360p/` and `/av01/` are the playing rendition, not a reason to pick
  // another title. Swap only to a non-AV1 URL that shares the CDN `data=` id.
  // Keep in sync with MDHLSURLLooksLikeAV1.
  function isAv1HlsURL(url) {
    var parsed = parsedMediaURL(url);
    if (!parsed) return false;
    var path = parsed.pathname;
    if (/\.av1\.mp4\.m3u8$/i.test(path)) return true;
    if (/-av1(?:,|\.mp4\.urlset)/i.test(path) && /\.m3u8$/i.test(path))
      return true;
    if (/-av1\//i.test(path)) return true;
    var parts = path.split("/");
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i].toLowerCase();
      if (part === "av1" || part === "av01" || part.indexOf("av1_") === 0) {
        return true;
      }
    }
    return false;
  }

  function hlsSameVideoKey(url) {
    var parsed = parsedMediaURL(url);
    if (!parsed) return "";
    var match = /\/data=([^/]+)/i.exec(parsed.pathname);
    if (!match) return "";
    return parsed.origin.toLowerCase() + "/data=" + match[1].toLowerCase();
  }

  // Height named by the last path segment that has a `360p` / `1080p` token.
  // Skip `data=<id>` so an id like `clip1080p` does not hide the rendition
  // folder. A query `label=1080p` is not a path segment. Zero when unnamed.
  function hlsRenditionHeight(url) {
    var parsed = parsedMediaURL(url);
    if (!parsed) return 0;
    var parts = parsed.pathname.split("/");
    for (var i = parts.length - 1; i >= 0; i--) {
      if (/^data=/i.test(parts[i])) continue;
      var best = 0;
      var re = /(?:^|[^0-9])([0-9]{3,4})p(?=[^0-9]|$)/gi;
      var match;
      while ((match = re.exec(parts[i]))) {
        var height = parseInt(match[1], 10);
        if (height > best) best = height;
      }
      if (best > 0) return best;
    }
    return 0;
  }

  // Higher named rendition wins. Otherwise use the normal candidate ranking.
  // preferNewest must not replace a 1080p sibling with a later 360p one.
  function isBetterPlayableSibling(candidate, current) {
    if (!current) return true;
    var candidateHeight = hlsRenditionHeight(candidate.url);
    var currentHeight = hlsRenditionHeight(current.url);
    if (
      candidateHeight > 0 &&
      currentHeight > 0 &&
      candidateHeight !== currentHeight
    ) {
      return candidateHeight > currentHeight;
    }
    return isBetterNativeCandidate(candidate, current);
  }

  // Two documented ladders only — never strip bare `/av1_360p/` or invent
  // AV1-only masters (`.av1.mp4.m3u8`, `-av1` urlsets). Apply both so a
  // combo path (`media=hls4A` + `Np-av1`) does not leave an AV1 media token.
  function rewriteAv1PathToPlayableSibling(path) {
    if (!path) return null;
    var next = path;
    if (
      /\/media=hls4A\//i.test(next) &&
      /\/av1_[0-9]{3,4}p(?=\/|$)/i.test(next)
    ) {
      next = next
        .replace(/\/media=hls4A\//i, "/media=hls4/")
        .replace(/\/av1_([0-9]{3,4}p)(?=\/|$)/i, "/$1");
    }
    var stripped = next.replace(/\/([0-9]{3,4}p)-av1(?=\/|$)/i, "/$1");
    if (stripped !== next) {
      next = stripped;
      if (/\/media=hls4A\//i.test(next)) {
        next = next.replace(/\/media=hls4A\//i, "/media=hls4/");
      }
    }
    return next === path ? null : next;
  }

  // Deterministic H.264 sibling when no same-`data=` sibling was harvested.
  // Download-URL only (JS; not native).
  function synthesizePlayableSiblingFromAv1URL(url) {
    var parsed = parsedMediaURL(url);
    if (!parsed || !isAv1HlsURL(url)) return null;
    var next = rewriteAv1PathToPlayableSibling(parsed.pathname);
    if (!next) return null;
    var out = new URL(parsed.href);
    out.pathname = next;
    if (isAv1HlsURL(out.href) || isForbiddenDownloadURL(out.href)) return null;
    return out.href;
  }

  function isEligiblePlayableSibling(sibling, candidateUrl, key) {
    if (!sibling || !sibling.url || sibling.url === candidateUrl) return false;
    if (
      isForbiddenDownloadURL(sibling.url) ||
      isAv1HlsURL(sibling.url) ||
      sibling.preview ||
      sibling.deferNative ||
      isHLSInitSegmentURL(sibling.url) ||
      isHLSTransportSegmentURL(sibling.url)
    ) {
      return false;
    }
    return hlsSameVideoKey(sibling.url) === key;
  }

  function preferPlayableSameVideoCandidate(candidate) {
    if (!candidate || !candidate.url || !isAv1HlsURL(candidate.url)) {
      return candidate;
    }
    var key = hlsSameVideoKey(candidate.url);
    var best = null;
    if (key) {
      postedCandidateSiblings().forEach(function (sibling) {
        if (!isEligiblePlayableSibling(sibling, candidate.url, key)) return;
        if (isBetterPlayableSibling(sibling, best)) best = sibling;
      });
    }
    if (best) return best;
    var synthesized = synthesizePlayableSiblingFromAv1URL(candidate.url);
    return synthesized
      ? Object.assign({}, candidate, { url: synthesized })
      : candidate;
  }

  function playableSameVideoURL(url) {
    if (!url || typeof url !== "string" || !isAv1HlsURL(url)) return url;
    // Same harvested-or-synthesized download URL as preferSiteDownloadCandidate.
    var preferred = preferPlayableSameVideoCandidate({ url: url });
    return (preferred && preferred.url) || url;
  }

  // Same loop for panel binding (Loadvid resolve-token, VK interim src, …).
  function preferSitePanelCandidate(element) {
    if (!element) return null;
    var siblings = postedCandidateSiblings();
    var selected = null;
    forEachUnit(function (unit) {
      if (typeof unit.preferredPanelCandidate !== "function") return false;
      selected = unit.preferredPanelCandidate(
        element,
        siblings,
        isBetterNativeCandidate
      );
      return !!selected;
    });
    return selected;
  }

  function preferSiteElementSources(sources, candidate, opts) {
    var current = sources || [];
    if (!candidate) return current;
    forEachUnit(function (unit) {
      if (typeof unit.preferElementSources !== "function") return false;
      current = unit.preferElementSources(current, candidate, opts) || current;
      return false;
    });
    return current;
  }

  function bestNativeCandidateFromMap(candidatesByKey, keys) {
    keys = keys || Object.keys(candidatesByKey || {});
    var best = null;
    for (var i = 0; i < keys.length; i++) {
      var candidate = candidatesByKey[keys[i]];
      if (candidate && isBetterNativeCandidate(candidate, best))
        best = candidate;
    }
    return best;
  }

  function isNetworkCandidateSource(source) {
    return !!NETWORK_SOURCES[source || ""];
  }

  function bestNetworkCandidateFromMap(candidatesByKey, keys) {
    keys = keys || Object.keys(candidatesByKey || {});
    var best = null;
    for (var i = 0; i < keys.length; i++) {
      var candidate = candidatesByKey[keys[i]];
      if (!candidate || !isNetworkCandidateSource(candidate.source)) continue;
      if (isBetterNativeCandidate(candidate, best)) best = candidate;
    }
    return best;
  }

  function bestBurstNetworkCandidateForActiveBlob(
    burst,
    activeElement,
    burstUpdatedKeys
  ) {
    var scopedKeys = Object.keys(elementMediaStreamKeys(activeElement));
    var scoped = bestNetworkCandidateFromMap(burst, scopedKeys);
    if (scoped) return scoped;
    // Network URLs merged into postedNativeCandidatesByUrl above; only consider
    // candidates that were added or upgraded in the current burst.
    var bestFromBurst = null;
    Object.keys(burst || {}).forEach(function (key) {
      if (burstUpdatedKeys && !burstUpdatedKeys[key]) return;
      var candidate = burst[key];
      if (!candidate || !isNetworkCandidateSource(candidate.source)) return;
      if (isBetterNativeCandidate(candidate, bestFromBurst)) {
        bestFromBurst = candidate;
      }
    });
    return bestFromBurst;
  }

  function candidateMatchesElementScopes(candidate, element) {
    if (!candidate || !element) return false;
    var scopedKeys = elementMediaStreamKeys(element);
    var key = mediaStreamKey(candidate.url);
    return !!(key && scopedKeys[key]);
  }

  function shouldPostVideoLoadedCandidate(candidate, activeElement) {
    if (!candidate) return false;
    var candidateKey = mediaStreamKey(candidate.url);
    var lastKey = lastPostedNativeCandidate
      ? mediaStreamKey(lastPostedNativeCandidate.url)
      : "";
    // Multi-video X: never let page-better / unscoped xhr replace another
    // family's download. Same stream-key upgrades still win.
    if (
      activeElement &&
      isBlobOrDataMediaElement(activeElement) &&
      units.twitter.isHostPage() &&
      collectEligiblePageMediaElements().length > 1
    ) {
      if (
        lastPostedNativeCandidate &&
        candidateKey &&
        candidateKey === lastKey
      ) {
        return isBetterNativeCandidate(candidate, lastPostedNativeCandidate);
      }
      return units.twitter.acceptsUrlForElement(
        activeElement,
        candidate.url,
        true
      );
    }
    if (
      activeElement &&
      needsElementScopedNativeCandidate(activeElement) &&
      !candidateMatchesElementScopes(candidate, activeElement) &&
      !(candidateKey && candidateKey === lastKey)
    ) {
      return false;
    }
    if (!lastPostedNativeCandidate) return true;
    if (candidateKey && candidateKey === lastKey) {
      return isBetterNativeCandidate(candidate, lastPostedNativeCandidate);
    }
    if (isBetterNativeCandidate(candidate, lastPostedNativeCandidate))
      return true;
    if (!activeElement) return false;
    if (candidateMatchesElementScopes(candidate, activeElement)) return true;
    if (
      isBlobOrDataMediaElement(activeElement) &&
      isNetworkCandidateSource(candidate.source)
    ) {
      return true;
    }
    if (
      isBlobOrDataMediaElement(activeElement) &&
      units.twitter.isHostPage() &&
      candidate.source === "response"
    ) {
      return units.twitter.acceptsUrlForElement(
        activeElement,
        candidate.url,
        false
      );
    }
    return false;
  }

  function isBlobOrDataMediaElement(element) {
    if (!element) return false;
    var src = element.currentSrc || element.src || "";
    return src.indexOf("blob:") === 0 || src.indexOf("data:") === 0;
  }

  function visibleElementArea(element) {
    try {
      var rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return 0;
      var viewH = window.innerHeight || document.documentElement.clientHeight;
      var viewW = window.innerWidth || document.documentElement.clientWidth;
      var left = Math.max(rect.left, 0);
      var top = Math.max(rect.top, 0);
      var right = Math.min(rect.right, viewW);
      var bottom = Math.min(rect.bottom, viewH);
      if (right <= left || bottom <= top) return 0;
      return (right - left) * (bottom - top);
    } catch (e) {
      return 0;
    }
  }

  function collectEligiblePageMediaElements() {
    return collectPageMediaElements().filter(isMediaElementEligible);
  }

  // Prefer the element the user touched, then the one playing, then the largest
  // visible player. Used to scope video_loaded on multi-embed forum threads.
  function primaryActiveMediaElement(eligibleElements) {
    if (
      lastInteractedMediaElement &&
      (document.contains(lastInteractedMediaElement) ||
        isTracked(lastInteractedMediaElement))
    ) {
      return lastInteractedMediaElement;
    }
    var elements = eligibleElements || collectEligiblePageMediaElements();
    if (!elements.length) return null;

    for (var i = 0; i < elements.length; i++) {
      var playing = elements[i];
      if (!playing.paused && !playing.ended && playing.readyState >= 2) {
        return playing;
      }
    }
    if (elements.length === 1) return elements[0];

    var bestVisible = null;
    var bestArea = 0;
    for (var j = 0; j < elements.length; j++) {
      var area = visibleElementArea(elements[j]);
      if (area > bestArea) {
        bestArea = area;
        bestVisible = elements[j];
      }
    }
    return bestVisible;
  }

  function videoLoadedCandidateFromBurst(burst, unkeyed, burstUpdatedKeys) {
    var candidateToPost = null;
    var eligibleElements = collectEligiblePageMediaElements();
    var activeElement = primaryActiveMediaElement(eligibleElements);
    if (activeElement) {
      var scopedKeys = Object.keys(elementMediaStreamKeys(activeElement));
      if (scopedKeys.length) {
        candidateToPost =
          bestNativeCandidateFromMap(burst, scopedKeys) ||
          bestNativeCandidateFromMap(postedNativeCandidatesByUrl, scopedKeys);
      }
    }
    if (!candidateToPost) {
      var burstKeys = Object.keys(burst || {});
      if (
        burstKeys.length > 0 &&
        units.twitter.isHostPage() &&
        activeElement
      ) {
        // Before page-best / unscoped xhr — those ignore twimg media family.
        candidateToPost = preferredTwitterPanelCandidate(activeElement, burst);
        if (
          !candidateToPost &&
          eligibleElements.length <= 1 &&
          !needsElementScopedNativeCandidate(activeElement)
        ) {
          if (
            !activeElement.paused &&
            !activeElement.ended &&
            isBlobOrDataMediaElement(activeElement)
          ) {
            candidateToPost = bestBurstNetworkCandidateForActiveBlob(
              burst,
              activeElement,
              burstUpdatedKeys
            );
          }
          if (!candidateToPost) {
            candidateToPost = bestNativeCandidateFromMap(burst);
          }
        }
      } else if (
        burstKeys.length > 0 &&
        !needsElementScopedNativeCandidate(activeElement)
      ) {
        // Multi/card pages already tried element scopes above; do not page-best.
        candidateToPost = bestNativeCandidateFromMap(burst);
      }
    }
    if (unkeyed && isBetterNativeCandidate(unkeyed, candidateToPost)) {
      candidateToPost = unkeyed;
    }
    return candidateToPost;
  }

  function queueBestNativeCandidate(candidate) {
    rememberProgressiveQuality(candidate);
    var mapKey = mediaStreamKey(candidate.url);
    if (mapKey) {
      var pending = pendingNativeCandidatesBurst[mapKey];
      if (!pending || isBetterNativeCandidate(candidate, pending)) {
        pendingNativeCandidatesBurst[mapKey] = candidate;
      }
    } else if (isBetterNativeCandidate(candidate, unkeyedBestNativeCandidate)) {
      unkeyedBestNativeCandidate = candidate;
    }
    if (nativeCandidateTimer !== null) return;
    nativeCandidateTimer = setTimeout(function () {
      nativeCandidateTimer = null;
      var burst = pendingNativeCandidatesBurst;
      var unkeyed = unkeyedBestNativeCandidate;
      pendingNativeCandidatesBurst = {};
      unkeyedBestNativeCandidate = null;
      var postedNewCandidate = false;
      var burstUpdatedKeys = {};
      Object.keys(burst).forEach(function (mapKey) {
        var burstCandidate = burst[mapKey];
        var posted = postedNativeCandidatesByUrl[mapKey];
        if (posted && !isBetterNativeCandidate(burstCandidate, posted)) {
          return;
        }
        postedNativeCandidatesByUrl[mapKey] = burstCandidate;
        burstUpdatedKeys[mapKey] = true;
        postedNewCandidate = true;
      });
      var needsPanelRefresh = postedNewCandidate;
      if (postedNewCandidate) {
        syncNativeItemsList();
      }
      var activeElement = primaryActiveMediaElement();
      var candidateToPost = videoLoadedCandidateFromBurst(
        burst,
        unkeyed,
        burstUpdatedKeys
      );
      // Prefer/synthesize after the scope gate (candidateToNativeEvent /
      // panel/Savior): invent changes mediaStreamKey vs playing AV1 currentSrc.
      if (
        candidateToPost &&
        shouldPostVideoLoadedCandidate(candidateToPost, activeElement) &&
        postNativeMessage(candidateToPost, "candidate")
      ) {
        lastPostedNativeCandidate = candidateToPost;
        lastPostedNativeCandidateElement = activeElement;
        needsPanelRefresh = true;
      }
      if (needsPanelRefresh) refreshPanelDownloadableSources();
    }, 100);
  }

  // Shared by page scrape and element-scoped card owners.
  var PAGE_MEDIA_DATA_ATTRS = [
    "data-src",
    "data-video",
    "data-video-url",
    "data-video-src",
    "data-file",
    "data-hls",
    "data-mpd",
    "data-url",
    "data-stream",
    "data-media",
    "data-source",
    "data-mp3",
    "data-mp4",
  ];

  // Innermost ancestor with a media-looking PAGE_MEDIA_DATA_ATTRS value.
  // When keys is set, also remember that owner's media attr URLs.
  function closestPageMediaDataOwner(element, keys) {
    try {
      for (
        var node = element;
        node && node.getAttribute;
        node = node.parentElement
      ) {
        var found = false;
        for (var i = 0; i < PAGE_MEDIA_DATA_ATTRS.length; i++) {
          var val = node.getAttribute(PAGE_MEDIA_DATA_ATTRS[i]);
          if (!val || !looksLikeMedia(val)) continue;
          if (!keys) return node;
          rememberLiveMediaURL(keys, val);
          found = true;
        }
        if (found) return node;
      }
    } catch (eAttr) {}
    return null;
  }

  // True when page-best / unscoped network can belong to another player or card.
  function needsElementScopedNativeCandidate(element) {
    return (
      !!closestPageMediaDataOwner(element) ||
      collectEligiblePageMediaElements().length > 1
    );
  }

  function elementMediaStreamKeys(element) {
    var keys = {};
    if (!element) return keys;
    rememberLiveMediaURL(keys, element.currentSrc || element.src || "");
    try {
      element.querySelectorAll("source[src]").forEach(function (sourceEl) {
        rememberLiveMediaURL(keys, sourceEl.src);
      });
    } catch (e) {}
    closestPageMediaDataOwner(element, keys);
    try {
      var container =
        element.closest && element.closest(units.forum.containerCore);
      if (!container) return keys;
      container.querySelectorAll("a[href]").forEach(function (a) {
        if (looksLikeMedia(a.href)) rememberLiveMediaURL(keys, a.href);
      });
      FORUM_MEDIA_DATA_ATTRS.forEach(function (attr) {
        container.querySelectorAll("[" + attr + "]").forEach(function (node) {
          rememberLiveMediaURL(
            keys,
            node.getAttribute && node.getAttribute(attr)
          );
        });
      });
    } catch (e) {}
    return keys;
  }

  function isWebviewHlsCandidate(candidate) {
    return !!candidate && candidate.source === "webview-hls";
  }

  function bestPostedWebviewHlsCandidate() {
    var best = null;
    function consider(map) {
      if (!map) return;
      Object.keys(map).forEach(function (key) {
        var candidate = map[key];
        if (!isWebviewHlsCandidate(candidate)) return;
        if (isBetterNativeCandidate(candidate, best)) best = candidate;
      });
    }
    consider(postedNativeCandidatesByUrl);
    consider(pendingNativeCandidatesBurst);
    return best;
  }

  function bestPostedStreamcPlaylistCandidate() {
    var best = null;
    function consider(map) {
      if (!map) return;
      Object.keys(map).forEach(function (key) {
        var candidate = map[key];
        if (!candidate || !units.streamc.isPlaylistURL(candidate.url)) return;
        if (candidate.deferNative) return;
        if (isBetterNativeCandidate(candidate, best)) best = candidate;
      });
    }
    consider(postedNativeCandidatesByUrl);
    consider(pendingNativeCandidatesBurst);
    return best;
  }

  function isKnownShortMediaDuration(duration) {
    return (
      typeof duration === "number" &&
      isFinite(duration) &&
      duration < SHORT_MEDIA_DURATION_SECONDS
    );
  }

  function shouldAttachWebviewHlsToElement(element) {
    if (!element) return true;
    // 0 and sub-10s blob nodes are prerolls / placeholders; do not bind VOD.
    if (isKnownShortMediaDuration(element.duration)) return false;
    // streamc / streamfree blob MSE has no Abyss preferred-player gate; still
    // bind the harvested opaque playlist so the panel download is not suppressed.
    if (
      hostMatches(SITE_HOSTS.streamcPlayers) ||
      hostMatches(SITE_HOSTS.streamfreePlayers)
    ) {
      return true;
    }
    return units.abyss.isPreferredBlobPanelElement(element);
  }

  // Single-player pages only: attach the best network candidate to a blob/MSE
  // element when savior already detected the URL but stream keys do not match.
  // SoundCloud's off-DOM <audio> often has an empty src while Hls.js feeds MSE.
  // Twitter/X: multi-<video> pages must bind by twimg media family, not page-best.
  function preferredTwitterPanelCandidate(element, burstMap) {
    if (!element || !units.twitter.isHostPage()) return null;
    var siblings = [];
    function pushFrom(map) {
      if (!map) return;
      Object.keys(map).forEach(function (key) {
        if (map[key]) siblings.push(map[key]);
      });
    }
    pushFrom(burstMap);
    pushFrom(postedNativeCandidatesByUrl);
    pushFrom(pendingNativeCandidatesBurst);
    return units.twitter.preferredPanelCandidateForElement(
      element,
      siblings,
      isBetterNativeCandidate
    );
  }

  function bestPageScopedNetworkCandidate(element) {
    if (!element) return null;
    var emptySrc = !(element.currentSrc || element.src);
    var allowEmptySoundCloudAudio =
      emptySrc && element.tagName === "AUDIO" && units.soundcloud.isHostPage();
    if (!isBlobOrDataMediaElement(element) && !allowEmptySoundCloudAudio) {
      return null;
    }
    // SoundCloud track pages often create extra <audio> (ads/previews) and our
    // off-DOM tracker adds those too — do not require a single eligible element
    // when binding the resolved stream to the empty playing player.
    var multi = collectEligiblePageMediaElements().length > 1;
    if (!allowEmptySoundCloudAudio && multi && !units.twitter.isHostPage()) {
      return null;
    }

    if (units.twitter.isHostPage()) {
      return (
        preferredTwitterPanelCandidate(element) ||
        (multi
          ? null
          : bestNativeCandidateFromMap(postedNativeCandidatesByUrl) ||
            bestNativeCandidateFromMap(pendingNativeCandidatesBurst))
      );
    }

    var pageCandidate =
      bestNetworkCandidateFromMap(postedNativeCandidatesByUrl) ||
      bestNetworkCandidateFromMap(pendingNativeCandidatesBurst);
    if (!pageCandidate) return null;

    if (
      allowEmptySoundCloudAudio ||
      candidateMatchesElementScopes(pageCandidate, element)
    ) {
      return pageCandidate;
    }
    // multi already returned above; only block unscoped page-best for card attrs.
    if (!element.paused && !element.ended && !closestPageMediaDataOwner(element)) {
      return pageCandidate;
    }
    return null;
  }

  // Player-chosen manifest (HLS.js loadSource). Not ranked against other
  // videos — a feed reuses one <video>, and a "better" sibling may belong to
  // a different card.
  function rememberPanelCandidateForElement(element, candidate) {
    if (!panelCandidateByElement || !element || !candidate || !candidate.url) {
      return false;
    }
    var previous = panelCandidateByElement.get(element);
    panelCandidateByElement.set(element, candidate);
    return !previous || previous.url !== candidate.url;
  }

  function publishPanelCandidate(element, candidate) {
    if (!rememberPanelCandidateForElement(element, candidate)) return;
    try {
      refreshPanelDownloadableSources();
    } catch (e) {}
    // loadSource may re-post a URL that network hooks already queued (no
    // burst sync). Re-sync so Savior gets the DOM-bound master with the
    // playing element's id — not only the media-panel refresh above.
    // Keep HLS panel bindings across an SPA URL change so this publish is
    // not wiped by the navigation reset inside sync.
    try {
      syncNativeItemsList(null, { keepHlsPanelBindings: true });
    } catch (eSync) {}
  }

  function classifiedHlsLoadSource(url) {
    if (!url || typeof url !== "string") return null;
    var candidate = classifyCandidate(url, "hlsjs");
    if (!candidate || candidate.deferNative || candidate.preview) return null;
    if (isForbiddenDownloadURL(candidate.url)) return null;
    if (
      isHLSTransportSegmentURL(candidate.url) ||
      isHLSInitSegmentURL(candidate.url)
    ) {
      return null;
    }
    return candidate;
  }

  function unbindPanelCandidate(element, url) {
    if (!panelCandidateByElement || !element) return;
    var bound = panelCandidateByElement.get(element);
    if (!bound || bound.url !== url) return;
    panelCandidateByElement.delete(element);
    try {
      refreshPanelDownloadableSources();
    } catch (e) {}
  }

  function clearHlsPanelCandidate(hls) {
    if (!hls || !hlsLoadSourceByInstance) return;
    var previous = hlsLoadSourceByInstance.get(hls);
    hlsLoadSourceByInstance.delete(hls);
    if (!previous || !previous.candidate) return;
    // Use the element we published to. hls.media is null after detachMedia,
    // which is how a reused player drops the card that scrolled off.
    unbindPanelCandidate(previous.element, previous.candidate.url);
  }

  function noteHlsLoadSource(hls, url) {
    if (!hls || !hlsLoadSourceByInstance) return;
    var candidate = classifiedHlsLoadSource(url);
    // A reused player calls loadSource for the next card. Drop the previous
    // manifest when this URL is not a download, so the panel cannot keep the
    // card that just scrolled off.
    if (!candidate) {
      clearHlsPanelCandidate(hls);
      return;
    }
    var previous = hlsLoadSourceByInstance.get(hls);
    var element = hls.media || null;
    if (
      previous &&
      previous.element &&
      previous.candidate &&
      (!element || previous.element !== element)
    ) {
      unbindPanelCandidate(previous.element, previous.candidate.url);
    }
    hlsLoadSourceByInstance.set(hls, {
      candidate: candidate,
      element: element,
    });
    // attachMedia may already have run. Publish now; a later attach of the
    // same URL does not refresh again.
    if (element) publishPanelCandidate(element, candidate);
  }

  function noteHlsAttachMedia(hls, media) {
    if (!hls || !media || !hlsLoadSourceByInstance) return;
    if (!hlsLoadSourceByInstance.get(hls) && hls.url) {
      noteHlsLoadSource(hls, hls.url);
    }
    var entry = hlsLoadSourceByInstance.get(hls);
    if (!entry || !entry.candidate) return;
    if (entry.element && entry.element !== media) {
      unbindPanelCandidate(entry.element, entry.candidate.url);
    }
    entry.element = media;
    hlsLoadSourceByInstance.set(hls, entry);
    publishPanelCandidate(media, entry.candidate);
  }

  function panelCandidateForElement(element) {
    if (!panelCandidateByElement || !element) return null;
    var candidate = panelCandidateByElement.get(element);
    return candidate && candidate.url ? candidate : null;
  }

  // Media panel binds downloads to a specific <video>/<audio>. Do not use the
  // global best across postedNativeCandidatesByUrl — that list can hold every
  // attachment on a forum thread or stale SSR URLs for other embeds.
  function bestDownloadableCandidate(element) {
    var selected = null;
    var streamKeys = elementMediaStreamKeys(element);
    var keyList = Object.keys(streamKeys);
    if (keyList.length) {
      selected =
        bestNativeCandidateFromMap(postedNativeCandidatesByUrl, keyList) ||
        bestNativeCandidateFromMap(pendingNativeCandidatesBurst, keyList);
    }

    if (!selected && units.twitter.isHostPage()) {
      selected = preferredTwitterPanelCandidate(element);
    }

    if (!selected && isBlobOrDataMediaElement(element)) {
      // Harvest is not a live DOM URL, so it never appears in streamKeys.
      // Attach it even when video_loaded ran before the <video> existed.
      // Limit to the preferred blob player so a preroll node is not listed.
      var harvested = bestPostedWebviewHlsCandidate();
      if (harvested && shouldAttachWebviewHlsToElement(element)) {
        selected = harvested;
      } else if (
        hostMatches(SITE_HOSTS.streamcPlayers) &&
        shouldAttachWebviewHlsToElement(element)
      ) {
        // Opaque playlist posts arrive as jwplayer/fetch/response — not
        // webview-hls. VAST ads add a second <video>, so page-scoped binding
        // is blocked; pin the durable streamc playlist onto the content blob.
        selected = bestPostedStreamcPlaylistCandidate();
      }
      // HLS.js keeps currentSrc on blob:. Page-best is unsafe once another
      // eligible <video> exists (feed previews, a second card). The instance's
      // own loadSource URL is the one this element will play.
      if (!selected) {
        selected = panelCandidateForElement(element);
      }
      // Site panel bind (DramaWave poster→h264, …) before lastPosted — the
      // same blob <video> can keep a stale video_loaded leaf across episodes.
      if (!selected) {
        selected = preferSitePanelCandidate(element);
      }
      if (
        !selected &&
        lastPostedNativeCandidate &&
        lastPostedNativeCandidateElement === element &&
        !isWebviewHlsCandidate(lastPostedNativeCandidate)
      ) {
        selected = lastPostedNativeCandidate;
      } else if (!selected) {
        selected = units.abyss.selectedCandidate(element) || null;
      }
    }

    // Loadvid resolve-token / VK interim src → harvested playlist sibling.
    if (!selected) {
      selected = preferSitePanelCandidate(element);
    }

    if (!selected && lastPostedNativeCandidate) {
      var activeKey = mediaStreamKey(lastPostedNativeCandidate.url);
      if (activeKey && streamKeys[activeKey]) {
        selected = lastPostedNativeCandidate;
      }
    }

    if (!selected) {
      selected = panelCandidateForElement(element);
    }

    if (!selected) {
      selected = bestPageScopedNetworkCandidate(element);
    }
    return preferSiteDownloadCandidate(selected);
  }

  function elementNeedsSourceRefresh(element) {
    var src = element.currentSrc || element.src || "";
    if (src.indexOf("blob:") === 0 || src.indexOf("data:") === 0) {
      return true;
    }
    if (
      !src &&
      element.tagName === "AUDIO" &&
      units.soundcloud.isHostPage() &&
      (lastPostedNativeCandidate ||
        Object.keys(postedNativeCandidatesByUrl).length > 0)
    ) {
      return true;
    }
    var streamKeys = elementMediaStreamKeys(element);
    var keyList = Object.keys(streamKeys);
    for (var i = 0; i < keyList.length; i++) {
      var key = keyList[i];
      if (
        postedNativeCandidatesByUrl[key] ||
        pendingNativeCandidatesBurst[key]
      ) {
        return true;
      }
    }
    if (lastPostedNativeCandidate) {
      var activeKey = mediaStreamKey(lastPostedNativeCandidate.url);
      if (activeKey && streamKeys[activeKey]) return true;
      if (
        isBlobOrDataMediaElement(element) &&
        lastPostedNativeCandidateElement === element
      ) {
        return true;
      }
    }
    if (preferSitePanelCandidate(element)) return true;
    if (panelCandidateForElement(element)) return true;
    if (bestPageScopedNetworkCandidate(element)) return true;
    return false;
  }

  function refreshPanelDownloadableSources() {
    try {
      // Do not invent a panel item before the user touches/plays a media
      // element — early network harvest can otherwise bind currentMediaItem to
      // the wrong node and native show() then no-ops on elementId mismatch.
      if (!lastInteractedMediaElement) return;
      var activeElement = primaryActiveMediaElement();
      if (!activeElement || !elementNeedsSourceRefresh(activeElement)) return;
      var item = mediaElementToItem(activeElement);
      if (!item || item.isAdvertisement) return;
      // Refresh sources for the active panel item only; do not let the last
      // element in the DOM replace ccbrMediaMenu.currentMediaItem.
      window.top.postMessage(
        {
          mediaItem: item,
          type: "mediaItem",
          mediaItemRefresh: true,
        },
        "*"
      );
    } catch (e) {}
  }

  function isLikelyAdURL(url) {
    if (!url || typeof url !== "string") return false;
    if (AD_FRAGMENT_RE.test(url)) return true;
    try {
      var parsed = new URL(url, location.href);
      if (AD_HOST_RE.test(parsed.hostname + ".")) return true;
      if (TRACKING_PATH_RE.test(parsed.pathname)) return true;
      if (/\/(?:ads?|adserver|advert|banners?)(?:\/|$)/i.test(parsed.pathname))
        return true;
    } catch (e) {}
    // Do not treat *.vkuser.net as ads here. Modern VK embeds serve the
    // feature HLS / progressive streams from that host; units.vk demotes
    // non-playlist vkuser URLs via decorateCandidate instead.
    return false;
  }

  function urlPathAndSearch(url) {
    if (!url || typeof url !== "string") return "";
    try {
      var parsed = new URL(url, location.href);
      return parsed.pathname + parsed.search + parsed.hash;
    } catch (e) {
      return url;
    }
  }

  // VLXX-style manifests use an opaque `.vl` resource under `/manifest-s1/`
  // rather than a standard `.m3u8` suffix. Keep this shape generic so a page
  // mirror or CDN hostname change does not turn a playable manifest into a
  // false negative.
  function isExtensionlessManifestURL(url) {
    if (!url || typeof url !== "string") return false;
    var pathAndSearch = urlPathAndSearch(url);
    return /\/manifest-s1\/[^\/?#]+(?:[?#]|$)/i.test(pathAndSearch);
  }

  // True when this URL's own path (not a nested query value) looks like media.
  function pathLooksLikeMedia(url) {
    if (!url || typeof url !== "string") return false;
    if (isExtensionlessManifestURL(url)) return true;
    try {
      var parsed = new URL(url, location.href);
      var pathname = parsed.pathname;
      var pathAndSearch = pathname + parsed.search + parsed.hash;
      // Short-lived signed playlists often append /stream-plain after .m3u8.
      if (/\.m3u8\/stream-plain(?:\/|$)/i.test(pathname)) return true;
      return (
        MEDIA_PATH_EXT_RE.test(pathname) ||
        MEDIA_STREAM_API_RE.test(pathAndSearch) ||
        MEDIA_QUERY_RE.test(pathAndSearch)
      );
    } catch (e) {
      return false;
    }
  }

  // Promote `?url=https://cdn/…/index.m3u8` (and similar) over tracker wrappers.
  // Never steal a nested param from a URL that is already media on its own path.
  function nestedStreamURLFromWrapper(url) {
    if (!url || typeof url !== "string") return null;
    if (pathLooksLikeMedia(url)) return null;
    try {
      var parsed = new URL(url, location.href);
      var params = parsed.searchParams;
      if (!params || typeof params.forEach !== "function") return null;
      var nestedStream = null;
      params.forEach(function (raw, key) {
        if (nestedStream) return;
        if (!NESTED_STREAM_QUERY_KEYS[String(key || "").toLowerCase()]) return;
        if (!raw || typeof raw !== "string") return;
        var trimmed = raw.trim();
        if (!/^https?:\/\//i.test(trimmed)) return;
        var nested;
        try {
          nested = new URL(trimmed).href;
        } catch (e) {
          return;
        }
        if (!nested || nested === parsed.href) return;
        // Nested must look like media on its own path — do not unwrap recursively
        // through another wrapper here (classifyCandidate depth-limits that).
        if (pathLooksLikeMedia(nested)) nestedStream = nested;
      });
      return nestedStream;
    } catch (e) {}
    return null;
  }

  // Thin core hook — unit ownership (Drive ephemerals, KVS get_file / ahcdn).
  function stripPlayerStreamingParams(url) {
    var next = units.googleDrive.stripPlayerStreamingParams(url) || url;
    if (next === url) {
      next = units.kvs.stripPlaylistFormatParam(url) || url;
    }
    next = units.kvs.rewriteSiteHostedMediaHlsHost(next) || next;
    // Cloudflare Stream CMAF seg_N.mp4 → VOD manifest (same call sites as
    // Drive/KVS: classifyCandidate, mediaElementToItem, mediaStreamKey).
    return units.cloudflareStream.manifestURLFromMediaSegment(next) || next;
  }

  function looksLikeMedia(url) {
    if (isSkippableURL(url) || isLikelyAdURL(url) || isPlayerAssetURL(url))
      return false;
    // Match media shapes in the URL path (and stream/mime query signals), never
    // in the hostname. Domains such as reset.mov are navigation endpoints, not
    // media files. Nested `?url=…m3u8` values are handled by unwrap, not here.
    if (pathLooksLikeMedia(url)) {
      return true;
    }
    // Shared CDN shapes (no native host allowlist): Abyss progressive, HH3D
    // signed HLS, and opaque playlists (streamc aesgcm-v2, cliphot XOR).
    if (
      units.abyss.isStreamURL(url) ||
      units.hh3d.isStreamURL(url) ||
      isOpaquePlaylistURL(url)
    )
      return true;
    for (var i = 0; i < mediaMatchers.length; i++) {
      try {
        if (mediaMatchers[i](url)) return true;
      } catch (e) {}
    }
    return false;
  }

  // Player JS/CSS / player-lib paths are never progressive media. Known media
  // extensions win over `/player/` path heuristics (CDN playlists often live
  // under `/player/…/master.m3u8`), except PLAYER_CHROME_MEDIA_RE probes and
  // unit-owned isPlayerChromeURL (e.g. fikfap `/assets/m.mp4`).
  function isPlayerAssetURL(url) {
    if (!url || typeof url !== "string") return false;
    var pathAndSearch = urlPathAndSearch(url);
    if (
      /(?:^|\/\/|\.)plyr\.io\//i.test(url) ||
      PLAYER_CHROME_MEDIA_RE.test(pathAndSearch)
    ) {
      return true;
    }
    if (
      forEachUnit(function (unit) {
        return (
          typeof unit.isPlayerChromeURL === "function" &&
          unit.isPlayerChromeURL(url)
        );
      })
    ) {
      return true;
    }
    // Units may own opaque playlists with player-asset suffixes (ssplay
    // `/ST/{id}.html`). Do not call isOpaquePlaylistURL — streamc.isPlaylistURL
    // nests back into isPlayerAssetURL.
    if (/\.(?:js|css|json|html?|map)(?:\?|#|$)/i.test(pathAndSearch)) {
      if (
        forEachUnit(function (unit) {
          return (
            typeof unit.isAssetSuffixPlaylistURL === "function" &&
            unit.isAssetSuffixPlaylistURL(url)
          );
        })
      ) {
        return false;
      }
      return true;
    }
    if (pathLooksLikeMedia(url)) return false;
    return /\/player(?:-v2)?\/|\/danmu\/|jwplayer|jwpsrv|fuckadblock|googletagmanager/i.test(
      url
    );
  }

  // Directories (origin + dirname) where an HLS playlist or fMP4 init segment
  // was observed; numbered `N.mp4` siblings there are segments.
  var hlsPlaylistDirectories = Object.create(null);

  function hlsDirectoryKey(url) {
    var parsed = parsedMediaURL(url);
    return parsed ? parsed.origin + parsed.pathname.replace(/[^/]*$/, "") : "";
  }

  function noteHLSPlaylistDirectory(url) {
    var parsed = parsedMediaURL(url);
    if (
      parsed &&
      /(?:\.m3u8|(?:^|\/)init(?:[-_][^/]*)?\.mp4)$/i.test(parsed.pathname)
    ) {
      hlsPlaylistDirectories[hlsDirectoryKey(url)] = true;
    }
  }

  // MPEG-TS / CMAF segments are individual chunks of an HLS stream, not
  // complete downloadable files. Defer them so the playlist URL wins.
  // Optional mimeType catches PNG/JPG-disguised TS when the CDN answers
  // with video/mp2t (e.g. streamaaa0000.png after streamc aesgcm-v2 unwrap).
  function isHLSTransportSegmentURL(url, mimeType) {
    var pathAndSearch = urlPathAndSearch(url);
    // Include CMAF .m4s fragments (SoundCloud AAC HLS) alongside MPEG-TS.
    if (/\.(?:ts|m4s)(?:[?#]|$)/i.test(pathAndSearch)) return true;
    // Bare numbered fMP4 segments (`0.mp4`, `3.mp4`) beside a seen
    // `index.m3u8` / `init.mp4` in the same directory. These have no moov, so
    // downloading one yields an unplayable fragment. Standalone `N.mp4`
    // without such a sibling stays progressive.
    if (
      /(?:^|\/)\d+\.mp4(?:[?#]|$)/i.test(pathAndSearch) &&
      hlsPlaylistDirectories[hlsDirectoryKey(url)]
    ) {
      return true;
    }
    // Cloudflare `seg_N.mp4` / Vimeo bare `segment.mp4` remux crumbs — not
    // chunk/frag progressive names. Require [-_] before an index so
    // chunk1.mp4 stays progressive. True segments "succeed" then fail
    // (-12848).
    if (
      /(?:^|\/)(?:segment|seg(?:ment)?[-_]\d+)\.mp4(?:[?#]|$)/i.test(
        pathAndSearch
      )
    ) {
      return true;
    }
    if (!IMAGE_EXT_RE.test(pathAndSearch)) return false;
    if (
      mimeType &&
      /(?:^|;)(?:video\/)?mp2t\b|mpegts/i.test(String(mimeType))
    ) {
      return true;
    }
    // Numbered image basenames used as HLS segment URIs on nested CDNs.
    return /(?:^|\/)[^/?#]*?(?:stream|seg(?:ment)?|chunk|frag(?:ment)?)[a-z]*[-_]?\d{2,}\.(?:png|jpe?g|gif|webp)(?:[?#]|$)/i.test(
      pathAndSearch
    );
  }

  // fMP4 init objects are implementation details of an HLS presentation, not
  // standalone downloads. Some players expose these requests to resource
  // timing after the playlist has already failed, so defer them until a real
  // playlist candidate can win the ranking race.
  function isHLSInitSegmentURL(url) {
    var pathAndSearch = urlPathAndSearch(url);
    // Basename starts with init…mp4 (`/init.mp4`, `/init-stream.mp4`).
    if (/(?:^|\/)init(?:[-_][^/?#]*)?\.mp4(?:[?#]|$)/i.test(pathAndSearch)) {
      return true;
    }
    // DramaWave path-scoped init objects (see units.dramaWaveAdaptive).
    if (
      units.dramaWaveAdaptive &&
      typeof units.dramaWaveAdaptive.isInitSegmentURL === "function" &&
      units.dramaWaveAdaptive.isInitSegmentURL(url)
    ) {
      return true;
    }
    return units.twitter.isCMAFFragmentURL(url);
  }

  // Twitter/X CMAF fragments are not complete files:
  //   `/{vid|aud}/{codec}/{track}/{seq}/…` — MSE byte requests (seq 0 is ~1KB)
  //   `/{vid|aud}/{startMs}/{endMs}/{WxH}/…` — HLS #EXT-X-MAP / .m4s segments
  // Direct progressive variants are `/vid/{codec}/{WxH}/{hash}.mp4`
  // (resolution folder, no numeric track/seq or timestamp range).

  function qualityLabelForURL(url) {
    if (!url || typeof url !== "string") return null;
    var siteLabel = units.twitter.progressiveQualityLabel(url);
    if (siteLabel) return siteLabel;
    var lower = url.toLowerCase();
    for (var i = 0; i < QUALITY_LABELS.length; i++) {
      if (lower.indexOf(QUALITY_LABELS[i][0]) !== -1) {
        return QUALITY_LABELS[i][1];
      }
    }
    return null;
  }

  function stripQualityTokenFromPath(path) {
    if (!path) return "";
    var lower = path.toLowerCase();
    // QUALITY_NAMES lists longer tokens first so "hd.mp4" cannot match inside
    // "full_hd.mp4".
    for (var i = 0; i < QUALITY_NAMES.length; i++) {
      var token = QUALITY_NAMES[i];
      var idx = lower.indexOf(token);
      if (idx === -1) continue;
      return (
        path.slice(0, idx) + "QUALITY.mp4" + path.slice(idx + token.length)
      );
    }
    return path;
  }

  function progressiveQualityFamilyKey(url) {
    if (!url || typeof url !== "string") return "";
    try {
      var parsed = new URL(url, location.href);
      var path = parsed.pathname || "";
      var sitePath = units.twitter.normalizeProgressiveFamilyPath(url, path);
      path = sitePath != null ? sitePath : stripQualityTokenFromPath(path);
      return parsed.host + path;
    } catch (e) {
      return "";
    }
  }

  function rememberProgressiveQuality(candidate) {
    if (!candidate || !candidate.url || !candidate.progressive) return;
    var label = qualityLabelForURL(candidate.url);
    var family = progressiveQualityFamilyKey(candidate.url);
    if (!label || !family) return;
    var bucket = observedProgressiveQualities[family] || {};
    var existing = bucket[label];
    if (existing && existing.qualityRank <= (candidate.qualityRank || 100)) {
      return;
    }
    bucket[label] = candidate;
    observedProgressiveQualities[family] = bucket;
  }

  function progressiveQualitySources(primaryURL) {
    var family = progressiveQualityFamilyKey(primaryURL);
    var bucket = family ? observedProgressiveQualities[family] : null;
    if (!bucket) return [];
    var sources = [];
    Object.keys(bucket).forEach(function (label) {
      var candidate = bucket[label];
      if (!candidate || !candidate.url) return;
      sources.push({
        url: candidate.url,
        title: label,
        type: units.soundcloud.isAudioCandidate(candidate) ? "audio" : "video",
        mimeType: mimeTypeForCandidate(candidate),
      });
    });
    sources.sort(function (a, b) {
      return (parseInt(b.title, 10) || 0) - (parseInt(a.title, 10) || 0);
    });
    return sources;
  }

  // Prefer the concrete signed media playlist exposed by av01's CDN over its
  // master when both are visible in the page's network activity. Keep this
  // site-scoped: an unrelated index.m3u8 must not outrank a valid MP4.
  function isHLSMediaPlaylistURL(url) {
    try {
      var parsed = new URL(url, location.href);
      return (
        parsed.hostname.toLowerCase() === "customers.iw01.xyz" &&
        /(?:^|\/)index[^/?#]*\.m3u8(?:[?#]|$)/i.test(
          parsed.pathname + parsed.search + parsed.hash
        )
      );
    } catch (e) {
      return false;
    }
  }

  function absoluteURL(url) {
    if (!url || typeof url !== "string") return null;
    try {
      return new URL(url, location.href).href;
    } catch (e) {
      return url;
    }
  }

  // Edit query in place — do not re-serialize via URLSearchParams (literal
  // commas in signed `sparams` / `lsparams` must stay). Returns the original
  // URL when unchanged. `shouldDrop(decodedKey, decodedVal)` → drop that part.
  function absoluteURLByDroppingQueryParts(url, shouldDrop) {
    if (!url || typeof url !== "string" || typeof shouldDrop !== "function") {
      return url;
    }
    var qIndex = url.indexOf("?");
    if (qIndex < 0) return url;
    var hashIndex = url.indexOf("#", qIndex);
    var before = url.slice(0, qIndex);
    var query =
      hashIndex >= 0
        ? url.slice(qIndex + 1, hashIndex)
        : url.slice(qIndex + 1);
    var hash = hashIndex >= 0 ? url.slice(hashIndex) : "";
    if (!query) return url;
    var parts = query.split("&");
    var kept = [];
    var changed = false;
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i];
      if (!part) continue;
      var eq = part.indexOf("=");
      var rawKey = eq >= 0 ? part.slice(0, eq) : part;
      var rawVal = eq >= 0 ? part.slice(eq + 1) : "";
      var key = rawKey;
      var val = rawVal;
      try {
        key = decodeURIComponent(rawKey.replace(/\+/g, " "));
      } catch (e) {}
      try {
        val = decodeURIComponent(rawVal.replace(/\+/g, " "));
      } catch (e2) {}
      if (shouldDrop(key, val)) {
        changed = true;
        continue;
      }
      kept.push(part);
    }
    if (!changed) return url;
    return before + (kept.length ? "?" + kept.join("&") : "") + hash;
  }

  function normalizeURL(url) {
    var resolved = absoluteURL(url);
    if (isSkippableURL(resolved) || isLikelyAdURL(resolved)) return null;
    return resolved;
  }

  function collectMediaElementSources(add, elementSource) {
    document.querySelectorAll("video, audio").forEach(function (el) {
      var tag = el.tagName.toLowerCase();
      add(el.currentSrc || el.src, elementSource || tag + "-element");
      el.querySelectorAll("source[src]").forEach(function (s) {
        // Keep legacy source name so native priority tables stay stable.
        add(s.src, "source-element");
      });
    });
  }

  function collectMediaElements(add) {
    collectMediaElementSources(add, null);
  }

  function pageHasMediaElement() {
    try {
      units.soundcloud.pruneTracked();
      // SoundCloud / VK watch: off-DOM or open-shadow media in trackedMediaElements.
      return (
        !!document.querySelector("video, audio") ||
        trackedMediaElements.length > 0 ||
        units.audioStory.pageHasMedia()
      );
    } catch (e) {
      return false;
    }
  }

  function collectMeta(add) {
    var selectors = [
      'meta[property="og:video"]',
      'meta[property="og:video:secure_url"]',
      'meta[property="og:video:url"]',
      'meta[property="og:audio"]',
      'meta[property="og:audio:secure_url"]',
      'meta[name="twitter:player:stream"]',
      'meta[itemprop="contentUrl"]',
      'link[itemprop="contentUrl"]',
      'link[as="video"]',
      'link[as="audio"]',
    ].join(", ");
    document.querySelectorAll(selectors).forEach(function (el) {
      add(el.getAttribute("content") || el.getAttribute("href"), "meta");
    });
  }

  function collectJSONLD(add) {
    document
      .querySelectorAll('script[type="application/ld+json"]')
      .forEach(function (s) {
        var text = s.textContent || "";
        var cached = jsonLDScriptCache && jsonLDScriptCache.get(s);
        if (cached && cached.text === text) {
          cached.urls.forEach(function (url) {
            add(url, "json-ld");
          });
          return;
        }
        var urls = [];
        function addJSONLDURL(url) {
          urls.push(url);
          add(url, "json-ld");
        }
        try {
          var data = JSON.parse(text);
          var items = Array.isArray(data) ? data : [data];
          items.forEach(function walk(obj) {
            if (!obj || typeof obj !== "object") return;
            if (typeof obj.contentUrl === "string")
              addJSONLDURL(obj.contentUrl);
            if (typeof obj.embedUrl === "string") addJSONLDURL(obj.embedUrl);
            if (obj.encoding) {
              (Array.isArray(obj.encoding)
                ? obj.encoding
                : [obj.encoding]
              ).forEach(walk);
            }
            if (obj["@graph"]) {
              (Array.isArray(obj["@graph"])
                ? obj["@graph"]
                : [obj["@graph"]]
              ).forEach(walk);
            }
          });
        } catch (e) {}
        if (jsonLDScriptCache)
          jsonLDScriptCache.set(s, { text: text, urls: urls });
      });
  }

  function collectNextData(add) {
    var el = document.getElementById("__NEXT_DATA__");
    if (!el) return;
    var text = el.textContent || "";
    var cached = nextDataScriptCache && nextDataScriptCache.get(el);
    if (cached && cached.text === text) {
      cached.urls.forEach(function (url) {
        add(url, "next-data");
      });
      return;
    }
    var urls = [];
    function addNextDataURL(url) {
      urls.push(url);
      add(url, "next-data");
    }
    try {
      var data = JSON.parse(text);
      function walk(obj, depth) {
        if (!obj || typeof obj !== "object" || depth > 24) return;
        if (Array.isArray(obj)) {
          obj.forEach(function (item) {
            walk(item, depth + 1);
          });
          return;
        }
        Object.keys(obj).forEach(function (key) {
          var val = obj[key];
          if (
            typeof val === "string" &&
            Object.prototype.hasOwnProperty.call(NEXT_DATA_MEDIA_KEYS, key) &&
            looksLikeMedia(val)
          ) {
            addNextDataURL(val);
          } else if (key === "encoding") {
            (Array.isArray(val) ? val : [val]).forEach(function (item) {
              walk(item, depth + 1);
            });
          } else if (key === "@graph") {
            (Array.isArray(val) ? val : [val]).forEach(function (item) {
              walk(item, depth + 1);
            });
          } else if (val && typeof val === "object") {
            walk(val, depth + 1);
          }
        });
      }
      walk(data, 0);
    } catch (e) {}
    if (nextDataScriptCache)
      nextDataScriptCache.set(el, { text: text, urls: urls });
  }

  function collectEmbeds(add) {
    document
      .querySelectorAll("iframe[src], embed[src], object[data]")
      .forEach(function (el) {
        var src = el.src || el.getAttribute("data");
        if (looksLikeMedia(src)) add(src, el.tagName.toLowerCase());
      });
  }

  function collectDataAttributes(add) {
    PAGE_MEDIA_DATA_ATTRS.forEach(function (attr) {
      document.querySelectorAll("[" + attr + "]").forEach(function (el) {
        var val = el.getAttribute(attr);
        if (looksLikeMedia(val)) add(val, "data-attr");
      });
    });
  }

  function collectMediaLinks(add) {
    document.querySelectorAll("a[href]").forEach(function (a) {
      if (looksLikeMedia(a.href)) add(a.href, "link");
    });
  }

  function collectInlineScriptURLs(add) {
    // KVS player configs may put a slash between the extension and signed query
    // (`file.mp4/?v-acctoken=…`) and may JSON-escape URL separators. Normalize
    // those escapes and keep the query instead of truncating at `.mp4`.
    var re =
      /https?:\/\/[^\s"'<>\\]+?\.(?:m3u8|mpd|mp4|m4v|mov|webm|mp3|m4a|aac|oga|ogg|wav|flac)(?:\/(?:\?[^\s"'<>\\]*)?|\?[^\s"'<>\\]*)?(?![A-Za-z0-9._~%/-])/gi;
    document.querySelectorAll("script:not([src])").forEach(function (s) {
      if (s.id === "__NEXT_DATA__") return;
      var rawText = s.textContent || "";
      var cached = inlineScriptCache && inlineScriptCache.get(s);
      if (cached && cached.text === rawText) {
        cached.urls.forEach(function (url) {
          add(url, "script");
        });
        return;
      }
      var text = rawText
        .replace(/\\u002f/gi, "/")
        .replace(/\\\//g, "/")
        .replace(/\\u0026/gi, "&");
      var urls = [];
      var m;
      while ((m = re.exec(text)) !== null) {
        // Some KVS configs wrap an unusable source as
        // `function/<index>/https://…`. The player must resolve that placeholder
        // first; scraping the embedded URL sends native transport to a 404.
        var prefix = text.slice(Math.max(0, m.index - 32), m.index);
        if (/function\/\d+\/$/i.test(prefix)) continue;
        var url = m[0].replace(/\\+$/, "");
        if (looksLikeMedia(url)) {
          urls.push(url);
          add(url, "script");
        }
      }
      if (inlineScriptCache)
        inlineScriptCache.set(s, { text: rawText, urls: urls });
    });
  }

  function runGeneralCollectors(add) {
    collectMediaElements(add);
    collectMeta(add);
    collectNextData(add);
    collectJSONLD(add);
    collectEmbeds(add);
    collectDataAttributes(add);
    collectMediaLinks(add);
    collectInlineScriptURLs(add);
  }

  // ===========================================================================
  // §3 Hooks — fetch / XHR / DOM / media element (incl. SoundCloud off-DOM)
  // ===========================================================================

  function hookMedia() {
    var proto = window.HTMLMediaElement && window.HTMLMediaElement.prototype;
    if (!proto || isHooked(proto)) return;
    markHooked(proto);

    // SoundCloud off-DOM + VK watch open-shadow; each unit no-ops off-host.
    function trackHookedMediaElement(el) {
      units.soundcloud.trackMediaElement(el);
      units.vk.trackMediaElement(el);
    }

    var desc = Object.getOwnPropertyDescriptor(proto, "src");
    if (desc && desc.set) {
      Object.defineProperty(proto, "src", {
        configurable: true,
        enumerable: desc.enumerable,
        get: desc.get,
        set: function (v) {
          trackHookedMediaElement(this);
          post(v, "media-src");
          return desc.set.call(this, v);
        },
      });
    }

    var origPlay = proto.play;
    if (origPlay) {
      proto.play = function () {
        trackHookedMediaElement(this);
        post(this.currentSrc || this.src, "media-play");
        scan(post);
        // Players often call media.play() before MutationObserver/scan attaches
        // listeners (VK preroll→content, SoundCloud off-DOM, NCT 0×0). Open
        // the panel from the hook itself: play() may be rejected (autoplay
        // policy) or already-playing (no play event), and the panel still
        // needs to surface on the user gesture. Duplicate play events are
        // coalesced by postNativeEvent payload dedupe.
        try {
          scanForPanelMedia();
          flushPendingPanelTouch();
          sendMediaElementEventToNative("play", this);
        } catch (e) {}
        return origPlay.apply(this, arguments);
      };
    }
  }

  // Opaque streamc paths omit a useful Content-Type; force HLS so native unwraps.
  function postStreamcOpaquePlaylist(url, source) {
    if (!units.streamc.isPlaylistURL(url)) return false;
    post(url, source, { mimeType: "application/vnd.apple.mpegurl" });
    return true;
  }

  // XHR.responseText throws InvalidStateError when responseType is not
  // ""/"text" — even `typeof xhr.responseText` invokes the getter.
  function safeXHRResponseText(xhr) {
    try {
      if (!xhr) return "";
      var rt = xhr.responseType;
      if (rt && rt !== "text") return "";
      var text = xhr.responseText;
      return typeof text === "string" ? text : "";
    } catch (e) {
      return "";
    }
  }

  // Shared by site harvest units (loadvid, vimeo, …). Prefer responseText;
  // fall back to json / arraybuffer bodies that never expose responseText.
  function xhrBodyText(xhr) {
    var text = safeXHRResponseText(xhr);
    if (text) return text;
    try {
      if (xhr && xhr.responseType === "json" && xhr.response != null) {
        return typeof xhr.response === "string"
          ? xhr.response
          : JSON.stringify(xhr.response);
      }
    } catch (e) {}
    try {
      if (
        xhr &&
        xhr.responseType === "arraybuffer" &&
        xhr.response &&
        typeof TextDecoder === "function"
      ) {
        return new TextDecoder("utf-8").decode(new Uint8Array(xhr.response));
      }
    } catch (e2) {}
    return "";
  }

  function hookNetwork() {
    var HLS_RESPONSE_PREFIX_LIMIT = 16384;

    function responseMIME(response) {
      try {
        return (
          (response &&
            response.headers &&
            (response.headers.get("content-type") ||
              response.headers.get("Content-Type"))) ||
          ""
        );
      } catch (e) {
        return "";
      }
    }

    function responseLooksLikeHLSBody(text) {
      return looksLikeHLSPlaylistText(text);
    }

    function inspectHLSResponsePrefix(response, callback) {
      var reader = null;
      try {
        var cloned = response.clone();
        if (
          !cloned.body ||
          typeof cloned.body.getReader !== "function" ||
          typeof TextDecoder !== "function"
        ) {
          return;
        }
        reader = cloned.body.getReader();
        var decoder = new TextDecoder("utf-8");
        var prefix = "";
        var bytesRead = 0;
        var finished = false;

        function finish(found) {
          if (finished) return;
          finished = true;
          try {
            var cancellation = reader.cancel();
            if (cancellation && typeof cancellation.catch === "function") {
              cancellation.catch(function () {});
            }
          } catch (e) {}
          callback(found);
        }

        function readNext() {
          reader
            .read()
            .then(function (result) {
              if (result.done) {
                prefix += decoder.decode();
                finish(responseLooksLikeHLSBody(prefix));
                return;
              }
              var value = result.value;
              if (!value || typeof value.byteLength !== "number") {
                finish(false);
                return;
              }
              var remaining = HLS_RESPONSE_PREFIX_LIMIT - bytesRead;
              var chunk =
                value.byteLength > remaining
                  ? value.subarray(0, remaining)
                  : value;
              bytesRead += chunk.byteLength;
              prefix += decoder.decode(chunk, {
                stream: bytesRead < HLS_RESPONSE_PREFIX_LIMIT,
              });
              if (responseLooksLikeHLSBody(prefix)) {
                finish(true);
              } else if (bytesRead >= HLS_RESPONSE_PREFIX_LIMIT) {
                finish(false);
              } else {
                readNext();
              }
            })
            .catch(function () {
              finish(false);
            });
        }

        readNext();
      } catch (e) {
        if (reader) {
          try {
            reader.cancel();
          } catch (cancelError) {}
        }
      }
    }

    function inspectResponse(url, response) {
      if (!url || !response) return;
      // streamc opaque paths are playlists even when Content-Type is opaque /
      // arraybuffer (body sniff cannot run). Force HLS so native unwraps.
      if (postStreamcOpaquePlaylist(url, "response")) return;
      // Loadvid resolve-token: never post as media URL (native GET → 405).
      // Always return so a failed harvest cannot fall through to post(url).
      if (units.loadvid.isResolveTokenURL(url)) {
        units.loadvid.harvestResponse(url, response, "response");
        return;
      }
      // Vimeo player page /config: HTML/JSON shell, not progressive media.
      if (units.vimeo.shouldHarvest(url)) {
        units.vimeo.harvestResponse(url, response, "response");
        return;
      }
      var mimeType = responseMIME(response);
      if (mediaMIMEType(mimeType)) {
        post(url, "response", { mimeType: mimeType });
        return;
      }
      // Only read bodies for URLs that had no recognizable media shape. This
      // keeps normal media requests cheap while allowing opaque HLS endpoints
      // whose servers omit a useful Content-Type.
      if (looksLikeMedia(url) || typeof response.clone !== "function") return;
      if (
        units.twitter.isHostPage() &&
        (/json/i.test(mimeType) || /graphql/i.test(url || ""))
      ) {
        try {
          response
            .clone()
            .text()
            .then(function (text) {
              units.twitter.harvestFromText(text, "response");
            })
            .catch(function () {});
        } catch (e) {}
        return;
      }
      if (units.soundcloud.isStreamAPIURL(url)) {
        try {
          response
            .clone()
            .text()
            .then(function (text) {
              units.soundcloud.harvestStreamJSON(text, "response");
            })
            .catch(function () {});
        } catch (e) {}
        return;
      }
      inspectHLSResponsePrefix(response, function (found) {
        if (found) {
          post(url, "response", { mimeType: "application/vnd.apple.mpegurl" });
        }
      });
    }

    var origFetch = window.fetch;
    // Always wrap fetch. Abyss checks fetch.toString() for "[native code]" — spoof it
    // so isUseExtension stays false while we still see mediastor / GCS media fetches.
    if (origFetch && !isHooked(origFetch)) {
      var wrappedFetch = function (input) {
        var url = typeof input === "string" ? input : input && input.url;
        if (looksLikeMedia(url)) post(url, "fetch");
        var result = origFetch.apply(this, arguments);
        try {
          return Promise.resolve(result).then(function (response) {
            inspectResponse(url, response);
            return response;
          });
        } catch (e) {
          return result;
        }
      };
      try {
        wrappedFetch.toString = function () {
          return "function fetch() { [native code] }";
        };
      } catch (e) {}
      markHooked(wrappedFetch);
      window.fetch = wrappedFetch;
    }

    var origOpen = XMLHttpRequest.prototype.open;
    if (origOpen && !isHooked(origOpen)) {
      XMLHttpRequest.prototype.open = function (method, url) {
        if (looksLikeMedia(url)) post(url, "xhr");
        mediaURL.set(this, absoluteURL(url));
        if (
          typeof this.addEventListener === "function" &&
          !responseHooked.has(this)
        ) {
          responseHooked.mark(this);
          this.addEventListener("load", function () {
            var responseURL = mediaURL.get(this) || this.responseURL;
            var mimeType = "";
            try {
              mimeType = this.getResponseHeader("Content-Type") || "";
            } catch (e) {}
            if (postStreamcOpaquePlaylist(responseURL, "response")) return;
            if (units.loadvid.isResolveTokenURL(responseURL)) {
              units.loadvid.harvestXHR(this, responseURL, "response");
              return;
            }
            if (units.vimeo.shouldHarvest(responseURL)) {
              units.vimeo.harvestXHR(this, responseURL, "response");
              return;
            }
            if (mediaMIMEType(mimeType)) {
              post(responseURL, "response", { mimeType: mimeType });
              return;
            }
            // Skip body harvest for non-text responseType
            // (arraybuffer/blob/json/…); MIME/URL paths above still apply.
            var text = safeXHRResponseText(this);
            if (!text) return;
            if (units.twitter.isHostPage()) {
              units.twitter.harvestFromText(text, "response");
            } else if (units.soundcloud.isStreamAPIURL(responseURL)) {
              units.soundcloud.harvestStreamJSON(text, "response");
            } else if (
              !looksLikeMedia(responseURL) &&
              responseLooksLikeHLSBody(text)
            ) {
              post(responseURL, "response", {
                mimeType: "application/vnd.apple.mpegurl",
              });
            }
          });
        }
        return origOpen.apply(this, arguments);
      };
      markHooked(XMLHttpRequest.prototype.open);
    }
  }

  /// Observe play-time resource loads that bypass early fetch/XHR hooks (HLS.js,
  /// late player bootstrap, native media pipeline visible to Performance).
  function captureResourceTimingEntries(list) {
    list.getEntries().forEach(function (entry) {
      var url = entry && entry.name;
      if (!url) return;
      // Module-bundled hls-*.js never assigns window.Hls; retry prototype hook.
      if (
        looksLikeHlsBundleURL(url) &&
        typeof priv.retryHlsLibraryHook === "function"
      ) {
        try {
          priv.retryHlsLibraryHook();
        } catch (eHls) {}
      }
      if (postStreamcOpaquePlaylist(url, "resource")) return;
      if (looksLikeMedia(url)) post(url, "resource");
    });
  }

  function hookResourceTiming() {
    if (priv.resourceHooked || typeof PerformanceObserver === "undefined")
      return;
    priv.resourceHooked = true;
    try {
      var observer = new PerformanceObserver(captureResourceTimingEntries);
      observer.observe({ type: "resource", buffered: true });
    } catch (e) {
      try {
        var observer2 = new PerformanceObserver(captureResourceTimingEntries);
        observer2.observe({ entryTypes: ["resource"] });
      } catch (e2) {}
    }
  }

  // Bundled HLS.js often ships as `/hls-<hash>.js` (or hls.min.js) and never
  // assigns `window.Hls`. Feeds that keep <video> on blob: then have no
  // loadSource→element bind, so multi-card pages hide the download button.
  // Classic names trigger tryWrap for window.Hls; only hashed names are
  // dynamic-imported (UMD `hls.min.js` must not be re-evaluated as a module).
  // Hash is 6–12 base64url chars (Vite/Rollup may include `-`); longer
  // plugin names like `hls-quality-selector.js` stay out.
  var HLS_HASHED_MODULE_RE = /(?:^|\/)hls-[A-Za-z0-9_-]{6,12}\.js$/i;
  var HLS_CLASSIC_BUNDLE_RE = /(?:^|\/)hls(?:\.min|\.light)?\.js$/i;

  function hlsBundlePathname(url) {
    if (!url || typeof url !== "string") return "";
    try {
      return new URL(url, location.href).pathname;
    } catch (e) {
      return "";
    }
  }

  function looksLikeHlsBundleURL(url) {
    var path = hlsBundlePathname(url);
    return (
      !!path &&
      (HLS_CLASSIC_BUNDLE_RE.test(path) || HLS_HASHED_MODULE_RE.test(path))
    );
  }

  function looksLikeHashedHlsModuleURL(url) {
    var path = hlsBundlePathname(url);
    return !!path && HLS_HASHED_MODULE_RE.test(path);
  }

  function isHlsLikeConstructor(fn) {
    return (
      typeof fn === "function" &&
      !!fn.prototype &&
      typeof fn.prototype.loadSource === "function" &&
      typeof fn.prototype.attachMedia === "function"
    );
  }

  function hookHlsLibraries() {
    if (priv.hlsHooked) return;
    priv.hlsHooked = true;
    var moduleHlsImportAttempted = {};

    function hookHlsPrototype(HlsCtor) {
      var proto = HlsCtor && HlsCtor.prototype;
      if (
        !proto ||
        typeof proto.loadSource !== "function" ||
        sourceHooked.has(proto.loadSource)
      )
        return false;
      var originalLoadSource = proto.loadSource;
      var hookedLoadSource = function (url) {
        // Capture the manifest at the HLS.js API boundary. This runs even when
        // the constructor/instance was created before the polling wrapper
        // below had a chance to attach MANIFEST_LOADED listeners.
        if (typeof url === "string" && url) {
          post(url, "hlsjs");
          try {
            noteHlsLoadSource(this, url);
          } catch (eBind) {}
        }
        try {
          attachStreamfreeHarvestToHlsInstance(this);
        } catch (eHarvest) {}
        return originalLoadSource.apply(this, arguments);
      };
      sourceHooked.mark(hookedLoadSource);
      try {
        proto.loadSource = hookedLoadSource;
      } catch (e) {}
      if (
        typeof proto.attachMedia === "function" &&
        !sourceHooked.has(proto.attachMedia)
      ) {
        var originalAttachMedia = proto.attachMedia;
        var hookedAttachMedia = function (media) {
          var result = originalAttachMedia.apply(this, arguments);
          try {
            noteHlsAttachMedia(this, media);
          } catch (eBind) {}
          return result;
        };
        sourceHooked.mark(hookedAttachMedia);
        try {
          proto.attachMedia = hookedAttachMedia;
        } catch (eAttach) {}
      }
      return true;
    }

    function attach(hls) {
      if (!hls || isHooked(hls)) return;
      markHooked(hls);
      try {
        attachStreamfreeHarvestToHlsInstance(hls);
      } catch (eHarvest) {}
      try {
        if (hls.url) {
          post(hls.url, "hlsjs");
          try {
            // Publishes to hls.media when the instance is already attached.
            noteHlsLoadSource(hls, hls.url);
          } catch (eBind) {}
        }
        var events =
          (hls.constructor && hls.constructor.Events) ||
          (window.Hls && window.Hls.Events);
        if (typeof hls.on === "function" && events) {
          hls.on(events.MANIFEST_LOADED, function (e, data) {
            if (data && data.url) post(data.url, "hlsjs");
            else if (hls.url) post(hls.url, "hlsjs");
          });
          hls.on(events.LEVEL_LOADED, function (e, data) {
            if (data && data.details && data.details.url)
              post(data.details.url, "hlsjs");
          });
        }
      } catch (e) {}
    }

    function wrapHlsConstructor(HlsCtor) {
      if (!HlsCtor || typeof HlsCtor !== "function" || isWrapped(HlsCtor)) {
        return HlsCtor;
      }
      function WrappedHls(config) {
        var instance = new HlsCtor(config);
        attach(instance);
        return instance;
      }
      try {
        WrappedHls.prototype = HlsCtor.prototype;
        Object.setPrototypeOf(WrappedHls, HlsCtor);
      } catch (e) {}
      try {
        Object.getOwnPropertyNames(HlsCtor).forEach(function (key) {
          if (key === "prototype" || key === "length" || key === "name") return;
          try {
            var desc = Object.getOwnPropertyDescriptor(HlsCtor, key);
            if (desc) Object.defineProperty(WrappedHls, key, desc);
          } catch (e2) {}
        });
      } catch (e) {}
      markWrapped(WrappedHls);
      return WrappedHls;
    }

    function hookExportsFromModule(mod) {
      if (!mod) return;
      var seen = [];
      function consider(value) {
        if (!isHlsLikeConstructor(value) || seen.indexOf(value) !== -1) return;
        seen.push(value);
        try {
          hookHlsPrototype(value);
        } catch (e) {}
      }
      try {
        consider(mod.default);
      } catch (eDef) {}
      Object.keys(mod).forEach(function (key) {
        try {
          consider(mod[key]);
        } catch (e) {}
      });
    }

    // Mutating the shared module prototype hooks page instances even when the
    // app never assigns window.Hls (fikfap / Vite `import { t as Hls }`).
    // Skip when window.Hls is already the player constructor. Only import
    // hashed module URLs — never classic UMD `hls.min.js` (re-eval replaces
    // or invents window.Hls before the page's own script runs).
    function tryImportModuleHls() {
      if (isHlsLikeConstructor(window.Hls)) return;
      var urls = {};
      function consider(url) {
        if (!looksLikeHashedHlsModuleURL(url)) return;
        try {
          urls[new URL(url, location.href).href] = true;
        } catch (e) {}
      }
      try {
        document.querySelectorAll("script[src]").forEach(function (el) {
          consider(el.src);
        });
        document
          .querySelectorAll("link[rel='modulepreload'][href]")
          .forEach(function (el) {
            consider(el.href);
          });
      } catch (eDoc) {}
      try {
        performance.getEntriesByType("resource").forEach(function (entry) {
          consider(entry && entry.name);
        });
      } catch (ePerf) {}
      Object.keys(urls).forEach(function (url) {
        if (moduleHlsImportAttempted[url]) return;
        moduleHlsImportAttempted[url] = true;
        try {
          // Dynamic import works from classic scripts. Same-URL ES modules
          // share the page constructor, so prototype mutation sees loadSource.
          import(url).then(hookExportsFromModule).catch(function () {});
        } catch (eImport) {}
      });
    }

    function tryWrap() {
      try {
        if (window.Hls) {
          hookHlsPrototype(window.Hls);
          if (!isWrapped(window.Hls)) {
            window.Hls = wrapHlsConstructor(window.Hls);
          }
        }
      } catch (e) {}
      try {
        tryImportModuleHls();
      } catch (eMod) {}
    }

    priv.retryHlsLibraryHook = tryWrap;
    tryWrap();
    // Module bundles often appear just before the first React effect that
    // calls loadSource; poll faster at first so the prototype hook wins.
    // Late bundles also re-enter via captureResourceTimingEntries.
    var fastPolls = 0;
    var fastTimer = setInterval(function () {
      tryWrap();
      fastPolls += 1;
      if (fastPolls >= 25) clearInterval(fastTimer);
    }, 200);
    setInterval(tryWrap, 2000);
  }

  function hookMediaEvents() {
    if (priv.mediaEventsHooked || !document.addEventListener) return;
    priv.mediaEventsHooked = true;
    ["loadedmetadata", "playing", "durationchange"].forEach(function (type) {
      document.addEventListener(
        type,
        function (event) {
          var el = event.target;
          if (!el || (el.tagName !== "VIDEO" && el.tagName !== "AUDIO")) return;
          post(el.currentSrc || el.src, "media-event", {
            duration: el.duration,
          });
        },
        true
      );
    });
  }

  // ---------------------------------------------------------------------------
  // Panel / playback bridge events (play, pause, touch, PiP, fullscreen,
  // loaded_metadata, YT hooks). Candidate discovery stays above; these keep
  // CCBRWKMediaAllFramesBridge panel behavior on the primary injection path.
  // ---------------------------------------------------------------------------
  // Page-unique IDs: counter alone restarts at 0 on every document load and
  // collided with stale native registry entries after YouTube redirects
  // (MB-23537). Nonce is per script injection / document.
  var mediaElementIdCounter = 0;
  var mediaElementIdNonce =
    Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  var lastPanelNativePayload = null;
  var notShowMediaPanelLogged = false;
  var panelBridgeInstalled = false;

  function postNativeEvent(type, data) {
    var frameId = nativeFrameId();
    var event = {
      type: type,
      frameId: frameId,
      frameUrl: location.href,
      frameTitle: pageSuggestedTitle(),
    };
    if (data) {
      Object.keys(data).forEach(function (key) {
        event[key] = data[key];
      });
    }
    var payload = null;
    try {
      payload = JSON.stringify(event);
    } catch (e) {
      return false;
    }
    if (type !== "touch" && lastPanelNativePayload === payload) return false;
    try {
      window.webkit.messageHandlers.CCBRWKMediaAllFramesBridge.postMessage(payload);
      lastPanelNativePayload = payload;
      return true;
    } catch (e) {
      return false;
    }
  }

  function createMediaElementId() {
    mediaElementIdCounter += 1;
    if (COCCOC_CONFIG_FIX_MEDIA_PANEL_PIN_CINEMA_REGISTRY) {
      return "ccbr-media-" + mediaElementIdNonce + "-" + mediaElementIdCounter;
    }
    return "ccbr-media-" + mediaElementIdCounter;
  }

  function ensureMediaElementId(el) {
    if (!el || !el.getAttribute) return "";
    var id = el.getAttribute(elementIdAttribute);
    if (!id) {
      id = createMediaElementId();
      try {
        el.setAttribute(elementIdAttribute, id);
      } catch (e) {}
    }
    return id;
  }

  function isYoutubeEmbedUrl(url) {
    return /^(?:https?:\/\/)?(?:m\.|www\.|music\.)?(?:youtu\.be\/|youtube\.com)\/embed\//.test(
      url || ""
    );
  }

  function belongsToHost(domain) {
    return !!domain && hostMatches([domain]);
  }

  function isMediaElementEligible(element) {
    if (!element || !element.tagName) return false;
    if (element.preload === "none") return true;
    // Abyss JWPlayer reports duration 0 until metadata; the panel still needs
    // the blob <video> so decrypted /sora/ sources can attach (V1 equivalent).
    if (units.abyss.isOnEmbedPage()) return true;
    // VK video_ext.php: preroll then feature HLS on one <video>. Duration is
    // often 0/NaN at the first content play; waiting for >=10 hid the panel
    // until a long ad had already played.
    if (units.vk.isEmbedHostPage()) return true;
    if (isYoutubeEmbedUrl(location.href)) return true;
    if (
      window.ccbrYTUtils &&
      typeof window.ccbrYTUtils.isMatchYoutubeUrl === "function" &&
      window.ccbrYTUtils.isMatchYoutubeUrl(location.href)
    ) {
      return true;
    }
    if (
      [
        "facebook.com",
        "shopee.vn",
        "instagram.com",
        "meta.ai",
        "tiktok.com",
      ].some(belongsToHost) ||
      units.soundcloud.isHostPage() ||
      units.nct.isHostPage()
    ) {
      return true;
    }
    var duration = parseFloat(element.duration);
    // duration === 0 means "not ready yet" (common for HLS) — do not treat it
    // as a known-short clip. Only positive finite durations use the 10s floor.
    if (!isNaN(duration) && duration > 0) return duration >= 10;
    // Embed players (often MSE/HLS in a cross-origin iframe) frequently have
    // NaN/0 duration at play time. The top-frame panel positions on the <iframe>.
    return window.parent !== window;
  }

  function isSupportAutoPip() {
    if (!window.ccbrYTUtils) return false;
    if (
      typeof window.ccbrYTUtils.isMatchYoutubeShortUrl === "function" &&
      window.ccbrYTUtils.isMatchYoutubeShortUrl(location.href)
    ) {
      return false;
    }
    return (
      typeof window.ccbrYTUtils.isMatchYoutubeUrl === "function" &&
      window.ccbrYTUtils.isMatchYoutubeUrl(location.href) &&
      window === window.parent
    );
  }

  // Shared reject gate for <video>/<audio> currentSrc, <source>, quality
  // ladders, and network fallbacks (ads, player chrome, live/forbidden, …).
  function shouldSkipMediaElementSourceURL(url, mimeType) {
    return (
      !url ||
      isSkippableURL(url) ||
      isLikelyAdURL(url) ||
      isPlayerAssetURL(url) ||
      units.vk.isPrerollURL(url) ||
      isForbiddenDownloadURL(url) ||
      // dmcdn silent leaves are posted for pairing/mux, not panel currentSrc.
      units.dailymotion.isSilentLeafURL(url) ||
      isNonDownloadablePageURL(url, mimeType) ||
      isHLSInitSegmentURL(url) ||
      isHLSTransportSegmentURL(url)
    );
  }

  function mediaElementToItem(element, playlistInfo) {
    var frameId = nativeFrameId();
    var elementId = ensureMediaElementId(element);
    var mediaKind = element.tagName === "AUDIO" ? "audio" : "video";
    var src = playableSameVideoURL(
      stripPlayerStreamingParams(element.currentSrc || element.src || "")
    );
    var sources = units.abyss.qualitySources(src, mediaKind, element);
    if (!sources.length) {
      var fallbackCandidate = bestDownloadableCandidate(element);
      var qualitySources = progressiveQualitySources(
        src || (fallbackCandidate && fallbackCandidate.url)
      );
      if (qualitySources.length > 1) {
        sources = qualitySources.filter(function (source) {
          return (
            source &&
            !shouldSkipMediaElementSourceURL(
              source.url,
              source.mimeType || "video/mp4"
            )
          );
        });
      }
      // No ladder (or every rung skipped): currentSrc / <source> / network
      // fallback. Blob/MSE and CMAF inits are skipped; same-origin
      // extensionless streams keep media-element MIME evidence.
      if (!sources.length) {
        var elementMIME =
          mediaKind === "audio" ? "audio/mpeg" : "video/mp4";
        // After stripPlayerStreamingParams (e.g. CF seg → VOD .m3u8), classify
        // by URL shape so HLS is not posted as progressive video/mp4.
        if (!shouldSkipMediaElementSourceURL(src, elementMIME)) {
          var srcShape = mediaShape(src, "");
          if (srcShape.isHLS) {
            // Do not set preferHlsAssembly here — that sticky hint is for
            // unit-owned opaque/shuffled/signed playlists. Plain AES-128
            // HLS (e.g. VnExpress) should keep AVAsset-first + assembly
            // fallback; blanket prefer-assembly burned key GETs and blocked
            // AVAsset recovery.
            sources.push({
              url: src,
              title: "HLS",
              type: mediaKind,
              mimeType: "application/vnd.apple.mpegurl",
            });
          } else {
            sources.push({
              url: src,
              title: "Auto",
              type: mediaKind,
              mimeType: elementMIME,
            });
          }
        }
        try {
          element.querySelectorAll("source[src]").forEach(function (sourceEl) {
            var sourceURL = playableSameVideoURL(
              stripPlayerStreamingParams(sourceEl.src)
            );
            var sourceMIME = mediaMIMEType(sourceEl.type)
              ? sourceEl.type
              : elementMIME;
            if (shouldSkipMediaElementSourceURL(sourceURL, sourceMIME)) return;
            var sourceShape = mediaShape(sourceURL, sourceMIME || "");
            var sourceIsHLS = sourceShape.isHLS;
            var sourceRow = {
              url: sourceURL,
              title:
                sourceEl.getAttribute("label") ||
                sourceEl.getAttribute("title") ||
                (sourceIsHLS ? "HLS" : "Auto"),
              type: mediaKind,
              mimeType: sourceIsHLS
                ? "application/vnd.apple.mpegurl"
                : sourceEl.type || elementMIME,
            };
            sources.push(sourceRow);
          });
        } catch (e) {}
        if (
          !sources.length &&
          fallbackCandidate &&
          !shouldSkipMediaElementSourceURL(
            fallbackCandidate.url,
            mimeTypeForCandidate(fallbackCandidate) || elementMIME
          )
        ) {
          sources.push({
            url: fallbackCandidate.url,
            title: fallbackCandidate.mediaType === "hls" ? "HLS" : "Auto",
            type: mediaKind,
            mimeType: mimeTypeForCandidate(fallbackCandidate),
          });
        }
      }
      // Unit may swap live video-only / interim currentSrc for a preferred
      // download URL (muxed sibling, companion audio, VK signed HLS).
      if (fallbackCandidate) {
        sources = preferSiteElementSources(sources, fallbackCandidate, {
          mediaKind: mediaKind,
          mimeType: mimeTypeForCandidate(fallbackCandidate),
        });
        sources = attachCompanionAudioToSources(sources, fallbackCandidate);
      }
    }
    sources = stampAssemblyHintsOnSourceList(sources);
    var item = {
      frameId: frameId,
      frameUrl: location.href,
      referer: units.abyss.isOnEmbedPage()
        ? units.abyss.playerReferer()
        : location.href,
      elementId: elementId,
      muted: !!element.muted,
      sources: sources,
      type: mediaKind,
      title: pageSuggestedTitle(),
      time:
        typeof element.duration === "number" && isFinite(element.duration)
          ? element.duration
          : 0,
      isAdvertisement: false,
      supportAutoPip: isSupportAutoPip(),
      // YouTube / live cams still get PiP/fullscreen; download stays off.
      // Shared with candidateToNativeEvent via sourceListHasForbiddenDownloadURL.
      isDownloadable:
        pageAllowsMediaDownload() &&
        sources.length > 0 &&
        !isLiveMediaDuration(element.duration) &&
        !sourceListHasForbiddenDownloadURL(sources),
      videoWidth: element.videoWidth || undefined,
      videoHeight: element.videoHeight || undefined,
    };
    if (playlistInfo && typeof playlistInfo === "object") {
      item.playlistInfo = playlistInfo;
      if (
        window.ccbrYTUtils &&
        typeof window.ccbrYTUtils.getYoutubeAutoplayValue === "function"
      ) {
        item.playlistInfo.isAutoplayEnabled =
          window.ccbrYTUtils.getYoutubeAutoplayValue();
      }
    }
    // Attach page captions when subtitle utils are present (injected before
    // this script). Offline download queues these via CCBRSubtitleDownloadManager.
    // Utils must expose window.ccbrSubtitles (var, not script-scoped let).
    var subtitles = null;
    try {
      if (
        window.ccbrSubtitles &&
        typeof window.ccbrSubtitles.subtitlesForMediaElement === "function"
      ) {
        subtitles = window.ccbrSubtitles.subtitlesForMediaElement(element);
      }
    } catch (e) {
      subtitles = null;
    }
    if (subtitles && subtitles.length) {
      item.subtitles = subtitles;
    }
    return item;
  }

  function collectPageMediaElements() {
    // VK watch open-shadow mounts miss light-DOM querySelector / MutationObserver.
    try {
      units.vk.ensureShadowPlayersTracked();
    } catch (e) {}
    var videos = Array.prototype.slice.call(document.querySelectorAll("video"));
    var audios = Array.prototype.slice.call(document.querySelectorAll("audio"));
    try {
      if ((location.hostname || "").indexOf("www.reddit.com") === 0) {
        document
          .querySelectorAll(
            "shreddit-player, shreddit-player-2, shreddit-player-static-hlsjs"
          )
          .forEach(function (player) {
            if (!player.shadowRoot) return;
            videos = videos.concat(
              Array.prototype.slice.call(
                player.shadowRoot.querySelectorAll("video")
              )
            );
            audios = audios.concat(
              Array.prototype.slice.call(
                player.shadowRoot.querySelectorAll("audio")
              )
            );
          });
      }
    } catch (e) {}
    // VK watch open-shadow players are remembered by ensureShadowPlayersTracked
    // above and merged via trackedMediaElements (same turn — no WeakRef race).
    units.soundcloud.pruneTracked();
    trackedMediaElements.forEach(function (entry) {
      var el = resolveTrackedMediaElement(entry);
      if (!el) return;
      if (el.tagName === "AUDIO") {
        if (audios.indexOf(el) < 0) audios.push(el);
      } else if (el.tagName === "VIDEO") {
        if (videos.indexOf(el) < 0) videos.push(el);
      }
    });
    return videos.concat(audios);
  }

  function sendMediaElementEventToNative(eventName, element) {
    if (!isMediaElementEligible(element)) {
      return;
    }
    lastInteractedMediaElement = element;
    // Re-stamp this frame on the parent before native show()/attachToFrame
    // (parent listener may have been late, or first-stamp was missed).
    if (eventName === "play" || eventName === "touch") {
      publishFrameIdToParent();
    }

    var sendItemToTop = function (playlistInfo) {
      var item = mediaElementToItem(element, playlistInfo);
      if (item.isAdvertisement) return null;
      try {
        // Always notify the top window, including when this IS the top window.
        // ccbrMediaMenu.currentMediaItem is assigned from this message, and
        // YouTube watch pages play in the main frame (not an iframe).
        window.top.postMessage({ mediaItem: item, type: "mediaItem" }, "*");
      } catch (e) {}
      return item;
    };

    // Do not block play/pause/touch on playlist extraction. A late or failed
    // extractPlaylistInfo must not swallow the native panel event.
    var item = sendItemToTop(null);
    if (!item) {
      return;
    }
    setTimeout(function () {
      postNativeEvent(eventName, {
        elementId: item.elementId,
        frameId: item.frameId,
        frameUrl: item.frameUrl,
        muted: !!element.muted,
      });
    }, 100);

    // Network candidates may already be in savior before play; re-bind sources
    // after the native panel opens so the download button can appear.
    if (eventName === "play" || eventName === "touch") {
      setTimeout(refreshPanelDownloadableSources, 150);
    }

    if (
      typeof ccbr_playlist_utils === "undefined" ||
      typeof ccbr_playlist_utils.extractPlaylistInfo !== "function"
    ) {
      return;
    }
    try {
      ccbr_playlist_utils.extractPlaylistInfo(element, function (playlistInfo) {
        if (playlistInfo) sendItemToTop(playlistInfo);
      });
    } catch (e) {}
  }

  var YT_AUTOPLAY_TOGGLE_CLASSES = [
    "ytwAutonavToggleButtonHost",
    "ytm-autonav-toggle-button-container",
  ];

  function isYouTubeAutoplayToggle(node) {
    return !!(
      node && YT_AUTOPLAY_TOGGLE_CLASSES.indexOf(node.className) !== -1
    );
  }

  function notifyYTAutoplayToggleValue() {
    if (
      !window.ccbrYTUtils ||
      typeof window.ccbrYTUtils.getYoutubeAutoplayValue !== "function"
    ) {
      return;
    }
    var enabled = window.ccbrYTUtils.getYoutubeAutoplayValue();
    try {
      window.top.postMessage(
        {
          isAutoplayEnabled: enabled,
          type: "yt_autoplay_info",
        },
        "*"
      );
    } catch (e) {}
    postNativeEvent("yt_autoplay_info", { isAutoplayEnabled: enabled });
  }

  function notifyPiPStateToTop(videoElement) {
    if (window === window.top || !videoElement) return;
    var elementId = ensureMediaElementId(videoElement);
    var inPiP = videoElement.webkitPresentationMode === "picture-in-picture";
    videoElement.ccbrInPictureInPicture = inPiP;
    try {
      window.top.postMessage(
        {
          type: "video_pip_state",
          elementId: elementId,
          frameId: nativeFrameId(),
          inPiP: inPiP,
        },
        "*"
      );
    } catch (e) {}
  }

  function attachReadyStateListeners(videoElement) {
    if (!videoElement || readyListenersInstalled.has(videoElement)) return;
    readyListenersInstalled.mark(videoElement);
    ensureMediaElementId(videoElement);
    videoElement.addEventListener("play", function () {
      if (lastSrc.get(videoElement) !== videoElement.src) {
        lastSrc.set(videoElement, videoElement.src);
        postNativeEvent("video_loaded", {
          items: [mediaElementToItem(videoElement)],
        });
      }
    });
    videoElement.addEventListener("webkitbeginfullscreen", function () {
      postNativeEvent("webkit_begin_fullscreen", {
        items: [mediaElementToItem(videoElement)],
      });
    });
    videoElement.addEventListener("webkitendfullscreen", function () {
      postNativeEvent("webkit_end_fullscreen", {});
    });
    videoElement.addEventListener("enterpictureinpicture", function () {
      postNativeEvent("enter_picture_in_picture", {});
      notifyPiPStateToTop(videoElement);
    });
    videoElement.addEventListener("leavepictureinpicture", function () {
      postNativeEvent("leave_picture_in_picture", {});
      notifyPiPStateToTop(videoElement);
    });
    videoElement.addEventListener("webkitpresentationmodechanged", function () {
      notifyPiPStateToTop(videoElement);
    });
    notifyPiPStateToTop(videoElement);
    var lastMetadataSrc = "";
    function postLoadedMetadata(el) {
      if (!el) return;
      postNativeEvent("loaded_metadata", {
        items: [mediaElementToItem(el)],
      });
    }
    videoElement.addEventListener("loadedmetadata", function (ev) {
      postLoadedMetadata(ev.target);
      // Preroll → feature transition often changes src without a new play
      // event. Re-surface only when currentSrc actually changed — HLS level
      // switches also fire loadedmetadata and must not clear play dedupe.
      var el = ev.target;
      if (!el || el.paused || el.ended) return;
      var src = el.currentSrc || el.src || "";
      if (!src || src === lastMetadataSrc) return;
      lastMetadataSrc = src;
      lastPanelNativePayload = null;
      sendMediaElementEventToNative("play", el);
    });
    // Catch-up: metadata may already be available when listeners attach, so
    // the event never fires and native Pin/Cinema registry stays empty
    // (MB-23537).
    if (
      COCCOC_CONFIG_FIX_MEDIA_PANEL_PIN_CINEMA_REGISTRY &&
      videoElement.readyState >= 1
    ) {
      postLoadedMetadata(videoElement);
    }
  }

  function isEmbedPanelTouchFrame() {
    return window.parent !== window || units.vk.isEmbedHostPage();
  }

  function allPageVideos() {
    // collectPageMediaElements already queries live <video> + tracked off-DOM.
    return collectPageMediaElements().filter(function (el) {
      return el && el.tagName === "VIDEO";
    });
  }

  function emitPanelTouch(video) {
    if (!video) {
      scheduleEmbedPanelTouchRetry();
      return;
    }
    priv.pendingPanelTouchAt = 0;
    sendMediaElementEventToNative("touch", video);
  }

  function pickBestVideoForTouch(candidates) {
    if (!candidates || !candidates.length) return null;
    if (candidates.length === 1) return candidates[0];
    var playing = null;
    var best = null;
    var bestArea = -1;
    for (var j = 0; j < candidates.length; j++) {
      var el = candidates[j];
      if (lastInteractedMediaElement && el === lastInteractedMediaElement) {
        return el;
      }
      if (!playing && !el.paused && !el.ended) playing = el;
      var r = el.getBoundingClientRect();
      var area = Math.max(0, r.width) * Math.max(0, r.height);
      if (area > bestArea) {
        bestArea = area;
        best = el;
      }
    }
    return playing || best || candidates[0];
  }

  function videoForTouchEvent(event) {
    var embedTouch = isEmbedPanelTouchFrame();
    // After the first play, any tap in a VK/iframe player should resurface
    // the panel even when chrome overlays sit outside the <video> box.
    if (
      embedTouch &&
      lastInteractedMediaElement &&
      (document.contains(lastInteractedMediaElement) ||
        isTracked(lastInteractedMediaElement))
    ) {
      return lastInteractedMediaElement;
    }

    var videos = allPageVideos();
    var coordinatesSource = event.changedTouches
      ? event.changedTouches[0]
      : event;
    if (!coordinatesSource) {
      return embedTouch ? pickBestVideoForTouch(videos) : null;
    }
    // clientX/Y match getBoundingClientRect (viewport space).
    var x =
      typeof coordinatesSource.clientX === "number"
        ? coordinatesSource.clientX
        : coordinatesSource.pageX - window.scrollX;
    var y =
      typeof coordinatesSource.clientY === "number"
        ? coordinatesSource.clientY
        : coordinatesSource.pageY - window.scrollY;

    var hits = [];
    for (var i = 0; i < videos.length; i++) {
      var rect = videos[i].getBoundingClientRect();
      // Include 0-size nodes in embed fallback below; skip them for hit-test.
      if (rect.width < 2 || rect.height < 2) continue;
      if (
        rect.left <= x &&
        x <= rect.right &&
        rect.top <= y &&
        y <= rect.bottom
      ) {
        hits.push(videos[i]);
      }
    }

    var hit = pickBestVideoForTouch(hits);
    if (hit) return hit;

    if (embedTouch) {
      return (
        primaryActiveMediaElement(
          videos.filter(isMediaElementEligible)
        ) || pickBestVideoForTouch(videos)
      );
    }
    return null;
  }

  function flushPendingPanelTouch() {
    if (!priv.pendingPanelTouchAt) return;
    if (Date.now() - priv.pendingPanelTouchAt > 3000) {
      priv.pendingPanelTouchAt = 0;
      return;
    }
    var video =
      lastInteractedMediaElement ||
      primaryActiveMediaElement(
        allPageVideos().filter(isMediaElementEligible)
      ) ||
      pickBestVideoForTouch(allPageVideos());
    // Do not schedule another retry from emitPanelTouch when still empty —
    // scheduleEmbedPanelTouchRetry already queued 250ms / 800ms attempts.
    if (!video) return;
    emitPanelTouch(video);
  }

  function scheduleEmbedPanelTouchRetry() {
    if (!isEmbedPanelTouchFrame()) return;
    priv.pendingPanelTouchAt = Date.now();
    setTimeout(flushPendingPanelTouch, 250);
    setTimeout(flushPendingPanelTouch, 800);
  }

  function installTouchListeners() {
    if (priv.touchListenerInstalled) return;
    priv.touchListenerInstalled = true;
    window.addEventListener(
      "click",
      function (event) {
        emitPanelTouch(videoForTouchEvent(event));
      },
      true
    );
    priv.touchStartVideo = null;
    priv.touchStartXY = null;
    // Capture phase: player overlays often stopPropagation on bubble
    // touchstart; without capture, touchend cannot pair with a start video.
    window.addEventListener(
      "touchstart",
      function (event) {
        priv.touchStartVideo = videoForTouchEvent(event);
        var t = event.changedTouches && event.changedTouches[0];
        priv.touchStartXY = t
          ? { x: t.clientX, y: t.clientY }
          : null;
      },
      true
    );
    window.addEventListener(
      "touchend",
      function (event) {
        var t = event.changedTouches && event.changedTouches[0];
        if (t && priv.touchStartXY) {
          var dx = Math.abs(t.clientX - priv.touchStartXY.x);
          var dy = Math.abs(t.clientY - priv.touchStartXY.y);
          // Ignore scroll/drag gestures.
          if (dx > 24 || dy > 24) return;
        }
        emitPanelTouch(videoForTouchEvent(event) || priv.touchStartVideo);
      },
      true
    );
  }

  function onPlay(ev) {
    if (ev && ev.target) flushPendingPanelTouch();
    sendMediaElementEventToNative("play", ev.target);
  }
  function onPause(ev) {
    sendMediaElementEventToNative("pause", ev.target);
  }
  function onTimeupdate(ev) {
    if (!ev || !ev.target || !ev.target.currentTime) return;
    try {
      window.top.postMessage(
        { time: ev.target.currentTime, type: "timeupdate" },
        "*"
      );
    } catch (e) {}
  }

  function scanForPanelMedia() {
    var elements = collectPageMediaElements();
    installTouchListeners();
    if (
      window.ccbrYTUtils &&
      typeof window.ccbrYTUtils.listenToReadyToPlayEvents === "function"
    ) {
      var videos = elements.filter(function (el) {
        return el.tagName === "VIDEO";
      });
      window.ccbrYTUtils.listenToReadyToPlayEvents(videos, postNativeEvent);
    }
    elements.forEach(function (el) {
      ensureMediaElementId(el);
      if (!panelListenersInstalled.has(el)) {
        panelListenersInstalled.mark(el);
        el.addEventListener("play", onPlay);
        // `playing` fires after preroll→content src swaps that skip a new play.
        el.addEventListener("playing", onPlay);
        el.addEventListener("pause", onPause);
        el.addEventListener("timeupdate", onTimeupdate);
      }
      if (el.tagName === "VIDEO") {
        if (!el.hasAttribute("playsinline")) {
          try {
            el.playsInline = true;
          } catch (e) {}
        }
        attachReadyStateListeners(el);
      }
    });

    var eligible = elements.filter(isMediaElementEligible);
    // Log only when DOM media already has a resolved src/sources that then fail
    // to reach the native items list (DOM + network). Ignore empty-src tags and
    // unresolved <source> children so early scans do not race the browser or
    // harvest.
    var withSources = eligible.filter(function (el) {
      if (!(el.currentSrc || el.src)) return false;
      var item = mediaElementToItem(el);
      return (
        item && !item.isAdvertisement && item.sources && item.sources.length > 0
      );
    });
    var syncedItems = syncNativeItemsList(elements);
    // YouTube still shows PiP/fullscreen with no downloadable source.
    if (
      withSources.length > 0 &&
      syncedItems.length === 0 &&
      !isYoutubeHostPage() &&
      !notShowMediaPanelLogged &&
      !hasUnresolvedNativeCandidateBurst()
    ) {
      notShowMediaPanelLogged = true;
      postNativeEvent("not_show_media_panel", {});
    }
  }

  function maybeLogAdblockRequirement(node) {
    if (window === window.parent) return;
    if (priv.evtWebsiteRequiresTurnOffAdblockLogged) return;
    if (!node || node.nodeType !== Node.ELEMENT_NODE || !node.innerText) return;
    if (
      node.tagName === "SCRIPT" ||
      node.tagName === "STYLE" ||
      node.tagName === "HEAD"
    ) {
      return;
    }
    var text = String(node.innerText || "")
      .trim()
      .toLowerCase();
    if (!text) return;
    if (
      ["adblock", "ad block", "google chrome"].some(function (token) {
        return text.indexOf(token) !== -1;
      })
    ) {
      postNativeEvent("evt_website_require_turn_off_adblock", {});
      priv.evtWebsiteRequiresTurnOffAdblockLogged = true;
    }
  }

  function installPanelBridgeEvents() {
    if (panelBridgeInstalled) return;
    panelBridgeInstalled = true;
    scanForPanelMedia();
    setInterval(scanForPanelMedia, 2000);
    if (!window.MutationObserver || !document.documentElement) return;
    new MutationObserver(function (mutations) {
      var shouldScan = false;
      mutations.forEach(function (mutation) {
        Array.prototype.forEach.call(
          mutation.addedNodes || [],
          function (node) {
            maybeLogAdblockRequirement(node);
            if (isYouTubeAutoplayToggle(node)) notifyYTAutoplayToggleValue();
            if (
              node &&
              (node.tagName === "VIDEO" ||
                node.tagName === "AUDIO" ||
                (node.querySelectorAll &&
                  node.querySelectorAll("video, audio").length))
            ) {
              shouldScan = true;
            }
          }
        );
        Array.prototype.forEach.call(
          mutation.removedNodes || [],
          function (node) {
            if (!node || (node.tagName !== "VIDEO" && node.tagName !== "AUDIO"))
              return;
            if (!node.getAttribute || !node.getAttribute(elementIdAttribute)) return;
            try {
              window.top.postMessage(
                {
                  elementId: node.getAttribute(elementIdAttribute),
                  frameId: nativeFrameId(),
                  type: "media_item_removed",
                },
                "*"
              );
            } catch (e) {}
          }
        );
        if (mutation.type === "attributes" && mutation.target) {
          if (isYouTubeAutoplayToggle(mutation.target)) {
            notifyYTAutoplayToggleValue();
          }
          if (
            mutation.target.tagName === "VIDEO" ||
            mutation.target.tagName === "AUDIO"
          ) {
            shouldScan = true;
          }
        }
      });
      if (shouldScan) scanForPanelMedia();
    }).observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["src", "srcset", "class", "aria-pressed"],
    });
  }

  var mutationScanTimer = null;
  var mutationObserverInstalled = false;
  var lastMutationScanAt = 0;
  function scheduleMutationScan() {
    // Keep the first scan responsive, but rate-limit full-page scans for highly
    // dynamic player shells. The trailing scan catches the settled DOM.
    var now = Date.now();
    if (mutationScanTimer === null && now - lastMutationScanAt >= 500) {
      scan(post);
      lastMutationScanAt = now;
    } else {
      clearTimeout(mutationScanTimer);
    }
    mutationScanTimer = setTimeout(function () {
      mutationScanTimer = null;
      scan(post);
    }, 100);
  }

  function installMutationObserver() {
    if (
      mutationObserverInstalled ||
      !window.MutationObserver ||
      !document.documentElement
    ) {
      return mutationObserverInstalled;
    }
    mutationObserverInstalled = true;
    new MutationObserver(scheduleMutationScan).observe(
      document.documentElement,
      {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [
          "src",
          "data-src",
          "data-video",
          "data-video-url",
          "data-file",
          "data-hls",
          "data-mpd",
          "data-url",
          "data-stream",
          "data-options",
        ],
      }
    );
    return true;
  }

  // ===========================================================================
  // §4 Site policy — SITE_HOSTS + adapters + classify / post / scan
  // ===========================================================================

  // Page hosts that enable site-specific extraction and candidate policies.
  // Add mirrors with identical behavior to the existing adapter's array. Add a
  // new named array and adapter when a domain needs different extraction rules.
  var SITE_HOSTS = {
    signedSegmentPlayers: ["bitluna.shop", "zenty.store"],
    embeddedVideoJSONPlayers: ["tiktok.com"],
    encryptedJPlayerPages: ["radiosach.com"],
    progressivePreferredPlayers: ["vidyard.com"],
    deferredKVSPlayers: [
      "pimpbunny.com",
      "asiangayporn.tv",
      "rule34video.com",
      "www.x1hub.com",
      "x-x-x.tube",
      "pornoxo.com",
    ],
    deferredEmbedKVSPlayers: ["x-x-x.tube", "pornoxo.com"],
    embedTokenRequiredKVSPlayers: ["asiangayporn.tv"],
    extensionlessManifestPlayers: ["gayforfans.com"],
    multiServerFallbackPlayers: [
      function (h) {
        return /(?:^|\.)vietmup\.[a-z]+$/i.test(h);
      },
    ],
    animeVietsubPlayers: [
      function (h) {
        return /(?:^|\.)animevietsub\.[a-z]+$/i.test(h);
      },
    ],
    encryptedPlayerJSPlayers: ["hoathinh3d.st"],
    soTrymJWPlayers: [
      "abyssplayer.com",
      "abyss.to",
      "abysscdn.com",
      "playhydrax.com",
      "zplayer.io",
      "freeplayervideo.com",
    ],
    fastStreamProgressivePlayers: ["javtiful.com"],
    // Thin units (audioStory / nct / vk / phimhdcEdge / ssplay) — panel /
    // eligibility / early-playlist gates only.
    audioStoryPlayers: ["nhattruyen.one"],
    nctPages: ["nhaccuatui.com"],
    // VK `/video_ext.php` + watch `/video(-){oid}_{id}` (incl. vkvideo.ru) +
    // OK MegaPlayer `/videoembed/{id}` — signed HLS may appear in player
    // config before (or while) DOM <video> is blob:/empty.
    vkEmbedPages: [
      "vk.ru", "vk.com", "vkvideo.ru", "ok.ru", "odnoklassniki.ru",
    ],
    // PhimHDC Edge embed / edgeplayer — `__edgePlayBootstrap` signed master.
    phimhdcEdgePlayers: ["phimhdc.com"],
    // ssplay.net JWPlayer — opaque `/ST/{id}.html` HLS (TikTok ad-CDN leaves).
    ssplayPlayers: ["ssplay.net"],
    // rophim{N}.{tld} movie sites (rophim10.tv / rophim10.fit …). Embed player
    // lives on a subdomain (a.rophim10.tv/embed/{site}/{video}/stream?tier=…).
    rophimPlayers: [
      function (host) {
        return /(?:^|\.)rophim\d*\.[a-z]{2,}$/.test(host);
      },
    ],
    // Mobile/desktop SoundCloud play off-DOM <audio> via api-mobi stream
    // endpoints that resolve to playback.media-streaming.soundcloud.cloud HLS.
    soundcloudPages: ["soundcloud.com"],
    twitterPages: ["twitter.com", "x.com"],
    previewPlayers: {
      deferred: [
        "xhwide.com",
        "xhsocial.com",
        "xhamster.com",
        "xhamster46.desi",
        "xhamster2.com",
        "xhspot.com",
      ],
      route: ["missav.media", "missav.ws", "123av.org"],
    },
    // Bento4/ateme demuxed HLS on tv360 CDN (`…/video/avc1/…/media.m3u8`).
    tv360Players: ["tv360.vn"],
    deferredEmbedWrapperPlayers: [
      "eporner.com",
      "vnchich.xyz",
      "vnchich.vip",
      "vnchich.net",
    ],
    // /static/media/*.mp4 preview before full stream (xnhau.hot / xnhau.ink)
    staticMediaPreviewPlayers: ["xnhau.hot", "xnhau.ink"],
    // Harvest rewritten segment URLs on the Streamfree embed host only.
    streamfreePlayers: ["streamfree.vip"],
    // streamc aesgcm-v2: opaque path playlists + PNG-disguised nested segments.
    streamcPlayers: ["streamc.xyz"],
    // Parent pages may observe the signed Streamfree playlist; defer that
    // shape until the embed frame's assembled harvest advertises materials.
    streamfreeDeferredPlaylistHosts: ["streamfree.vip", "hhkungfu.ee"],
    // Defer non-live candidates until the element exposes signed HLS.
    liveElementHlsPlayers: ["pornhub.com", "pornhub.org"],
    // Pure live-cam product pages: never offer Savior / download for streams.
    // Includes Stripchat-family locale mirrors (vi.stripchats.io, …).
    liveCamPlayers: [
      "aznudelive.com",
      "myavlive.com",
      "ohmycams.com",
      "spankbanglive.com",
      "strip.chat",
      "stripchat.com",
      "stripchat.global",
      "stripchat.io",
      "stripchat.ooo",
      "stripchat.vision",
      "stripchats.io",
      "xham.live",
      "xhamsterlive.com",
      "xhamsterlive.me",
      "xlivesex.com",
      "vi.xhlive.org",
    ],
    // Google Drive file / preview pages (CDN hosts live in units.googleDrive).
    googleDrivePages: ["drive.google.com", "docs.google.com"],
  };

  var siteAdapters = [];

  /**
   * Register a site-specific collector.
   * @param {function(): boolean} match  - whether this adapter applies on the current page
   * @param {function(add): void} collect - harvest URLs via add(url, source)
   * @param {{
   *   matchURL?: function(string): boolean,
   *   classifyURL?: function(Object): Object
   * }} [opts]
   *        matchURL extends looksLikeMedia for fetch/XHR hooks (CDN URLs without extensions)
   *        classifyURL attaches site policy to a normalized candidate
   */
  function registerAdapter(match, collect, opts) {
    siteAdapters.push({ match: match, collect: collect, opts: opts || {} });
    if (opts && typeof opts.matchURL === "function") {
      mediaMatchers.push(function (url) {
        return match() && opts.matchURL(url);
      });
    }
  }

  /**
   * Register an adapter whose behavior is only URL recognition + candidate policy.
   * Complex collectors and player-control adapters should keep using registerAdapter.
   */
  function registerPolicyAdapter(config) {
    var match =
      config.match ||
      function () {
        return hostMatches(config.hosts || []);
      };
    var matchURLs = config.rules
      .map(function (rule) {
        return rule.url;
      })
      .filter(Boolean);
    registerAdapter(match, function () {}, {
      matchURL: matchURLs.length
        ? function (url) {
            return matchURLs.some(function (pattern) {
              return urlMatches(pattern, url);
            });
          }
        : null,
      classifyURL: function (candidate) {
        for (var i = 0; i < config.rules.length; i++) {
          var rule = config.rules[i];
          if (rule.url && !urlMatches(rule.url, candidate.url)) continue;
          if (rule.mediaType && rule.mediaType !== candidate.mediaType)
            continue;
          if (rule.when && !rule.when(candidate)) continue;
          return typeof rule.policy === "function"
            ? rule.policy(candidate)
            : rule.policy;
        }
        return null;
      },
    });
  }

  function urlMatches(pattern, url) {
    return typeof pattern === "function" ? pattern(url) : pattern.test(url);
  }

  function hostnameMatches(host, patterns) {
    host = String(host || "").toLowerCase();
    return patterns.some(function (p) {
      return typeof p === "function"
        ? p(host)
        : host === p || host.endsWith("." + p);
    });
  }

  function hostMatches(patterns) {
    return hostnameMatches(location.hostname, patterns);
  }

  function urlHostMatches(url, patterns) {
    try {
      return hostnameMatches(new URL(url, location.href).hostname, patterns);
    } catch (e) {
      return false;
    }
  }

  function runSiteAdapters(add) {
    siteAdapters.forEach(function (adapter) {
      try {
        if (adapter.match()) adapter.collect(add);
      } catch (e) {}
    });
  }

  // Common public/private suffixes where the registrable domain needs more than
  // the final two labels. This is a ranking hint, not a security boundary.
  var MULTI_LABEL_PUBLIC_SUFFIXES = {
    "appspot.com": true,
    "azurewebsites.net": true,
    "blogspot.com": true,
    "cloudfront.net": true,
    "github.io": true,
    "herokuapp.com": true,
    "netlify.app": true,
    "pages.dev": true,
    "vercel.app": true,
  };
  var COMMON_CC_SECOND_LEVEL_SUFFIXES = {
    ac: true,
    co: true,
    com: true,
    edu: true,
    gov: true,
    net: true,
    org: true,
  };

  function registrableDomain(host) {
    var labels = String(host || "")
      .toLowerCase()
      .split(".")
      .filter(Boolean);
    if (
      labels.length < 2 ||
      /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) ||
      String(host).indexOf(":") !== -1
    ) {
      return String(host || "").toLowerCase();
    }
    var finalTwo = labels.slice(-2).join(".");
    var hasMultiLabelSuffix =
      MULTI_LABEL_PUBLIC_SUFFIXES[finalTwo] ||
      (labels[labels.length - 1].length === 2 &&
        COMMON_CC_SECOND_LEVEL_SUFFIXES[labels[labels.length - 2]]);
    var suffixLabels = hasMultiLabelSuffix ? 2 : 1;
    if (labels.length <= suffixLabels) return labels.join(".");
    return labels.slice(-(suffixLabels + 1)).join(".");
  }

  function pageAndCandidateShareSite(url) {
    try {
      var pageHost = (location.hostname || "").toLowerCase();
      var candidateHost = new URL(url, location.href).hostname.toLowerCase();
      if (!pageHost || !candidateHost) return false;
      if (
        candidateHost === pageHost ||
        candidateHost.endsWith("." + pageHost) ||
        pageHost.endsWith("." + candidateHost)
      ) {
        return true;
      }
      return registrableDomain(pageHost) === registrableDomain(candidateHost);
    } catch (e) {
      return false;
    }
  }

  // MB-23086: ignore generic embed chrome / opaque CDN ids so native can use
  // WKWebView.title. Keep in sync with UsableTitle in ccbr_download_title.mm.
  function usableDownloadTitle(title) {
    title = String(title || "").replace(/\s+/g, " ").trim();
    if (!title) return "";
    if (/^(?:player|video|audio|media|embed|\S+ player)$/i.test(title)) {
      return "";
    }
    if (/^\d+$/.test(title)) return "";
    if (/^[0-9a-f]{8,}$/i.test(title)) return "";
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(title)) {
      return "";
    }
    return title;
  }

  function titleFromDocument(doc) {
    if (!doc) return "";
    var ogTitle = doc.querySelector('meta[property="og:title"]');
    return (
      usableDownloadTitle(ogTitle && ogTitle.content) ||
      usableDownloadTitle(doc.title) ||
      ""
    );
  }

  function pageSuggestedTitle() {
    // MB-23086: when the top frame is same-origin, publish only its title /
    // og:title (possibly empty). Falling back to this frame would reintroduce
    // CDN basenames / embed chrome; native then uses WKWebView.title.
    try {
      if (window.top) {
        // Reading .document throws on cross-origin; a missing document still
        // means "use top only" so do not fall through to this frame.
        return titleFromDocument(window.top.document);
      }
    } catch (e) {
      // Cross-origin embed: fall back to this frame below.
    }
    return titleFromDocument(document);
  }

  function mediaMIMEType(mimeType) {
    mimeType = String(mimeType || "").toLowerCase();
    return (
      /^(?:video|audio)\//.test(mimeType) ||
      /mpegurl|m3u8|dash\+xml/.test(mimeType)
    );
  }

  // Trailing slash on the document path is not a different resource.
  function normalizePagePathname(pathname) {
    return String(pathname || "/").replace(/\/+$/, "") || "/";
  }

  // Same HTML document path (origin + path). Search/hash may still differ.
  function urlsShareDocumentPath(leftHref, rightHref) {
    try {
      var left = new URL(leftHref, location.href);
      var right = new URL(rightHref, location.href);
      return (
        left.origin === right.origin &&
        normalizePagePathname(left.pathname) ===
          normalizePagePathname(right.pathname)
      );
    } catch (e) {
      return false;
    }
  }

  // --- classify → reject → post / scan (core pipeline; adapters above) --------

  // Shared page gate for Savior / panel download (PiP/fullscreen unaffected).
  function pageAllowsMediaDownload() {
    return (
      COCCOC_CONFIG_DOWNLOADS_ENABLED &&
      !isYoutubeHostPage() &&
      !units.liveCam.isHostPage()
    );
  }

  function isLiveStreamDownloadURL(url) {
    if (!url || typeof url !== "string") return false;
    if (FORBIDDEN_DOWNLOAD_LIVE_HLS_QUERY_RE.test(url)) return true;
    return units.liveCam.isLiveCamPlaylistURL(url);
  }

  function isLiveMediaDuration(duration) {
    return typeof duration === "number" && duration === Infinity;
  }

  function isForbiddenDownloadURL(url) {
    if (!url || typeof url !== "string") return false;
    // Native progressive/AVAsset transports cannot open BitTorrent magnets.
    if (/^magnet:/i.test(url)) return true;
    if (units.njav.isKeepshareMagnetPageURL(url)) return true;
    if (FORBIDDEN_DOWNLOAD_AV1_HLS_RE.test(url)) return true;
    if (isLiveStreamDownloadURL(url)) return true;
    if (units.abyss.isDUPlaylistURL(url)) return true;
    if (units.loadvid.isResolveTokenURL(url)) return true;
    // Vimeo player/embed HTML shell (native GET → 405 + text/html).
    if (units.vimeo.isPlayerPageURL(url)) return true;
    // YouTube CDN leaves (`source=youtube`); Drive (`source=webdrive`) stays.
    if (units.googleDrive.isYouTubePlaybackURL(url)) return true;
    try {
      return FORBIDDEN_DOWNLOAD_GCS_HOST_RE.test(
        new URL(url, location.href).hostname
      );
    } catch (e) {
      return false;
    }
  }

  // HTML pages mistaken for streams: current/referrer document, /embed|/newembed
  // shells (og:video), and same-origin non-media URLs without MIME evidence.
  // Cross-origin opaque CDNs stay allowed; same-origin + mediaMIME still
  // allowed for extensionless APIs — except the browsing document itself.
  function isNonDownloadablePageURL(url, mediaMIME) {
    if (!url || typeof url !== "string") return false;
    // Current page or iframe parent (document.referrer), including query
    // variants — never a stream even when MIME is stamped video/mp4.
    if (urlsShareDocumentPath(location.href, url)) return true;
    if (document.referrer && urlsShareDocumentPath(document.referrer, url))
      return true;
    if (looksLikeMedia(url)) return false;
    try {
      var parsed = new URL(url, location.href);
      if (/\/(?:new)?embed(?:\/|$)/i.test(parsed.pathname || "")) return true;
      return !mediaMIME && parsed.origin === location.origin;
    } catch (e) {
      return false;
    }
  }

  function shouldRejectCandidate(url, source, mediaMIME) {
    if (!url || isPlayerAssetURL(url)) return true;
    if (SSR_PLACEHOLDER_PATH_RE.test(url)) return true;
    if (isForbiddenDownloadURL(url)) return true;
    // Opaque playlists can use an image suffix (cliphot XOR data.png).
    // Streamc playlists already exclude image paths, so this does not keep
    // poster pngs or PNG-disguised segments.
    if (
      IMAGE_EXT_RE.test(urlPathAndSearch(url)) &&
      !mediaMIME &&
      !isOpaquePlaylistURL(url)
    )
      return true;
    if (isNonDownloadablePageURL(url, mediaMIME)) return true;
    return !!(
      Object.prototype.hasOwnProperty.call(NETWORK_SOURCES, source) &&
      !looksLikeMedia(url) &&
      !mediaMIME
    );
  }

  function mediaShape(url, mimeType) {
    var lower = url.toLowerCase();
    var path = "";
    try {
      path = new URL(url, location.href).pathname.toLowerCase();
    } catch (e) {}
    // Classify HLS/DASH from this URL's path / known stream APIs / MIME — never
    // from a nested `.m3u8`/`.mpd` that only appears inside another query value.
    var isHLS =
      /\.m3u8\/?$/i.test(path) ||
      /\.m3u8\/stream-plain(?:\/|$)/i.test(path) ||
      /\/media=hls[^/]*\//i.test(lower) ||
      /\/api\/stream\?/i.test(lower) ||
      isInlineHLSDataURL(url) ||
      isExtensionlessManifestURL(url) ||
      units.hh3d.isStreamURL(url) ||
      isOpaquePlaylistURL(url) ||
      /mpegurl|m3u8/.test(mimeType);
    var isManifest = /\.mpd\/?$/i.test(path) || /dash\+xml/.test(mimeType);
    return {
      lower: lower,
      path: path,
      isHLS: isHLS,
      mediaType: isHLS ? "hls" : isManifest ? "manifest" : "unknown",
      progressive:
        !isHLS &&
        (PROGRESSIVE_MEDIA_RE.test(path) ||
          (/^(?:video|audio)\//.test(mimeType) && !isHLS && !isManifest)),
    };
  }

  function applyQualityRank(candidate, lower) {
    QUALITY_NAMES.some(function (name, index) {
      if (lower.indexOf(name) !== -1) {
        candidate.qualityRank = index;
        return true;
      }
      return false;
    });
  }

  function applyAdapterPolicies(candidate) {
    siteAdapters.forEach(function (adapter) {
      try {
        if (adapter.match() && typeof adapter.opts.classifyURL === "function") {
          var policy = adapter.opts.classifyURL(candidate);
          if (policy && typeof policy === "object")
            Object.assign(candidate, policy);
        }
      } catch (e) {}
    });
  }

  function classifyCandidate(url, source, hints, unwrapDepth) {
    var depth = typeof unwrapDepth === "number" ? unwrapDepth : 0;
    var resolved = normalizeURL(url);
    var mimeType =
      hints && typeof hints.mimeType === "string"
        ? hints.mimeType.toLowerCase()
        : "";
    // Live HTMLMediaElement.duration is Infinity — not a downloadable asset.
    if (hints && isLiveMediaDuration(hints.duration)) return null;
    var duration =
      hints &&
      typeof hints.duration === "number" &&
      isFinite(hints.duration) &&
      hints.duration >= 0
        ? hints.duration
        : null;
    var mediaMIME = mediaMIMEType(mimeType);
    // Tracker/progress wrappers embed the real playlist in `?url=` / `?src=`.
    // Promote that nested stream before ranking so beacons cannot win as
    // false progressive downloads. If a nested media URL exists but fails
    // classification, do not fall back to the wrapper itself.
    if (resolved && depth < 2) {
      var nestedStream = nestedStreamURLFromWrapper(resolved);
      if (nestedStream && nestedStream !== resolved) {
        return classifyCandidate(nestedStream, source, hints, depth + 1);
      }
    }
    if (resolved) resolved = stripPlayerStreamingParams(resolved);
    noteHLSPlaylistDirectory(resolved);
    // Cross-origin / opaque CDNs: reaching classification is enough media
    // signal (no extension required). shouldRejectCandidate still drops
    // HTML pages (current/referrer path, embeds, same-origin without MIME),
    // player assets, ads, and evidence-less network sources.
    if (shouldRejectCandidate(resolved, source, mediaMIME)) return null;

    var media = mediaShape(resolved, mimeType);
    var lower = media.lower;
    var isHLS = media.isHLS;
    var candidate = {
      url: resolved,
      source: source || "unknown",
      pageTitle: pageSuggestedTitle(),
      sitePriority: 0,
      priority: Object.prototype.hasOwnProperty.call(sourcePriorities, source)
        ? sourcePriorities[source]
        : 20,
      mediaType: media.mediaType,
      progressive: media.progressive,
      preview:
        /_preview\.mp4(?:[/?#]|$)/i.test(lower) ||
        PREVIEW_MEDIA_RE.test(media.path),
      duration: duration,
      shortDuration: false,
      sameSite: pageAndCandidateShareSite(resolved),
      qualityRank: 100,
      replaceActive: false,
      preservePreviousAsFallback: false,
      preferNewest: false,
    };

    if (
      isHLSInitSegmentURL(resolved) ||
      isHLSTransportSegmentURL(resolved, mimeType)
    ) {
      candidate.sitePriority = 5;
      candidate.progressive = false;
      candidate.deferNative = true;
    } else if (decorateSiteCandidate(candidate, { isHLS: isHLS })) {
      // Site unit ranking pins (e.g. twimg progressive / master / demuxed).
      // Units may set skipCoreQualityRank when they own qualityRank.
    } else if (isHLS && isHLSMediaPlaylistURL(resolved)) {
      candidate.sitePriority = -6;
      candidate.preferNewest = true;
    }

    if (!candidate.skipCoreQualityRank) applyQualityRank(candidate, lower);
    delete candidate.skipCoreQualityRank;
    applyAdapterPolicies(candidate);
    // A player may expose its short teaser before the real media URL. Ranking
    // alone is unsafe when the full stream is delayed or never observed: the
    // teaser would otherwise still cross the native bridge and be downloaded.
    if (candidate.preview) {
      candidate.sitePriority = Math.max(candidate.sitePriority, 5);
      candidate.replaceActive = false;
      candidate.deferNative = true;
    }
    if (CDNSOLUTIONS_THUMB_RE.test(resolved)) {
      candidate.sitePriority = Math.max(candidate.sitePriority, 5);
      candidate.progressive = false;
      candidate.preview = true;
      candidate.replaceActive = false;
      candidate.deferNative = true;
    }
    // A finite sub-10-second media-element duration is commonly a poster,
    // teaser, or player placeholder. Defer it so a real stream observed by
    // the player can win; unknown durations remain eligible. Live (Infinity)
    // is rejected earlier via isLiveMediaDuration.
    if (
      duration !== null &&
      duration < SHORT_MEDIA_DURATION_SECONDS &&
      (source === "media-src" ||
        source === "media-play" ||
        source === "media-event" ||
        source === "video-element" ||
        source === "data-attr")
    ) {
      candidate.shortDuration = true;
      candidate.preview = true;
      candidate.sitePriority = Math.max(candidate.sitePriority, 5);
      candidate.replaceActive = false;
      candidate.deferNative = true;
    }
    // Declarative adapter opt-in for CDNs that validate the detecting player
    // frame rather than the outer page. Resolve it here so future site rules
    // only need `useFrameReferer: true` and native receives the usual hint.
    if (candidate.useFrameReferer && !candidate.refererHint) {
      try {
        var frameURL = new URL(location.href);
        if (frameURL.protocol === "http:" || frameURL.protocol === "https:") {
          candidate.refererHint = frameURL.href;
        }
      } catch (e) {}
    }
    delete candidate.useFrameReferer;
    // Prefer iframe/player Referer only for Abyss CDN shapes that 403 on embedder Referer.
    // Do not use isAbyssStreamURL here — it matches generic .mp4 / GCS.
    if (!candidate.refererHint && units.abyss.needsPlayerReferer(resolved)) {
      candidate.refererHint = units.abyss.playerReferer();
    }
    applyAssemblyDownloadHints(candidate);
    return candidate;
  }

  function scan(add) {
    if (add === post) flushPendingMediaCandidates();
    function countedAdd(url, source) {
      try {
        add(url, source);
      } catch (e) {}
    }
    try {
      runSiteAdapters(countedAdd);
      runGeneralCollectors(countedAdd);
    } catch (e) {}
  }

  function post(url, source, hints) {
    if (isYoutubeHostPage()) return false;
    if (units.abyss.shouldSkipNonSoraURL(url)) return false;
    if (typeof url === "string" && /\.mp4#/i.test(url)) {
      url = url.split("#")[0];
    }
    var candidate = classifyCandidate(url, source, hints);
    if (!candidate) return false;
    candidate.pageURL = location.href;
    // Deferred prerolls must not enter pending (they only spam scans and can
    // never win video_loaded / panel). sendCandidate would no-op anyway.
    if (candidate.deferNative) return false;
    // Hold until a media surface exists, except config-first playlists
    // (VK/OK / PhimHDC Edge / ssplay) which can appear before <video> mounts.
    var hasMedia = pageHasMediaElement();
    if (!hasMedia && !isConfigFirstPlaylist(candidate.url || "")) {
      pendingMediaCandidates[candidate.url] = candidate;
      return false;
    }
    flushPendingMediaCandidates();
    sendCandidate(candidate);
    return true;
  }

  function sendCandidate(candidate) {
    if (candidate.deferNative) return;
    queueBestNativeCandidate(candidate);
  }

  function flushPendingMediaCandidates() {
    if (!pageHasMediaElement()) return;
    var pending = pendingMediaCandidates;
    pendingMediaCandidates = {};
    Object.keys(pending).forEach(function (url) {
      sendCandidate(pending[url]);
    });
  }

  // ===========================================================================
  // §5 Domain units — each `units.*` object owns helpers + collectors
  // (complex sites + policy-only sites; no separate collectors section)
  // ===========================================================================

  var units = {};
  var attachStreamfreeHarvestToHlsInstance = function (hls) {};
  var configureAssembledHarvest = function (config) {};

  // ---------------------------------------------------------------------------
  // Unit: Google Drive — `/videoplayback` UMP sanitize + silent-download fix
  // Public: isHostPage, isPlaybackURL, isYouTubePlaybackURL,
  //         stripPlayerStreamingParams, playbackKind, contentIdKey,
  //         decorateCandidate, preferredDownloadCandidate, preferElementSources
  // ---------------------------------------------------------------------------
  units.googleDrive = (function () {
    // Drive preview CDN (`*.drive.google.com`) and shared Google player CDN
    // (`*.googlevideo.com`) both expose ranged UMP `/videoplayback` URLs.
    // Gate downloads on `source=` (`webdrive` ok, `youtube` forbidden) — not
    // on `c=WEB_EMBEDDED_PLAYER`, which Drive embeds also set.
    var PLAYBACK_CDN_HOSTS = ["drive.google.com", "googlevideo.com"];
    // Unsigned player ephemerals. Keep signed `sparams` / `lsparams` intact.
    var PLAYER_STREAMING_QUERY_KEYS = {
      range: true,
      ump: true,
      rn: true,
      rbuf: true,
      alr: true,
      srfvp: true,
      cpn: true,
    };
    // Progressive muxed A/V itags (not adaptive video-only / audio-only).
    var MUXED_ITAGS = {
      18: true,
      22: true,
      37: true,
      38: true,
      59: true,
      78: true,
      82: true,
      83: true,
      84: true,
      85: true,
    };
    // Adaptive audio-only itags (mime may be absent on some CDN copies).
    var AUDIO_ITAGS = {
      139: true,
      140: true,
      141: true,
      249: true,
      250: true,
      251: true,
      256: true,
      258: true,
    };

    function isHostPage() {
      return hostMatches(SITE_HOSTS.googleDrivePages);
    }

    function isPlaybackURL(url) {
      if (!url || typeof url !== "string") return false;
      try {
        var parsed = new URL(url, location.href);
        if (!hostnameMatches(parsed.hostname, PLAYBACK_CDN_HOSTS)) return false;
        var path = (parsed.pathname || "").replace(/\/+$/, "");
        return (path.split("/").pop() || "").toLowerCase() === "videoplayback";
      } catch (e) {
        return false;
      }
    }

    function queryValue(url, key) {
      if (!url || !key) return "";
      try {
        var parsed = new URL(url, location.href);
        return parsed.searchParams.get(key) || "";
      } catch (e) {
        return "";
      }
    }

    // Host-page YouTube gating misses third-party embeds (DDG, …) on googlevideo.
    function isYouTubePlaybackURL(url) {
      if (!isPlaybackURL(url)) return false;
      return queryValue(url, "source").toLowerCase() === "youtube";
    }

    function contentIdKey(url) {
      if (!isPlaybackURL(url)) return "";
      return queryValue(url, "id") || "";
    }

    // muxed | video-only | audio-only | "" (unknown / not playback).
    function playbackKind(url) {
      if (!isPlaybackURL(url)) return "";
      var mime = String(queryValue(url, "mime") || "").toLowerCase();
      var itag = String(queryValue(url, "itag") || "");
      if (mime.indexOf("audio/") === 0 || AUDIO_ITAGS[itag]) return "audio-only";
      if (MUXED_ITAGS[itag]) return "muxed";
      if (mime.indexOf("video/") === 0 || itag) return "video-only";
      return "";
    }

    // Strip unsigned `/videoplayback` player ephemerals (`range`, `ump`, …).
    function stripPlayerStreamingParams(url) {
      if (!url || typeof url !== "string") return url;
      if (!isPlaybackURL(url)) return url;
      return absoluteURLByDroppingQueryParts(url, function (key) {
        return !!PLAYER_STREAMING_QUERY_KEYS[String(key).toLowerCase()];
      });
    }

    function decorateCandidate(candidate, opts) {
      if (!candidate || !candidate.url || !isPlaybackURL(candidate.url)) {
        return false;
      }
      var kind = playbackKind(candidate.url);
      if (kind === "muxed") {
        candidate.sitePriority = -10;
        candidate.priority = 0;
        candidate.progressive = true;
        candidate.replaceActive = true;
        return true;
      }
      if (kind === "video-only") {
        // Demote like demuxed HLS leaves — silent alone.
        candidate.sitePriority = 4;
        return true;
      }
      if (kind === "audio-only") {
        candidate.sitePriority = 6;
        candidate.replaceActive = false;
        return true;
      }
      return false;
    }

    function withoutCompanionAudio(candidate) {
      if (!candidate || !candidate.companionAudioURL) return candidate;
      var cleaned = Object.assign({}, candidate);
      delete cleaned.companionAudioURL;
      return cleaned;
    }

    // Savior must not fetch mid-stream UMP/range fragments as the download URL.
    function withStrippedPlaybackURL(candidate) {
      if (!candidate || !candidate.url) return candidate;
      var cleaned = stripPlayerStreamingParams(candidate.url);
      if (!cleaned || cleaned === candidate.url) return candidate;
      return Object.assign({}, candidate, { url: cleaned });
    }

    function forSaviorDownload(candidate) {
      return withoutCompanionAudio(withStrippedPlaybackURL(candidate));
    }

    function pickBestSibling(list, family, wantKind, isBetter) {
      var best = null;
      for (var i = 0; i < list.length; i++) {
        var other = list[i];
        if (!other || !other.url || !isPlaybackURL(other.url)) continue;
        if (isYouTubePlaybackURL(other.url)) continue;
        if (contentIdKey(other.url) !== family) continue;
        if (playbackKind(other.url) !== wantKind) continue;
        if (
          !best ||
          (typeof isBetter === "function" ? isBetter(other, best) : true)
        ) {
          best = other;
        }
      }
      return best;
    }

    function preferredDownloadCandidate(candidate, siblings, isBetter) {
      if (!candidate || !candidate.url || !isPlaybackURL(candidate.url)) {
        return candidate;
      }
      // YouTube leaves are forbidden; never upgrade or attach companions.
      if (isYouTubePlaybackURL(candidate.url)) {
        return withoutCompanionAudio(candidate);
      }
      var kind = playbackKind(candidate.url);
      var family = contentIdKey(candidate.url);
      // Adaptive audio can win video_loaded on blob MSE; upgrade like video-only.
      if ((kind === "video-only" || kind === "audio-only") && family) {
        var list = siblings || [];
        var bestMuxed = pickBestSibling(list, family, "muxed", isBetter);
        if (bestMuxed) return forSaviorDownload(bestMuxed);
        // Pair video + audio leaves; audio-as-primary becomes video + self companion.
        var video =
          kind === "video-only"
            ? candidate
            : pickBestSibling(list, family, "video-only", isBetter);
        var audio =
          kind === "audio-only"
            ? candidate
            : pickBestSibling(list, family, "audio-only", isBetter);
        if (video && video.url && audio && audio.url) {
          return Object.assign({}, withStrippedPlaybackURL(video), {
            companionAudioURL: stripPlayerStreamingParams(audio.url),
          });
        }
      }
      // Muxed / unpaired adaptive / no family: strip ephemerals for Savior.
      return forSaviorDownload(candidate);
    }

    // When live currentSrc is an adaptive leaf but preferSiteDownloadCandidate
    // already upgraded the fallback, swap the single element source to that URL.
    function preferElementSources(sources, candidate, opts) {
      opts = opts || {};
      var list = sources || [];
      if (
        !candidate ||
        !candidate.url ||
        !isPlaybackURL(candidate.url) ||
        isYouTubePlaybackURL(candidate.url) ||
        list.length !== 1 ||
        !list[0] ||
        list[0].url === candidate.url
      ) {
        return list;
      }
      return [
        {
          url: candidate.url,
          title: list[0].title || "Auto",
          type: opts.mediaKind || list[0].type || "video",
          mimeType: opts.mimeType || list[0].mimeType,
        },
      ];
    }

    return {
      isHostPage: isHostPage,
      isPlaybackURL: isPlaybackURL,
      isYouTubePlaybackURL: isYouTubePlaybackURL,
      stripPlayerStreamingParams: stripPlayerStreamingParams,
      playbackKind: playbackKind,
      contentIdKey: contentIdKey,
      decorateCandidate: decorateCandidate,
      preferredDownloadCandidate: preferredDownloadCandidate,
      preferElementSources: preferElementSources,
    };
  })();

  // ---------------------------------------------------------------------------
  // Unit: Live cam pages / doppiocdn (Stripchat, xHamsterLive, …)
  // Public: isHostPage, isLiveCamPlaylistURL
  // ---------------------------------------------------------------------------
  units.liveCam = (function () {
    // Stripchat-family live CDN. Masters/variants are open-ended LL-HLS and
    // must not become Savior / panel download targets.
    var CDN_HOST_RE = /(?:^|\.)doppiocdn\.(?:org|com|net)$/i;

    function isHostPage() {
      return hostMatches(SITE_HOSTS.liveCamPlayers);
    }

    function isLiveCamPlaylistURL(url) {
      if (!url || typeof url !== "string") return false;
      try {
        var parsed = new URL(url, location.href);
        if (!CDN_HOST_RE.test(parsed.hostname)) return false;
        return (
          /\.m3u8\/?$/i.test(parsed.pathname) ||
          /\/(?:b-hls-\d+|hls)\//i.test(parsed.pathname)
        );
      } catch (e) {
        return false;
      }
    }

    return {
      isHostPage: isHostPage,
      isLiveCamPlaylistURL: isLiveCamPlaylistURL,
    };
  })();

  // ---------------------------------------------------------------------------
  // Unit: Forum — XenForo-style message wrappers, scoped multi-video threads
  // Public: containerCore, isMediaPage, forEachMediaReference
  // ---------------------------------------------------------------------------
  units.forum = (function () {
    function forumScopedSelector(containers, suffix) {
      return containers
        .split(", ")
        .map(function (container) {
          return container + " " + suffix;
        })
        .join(", ");
    }
    var FORUM_MEDIA_CONTAINER_CORE =
      ".message-body, .bbMediaWrapper, .bbWrapper";
    var FORUM_MEDIA_LINK_SELECTOR = forumScopedSelector(
      FORUM_MEDIA_CONTAINER_CORE,
      "a[href]"
    );
    var FORUM_MEDIA_DATA_ATTRS = ["data-url", "data-video-url", "data-file"];
    var FORUM_MEDIA_DATA_SELECTOR = FORUM_MEDIA_DATA_ATTRS.map(function (attr) {
      return forumScopedSelector(FORUM_MEDIA_CONTAINER_CORE, "[" + attr + "]");
    }).join(", ");
    var FORUM_MEDIA_IFRAME_SELECTOR = forumScopedSelector(
      FORUM_MEDIA_CONTAINER_CORE,
      "iframe[src]"
    );
    var FORUM_MEDIA_VIDEO_SELECTOR = forumScopedSelector(
      FORUM_MEDIA_CONTAINER_CORE,
      "video"
    );
    function isForumMediaPage() {
      return (
        /(?:^|\.)rphang\./i.test(location.hostname || "") ||
        !!document.querySelector(FORUM_MEDIA_CONTAINER_CORE)
      );
    }
    function forEachForumMediaReference(onReference) {
      if (!isForumMediaPage()) return;
      try {
        document
          .querySelectorAll(FORUM_MEDIA_VIDEO_SELECTOR)
          .forEach(function (v) {
            onReference(v.currentSrc || v.src, "message-video");
            v.querySelectorAll("source[src]").forEach(function (s) {
              onReference(s.src, "message-video");
            });
          });
        document
          .querySelectorAll(FORUM_MEDIA_IFRAME_SELECTOR)
          .forEach(function (f) {
            onReference(f.src, "message-iframe");
          });
        document
          .querySelectorAll(FORUM_MEDIA_LINK_SELECTOR)
          .forEach(function (a) {
            onReference(a.href, "message-link");
          });
        document
          .querySelectorAll(FORUM_MEDIA_DATA_SELECTOR)
          .forEach(function (node) {
            FORUM_MEDIA_DATA_ATTRS.forEach(function (attr) {
              onReference(
                node.getAttribute && node.getAttribute(attr),
                "message-data"
              );
            });
          });
      } catch (e) {}
    }

    function collectXenForoForumCandidates(add) {
      forEachForumMediaReference(function (url, source) {
        if (!url) return;
        if (source === "message-video") {
          add(url, source);
          return;
        }
        if (looksLikeMedia(url)) add(url, source);
      });
    }
    // Forum / message boards (XenForo-style wrappers) — only when present
    registerAdapter(
      function () {
        return isForumMediaPage();
      },
      function (add) {
        collectXenForoForumCandidates(add);
      },
      {
        classifyURL: function (candidate) {
          if (/attachment-files/i.test(candidate.url)) {
            return {
              sitePriority: -10,
              progressive: true,
              // Keep every attachment in postedNativeCandidatesByUrl; do not
              // displace other videos on multi-embed forum threads.
              replaceActive: false,
            };
          }
          return null;
        },
      }
    );
    return {
      containerCore: FORUM_MEDIA_CONTAINER_CORE,
      isMediaPage: isForumMediaPage,
      forEachMediaReference: forEachForumMediaReference,
    };
  })();

  // ---------------------------------------------------------------------------
  // Unit: Audio story players (Nhất Truyện) — Web Audio / MSE without <audio>
  // Public: isHostPage, pageHasMedia
  // ---------------------------------------------------------------------------
  units.audioStory = (function () {
    function isAudioStoryHostPage() {
      return hostMatches(SITE_HOSTS.audioStoryPlayers);
    }
    // Player shell appears only after the user starts playback — does not
    // auto-start. Used so pageHasMediaElement can open downloads without a
    // DOM <audio>/<video> node.
    function pageHasAudioStoryMedia() {
      if (!isAudioStoryHostPage()) return false;
      try {
        return !!document.querySelector(".player-shell");
      } catch (e) {
        return false;
      }
    }
    return {
      isHostPage: isAudioStoryHostPage,
      pageHasMedia: pageHasAudioStoryMedia,
    };
  })();

  // ---------------------------------------------------------------------------
  // Unit: NCT (nhaccuatui.com) — 0×0 <audio> still needs panel bind on play
  // Public: isHostPage
  // ---------------------------------------------------------------------------
  units.nct = (function () {
    return {
      isHostPage: function () {
        return hostMatches(SITE_HOSTS.nctPages);
      },
    };
  })();

  // ---------------------------------------------------------------------------
  // Unit: VK / OK player — signed playlist before <video>
  // VK `/video_ext.php` + watch `/video(-){oid}_{id}` (vk.com / vk.ru /
  // vkvideo.ru) + OK `/videoembed/{id}` (shared okcdn / vkuser CDN).
  // Public: isEmbedHostPage, isWatchPlayerPage, isEmbedPlaylist, isPrerollURL,
  //   decorateCandidate, preferredDownloadCandidate, preferredPanelCandidate,
  //   preferElementSources, ensureShadowPlayersTracked, trackMediaElement,
  //   install
  // ---------------------------------------------------------------------------
  units.vk = (function () {
    // Signed HLS may appear in config before <video> mounts (OK data-options
    // hlsManifestUrl; vkvideo.ru watch playerService files + open-shadow MSE).
    // Config-first gate lets that playlist through; unrelated URLs wait.
    // Query: mid+expires (VK) or cmd=videoPlayerCdn+expires (OK / modern VK).

    // /video-117967971_456239270 or /video123_456 (optional trailing slash).
    function isWatchPath() {
      return /^\/video-?\d+_\d+\/?$/i.test(location.pathname || "");
    }

    // Embed + watch player frames (not all of vk.com). Name kept for call sites.
    function isEmbedHostPage() {
      if (!hostMatches(SITE_HOSTS.vkEmbedPages)) return false;
      var path = location.pathname || "";
      if (path === "/video_ext.php" || /^\/videoembed\//i.test(path)) {
        return true;
      }
      // OK only serves MegaPlayer under /videoembed/ — never treat its
      // /video-… paths as VK watch pages.
      return !hostMatches(["ok.ru", "odnoklassniki.ru"]) && isWatchPath();
    }

    // Watch pages only (not /video_ext.php / /videoembed/). OK excluded via
    // isEmbedHostPage.
    function isWatchPlayerPage() {
      return isEmbedHostPage() && isWatchPath();
    }

    function isVKMediaHost(hostname) {
      var host = String(hostname || "");
      return (
        /^vkvd\d+\.okcdn\.ru$/i.test(host) || /(?:^|\.)vkuser\.net$/i.test(host)
      );
    }

    function decodeVKEscapes(text) {
      return String(text || "")
        .replace(/\\u002f/gi, "/")
        .replace(/\\u0026/gi, "&")
        .replace(/\\\//g, "/");
    }

    function absoluteMediaURL(raw) {
      if (!raw || typeof raw !== "string") return "";
      var cleaned = decodeVKEscapes(raw).replace(/^\/\//, "https://");
      return absoluteURL(cleaned) || "";
    }

    function isEmbedPlaylist(url) {
      if (!isEmbedHostPage()) return false;
      try {
        var parsed = new URL(url, location.href);
        if (
          !isVKMediaHost(parsed.hostname) ||
          !/\/video\.m3u8\/?$/i.test(parsed.pathname) ||
          !parsed.searchParams.has("expires")
        ) {
          return false;
        }
        // VK mid+expires; OK / modern VK cmd=videoPlayerCdn+expires.
        var cmd = (parsed.searchParams.get("cmd") || "").toLowerCase();
        return parsed.searchParams.has("mid") || cmd === "videoplayercdn";
      } catch (e) {
        return false;
      }
    }

    // Interim progressive / creatives on VK/OK CDN hosts — never the signed HLS.
    function isPrerollURL(url) {
      if (!isEmbedHostPage() || !url || typeof url !== "string") return false;
      if (isEmbedPlaylist(url)) return false;
      try {
        return isVKMediaHost(new URL(url, location.href).hostname);
      } catch (e) {
        return false;
      }
    }

    function bestEmbedPlaylist(siblings, isBetter) {
      var best = null;
      for (var i = 0; i < (siblings || []).length; i++) {
        var sibling = siblings[i];
        if (!sibling || !isEmbedPlaylist(sibling.url)) continue;
        if (!best || (isBetter && isBetter(sibling, best))) best = sibling;
      }
      return best;
    }

    function decorateCandidate(candidate) {
      if (!candidate || !candidate.url || !isEmbedHostPage()) return false;
      if (isEmbedPlaylist(candidate.url)) {
        candidate.sitePriority = Math.min(candidate.sitePriority || 0, -12);
        candidate.mediaType = "hls";
        candidate.progressive = false;
        candidate.replaceActive = true;
        return true;
      }
      if (isPrerollURL(candidate.url)) {
        candidate.preview = true;
        candidate.sitePriority = Math.max(candidate.sitePriority || 0, 8);
        candidate.replaceActive = false;
        candidate.deferNative = true;
        return true;
      }
      return false;
    }

    // Single-video player frame. Always bind the signed playlist to the panel
    // when we have one — element currentSrc is often interim progressive,
    // blob/MSE, or empty while Savior already listed the HLS.
    function preferredPanelCandidate(element, siblings, isBetter) {
      if (!element || !isEmbedHostPage()) return null;
      return bestEmbedPlaylist(siblings, isBetter);
    }

    // Same playlist preference for Savior / download upgrades.
    function preferredDownloadCandidate(candidate, siblings, isBetter) {
      if (!candidate || !isEmbedHostPage()) return null;
      var best = bestEmbedPlaylist(siblings, isBetter);
      if (!best || best.url === candidate.url) return null;
      return best;
    }

    // Prefer the signed playlist over interim element currentSrc so the media
    // panel download button gets a durable HLS source (Savior already has it).
    function preferElementSources(sources, preferred, opts) {
      if (!preferred || !isEmbedPlaylist(preferred.url)) return sources || [];
      if (isForbiddenDownloadURL(preferred.url)) return sources || [];
      var mediaKind =
        opts && opts.mediaKind === "audio" ? "audio" : "video";
      var mimeType =
        (opts && opts.mimeType) ||
        mimeTypeForCandidate(preferred) ||
        "application/vnd.apple.mpegurl";
      return [
        {
          url: preferred.url,
          title: preferred.mediaType === "hls" ? "HLS" : "Auto",
          type: mediaKind,
          mimeType: mimeType,
        },
      ];
    }

    function addStreamURL(add, raw, source) {
      var resolved = absoluteMediaURL(raw);
      if (!resolved || resolved.indexOf("http") !== 0) return false;
      // Only signed /video.m3u8 — skips progressive, creatives, nested leaves.
      if (!isEmbedPlaylist(resolved)) return false;
      add(resolved, source || "script");
      return true;
    }

    function collectFromFilesObject(files, add, source) {
      if (!files || typeof files !== "object") return 0;
      var found = 0;
      Object.keys(files).forEach(function (key) {
        var value = files[key];
        if (typeof value !== "string") return;
        // Harvest playlist keys only — mp4_NNN on vkuser is extensionless and
        // ranks as progressive, which displaces the feature HLS.
        if (!/^(?:hls|hls_)/i.test(key) && value.indexOf(".m3u8") === -1) {
          return;
        }
        if (addStreamURL(add, value, source)) found++;
      });
      return found;
    }

    function walkPrefetchNode(node, add, source, depth) {
      if (!node || depth > 6) return 0;
      var found = 0;
      if (Array.isArray(node)) {
        for (var i = 0; i < node.length; i++) {
          found += walkPrefetchNode(node[i], add, source, depth + 1);
        }
        return found;
      }
      if (typeof node !== "object") return 0;
      if (node.files) {
        found += collectFromFilesObject(node.files, add, source);
      }
      // Older playerParams.params[0] put hls directly on the object.
      if (typeof node.hls === "string" && addStreamURL(add, node.hls, source)) {
        found++;
      }
      // Known containers only — avoid walking the entire prefetch graph.
      var nest = ["response", "items", "data", "result", "params"];
      for (var n = 0; n < nest.length; n++) {
        var child = node[nest[n]];
        if (child && typeof child === "object") {
          found += walkPrefetchNode(child, add, source, depth + 1);
        }
      }
      return found;
    }

    function collectFromLivePrefetch(add) {
      try {
        var cur = window.cur;
        if (!cur) return 0;
        var found = 0;
        if (cur.apiPrefetchCache) {
          found += walkPrefetchNode(
            cur.apiPrefetchCache,
            add,
            "script",
            0
          );
        }
        if (cur.playerParams) {
          found += walkPrefetchNode(cur.playerParams, add, "script", 0);
        }
        return found;
      } catch (e) {
        return 0;
      }
    }

    function harvestPlaylistText(add, text, source) {
      if (!text) return;
      var decoded = decodeVKEscapes(text);

      // "hls" / "hls_ondemand" / "hlsManifestUrl"
      var hlsKeyRe =
        /"hls(?:ManifestUrl|_[a-z0-9]+)?"\s*:\s*"(https?:[^"]+)"/gi;
      var hm;
      while ((hm = hlsKeyRe.exec(decoded)) !== null) {
        addStreamURL(add, hm[1], source);
      }

      // Signed CDN playlist even when not under an "hls" key.
      var playlistRe =
        /https?:\/\/(?:vkvd\d+\.okcdn\.ru|(?:[\w-]+\.)?vkuser\.net)\/[^"'\s]*video\.m3u8[^"'\s]*/gi;
      var om;
      while ((om = playlistRe.exec(decoded)) !== null) {
        addStreamURL(add, om[0], source);
      }
    }

    function collectFromInlineScripts(add) {
      // Regex only — JSON.parse of nested playerParams almost never works.
      // Live cur.* is handled by collectFromLivePrefetch.
      document.querySelectorAll("script:not([src])").forEach(function (s) {
        harvestPlaylistText(add, s.textContent || "", "script");
      });
    }

    // OK MegaPlayer: hlsManifestUrl in data-options (core mutation observer
    // attributeFilter includes data-options so async writes rescan).
    function collectFromPlayerDataOptions(add) {
      document.querySelectorAll("[data-options]").forEach(function (el) {
        var raw = el.getAttribute("data-options") || "";
        if (!raw || raw.toLowerCase().indexOf("m3u8") === -1) return;
        harvestPlaylistText(add, raw, "data-attr");
      });
    }

    // Watch: current-item files.hls via React context above the player host
    // (videoConfig.videos[] also holds recommendations — do not harvest it).
    // Same hosts for fiber harvest and open-shadow video.player-media tracking.
    var WATCH_PLAYER_HOST_SEL =
      ".shadow-root-container, [class*='VideoPlayer__player']";

    function playerHostScore(host) {
      try {
        var el =
          host.shadowRoot &&
          host.shadowRoot.querySelector("video.player-media");
        if (!el) return 0;
        // Prefer playing, then largest — avoid sidebar mini-players.
        return (
          (!el.paused && !el.ended ? 1e9 : 0) +
          (el.clientWidth || 0) * (el.clientHeight || 0)
        );
      } catch (e) {
        return 0;
      }
    }

    function reactFiberOf(node) {
      if (!node) return null;
      for (var key in node) {
        if (
          key.indexOf("__reactFiber$") === 0 ||
          key.indexOf("__reactInternalInstance$") === 0
        ) {
          return node[key];
        }
      }
      return null;
    }

    function playerServiceFromFiber(fiber) {
      for (var depth = 0; fiber && depth < 60; fiber = fiber.return, depth++) {
        var props = fiber.memoizedProps || fiber.pendingProps;
        var service = props && props.value && props.value.playerService;
        if (service) return service;
      }
      return null;
    }

    function findPlayerService() {
      var hosts = Array.prototype.slice.call(
        document.querySelectorAll(WATCH_PLAYER_HOST_SEL)
      );
      hosts.sort(function (a, b) {
        return playerHostScore(b) - playerHostScore(a);
      });
      for (var i = 0; i < hosts.length; i++) {
        for (
          var node = hosts[i], up = 0;
          node && up < 12;
          node = node.parentElement, up++
        ) {
          var service = playerServiceFromFiber(reactFiberOf(node));
          if (service) return service;
        }
      }
      return null;
    }

    function collectFromPlayerService(add) {
      try {
        var playerService = findPlayerService();
        var data =
          playerService &&
          playerService._video &&
          playerService._video._data;
        if (!data || !data.files) return 0;
        return collectFromFilesObject(data.files, add, "script");
      } catch (e) {
        return 0;
      }
    }

    // Open-shadow `video.player-media` misses light-DOM queries/observers.
    // Selector excludes the empty same-size shadow <video> sibling.
    // collectPageMediaElements calls ensure* then merges trackedMediaElements.
    function trackShadowVideosInHost(host) {
      if (!host || !host.shadowRoot) return;
      host.shadowRoot
        .querySelectorAll("video.player-media")
        .forEach(rememberTrackedMediaElement);
    }

    function ensureShadowPlayersTracked() {
      if (!isWatchPlayerPage()) return;
      try {
        document.querySelectorAll(WATCH_PLAYER_HOST_SEL).forEach(function (
          host
        ) {
          if (!host.shadowRoot) return;
          trackShadowVideosInHost(host);
          // Observe open-shadow childList so panel sees the MSE player as soon
          // as it mounts (not only on the next light-DOM / 5s Savior scan).
          if (isHooked(host.shadowRoot) || !window.MutationObserver) return;
          try {
            markHooked(host.shadowRoot);
            new MutationObserver(function () {
              ensureShadowPlayersTracked();
              try {
                scanForPanelMedia();
              } catch (scanErr) {}
            }).observe(host.shadowRoot, { childList: true, subtree: true });
          } catch (obsErr) {}
        });
      } catch (e) {}
    }

    // Watch-only: open-shadow nodes are not document.contains; embeds use DOM.
    // Also refresh host observers — play/src often races the first panel scan.
    function trackMediaElement(el) {
      if (!isWatchPlayerPage() || !el) return;
      if (el.tagName !== "VIDEO" && el.tagName !== "AUDIO") return;
      rememberTrackedMediaElement(el);
      ensureShadowPlayersTracked();
    }

    function collect(add) {
      if (!isEmbedHostPage()) return;
      if (isWatchPlayerPage()) {
        ensureShadowPlayersTracked();
        // Current-item playerService only (prefetch/inline carry recs). If the
        // fiber walk misses, network hooks still see /video.m3u8 on fetch.
        collectFromPlayerService(add);
        return;
      }
      collectFromLivePrefetch(add);
      collectFromInlineScripts(add);
      collectFromPlayerDataOptions(add);
    }

    registerAdapter(isEmbedHostPage, collect);

    return {
      isEmbedHostPage: isEmbedHostPage,
      isWatchPlayerPage: isWatchPlayerPage,
      isEmbedPlaylist: isEmbedPlaylist,
      isPrerollURL: isPrerollURL,
      decorateCandidate: decorateCandidate,
      preferredDownloadCandidate: preferredDownloadCandidate,
      preferredPanelCandidate: preferredPanelCandidate,
      preferElementSources: preferElementSources,
      ensureShadowPlayersTracked: ensureShadowPlayersTracked,
      trackMediaElement: trackMediaElement,
      install: function () {
        ensureShadowPlayersTracked();
      },
    };
  })();

  // ---------------------------------------------------------------------------
  // Unit: PhimHDC Edge — `__edgePlayBootstrap` shop HLS (tiktok.phimhdc.com)
  // Public: isHostPage, isPlaylistURL, isShopSegmentURL, decorateCandidate,
  //   preferredDownloadCandidate, preferredPanelCandidate, preferElementSources
  // ---------------------------------------------------------------------------
  units.phimhdcEdge = (function () {
    // `/embed/{id}` stamps __edgePlayBootstrap; nested /edgeplayer.html feeds
    // hls.js a blob: of that playlist (network hooks never see /hls/…/master).
    // Prefer signed HTTP master (absolute segment base); inline only as
    // fallback. Defer extensionless TikTok shop leaves.

    function isHostPage() {
      if (!hostMatches(SITE_HOSTS.phimhdcEdgePlayers)) return false;
      var path = location.pathname || "";
      return (
        /^\/embed\//i.test(path) || /^\/edgeplayer\.html\/?$/i.test(path)
      );
    }

    function readBootstrap() {
      try {
        var win = window;
        for (var depth = 0; depth < 4 && win; depth++) {
          var boot = win.__edgePlayBootstrap;
          if (boot && typeof boot === "object") return boot;
          if (!win.parent || win.parent === win) break;
          win = win.parent;
        }
      } catch (e) {}
      return null;
    }

    function isPlaylistURL(url) {
      if (!isHostPage() || !url || typeof url !== "string") return false;
      // Bootstrap-inline fallback when manifestUrl is missing.
      if (isInlineHLSDataURL(url)) return true;
      try {
        var parsed = new URL(url, location.href);
        if (!hostnameMatches(parsed.hostname, SITE_HOSTS.phimhdcEdgePlayers)) {
          return false;
        }
        return /\/hls\/[^/]+\/master\.m3u8\/?$/i.test(parsed.pathname || "");
      } catch (e) {
        return false;
      }
    }

    // Extensionless shop objects would otherwise rank as progressive.
    function isShopSegmentURL(url) {
      if (!isHostPage() || !url || typeof url !== "string") return false;
      try {
        var parsed = new URL(url, location.href);
        var host = parsed.hostname || "";
        if (
          !/(?:^|\.)tiktokcdn\.com$/i.test(host) &&
          !/(?:^|\.)ibyteimg\.com$/i.test(host)
        ) {
          return false;
        }
        return /\/(?:obj|origin)\/tos-/i.test(parsed.pathname || "");
      } catch (e) {
        return false;
      }
    }

    function bestPlaylist(siblings, isBetter) {
      var best = null;
      for (var i = 0; i < (siblings || []).length; i++) {
        var sibling = siblings[i];
        if (!sibling || !isPlaylistURL(sibling.url)) continue;
        if (!best || (isBetter && isBetter(sibling, best))) best = sibling;
      }
      return best;
    }

    function decorateCandidate(candidate) {
      if (!candidate || !candidate.url || !isHostPage()) return false;
      if (isPlaylistURL(candidate.url)) {
        // HTTP master (-13) outranks inline fallback (-12): absolute segment base.
        var pin = isInlineHLSDataURL(candidate.url) ? -12 : -13;
        candidate.sitePriority = Math.min(candidate.sitePriority || 0, pin);
        candidate.mediaType = "hls";
        candidate.progressive = false;
        candidate.replaceActive = true;
        // Shop leaves confuse AVAsset; assemble from the playlist.
        candidate.preferAssemblyBeforeAsset = true;
        return true;
      }
      if (isShopSegmentURL(candidate.url)) {
        candidate.preview = true;
        candidate.sitePriority = Math.max(candidate.sitePriority || 0, 8);
        candidate.replaceActive = false;
        candidate.deferNative = true;
        return true;
      }
      return false;
    }

    // Single-player embed/edge frame — bind harvested HLS over blob:/shop leaves.
    function preferredPanelCandidate(element, siblings, isBetter) {
      if (!element || !isHostPage()) return null;
      return bestPlaylist(siblings, isBetter);
    }

    function preferredDownloadCandidate(candidate, siblings, isBetter) {
      if (!candidate || !isHostPage()) return null;
      var best = bestPlaylist(siblings, isBetter);
      if (!best || best.url === candidate.url) return null;
      return best;
    }

    function preferElementSources(sources, preferred, opts) {
      if (!preferred || !isPlaylistURL(preferred.url)) return sources || [];
      if (isForbiddenDownloadURL(preferred.url)) return sources || [];
      var mediaKind =
        opts && opts.mediaKind === "audio" ? "audio" : "video";
      var mimeType =
        (opts && opts.mimeType) ||
        mimeTypeForCandidate(preferred) ||
        "application/vnd.apple.mpegurl";
      return [
        {
          url: preferred.url,
          title: preferred.mediaType === "hls" ? "HLS" : "Auto",
          type: mediaKind,
          mimeType: mimeType,
          preferHlsAssembly: true,
        },
      ];
    }

    function collect(add) {
      if (!isHostPage()) return;
      var boot = readBootstrap();
      if (!boot) return;
      // HTTP master when present (better segment base); else inline text.
      if (typeof boot.manifestUrl === "string" && boot.manifestUrl) {
        var abs = absoluteURL(boot.manifestUrl);
        if (abs && isPlaylistURL(abs)) {
          add(abs, "hdc-bootstrap");
          return;
        }
      }
      if (
        typeof boot.manifest === "string" &&
        looksLikeHLSPlaylistText(boot.manifest)
      ) {
        var inline = encodeInlineHLSPlaylist(boot.manifest);
        if (inline) add(inline, "hdc-bootstrap-inline");
      }
    }

    registerAdapter(isHostPage, collect);

    return {
      isHostPage: isHostPage,
      isPlaylistURL: isPlaylistURL,
      isShopSegmentURL: isShopSegmentURL,
      decorateCandidate: decorateCandidate,
      preferredDownloadCandidate: preferredDownloadCandidate,
      preferredPanelCandidate: preferredPanelCandidate,
      preferElementSources: preferElementSources,
      install: function () {},
    };
  })();

  // ---------------------------------------------------------------------------
  // Unit: ssplay — JW opaque `/ST/{id}.html` HLS (TikTok ad-CDN leaves)
  // Public: isHostPage, isPlaylistURL, isAssetSuffixPlaylistURL,
  //   isShopSegmentURL, decorateCandidate, preferredDownloadCandidate,
  //   preferredPanelCandidate, preferElementSources
  // ---------------------------------------------------------------------------
  units.ssplay = (function () {
    // JW `file` is `/ST/{id}.html` (text/html, body `#EXTM3U`); `<video>` is
    // blob:. Treat `/ST/…html` as opaque HLS; defer TikTok `.image` leaves.

    function isHostPage() {
      return (
        hostMatches(SITE_HOSTS.ssplayPlayers) &&
        /^\/v\//i.test(location.pathname || "")
      );
    }

    function isPlaylistURL(url) {
      if (!url || typeof url !== "string") return false;
      try {
        var parsed = new URL(url, location.href);
        if (!hostnameMatches(parsed.hostname, SITE_HOSTS.ssplayPlayers)) {
          return false;
        }
        return /\/ST\/[^/]+\.html\/?$/i.test(parsed.pathname || "");
      } catch (e) {
        return false;
      }
    }

    // Polyglot shop leaves would otherwise rank as progressive / noise.
    function isShopSegmentURL(url) {
      if (!isHostPage() || !url || typeof url !== "string") return false;
      try {
        var parsed = new URL(url, location.href);
        if (!/(?:^|\.)tiktokcdn\.com$/i.test(parsed.hostname || "")) {
          return false;
        }
        return /(?:\.image$|\/ad-site-i18n-)/i.test(parsed.pathname || "");
      } catch (e) {
        return false;
      }
    }

    function bestPlaylist(siblings, isBetter) {
      var best = null;
      for (var i = 0; i < (siblings || []).length; i++) {
        var sibling = siblings[i];
        if (!sibling || !isPlaylistURL(sibling.url)) continue;
        if (!best || (isBetter && isBetter(sibling, best))) best = sibling;
      }
      return best;
    }

    function decorateCandidate(candidate) {
      if (!candidate || !candidate.url || !isHostPage()) return false;
      if (isPlaylistURL(candidate.url)) {
        candidate.sitePriority = Math.min(candidate.sitePriority || 0, -13);
        candidate.mediaType = "hls";
        candidate.progressive = false;
        candidate.replaceActive = true;
        candidate.preferAssemblyBeforeAsset = true;
        return true;
      }
      if (isShopSegmentURL(candidate.url)) {
        candidate.preview = true;
        candidate.sitePriority = Math.max(candidate.sitePriority || 0, 8);
        candidate.replaceActive = false;
        candidate.deferNative = true;
        return true;
      }
      return false;
    }

    function preferredPanelCandidate(element, siblings, isBetter) {
      if (!element || !isHostPage()) return null;
      return bestPlaylist(siblings, isBetter);
    }

    function preferredDownloadCandidate(candidate, siblings, isBetter) {
      if (!candidate || !isHostPage()) return null;
      var best = bestPlaylist(siblings, isBetter);
      if (!best || best.url === candidate.url) return null;
      return best;
    }

    function preferElementSources(sources, preferred, opts) {
      if (!preferred || !isPlaylistURL(preferred.url)) return sources || [];
      if (isForbiddenDownloadURL(preferred.url)) return sources || [];
      var mediaKind =
        opts && opts.mediaKind === "audio" ? "audio" : "video";
      var mimeType =
        (opts && opts.mimeType) ||
        mimeTypeForCandidate(preferred) ||
        "application/vnd.apple.mpegurl";
      return [
        {
          url: preferred.url,
          title: preferred.mediaType === "hls" ? "HLS" : "Auto",
          type: mediaKind,
          mimeType: mimeType,
          preferHlsAssembly: true,
        },
      ];
    }

    return {
      isHostPage: isHostPage,
      isPlaylistURL: isPlaylistURL,
      // Core isPlayerAssetURL opt-out for `.html` opaque playlists.
      isAssetSuffixPlaylistURL: isPlaylistURL,
      isShopSegmentURL: isShopSegmentURL,
      decorateCandidate: decorateCandidate,
      preferredDownloadCandidate: preferredDownloadCandidate,
      preferredPanelCandidate: preferredPanelCandidate,
      preferElementSources: preferElementSources,
      // hookJWPlayer wraps setup / polls existing instances — no adapter needed.
      install: function () {
        if (!isHostPage()) return;
        units.playerHooks.hookJWPlayer();
      },
    };
  })();

  // ---------------------------------------------------------------------------
  // Unit: rophim — embed player stream API `/embed/{siteId}/{videoId}/stream`
  // Public: isPlaylistURL, decorateCandidate, preferredDownloadCandidate
  // ---------------------------------------------------------------------------
  units.rophim = (function () {
    // The iframe fetches `…/stream?tier=X&embed_token=…`. tier=clean is plain
    // VOD HLS; any other tier (cdn / b2) is `ENC1:` ciphertext that only the
    // player's hls.js decrypts, so downloads swap in tier=clean (same token).
    var STREAM_PATH_RE = /^\/embed\/\d+\/\d+\/stream\/?$/i;
    var TIER_RE = /([?&]tier=)([a-z0-9]+)/i;

    // Lowercased `tier=` value of a rophim stream API URL, else null.
    function streamTier(url) {
      var parsed = parsedMediaURL(url);
      if (
        !parsed ||
        !hostnameMatches(parsed.hostname, SITE_HOSTS.rophimPlayers) ||
        !STREAM_PATH_RE.test(parsed.pathname)
      ) {
        return null;
      }
      var match = TIER_RE.exec(parsed.search);
      return match && match[2].toLowerCase();
    }

    function isPlaylistURL(url) {
      return !!streamTier(url);
    }

    function decorateCandidate(candidate) {
      var tier = candidate && streamTier(candidate.url);
      if (!tier) return false;
      var clean = tier === "clean";
      candidate.mediaType = "hls";
      candidate.progressive = false;
      candidate.preferAssemblyBeforeAsset = true;
      candidate.sitePriority = Math.min(
        candidate.sitePriority || 0,
        clean ? -12 : -4
      );
      if (clean) candidate.replaceActive = true;
      return true;
    }

    function preferredDownloadCandidate(candidate) {
      var tier = candidate && streamTier(candidate.url);
      if (!tier || tier === "clean") return null;
      var clean = Object.assign({}, candidate, {
        url: candidate.url.replace(TIER_RE, "$1clean"),
      });
      decorateCandidate(clean);
      return clean;
    }

    return {
      isPlaylistURL: isPlaylistURL,
      decorateCandidate: decorateCandidate,
      preferredDownloadCandidate: preferredDownloadCandidate,
    };
  })();

  // ---------------------------------------------------------------------------
  // Unit: SoundCloud — off-DOM audio, api-mobi stream resolution
  // Public: isHostPage, isStreamAPIURL, isAudioCandidate,
  //   trackMediaElement, pruneTracked, install, harvestStreamJSON
  // ---------------------------------------------------------------------------
  units.soundcloud = (function () {
    function isSoundCloudHostPage() {
      return hostMatches(SITE_HOSTS.soundcloudPages);
    }

    function isSoundCloudStreamURL(url) {
      if (!url || typeof url !== "string") return false;
      return (
        /(?:^|\/\/)(?:api-mobi|api-v2)\.soundcloud\.com\/media\//i.test(url) ||
        /(?:^|\/\/)playback\.media-streaming\.soundcloud\.cloud\//i.test(url) ||
        /(?:^|\/\/)[^/?#]*\.sndcdn\.com\/.*\.(?:mp3|m3u8|mp4)(?:[/?#]|$)/i.test(
          url
        )
      );
    }

    function isSoundCloudStreamAPIURL(url) {
      if (!url || typeof url !== "string") return false;
      try {
        var parsed = new URL(url, location.href);
        return (
          /(?:^|\.)(?:api-mobi|api-v2)\.soundcloud\.com$/i.test(
            parsed.hostname
          ) &&
          /\/stream\/(?:hls|progressive)(?:[/?#]|$)/i.test(
            parsed.pathname + parsed.search
          )
        );
      } catch (e) {
        return /\/media\/soundcloud:tracks:[^/?#]+\/[^/?#]+\/stream\/(?:hls|progressive)(?:[/?#]|$)/i.test(
          url
        );
      }
    }

    function isAudioCandidate(candidate) {
      if (!candidate) return false;
      if (candidate.source === "audio-element") return true;
      if (isSoundCloudStreamURL(candidate.url)) return true;
      return /\.(?:mp3|m4a|aac|oga|ogg|wav|flac)(?:\/|\?|#|$)/i.test(
        candidate.url || ""
      );
    }

    function trackMediaElement(el) {
      // SoundCloud-only: off-DOM <audio>; flush pending once it exists.
      // Elsewhere DOM query is enough; early flush would leak to native.
      if (!isSoundCloudHostPage()) return;
      if (!el || (el.tagName !== "AUDIO" && el.tagName !== "VIDEO")) return;
      if (!rememberTrackedMediaElement(el)) return;
      try {
        flushPendingMediaCandidates();
      } catch (e) {}
    }

    function pruneTrackedMediaElements() {
      trackedMediaElements = trackedMediaElements.filter(function (entry) {
        try {
          var el = resolveTrackedMediaElement(entry);
          return el && (el.tagName === "AUDIO" || el.tagName === "VIDEO");
        } catch (e) {
          return false;
        }
      });
    }

    function installDetachedMediaElementTracking() {
      if (!isSoundCloudHostPage()) return;
      if (priv.detachedMediaTrackingInstalled) return;
      priv.detachedMediaTrackingInstalled = true;

      try {
        var OrigAudio = window.Audio;
        if (typeof OrigAudio === "function" && !trackedCtor.has(OrigAudio)) {
          function TrackedAudio(src) {
            var audio =
              typeof src === "string" ? new OrigAudio(src) : new OrigAudio();
            trackMediaElement(audio);
            return audio;
          }
          try {
            TrackedAudio.prototype = OrigAudio.prototype;
            Object.setPrototypeOf(TrackedAudio, OrigAudio);
          } catch (e) {}
          trackedCtor.mark(TrackedAudio);
          window.Audio = TrackedAudio;
        }
      } catch (e) {}

      try {
        var origCreate = Document.prototype.createElement;
        if (origCreate && !trackedCreate.has(origCreate)) {
          Document.prototype.createElement = function (tagName) {
            var el = origCreate.apply(this, arguments);
            var tag = String(tagName || "").toLowerCase();
            if (tag === "audio" || tag === "video") trackMediaElement(el);
            return el;
          };
          trackedCreate.mark(Document.prototype.createElement);
        }
      } catch (e) {}
    }
    function postSoundCloudStreamURL(streamURL, source) {
      if (
        streamURL &&
        (looksLikeMedia(streamURL) || isSoundCloudStreamURL(streamURL))
      ) {
        post(streamURL, source || "response");
      }
    }

    function harvestSoundCloudStreamJSON(text, source) {
      if (!text || typeof text !== "string") return;
      // api-mobi `/stream/hls|progressive` replies with `{ "url": "…playlist.m3u8" }`.
      if (text.indexOf('"url"') === -1) return;
      try {
        var data = JSON.parse(text);
        postSoundCloudStreamURL(
          data && typeof data.url === "string" ? data.url : "",
          source
        );
      } catch (e) {}
    }

    var soundCloudResolvedStreamAPIs = {};
    function resolveSoundCloudStreamAPI(streamAPIURL) {
      if (!streamAPIURL || typeof streamAPIURL !== "string") return;
      if (soundCloudResolvedStreamAPIs[streamAPIURL]) return;
      soundCloudResolvedStreamAPIs[streamAPIURL] = true;
      try {
        fetch(streamAPIURL)
          .then(function (response) {
            return response.json();
          })
          .then(function (data) {
            postSoundCloudStreamURL(
              data && typeof data.url === "string" ? data.url : "",
              "scrape"
            );
          })
          .catch(function () {});
      } catch (e) {}
    }

    function collectSoundCloudNextDataStreams() {
      if (!isSoundCloudHostPage()) return;
      var el = document.getElementById("__NEXT_DATA__");
      if (!el) return;
      try {
        var data = JSON.parse(el.textContent || "");
        var pageProps = data && data.props && data.props.pageProps;
        var trackUrn = pageProps && pageProps.trackUrn;
        var tracks =
          pageProps &&
          pageProps.initialStoreState &&
          pageProps.initialStoreState.entities &&
          pageProps.initialStoreState.entities.tracks;
        var clientId = data.runtimeConfig && data.runtimeConfig.clientId;
        if (!trackUrn || !tracks || !clientId) return;
        var track = tracks[trackUrn];
        var trackData = track && track.data;
        if (
          !trackData ||
          !trackData.media ||
          !Array.isArray(trackData.media.transcodings)
        ) {
          return;
        }
        var auth = trackData.track_authorization || "";
        var progressive = null;
        var hls = null;
        trackData.media.transcodings.forEach(function (item) {
          if (!item || !item.url || !item.format) return;
          if (item.format.protocol === "progressive" && !progressive) {
            progressive = item;
          } else if (item.format.protocol === "hls" && !hls) {
            hls = item;
          }
        });
        var chosen = progressive || hls;
        if (!chosen || !chosen.url) return;
        var sep = chosen.url.indexOf("?") >= 0 ? "&" : "?";
        var streamAPIURL =
          chosen.url +
          sep +
          "client_id=" +
          encodeURIComponent(clientId) +
          (auth ? "&track_authorization=" + encodeURIComponent(auth) : "") +
          "&stage=";
        // Resolve the signed CDN playlist/file before play so the audio panel
        // is downloadable when the off-DOM <audio> starts.
        resolveSoundCloudStreamAPI(streamAPIURL);
      } catch (e) {}
    }
    // SoundCloud: page media is off-DOM <audio>; streams resolve through
    // api-mobi `/stream/hls|progressive` into playback.media-streaming HLS/MP3.
    registerAdapter(
      function () {
        return isSoundCloudHostPage();
      },
      function () {
        collectSoundCloudNextDataStreams();
      }
    );
    registerPolicyAdapter({
      hosts: SITE_HOSTS.soundcloudPages,
      rules: [
        {
          url: function (url) {
            return /playback\.media-streaming\.soundcloud\.cloud\/.*\.m3u8(?:[/?#]|$)/i.test(
              url || ""
            );
          },
          policy: {
            sitePriority: -8,
            mediaType: "hls",
            progressive: false,
          },
        },
        {
          url: function (url) {
            return /(?:^|\/\/)[^/?#]*\.sndcdn\.com\/.*\.mp3(?:[/?#]|$)/i.test(
              url || ""
            );
          },
          policy: {
            sitePriority: -8,
            progressive: true,
          },
        },
      ],
    });
    return {
      isHostPage: isSoundCloudHostPage,
      isStreamAPIURL: isSoundCloudStreamAPIURL,
      isAudioCandidate: isAudioCandidate,
      trackMediaElement: trackMediaElement,
      pruneTracked: pruneTrackedMediaElements,
      install: installDetachedMediaElementTracking,
      harvestStreamJSON: harvestSoundCloudStreamJSON,
    };
  })();

  // ---------------------------------------------------------------------------
  // Unit: Loadvid — resolve-token API → inline HLS harvest
  // Public: isResolveTokenURL, isHarvestedPlaylistURL, harvestResponse,
  //   harvestXHR, harvestText, decorateCandidate, preferredDownloadCandidate,
  //   preferredPanelCandidate
  // ---------------------------------------------------------------------------
  units.loadvid = (function () {
    // `/videos/resolve-token` is a session API (native GET → 405). Forbid it and
    // harvest the player body into an absoluteized inline playlist (or JSON URL).
    function isResolveTokenURL(url) {
      if (!url || typeof url !== "string") return false;
      try {
        var parsed = new URL(url, location.href);
        if (!/(?:^|\.)loadvid\.com$/i.test(parsed.hostname || "")) return false;
        return /\/videos\/resolve-token\/?$/i.test(parsed.pathname || "");
      } catch (e) {
        return /(?:^|\/\/)(?:[\w-]+\.)?loadvid\.com\/videos\/resolve-token(?:[/?#]|$)/i.test(
          url
        );
      }
    }

    function isHarvestedPlaylistURL(url) {
      return isInlineHLSDataURL(url);
    }

    function absoluteizeHLSPlaylist(text, baseURL) {
      if (!text || typeof text !== "string") return text;
      var base = absoluteURL(baseURL) || baseURL;
      if (!base) return text;
      return text
        .split(/\r?\n/)
        .map(function (line) {
          var trimmed = String(line || "").trim();
          if (!trimmed) return line;
          if (trimmed.charAt(0) === "#") {
            return String(line).replace(/URI="([^"]+)"/gi, function (m, uri) {
              try {
                return 'URI="' + new URL(uri, base).href + '"';
              } catch (e) {
                return m;
              }
            });
          }
          try {
            return new URL(trimmed, base).href;
          } catch (e) {
            return line;
          }
        })
        .join("\n");
    }

    function postHarvestedPlaylist(playlistURL, source) {
      if (!playlistURL) return false;
      var candidate = {
        url: playlistURL,
        source: source || "response",
        mediaType: "hls",
        sitePriority: -100,
        priority: 0,
        progressive: false,
        preview: false,
        sameSite: false,
        qualityRank: 100,
        replaceActive: true,
        preferNewest: true,
        pageURL: location.href,
        pageTitle: pageSuggestedTitle(),
      };
      // Mirror post(): hold until a playable element exists.
      if (!pageHasMediaElement()) {
        pendingMediaCandidates[candidate.url] = candidate;
        return true;
      }
      flushPendingMediaCandidates();
      sendCandidate(candidate);
      return true;
    }

    function postResolvedStreamURL(streamURL, source) {
      if (!streamURL || typeof streamURL !== "string") return false;
      if (isResolveTokenURL(streamURL)) return false;
      if (
        !(looksLikeMedia(streamURL) || /\.m3u8(?:[/?#]|$)/i.test(streamURL))
      ) {
        return false;
      }
      // post() may pending; still count as a successful harvest.
      post(streamURL, source || "response", {
        mimeType: "application/vnd.apple.mpegurl",
      });
      return true;
    }

    function harvestJSONText(text, source) {
      if (!text || typeof text !== "string") return false;
      if (text.indexOf('"url"') === -1 && text.indexOf('"playlist"') === -1) {
        return false;
      }
      try {
        var data = JSON.parse(text);
        if (!data || typeof data !== "object") return false;
        var streamURL =
          (typeof data.url === "string" && data.url) ||
          (typeof data.playlist === "string" && data.playlist) ||
          (data.data && typeof data.data.url === "string" && data.data.url) ||
          "";
        return postResolvedStreamURL(streamURL, source);
      } catch (e) {
        return false;
      }
    }

    function harvestText(requestURL, text, source, baseURL) {
      if (!text || typeof text !== "string") return false;
      var trimmed = text.replace(/^\uFEFF/, "");
      if (looksLikeHLSPlaylistText(trimmed)) {
        var inlineURL = encodeInlineHLSPlaylist(
          absoluteizeHLSPlaylist(trimmed, baseURL || requestURL)
        );
        return postHarvestedPlaylist(inlineURL, source);
      }
      return harvestJSONText(trimmed, source);
    }

    function harvestXHR(xhr, requestURL, source) {
      var responseURL = (xhr && xhr.responseURL) || requestURL || "";
      return harvestText(
        requestURL || responseURL,
        xhrBodyText(xhr),
        source,
        responseURL || requestURL
      );
    }

    function harvestResponse(requestURL, response, source) {
      if (!response || typeof response.clone !== "function") return false;
      var finalURL = "";
      try {
        finalURL = response.url || "";
      } catch (e) {}
      if (
        finalURL &&
        !isResolveTokenURL(finalURL) &&
        (looksLikeMedia(finalURL) || /\.m3u8(?:[/?#]|$)/i.test(finalURL))
      ) {
        var mime = "";
        try {
          mime =
            (response.headers &&
              (response.headers.get("content-type") ||
                response.headers.get("Content-Type"))) ||
            "";
        } catch (e2) {}
        post(finalURL, source || "response", {
          mimeType: mime || "application/vnd.apple.mpegurl",
        });
        return true;
      }
      try {
        response
          .clone()
          .text()
          .then(function (text) {
            harvestText(requestURL, text, source, finalURL || requestURL);
          })
          .catch(function () {});
        return true;
      } catch (e) {
        return false;
      }
    }

    function decorateCandidate(candidate) {
      if (!candidate || !isResolveTokenURL(candidate.url)) return false;
      // Defense in depth vs isForbiddenDownloadURL: keep out of Savior until
      // harvest replaces the token URL.
      candidate.progressive = false;
      candidate.preview = true;
      candidate.deferNative = true;
      candidate.sitePriority = Math.max(candidate.sitePriority || 0, 8);
      candidate.replaceActive = false;
      return true;
    }

    function preferredDownloadCandidate(candidate, siblings, isBetter) {
      if (!candidate) return null;
      if (!isResolveTokenURL(candidate.url)) return candidate;
      var best = null;
      (siblings || []).forEach(function (sib) {
        if (!sib || !sib.url || isResolveTokenURL(sib.url)) return;
        if (
          !isHarvestedPlaylistURL(sib.url) &&
          !(sib.mediaType === "hls" && /loadvid\.com/i.test(sib.url || ""))
        ) {
          return;
        }
        if (!best || (isBetter && isBetter(sib, best))) best = sib;
      });
      return best || candidate;
    }

    // currentSrc stays on resolve-token; panel/item sources need the harvest.
    function preferredPanelCandidate(element, siblings, isBetter) {
      if (!element) return null;
      var src = element.currentSrc || element.src || "";
      if (!isResolveTokenURL(src)) return null;
      var upgraded = preferredDownloadCandidate(
        { url: src },
        siblings,
        isBetter
      );
      if (!upgraded || !upgraded.url || isResolveTokenURL(upgraded.url)) {
        return null;
      }
      return upgraded;
    }

    return {
      isResolveTokenURL: isResolveTokenURL,
      isHarvestedPlaylistURL: isHarvestedPlaylistURL,
      harvestResponse: harvestResponse,
      harvestXHR: harvestXHR,
      harvestText: harvestText,
      decorateCandidate: decorateCandidate,
      preferredDownloadCandidate: preferredDownloadCandidate,
      preferredPanelCandidate: preferredPanelCandidate,
    };
  })();

  // ---------------------------------------------------------------------------
  // Unit: Vimeo — player page forbid + config HLS; master over demuxed leaves
  // Public: isPlayerPageURL, shouldHarvest, isMasterPlaylistURL,
  //   isDemuxedLeafURL, isRetainedPlaylistURL, harvestResponse, harvestXHR,
  //   harvestText, harvestConfig, decorateCandidate, preferredDownloadCandidate,
  //   preferredPanelCandidate, preferElementSources
  // ---------------------------------------------------------------------------
  units.vimeo = (function () {
    var MASTER_RE = /\/v2\/playlist\/av\/primary\/playlist\.m3u8$/i;
    var CONFIG_MASTER_PATH_RE = /\/master\.m3u8$/i;
    var LEAF_RE = /\/v2\/playlist\/av\/[^/]+\/avf\/[^/]+\/media\.m3u8$/i;
    var UUID_IN_PATH_RE =
      /\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\//i;
    var ST_LEAF_RE = /[?&]st=(?:audio|video)(?:&|$)/i;
    var HLS_HOST_RE = /(?:^|\.)(?:player\.vimeo\.com|vimeocdn\.com)$/i;
    var PLAYER_HOST_RE = /(?:^|\.)player\.vimeo\.com$/i;
    // Inline playerConfig / escaped JSON: scrape observed signed HLS only.
    var EMBEDDED_HLS_RE =
      /https?:\/\/(?:[\w.-]+\.)?(?:vimeocdn\.com|player\.vimeo\.com)\/[^"'\\\s]*\.m3u8[^"'\\\s]*/gi;

    // "page" = embed HTML (native → 405); "config" = JSON shell to harvest.
    function playerVideoKind(url) {
      var parsed = parsedMediaURL(url);
      if (!parsed || !PLAYER_HOST_RE.test(parsed.hostname || "")) return "";
      var match = /^\/video\/\d+(\/config)?\/?$/i.exec(parsed.pathname || "");
      return !match ? "" : match[1] ? "config" : "page";
    }

    function isPlayerPageURL(url) {
      return playerVideoKind(url) === "page";
    }

    function shouldHarvest(url) {
      return !!playerVideoKind(url);
    }

    function isPreferredKind(kind) {
      return kind === "primary" || kind === "config";
    }

    // One parse → kind + UUID family. primary/config = upgrade targets;
    // other non-leaf CDN playlists stay retained for prune. Never invent
    // paths (pathsig 403). Host+.m3u8 only so segment.mp4?st= stays out.
    function hlsInfo(url) {
      var parsed = parsedMediaURL(url);
      if (
        !parsed ||
        !HLS_HOST_RE.test(parsed.hostname || "") ||
        !/\.m3u8$/i.test(parsed.pathname || "")
      ) {
        return { kind: "", family: "" };
      }
      var path = parsed.pathname || "";
      var match = UUID_IN_PATH_RE.exec(path);
      var family = match ? match[1].toLowerCase() : "";
      if (LEAF_RE.test(path) || ST_LEAF_RE.test(parsed.search || "")) {
        return { kind: "leaf", family: family };
      }
      if (MASTER_RE.test(path)) return { kind: "primary", family: family };
      if (CONFIG_MASTER_PATH_RE.test(path)) {
        return { kind: "config", family: family };
      }
      return { kind: "retained", family: family };
    }

    function isMasterPlaylistURL(url) {
      return hlsInfo(url).kind === "primary";
    }

    function isDemuxedLeafURL(url) {
      return hlsInfo(url).kind === "leaf";
    }

    function isRetainedPlaylistURL(url) {
      var kind = hlsInfo(url).kind;
      return !!kind && kind !== "leaf";
    }

    function pickHlsURL(files) {
      if (!files || !files.hls || typeof files.hls !== "object") return "";
      var hls = files.hls;
      if (typeof hls.url === "string" && hls.url) return hls.url;
      var cdns = hls.cdns;
      if (!cdns || typeof cdns !== "object") return "";
      var preferred =
        (typeof hls.default_cdn === "string" && cdns[hls.default_cdn]) || null;
      if (preferred && typeof preferred.url === "string" && preferred.url) {
        return preferred.url;
      }
      var keys = Object.keys(cdns);
      for (var i = 0; i < keys.length; i++) {
        var entry = cdns[keys[i]];
        if (entry && typeof entry.url === "string" && entry.url) {
          return entry.url;
        }
      }
      return "";
    }

    function postHls(url, source) {
      if (!url) return false;
      post(url, source || "response", {
        mimeType: "application/vnd.apple.mpegurl",
      });
      return true;
    }

    function harvestConfig(config, source) {
      if (!config || typeof config !== "object") return false;
      // request.files (config JSON), files.hls, or bare {hls:…} shells.
      var files =
        (config.request && config.request.files) ||
        (config.files && config.files.hls && config.files) ||
        (config.hls && config) ||
        null;
      return postHls(pickHlsURL(files), source);
    }

    function harvestText(requestURL, text, source) {
      if (!text || typeof text !== "string") return false;
      var sample = text.length > 2500000 ? text.slice(0, 2500000) : text;
      var trimmed = sample.replace(/^\uFEFF/, "").trim();
      if (trimmed.charAt(0) === "{") {
        try {
          if (harvestConfig(JSON.parse(trimmed), source)) return true;
        } catch (e) {}
      }
      // playerConfig HTML / escaped JSON — scrape observed retained HLS only.
      // Prefer primary over config master when both appear in the shell.
      var decoded = sample
        .replace(/\\u0026/gi, "&")
        .replace(/\\u002f/gi, "/")
        .replace(/\\\//g, "/");
      EMBEDDED_HLS_RE.lastIndex = 0;
      var match;
      var first = "";
      var preferred = "";
      var preferredKind = "";
      while ((match = EMBEDDED_HLS_RE.exec(decoded)) !== null) {
        var scraped = match[0];
        var kind = hlsInfo(scraped).kind;
        if (!kind || kind === "leaf") continue;
        if (!first) first = scraped;
        if (!isPreferredKind(kind)) continue;
        if (!preferred || (kind === "primary" && preferredKind !== "primary")) {
          preferred = scraped;
          preferredKind = kind;
        }
      }
      return postHls(preferred || first, source);
    }

    function harvestXHR(xhr, requestURL, source) {
      var responseURL = (xhr && xhr.responseURL) || requestURL || "";
      return harvestText(requestURL || responseURL, xhrBodyText(xhr), source);
    }

    function harvestResponse(requestURL, response, source) {
      if (!response || typeof response.clone !== "function") return false;
      try {
        response
          .clone()
          .text()
          .then(function (text) {
            harvestText(requestURL, text, source);
          })
          .catch(function () {});
        return true;
      } catch (e) {
        return false;
      }
    }

    function decorateCandidate(candidate) {
      if (!candidate || !candidate.url) return false;
      var url = candidate.url;
      if (isPlayerPageURL(url)) {
        candidate.progressive = false;
        candidate.preview = true;
        candidate.deferNative = true;
        candidate.sitePriority = Math.max(candidate.sitePriority || 0, 8);
        candidate.replaceActive = false;
        return true;
      }
      var kind = hlsInfo(url).kind;
      if (!kind) return false;
      if (kind === "leaf") {
        // Keep audio/video leaves out of Savior — master has A+V.
        candidate.sitePriority = 5;
        candidate.mediaType = "hls";
        candidate.progressive = false;
        candidate.replaceActive = false;
        candidate.deferNative = true;
        return true;
      }
      candidate.sitePriority = -10;
      candidate.mediaType = "hls";
      candidate.progressive = false;
      candidate.replaceActive = true;
      candidate.preferNewest = true;
      // Demuxed fMP4: AVAsset often -1 / empty success — assembly first.
      candidate.preferAssemblyBeforeAsset = true;
      return true;
    }

    function preferredDownloadCandidate(candidate, siblings, isBetter) {
      if (!candidate) return null;
      var url = candidate.url || "";
      var info = hlsInfo(url);
      var fromLeaf = info.kind === "leaf";
      if (!isPlayerPageURL(url) && !fromLeaf) return candidate;
      // Upgrade only to observed primary/config (never invent; pathsig 403).
      var family = fromLeaf ? info.family : "";
      var best = null;
      var bestKind = "";
      for (var i = 0; i < (siblings || []).length; i++) {
        var sib = siblings[i];
        if (!sib) continue;
        var sibInfo = hlsInfo(sib.url);
        if (!isPreferredKind(sibInfo.kind)) continue;
        // UUID only when both sides have one (config master has none).
        if (family && sibInfo.family && sibInfo.family !== family) continue;
        // Generic rank, then primary over config on ties.
        if (
          !best ||
          (isBetter && isBetter(sib, best)) ||
          (!(isBetter && isBetter(best, sib)) &&
            sibInfo.kind === "primary" &&
            bestKind !== "primary")
        ) {
          best = sib;
          bestKind = sibInfo.kind;
        }
      }
      return best || candidate;
    }

    function preferredPanelCandidate(element, siblings, isBetter) {
      if (!element) return null;
      var src = element.currentSrc || element.src || "";
      // Only player page / demuxed leaf need a swap onto observed primary/config.
      if (!isPlayerPageURL(src) && !isDemuxedLeafURL(src)) return null;
      var upgraded = preferredDownloadCandidate(
        { url: src },
        siblings,
        isBetter
      );
      if (!upgraded || upgraded.url === src) return null;
      return upgraded;
    }

    // Swap panel sources onto the upgraded HLS (currentSrc is often a leaf).
    function preferElementSources(sources, preferred, opts) {
      if (!preferred || !isPreferredKind(hlsInfo(preferred.url).kind)) {
        return sources || [];
      }
      if (isForbiddenDownloadURL(preferred.url)) return sources || [];
      var mediaKind =
        opts && opts.mediaKind === "audio" ? "audio" : "video";
      var mimeType =
        (opts && opts.mimeType) ||
        mimeTypeForCandidate(preferred) ||
        "application/vnd.apple.mpegurl";
      return [
        {
          url: preferred.url,
          title: preferred.mediaType === "hls" ? "HLS" : "Auto",
          type: mediaKind,
          mimeType: mimeType,
          preferHlsAssembly: true,
        },
      ];
    }

    return {
      isPlayerPageURL: isPlayerPageURL,
      shouldHarvest: shouldHarvest,
      isMasterPlaylistURL: isMasterPlaylistURL,
      isDemuxedLeafURL: isDemuxedLeafURL,
      isRetainedPlaylistURL: isRetainedPlaylistURL,
      harvestConfig: harvestConfig,
      harvestResponse: harvestResponse,
      harvestXHR: harvestXHR,
      harvestText: harvestText,
      decorateCandidate: decorateCandidate,
      preferredDownloadCandidate: preferredDownloadCandidate,
      preferredPanelCandidate: preferredPanelCandidate,
      preferElementSources: preferElementSources,
    };
  })();

  // ---------------------------------------------------------------------------
  // Unit: Twitter / X — twimg progressive variants from GraphQL JSON
  // Public: isHostPage, harvestFromText, isCMAFFragmentURL,
  //   isProgressiveVariantURL, progressiveQualityLabel,
  //   normalizeProgressiveFamilyPath, decorateCandidate,
  //   preferredDownloadCandidate, preferredPanelCandidateForElement,
  //   familyKeyFromURL, acceptsUrlForElement, resetForNavigation
  // ---------------------------------------------------------------------------
  units.twitter = (function () {
    var familyByElement =
      typeof WeakMap === "function" ? new WeakMap() : null;
    function isTwimgHostURL(url) {
      try {
        return /(?:^|\.)twimg\.com$/i.test(
          new URL(url, location.href).hostname
        );
      } catch (e) {
        return /(?:^|\/\/|\.)twimg\.com\//i.test(String(url || ""));
      }
    }

    function isTwimgCMAFPath(path) {
      return (
        /\/(?:vid|aud)\/[^/]+\/\d+\/\d+\//i.test(path) ||
        /\/(?:vid|aud)\/\d+\/\d+\/\d+x\d+\//i.test(path)
      );
    }

    function isTwimgCMAFFragmentURL(url) {
      if (!isTwimgHostURL(url)) return false;
      try {
        return isTwimgCMAFPath(new URL(url, location.href).pathname);
      } catch (e) {
        return isTwimgCMAFPath(String(url || ""));
      }
    }

    function isTwimgProgressiveVariantURL(url) {
      if (!isTwimgHostURL(url) || isTwimgCMAFFragmentURL(url)) return false;
      try {
        return /\/vid\/[^/]+\/\d+x\d+\/[^/?#]+\.mp4$/i.test(
          new URL(url, location.href).pathname
        );
      } catch (e) {
        return /\/vid\/[^/]+\/\d+x\d+\/[^/?#]+\.mp4(?:[?#]|$)/i.test(
          String(url || "")
        );
      }
    }

    function twimgProgressiveQualityRank(url) {
      try {
        var match = new URL(url, location.href).pathname.match(
          /\/vid\/[^/]+\/(\d+)x(\d+)\//i
        );
        if (!match) return 100;
        return -(parseInt(match[1], 10) * parseInt(match[2], 10));
      } catch (e) {
        return 100;
      }
    }

    // Height label for progressive quality buckets (e.g. 1280x720 → "720p").
    function twimgProgressiveQualityLabel(url) {
      if (!isTwimgProgressiveVariantURL(url)) return null;
      try {
        var match = new URL(url, location.href).pathname.match(
          /\/vid\/[^/]+\/(\d+)x(\d+)\//i
        );
        if (match) return match[2] + "p";
      } catch (e) {}
      return null;
    }

    // Collapse WxH progressive variants into one family path for quality maps.
    function twimgNormalizeProgressiveFamilyPath(url, path) {
      if (!isTwimgProgressiveVariantURL(url)) return null;
      return String(path || "").replace(
        /\/vid\/[^/]+\/\d+x\d+\/[^/]+$/i,
        "/vid/"
      );
    }

    // Amplify/ext_tw demuxed HLS: video `/pl/avc1|hev1|hvc1/…` and audio
    // `/pl/mp4a/…`. Downloading either alone drops the other track (silent
    // video). Prefer a sibling master `/pl/{hash}.m3u8` or progressive MP4.
    function isTwimgDemuxedMediaPlaylistURL(url) {
      if (!isTwimgHostURL(url)) return false;
      try {
        return /\/pl\/(?:avc1|hev1|hvc1|mp4a)\//i.test(
          new URL(url, location.href).pathname
        );
      } catch (e) {
        return /\/pl\/(?:avc1|hev1|hvc1|mp4a)\//i.test(String(url || ""));
      }
    }

    // Optional `/pu` before `/pl/` (modern ext_tw_video; amplify often omits).
    function isTwimgHLSMasterPlaylistURL(url) {
      if (!isTwimgHostURL(url) || isTwimgDemuxedMediaPlaylistURL(url)) {
        return false;
      }
      try {
        return /\/(?:amplify_video|ext_tw_video)\/[^/]+(?:\/pu)?\/pl\/[^/]+\.m3u8$/i.test(
          new URL(url, location.href).pathname
        );
      } catch (e) {
        return /\/(?:amplify_video|ext_tw_video)\/[^/]+(?:\/pu)?\/pl\/[^/]+\.m3u8(?:[?#]|$)/i.test(
          String(url || "")
        );
      }
    }

    // Progressive/HLS use `amplify_video|ext_tw_video/{id}`; posters use
    // `*_thumb/{id}` — normalize both to the same family key.
    function twimgMediaFamilyKey(url) {
      if (!url || typeof url !== "string") return "";
      try {
        var match = new URL(url, location.href).pathname.match(
          /\/((?:amplify_video|ext_tw_video)(?:_thumb)?)\/([^/]+)\//i
        );
        if (!match) return "";
        return (
          match[1].replace(/_thumb$/i, "").toLowerCase() +
          "/" +
          match[2].toLowerCase()
        );
      } catch (e) {
        return "";
      }
    }

    function rememberElementFamily(element, urlOrFamily) {
      if (!element || !familyByElement || !urlOrFamily) return;
      var fam = twimgMediaFamilyKey(urlOrFamily);
      if (
        !fam &&
        /^(?:amplify_video|ext_tw_video)\/[^/]+$/i.test(urlOrFamily)
      ) {
        fam = urlOrFamily.toLowerCase();
      }
      if (fam) familyByElement.set(element, fam);
    }

    function familyKeyForElement(element) {
      if (!element) return "";
      var urls = [];
      function pushURL(value) {
        if (value && typeof value === "string") urls.push(value);
      }
      pushURL(element.poster);
      pushURL(element.getAttribute && element.getAttribute("poster"));
      pushURL(element.currentSrc || element.src || "");
      try {
        element.querySelectorAll &&
          element.querySelectorAll("source[src]").forEach(function (sourceEl) {
            pushURL(sourceEl.src);
          });
      } catch (e) {}
      // Stay inside this player chrome — never article/tweet, or a multi-video
      // post can bind the first thumb to every <video>.
      try {
        var root =
          element.closest &&
          (element.closest('[data-testid="videoPlayer"]') ||
            element.closest('[data-testid="videoComponent"]'));
        if (root && root.querySelectorAll) {
          root
            .querySelectorAll("img[src], video[poster]")
            .forEach(function (node) {
              pushURL(node.currentSrc || node.src || "");
              pushURL(node.getAttribute && node.getAttribute("poster"));
            });
        }
      } catch (e) {}
      for (var i = 0; i < urls.length; i++) {
        var fam = twimgMediaFamilyKey(urls[i]);
        if (fam) {
          rememberElementFamily(element, fam);
          return fam;
        }
      }
      // Fallback only when DOM has no family (blob src / poster cleared). Live
      // poster wins so reused <video> nodes do not keep a stale family.
      if (familyByElement && familyByElement.has(element)) {
        return familyByElement.get(element) || "";
      }
      return "";
    }

    // Unknown family on either side → allow only on single-player pages.
    function acceptsUrlForElement(element, url, isMultiPlayer) {
      var elementFamily = familyKeyForElement(element);
      var candidateFamily = twimgMediaFamilyKey(url);
      if (elementFamily && candidateFamily) {
        return elementFamily === candidateFamily;
      }
      return !isMultiPlayer;
    }

    // When GraphQL harvest has not posted a sibling yet, rewrite demuxed
    // `/pl/avc1|…/{WxH}/{hash}.m3u8` → `/pl/playlist.m3u8` so AVAsset still
    // sees `#EXT-X-MEDIA` audio (`master.m3u8` 404s on video.twimg.com).
    // Leading `/pu/` (if present) is left untouched by the replace.
    function synthesizedTwimgMasterCandidate(demuxedCandidate) {
      if (!demuxedCandidate || !demuxedCandidate.url) return null;
      try {
        var parsed = new URL(demuxedCandidate.url, location.href);
        var nextPath = parsed.pathname.replace(
          /\/pl\/(?:avc1|hev1|hvc1|mp4a)\/[^/]+\/[^/]+\.m3u8$/i,
          "/pl/playlist.m3u8"
        );
        if (nextPath === parsed.pathname) return null;
        parsed.pathname = nextPath;
        var masterURL = parsed.href;
        if (!isTwimgHLSMasterPlaylistURL(masterURL)) return null;
        var synthesized = Object.assign({}, demuxedCandidate, {
          url: masterURL,
          mediaType: "hls",
          progressive: false,
          sitePriority: -8,
          priority: 0,
          replaceActive: true,
        });
        return synthesized;
      } catch (e) {
        return null;
      }
    }

    // Ranking pins for twimg progressive / HLS shapes.
    function decorateCandidate(candidate, opts) {
      if (!candidate || !candidate.url) return false;
      if (isTwimgProgressiveVariantURL(candidate.url)) {
        // Complete `/vid/{codec}/{WxH}/…mp4` must outrank later CMAF fragments.
        // Pin source priority so WxH ranking wins across collectors.
        candidate.sitePriority = -10;
        candidate.priority = 0;
        candidate.progressive = true;
        candidate.replaceActive = true;
        candidate.qualityRank = twimgProgressiveQualityRank(candidate.url);
        candidate.skipCoreQualityRank = true;
        return true;
      }
      if (opts && opts.isHLS && isTwimgHLSMasterPlaylistURL(candidate.url)) {
        // Master carries `#EXT-X-MEDIA` audio; pin above xhr media playlists.
        candidate.sitePriority = -8;
        candidate.priority = 0;
        candidate.replaceActive = true;
        return true;
      }
      if (isTwimgDemuxedMediaPlaylistURL(candidate.url)) {
        candidate.sitePriority = 4;
        return true;
      }
      return false;
    }

    function preferredDownloadCandidate(candidate, siblings, isBetter) {
      if (
        !candidate ||
        !candidate.url ||
        !isTwimgDemuxedMediaPlaylistURL(candidate.url)
      ) {
        return candidate;
      }
      var family = twimgMediaFamilyKey(candidate.url);
      if (!family) return candidate;
      var best = candidate;
      var list = siblings || [];
      for (var i = 0; i < list.length; i++) {
        var other = list[i];
        if (!other || !other.url) continue;
        if (twimgMediaFamilyKey(other.url) !== family) continue;
        if (
          !isTwimgProgressiveVariantURL(other.url) &&
          !isTwimgHLSMasterPlaylistURL(other.url)
        ) {
          continue;
        }
        if (typeof isBetter === "function" ? isBetter(other, best) : true) {
          best = other;
        }
      }
      if (best !== candidate) return best;
      return synthesizedTwimgMasterCandidate(candidate) || candidate;
    }

    // Panel binds by amplify_video|ext_tw_video/{id} from poster thumb / live
    // URL / remembered play-time family — never page-best on multi-video pages.
    function preferredPanelCandidateForElement(element, siblings, isBetter) {
      if (!element) return null;
      var family = familyKeyForElement(element);
      if (!family) return null;
      var best = null;
      var list = siblings || [];
      for (var i = 0; i < list.length; i++) {
        var other = list[i];
        if (!other || !other.url) continue;
        if (twimgMediaFamilyKey(other.url) !== family) continue;
        if (typeof isBetter === "function" ? isBetter(other, best) : !best) {
          best = other;
        }
      }
      if (!best) return null;
      rememberElementFamily(element, best.url);
      return preferredDownloadCandidate(best, siblings, isBetter) || best;
    }

    function isTwitterHostPage() {
      return hostMatches(SITE_HOSTS.twitterPages);
    }

    // Tweet GraphQL JSON embeds complete `/vid/{codec}/{WxH}/…mp4` variants.
    // MSE only fetches CMAF fragments, so those files never appear as request
    // URLs unless we scrape the API body.
    var TWIMG_MEDIA_IN_TEXT_RE =
      /https?:\/\/[^\s"'<>\\]+twimg\.com\/[^\s"'<>\\]+?\.(?:mp4|m3u8)(?:\?[^"'<>\\\s]*)?/gi;
    var harvestedTwimgURLs = {};

    function harvestTwimgMediaURLsFromText(text, source) {
      if (!text || typeof text !== "string") return;
      if (text.indexOf("twimg.com") === -1) return;
      var decoded = text
        .replace(/\\u002f/gi, "/")
        .replace(/\\\//g, "/")
        .replace(/\\u0026/gi, "&");
      var match;
      var posted = 0;
      TWIMG_MEDIA_IN_TEXT_RE.lastIndex = 0;
      while ((match = TWIMG_MEDIA_IN_TEXT_RE.exec(decoded)) !== null) {
        var url = match[0];
        if (harvestedTwimgURLs[url]) continue;
        harvestedTwimgURLs[url] = true;
        post(url, source || "response");
        posted += 1;
        if (posted >= 40) break;
      }
    }

    function resetForNavigation() {
      harvestedTwimgURLs = {};
    }

    return {
      isHostPage: isTwitterHostPage,
      harvestFromText: harvestTwimgMediaURLsFromText,
      isCMAFFragmentURL: isTwimgCMAFFragmentURL,
      isProgressiveVariantURL: isTwimgProgressiveVariantURL,
      progressiveQualityLabel: twimgProgressiveQualityLabel,
      normalizeProgressiveFamilyPath: twimgNormalizeProgressiveFamilyPath,
      decorateCandidate: decorateCandidate,
      preferredDownloadCandidate: preferredDownloadCandidate,
      preferredPanelCandidateForElement: preferredPanelCandidateForElement,
      familyKeyFromURL: twimgMediaFamilyKey,
      acceptsUrlForElement: acceptsUrlForElement,
      resetForNavigation: resetForNavigation,
    };
  })();

  // ---------------------------------------------------------------------------
  // Unit: HH3D / Halim — PlayerJS encrypted player, donghua3d signed HLS
  // Public: isStreamURL  (Playerjs/JW hooks via units.playerHooks)
  // ---------------------------------------------------------------------------
  units.hh3d = (function () {
    function isHH3DStreamURL(url) {
      if (!url || typeof url !== "string" || isPlayerAssetURL(url))
        return false;
      try {
        var parsed = new URL(url, location.href);
        var host = parsed.hostname.toLowerCase();
        var path = parsed.pathname.toLowerCase();
        if (!/\/stream\/?$/i.test(path) || !parsed.search) return false;
        return (
          /(?:^|\.)donghua3d\.net$/i.test(host) ||
          /(?:^|\.)hoathinh3d\./i.test(host)
        );
      } catch (e) {
        return /(?:^|\/\/|\.)donghua3d\.net\/[^?\s]*\/stream\?/i.test(url);
      }
    }
    // HoatHinh3D / Halim PlayerJS: encrypted player.php → HLS on donghua3d CDN
    // (`…/stream?t=…`, no .m3u8). Capture Playerjs/JWPlayer file after decrypt.
    registerAdapter(
      function () {
        return hostMatches(SITE_HOSTS.encryptedPlayerJSPlayers);
      },
      function (add) {
        units.playerHooks.hookPlayerjs();
        units.playerHooks.hookJWPlayer();
        collectMediaElementSources(add, "media-src");
        if (!priv.hh3dPollHooked) {
          priv.hh3dPollHooked = true;
          var polls = 0;
          var pollId = setInterval(function () {
            polls++;
            try {
              if (window.playerInstance) {
                if (
                  typeof window.playerInstance.getPlaylistItem === "function"
                ) {
                  units.playerHooks.captureJWInstance(window.playerInstance);
                }
                if (typeof window.playerInstance.api === "function") {
                  try {
                    var file = window.playerInstance.api("file");
                    if (file) post(String(file), "playerjs");
                  } catch (e2) {}
                }
              }
            } catch (e) {}
            if (polls > 40) clearInterval(pollId);
          }, 500);
        }
      },
      {
        matchURL: function (url) {
          return isHH3DStreamURL(url);
        },
        classifyURL: function (candidate) {
          if (
            isHH3DStreamURL(candidate.url) ||
            candidate.source === "playerjs" ||
            candidate.source === "jwplayer"
          ) {
            return {
              sitePriority: -12,
              mediaType: "hls",
              progressive: false,
              replaceActive: true,
            };
          }
          return null;
        },
      }
    );
    return { isStreamURL: isHH3DStreamURL };
  })();

  // ---------------------------------------------------------------------------
  // Unit: Abyss — embed decrypt, CDN URL policy, iframe adapters, alternate server
  // Public facade: isOnEmbedPage, qualitySources, playerReferer, selectedCandidate,
  //   isStreamURL, shouldSkipNonSoraURL, needsPlayerReferer, isDUPlaylistURL,
  //   postForced, boot/install, isPreferredBlobPanelElement
  // Sub-objects (private): urls, panel, alternate, embed
  // ---------------------------------------------------------------------------
  units.abyss = (function () {
    var state = {
      abyssPollHooked: false,
      abyssIframeDetected: false,
      abyssMountSrc: null,
      abyssMountedOnce: false,
      abyssRestoreObserver: null,
      animeVietsubAlternateClicked: false,
      alternateSwitchDone: null,
      alternateSwitchScheduled: false,
      alternateButtonClicked: false,
      vietmupAbyssIds: null,
      vietmupEmbedURLs: null,
      forcedPosted: null,
      capturedAbyssSources: null,
      capturedAbyssMetadata: null,
    };

    // --- urls: embed-page / CDN shape matchers + Referer policy -----------------
    function isOnAbyssEmbedPage() {
      return !!(ccbrUtils.isAbyssEmbedPage && ccbrUtils.isAbyssEmbedPage());
    }

    // AnimeVietsub DU playlists (SAMPLE-AES-CTR on googleapiscdn) — reject by
    // path so unrelated files on those CDNs stay downloadable.
    function isAnimeVietsubDUPlaylistURL(url) {
      return /https?:\/\/(?:storage|stream)\.(?:googleapiscdn|googleapicdn)\.com\/playlist\//i.test(
        String(url || "")
      );
    }

    function abyssPlayerReferer() {
      try {
        return location.origin + "/";
      } catch (e) {
        return "https://abyssplayer.com/";
      }
    }
    function isAbyssStreamURL(url) {
      if (!url || typeof url !== "string" || isPlayerAssetURL(url))
        return false;
      var pathAndSearch = urlPathAndSearch(url);
      if (/\/#/.test(pathAndSearch) && !/\.mp4#/i.test(pathAndSearch))
        return false;
      return (
        /\.mp4(?:[/?#]|$)/i.test(pathAndSearch) ||
        /\/mediastor\//i.test(url) ||
        /\/sora\//i.test(url) ||
        /(?:^|\/\/|\.)sssrr\.org\//i.test(url) ||
        /storage\.googleapis\.com\//i.test(url) ||
        /(?:^|\/\/|\.)abysscdn\.com\//i.test(url) ||
        (/iamcdn\.net\//i.test(url) && /\/(?:mediastor|mp4)\b/i.test(url))
      );
    }

    /// V1 all-frames download uses decrypted `/sora/{size}/{token}` URLs only.
    /// JWPlayer's GCS `.mp4` / `#mp4/chunk` recipe and `sssrr.org/?timestamp=`
    /// JSON boot URLs 403 or save as JSON — do not send them to native.
    function isAbyssSoraURL(url) {
      return /\/sora\//i.test(String(url || ""));
    }

    function shouldSkipAbyssNonSoraURL(url) {
      if (!isOnAbyssEmbedPage()) return false;
      return !isAbyssSoraURL(url);
    }

    /// CDN shapes that 403 unless Referer is the Abyss player origin (not the embedder page).
    /// Mirrors the former native allowlist: `/sora/`, sssrr, abysscdn, `/mediastor` —
    /// not bare `.mp4` or all of GCS.
    function needsAbyssPlayerReferer(url) {
      if (!url || typeof url !== "string" || isPlayerAssetURL(url))
        return false;
      return (
        /\/sora\//i.test(url) ||
        /(?:^|\/\/|\.)sssrr\.org\//i.test(url) ||
        /(?:^|\/\/|\.)abysscdn\.com\//i.test(url) ||
        /\/mediastor\//i.test(url) ||
        (/iamcdn\.net\//i.test(url) && /\/(?:mediastor|mp4)\b/i.test(url))
      );
    }

    // --- panel: quality list + blob <video> attachment ----------------------
    function mapCapturedAbyssSources(mediaKind) {
      var abyssSources = state.capturedAbyssSources;
      if (
        !abyssSources ||
        !Array.isArray(abyssSources) ||
        abyssSources.length === 0
      ) {
        return [];
      }
      var kind = mediaKind || "video";
      return abyssSources
        .filter(function (source) {
          return source && source.url && !isForbiddenDownloadURL(source.url);
        })
        .map(function (source) {
          return {
            url: source.url,
            title: source.label ? String(source.label) : "Auto",
            type: kind,
            mimeType: "video/mp4",
          };
        });
    }

    /// Prefer the largest visible JWPlayer blob <video>, then a playing one.
    /// Do not use lastInteracted — pre-roll/overlay nodes can steal touch/play.
    function preferredAbyssPanelElement() {
      var eligible = collectEligiblePageMediaElements();
      if (!eligible.length) return null;
      var pool = eligible.filter(isBlobOrDataMediaElement);
      if (!pool.length) pool = eligible;
      if (pool.length === 1) return pool[0];
      var best = null;
      var bestArea = 0;
      var i;
      for (i = 0; i < pool.length; i++) {
        var area = visibleElementArea(pool[i]);
        if (area > bestArea) {
          bestArea = area;
          best = pool[i];
        }
      }
      if (best) return best;
      for (i = 0; i < pool.length; i++) {
        if (!pool[i].paused && !pool[i].ended) return pool[i];
      }
      return pool[0];
    }

    function isPreferredBlobPanelElement(element) {
      if (!element) return true;
      var preferred = preferredAbyssPanelElement();
      return !preferred || preferred === element;
    }

    /// Abyss decrypt posts every /sora/ size into `capturedAbyssSources`, but
    /// only the selected (usually highest) URL is sent as the active candidate.
    /// Attach the full labeled list so native can offer 360p/720p/… when the
    /// top CDN node 404s (same as V1 `sourcesFromAbyss`).
    /// On embed pages the blob JWPlayer <video> src does not match a candidate
    /// URL, so attach to that player only — not every eligible media node.
    function abyssQualitySources(candidateURL, mediaKind, element) {
      var mapped = mapCapturedAbyssSources(mediaKind);
      if (!mapped.length) return [];
      if (isOnAbyssEmbedPage()) {
        if (element && !isPreferredBlobPanelElement(element)) return [];
        return mapped;
      }
      var normalizedCandidate = normalizeURL(candidateURL) || candidateURL;
      var belongs = mapped.some(function (source) {
        var normalized = normalizeURL(source.url) || source.url;
        return normalized === normalizedCandidate;
      });
      if (!belongs && !needsAbyssPlayerReferer(candidateURL || "")) {
        return [];
      }
      return mapped;
    }

    function capturedAbyssSelectedCandidate(element) {
      if (!isOnAbyssEmbedPage()) return null;
      if (element && !isPreferredBlobPanelElement(element)) return null;
      var selected =
        state.capturedAbyssMetadata && state.capturedAbyssMetadata.selected;
      var raw = state.capturedAbyssSources;
      var url = (selected && selected.url) || (raw && raw[0] && raw[0].url);
      if (!url || isForbiddenDownloadURL(url)) return null;
      return {
        url: url,
        source: "jwplayer",
        mediaType: "unknown",
        progressive: true,
      };
    }

    // --- alternate: Vietmup / AnimeVietsub / iframe mount + forced posts -----
    // VietMup: signed /api/stream is the Vip HLS path, but many titles have dead
    // TikTok CDN segments. The in-page player then auto-falls back to Abyss (MP4
    // iframe). When Abyss/Embed exists, switch there first and defer Vip HLS so we
    // capture the progressive URL the site actually plays.
    registerAdapter(
      function () {
        return hostMatches(SITE_HOSTS.multiServerFallbackPlayers);
      },
      function (add) {
        // User script injects at document-start — body/RSC flight (servers + Abyss)
        // is often not present yet. Emitting /api/stream from a partial parse
        // auto-downloads Vip HLS before Abyss is visible. Wait for DOM.
        if (document.readyState === "loading") {
          return;
        }

        var slug = "";
        try {
          var parts = (location.pathname || "").split("/").filter(Boolean);
          if (parts[0] === "watch" && parts[1]) slug = parts[1];
        } catch (e) {}

        var streamEntries = [];
        var directEntries = [];
        var seenStreams = {};
        var hasAbyss = false;
        var hasEmbed = false;
        var abyssIds = [];
        var embedURLs = [];

        function decodeFlight(text) {
          return String(text || "")
            .replace(/\\"/g, '"')
            .replace(/\\\//g, "/")
            .replace(/\\u002F/gi, "/");
        }

        function noteServerURL(rawURL, type, errored) {
          var kind = String(type || "").toLowerCase();
          if (kind === "abyss") {
            hasAbyss = true;
            if (rawURL && !/^https?:/i.test(String(rawURL))) {
              abyssIds.push(String(rawURL));
            } else if (rawURL) {
              var abyssResolved = absoluteURL(rawURL);
              if (abyssResolved) abyssIds.push(abyssResolved);
            }
            return;
          }
          if (kind === "embed") {
            hasEmbed = true;
            var embedResolved = absoluteURL(rawURL);
            if (embedResolved) embedURLs.push(embedResolved);
            return;
          }
          var resolved = absoluteURL(rawURL);
          if (!resolved) return;
          if (kind === "direct") {
            directEntries.push(resolved);
            return;
          }
          if (kind === "m3u8") {
            if (seenStreams[resolved]) {
              if (errored) {
                for (var si = 0; si < streamEntries.length; si++) {
                  if (streamEntries[si].url === resolved)
                    streamEntries[si].errored = true;
                }
              }
              return;
            }
            seenStreams[resolved] = true;
            streamEntries.push({ url: resolved, errored: !!errored });
          }
        }

        function harvestServersJSON(text) {
          var decoded = decodeFlight(text);
          // Non-greedy \[.*?\] stops at the first nested `]` inside urls:[...],
          // so Abyss/Embed never parse. Walk brackets + quoted strings instead.
          var needle = '"servers"';
          var from = 0;
          while (from < decoded.length) {
            var start = decoded.indexOf(needle, from);
            if (start < 0) break;
            var i = start + needle.length;
            while (
              i < decoded.length &&
              (decoded.charAt(i) === " " ||
                decoded.charAt(i) === "\t" ||
                decoded.charAt(i) === "\n" ||
                decoded.charAt(i) === "\r" ||
                decoded.charAt(i) === ":")
            ) {
              i++;
            }
            if (decoded.charAt(i) !== "[") {
              from = start + 1;
              continue;
            }
            var begin = i;
            var depth = 0;
            var end = -1;
            for (; i < decoded.length; i++) {
              var c = decoded.charAt(i);
              if (c === '"') {
                i++;
                while (i < decoded.length) {
                  if (decoded.charAt(i) === "\\") {
                    i += 2;
                    continue;
                  }
                  if (decoded.charAt(i) === '"') break;
                  i++;
                }
                continue;
              }
              if (c === "[") depth++;
              else if (c === "]") {
                depth--;
                if (depth === 0) {
                  end = i + 1;
                  break;
                }
              }
            }
            if (end < 0) break;
            from = end;
            // Video object order is servers → source/status/tags → slug. Tag entries
            // also have "slug", so require the watch pathname slug in a wide window.
            if (slug) {
              var windowText = decoded.substring(
                Math.max(0, begin - 80),
                Math.min(decoded.length, end + 5000)
              );
              if (
                windowText.indexOf('"slug":"' + slug + '"') < 0 &&
                windowText.indexOf('"slug": "' + slug + '"') < 0
              ) {
                continue;
              }
            }
            var servers = null;
            try {
              servers = JSON.parse(decoded.substring(begin, end));
            } catch (e) {
              continue;
            }
            if (!Array.isArray(servers)) continue;
            servers.forEach(function (server) {
              if (!server || !Array.isArray(server.urls)) return;
              var type = String(server.type || "");
              var errored = !!server.errored;
              server.urls.forEach(function (u) {
                noteServerURL(u, type, errored);
              });
            });
            if (slug) break;
          }

          // Fallback tokens only when harvest did not already classify them.
          var streamRe = /\/api\/stream\?t=[A-Za-z0-9_\-]+/g;
          var sm;
          while ((sm = streamRe.exec(decoded)) !== null) {
            var streamURL = absoluteURL(sm[0]);
            if (!streamURL || seenStreams[streamURL]) continue;
            seenStreams[streamURL] = true;
            streamEntries.push({ url: streamURL, errored: false });
          }
        }

        document.querySelectorAll("script").forEach(function (s) {
          var text = s.textContent || "";
          if (
            text.indexOf("servers") !== -1 ||
            text.indexOf("/api/stream") !== -1
          ) {
            harvestServersJSON(text);
          }
        });
        try {
          var html =
            document.documentElement && document.documentElement.innerHTML;
          if (
            html &&
            (html.indexOf("/api/stream") !== -1 ||
              html.indexOf('\\"servers\\"') !== -1 ||
              html.indexOf('"servers"') !== -1 ||
              html.indexOf('servers\\"') !== -1)
          ) {
            harvestServersJSON(html);
          }
        } catch (e) {}

        // Watch pages always prefer Abyss/Embed when present; do not auto-download
        // Vip HLS from a partial harvest that missed servers JSON.
        var hasKnownAlternate =
          hasAbyss || hasEmbed || pageHasAlternatePlaybackServer();
        var preferAlternate = !!slug || hasKnownAlternate;
        directEntries.forEach(function (url) {
          // A direct server is only deferred after this pass has confirmed an
          // alternate. Otherwise it is the sole usable candidate and must start.
          add(
            url,
            hasKnownAlternate ? "vietmup-direct-deferred" : "vietmup-direct"
          );
        });
        streamEntries.forEach(function (entry) {
          if (preferAlternate) {
            // Keep visible for manual retry, but do not auto-download Vip HLS when
            // Abyss/Embed can supply a progressive file.
            add(entry.url, "vietmup-stream-deferred");
          } else if (entry.errored) {
            add(entry.url, "vietmup-stream-errored");
          } else {
            add(entry.url, "vietmup-stream");
          }
        });

        if (preferAlternate) {
          try {
            state.vietmupAbyssIds = abyssIds.slice();
            state.vietmupEmbedURLs = embedURLs.slice();
          } catch (e) {}
          schedulePreferAlternatePlaybackServer([
            "Abyss",
            "Embed Source",
            "Embed",
            "Google",
            "XFast",
          ]);
        }
      },
      {
        matchURL: function (url) {
          return (
            /\/api\/stream\?/i.test(url) ||
            /cdn\.vietmup\.pro\/m3u8\//i.test(url) ||
            /cdn\.vietmup\.pro\/.*\.(?:mp4|m3u8)(?:[/?#]|$)/i.test(url) ||
            /(?:^|\.)(?:iamcdn\.net|abyssplayer\.com|emb\.cd-vs\.com)\//i.test(
              url
            )
          );
        },
        classifyURL: function (candidate) {
          function onWatchPage() {
            try {
              return (location.pathname || "").indexOf("/watch/") === 0;
            } catch (e) {
              return false;
            }
          }
          function watchSlug() {
            try {
              var parts = (location.pathname || "").split("/").filter(Boolean);
              return parts[0] === "watch" && parts[1] ? parts[1] : "";
            } catch (e) {
              return "";
            }
          }
          function urlMatchesWatchSlug(url) {
            var slug = watchSlug();
            if (!slug || !url) return false;
            return String(url).toLowerCase().indexOf(slug.toLowerCase()) !== -1;
          }

          if (candidate.source === "vietmup-direct-deferred") {
            // Server metadata can retain a stale direct CDN file. Defer it only
            // after the collector has confirmed an Abyss/Embed alternate.
            return {
              sitePriority: 2,
              progressive: false,
              replaceActive: false,
            };
          }
          if (candidate.source === "vietmup-direct") {
            return {
              sitePriority: -12,
              progressive: true,
              replaceActive: true,
              preservePreviousAsFallback: true,
            };
          }

          // Related-rail / other-title MP4s appear in page scripts (e.g. phe69.site).
          // Never auto-prefer those over Abyss live capture for the current watch slug.
          if (onWatchPage() && candidate.progressive) {
            var weakSource =
              candidate.source === "script" ||
              candidate.source === "scrape" ||
              candidate.source === "link" ||
              candidate.source === "meta" ||
              candidate.source === "data-attr" ||
              candidate.source === "json-ld" ||
              candidate.source === "source-element";
            if (weakSource && !urlMatchesWatchSlug(candidate.url)) {
              return {
                sitePriority: 8,
                progressive: true,
                replaceActive: false,
              };
            }
          }

          // A verified live Abyss progressive stream beats Vip HLS.
          if (
            candidate.progressive &&
            needsAbyssPlayerReferer(candidate.url) &&
            (candidate.source === "resource" ||
              candidate.source === "fetch" ||
              candidate.source === "xhr" ||
              candidate.source === "media-src" ||
              candidate.source === "media-play" ||
              candidate.source === "media-event" ||
              candidate.source === "hlsjs" ||
              candidate.source === "response" ||
              candidate.source === "jwplayer")
          ) {
            return {
              sitePriority: -13,
              progressive: true,
              replaceActive: true,
              preservePreviousAsFallback: true,
            };
          }
          if (
            candidate.source === "vietmup-stream-errored" ||
            candidate.source === "vietmup-stream-deferred"
          ) {
            return {
              sitePriority: 2,
              mediaType: "hls",
              progressive: false,
              replaceActive: false,
            };
          }
          if (candidate.source === "vietmup-stream") {
            // Belt-and-suspenders: watch pages must not auto-download Vip HLS.
            if (onWatchPage() || pageHasAlternatePlaybackServer()) {
              return {
                sitePriority: 2,
                mediaType: "hls",
                progressive: false,
                replaceActive: false,
              };
            }
            return {
              sitePriority: -11,
              mediaType: "hls",
              progressive: false,
              replaceActive: true,
              preferNewest: true,
            };
          }
          if (/\/api\/stream\?/i.test(candidate.url)) {
            if (onWatchPage() || pageHasAlternatePlaybackServer()) {
              return {
                sitePriority: 2,
                mediaType: "hls",
                progressive: false,
                replaceActive: false,
              };
            }
            return {
              sitePriority: -10,
              mediaType: "hls",
              progressive: false,
              replaceActive: true,
            };
          }
          if (
            /cdn\.vietmup\.pro\/m3u8\//i.test(candidate.url) &&
            (candidate.source === "script" ||
              candidate.source === "scrape" ||
              candidate.source === "link" ||
              candidate.source === "meta")
          ) {
            return { sitePriority: 4 };
          }
          // Watch pages: any remaining HLS is low-confidence until Abyss progressive
          // lands (covers third-party rail playlists that lack vietmup CDN host marks).
          if (
            onWatchPage() &&
            (candidate.mediaType === "hls" ||
              /\.m3u8(?:[/?#]|$)/i.test(candidate.url) ||
              /\/api\/stream\?/i.test(candidate.url))
          ) {
            return {
              sitePriority: Math.max(2, candidate.sitePriority || 0),
              mediaType: "hls",
              progressive: false,
              replaceActive: false,
            };
          }
          return null;
        },
      }
    );
    // AnimeVietsub: DU playlists are SAMPLE-AES-CTR (units.abyss.isDUPlaylistURL).
    // Auto-switch to HDX(ADS), which loads an Abyss iframe; soTrymJWPlayers
    // inside that iframe publishes the decrypted `/sora/` URL.
    registerAdapter(
      function () {
        return hostMatches(SITE_HOSTS.animeVietsubPlayers);
      },
      function (add) {
        if (document.readyState === "loading") return;

        var serverLinks = Array.prototype.slice.call(
          document.querySelectorAll("a[data-href][data-play]")
        );
        if (serverLinks.length === 0) return;

        function hasActiveMarker(link) {
          var node = link;
          var depth = 0;
          while (node && depth++ < 4) {
            if (/(^|\s)active(?:\s|$)/i.test(node.className || "")) return true;
            node = node.parentElement;
          }
          return false;
        }

        function linkLabel(link) {
          return (link.textContent || "").replace(/\s+/g, " ").trim();
        }

        var active = null;
        serverLinks.forEach(function (link) {
          if (!active && hasActiveMarker(link)) active = link;
        });
        var activePlay = active
          ? String(active.getAttribute("data-play") || "")
          : "";
        var alternate = null;
        serverLinks.forEach(function (link) {
          if (!alternate && /\bHDX\s*\(\s*ADS\s*\)/i.test(linkLabel(link))) {
            alternate = link;
          }
        });
        serverLinks.forEach(function (link) {
          var play = String(link.getAttribute("data-play") || "");
          if (!alternate && active && play && play !== activePlay)
            alternate = link;
        });
        if (!alternate) return;

        if (!state.animeVietsubAlternateClicked) {
          state.animeVietsubAlternateClicked = true;
          clickElement(alternate);
        }
      }
    );
    // Generic Abyss iframe handler: any page that contains an Abyss player
    // iframe. Demote non-/sora/ parent-frame media so the iframe adapter can
    // win ranking, without deferNative (that would drop the parent's own
    // downloadable streams on mixed-player pages).
    registerAdapter(
      function () {
        if (document.readyState === "loading") return false;
        return !!document.querySelector(
          "iframe[src*='abyssplayer'], iframe[src*='abyss.to'], iframe[src*='abysscdn'], iframe[src*='playhydrax'], iframe[src*='freeplayervideo']"
        );
      },
      function () {
        state.abyssIframeDetected = true;
      },
      {
        classifyURL: function (candidate) {
          if (!state.abyssIframeDetected) return null;
          if (isAbyssSoraURL(candidate.url)) return null;
          return {
            sitePriority: 8,
            mediaType: candidate.mediaType || "unknown",
            progressive: false,
            replaceActive: false,
          };
        },
      }
    );

    // Abyss iframe: SoTrym → JWPlayer file (often `//*.sssrr.org/sora/…`).
    registerAdapter(
      function () {
        return hostMatches(SITE_HOSTS.soTrymJWPlayers);
      },
      function (add) {
        units.playerHooks.hookSoTrym();
        units.playerHooks.hookJWPlayer();
        tryDismissAbyssOverlay();
        collectMediaElementSources(add, "media-src");
        if (!state.abyssPollHooked) {
          state.abyssPollHooked = true;
          var polls = 0;
          var pollId = setInterval(function () {
            polls++;
            tryDismissAbyssOverlay();
            try {
              if (typeof window.jwplayer === "function") {
                units.playerHooks.captureJWInstance(window.jwplayer());
              }
            } catch (e) {}
            if (polls > 40) clearInterval(pollId);
          }, 500);
        }
      },
      {
        matchURL: function (url) {
          return isAbyssStreamURL(url);
        },
        classifyURL: function (candidate) {
          if (shouldSkipAbyssNonSoraURL(candidate.url)) {
            return { deferNative: true };
          }
          if (
            isAbyssSoraURL(candidate.url) ||
            isAbyssStreamURL(candidate.url) ||
            candidate.source === "jwplayer" ||
            candidate.source === "sotrym"
          ) {
            return {
              sitePriority: -13,
              progressive: true,
              mediaType: "unknown",
              replaceActive: true,
            };
          }
          return null;
        },
      }
    );
    function hasAlternatePlayerFrame() {
      return !!document.querySelector(
        "iframe[src*='abyssplayer'], iframe[src*='emb.cd-vs'], iframe[src*='abyss.to']"
      );
    }

    function ensureVietmupAlternateTargets() {
      if ((state.vietmupAbyssIds || []).length > 0) return;
      var ids = [];
      var embeds = [];
      try {
        var html =
          document.documentElement && document.documentElement.innerHTML;
        if (!html) return;
        var decoded = String(html)
          .replace(/\\"/g, '"')
          .replace(/\\\//g, "/")
          .replace(/\\u002F/gi, "/");
        var m;
        var abyssRe = /"type"\s*:\s*"abyss"\s*,\s*"urls"\s*:\s*\[\s*"([^"]+)"/g;
        while ((m = abyssRe.exec(decoded)) !== null) ids.push(m[1]);
        var embedRe =
          /"type"\s*:\s*"embed"\s*,\s*"urls"\s*:\s*\[\s*"(https?:[^"]+)"/g;
        while ((m = embedRe.exec(decoded)) !== null) embeds.push(m[1]);
      } catch (e) {}
      state.vietmupAbyssIds = ids;
      state.vietmupEmbedURLs = embeds;
    }

    function alternatePlayerSrc() {
      ensureVietmupAlternateTargets();
      var ids = state.vietmupAbyssIds || [];
      var embeds = state.vietmupEmbedURLs || [];
      if (ids.length) {
        var id = ids[0];
        return {
          src: /^https?:/i.test(id) ? id : "https://abyssplayer.com/" + id,
          label: "Abyss",
        };
      }
      if (embeds.length) {
        return { src: embeds[0], label: "Embed" };
      }
      return null;
    }

    function clickElement(el) {
      try {
        el.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            cancelable: true,
            view: window,
          })
        );
      } catch (e) {
        try {
          el.click();
        } catch (e2) {}
      }
    }

    function preferAlternatePlaybackServer(preferredNames) {
      var names = preferredNames || [
        "Abyss",
        "Embed Source",
        "Embed",
        "Google",
        "XFast",
      ];
      ensureVietmupAlternateTargets();

      // Success = Abyss/Embed iframe actually present (not merely "we clicked").
      if (hasAlternatePlayerFrame()) {
        if (!state.alternateSwitchDone) {
          state.alternateSwitchDone = "Abyss";
        }
        return state.alternateSwitchDone;
      }

      // A prior click may have set done without mounting an iframe — allow retry.
      if (state.alternateSwitchDone && !hasAlternatePlayerFrame()) {
        state.alternateSwitchDone = null;
      }

      // Prefer React server buttons once; avoid repeated clicks that remount iframes.
      if (!state.alternateButtonClicked) {
        state.alternateButtonClicked = true;
        var buttons = document.querySelectorAll("button");
        for (var i = 0; i < names.length; i++) {
          var want = names[i];
          var clicked = false;
          for (var j = 0; j < buttons.length; j++) {
            var el = buttons[j];
            var label = (el.textContent || "").replace(/\s+/g, " ").trim();
            if (label !== want && label.indexOf(want) !== 0) continue;
            clickElement(el);
            clicked = true;
            break;
          }
          if (clicked) break;
        }
      }

      // Vip uses XgPlayer (no iframe). Abyss needs an iframe — inject once if React
      // did not mount one after the click.
      var forced = forceAlternatePlayerFrame();
      if (forced && hasAlternatePlayerFrame()) {
        state.alternateSwitchDone = forced;
        watchAndRestoreAlternateFrame();
        return forced;
      }
      return hasAlternatePlayerFrame()
        ? state.alternateSwitchDone || "Abyss"
        : null;
    }

    function forceAlternatePlayerFrame() {
      // Never remount an existing Abyss iframe — resetting src cancels load (-999)
      // and prevents JWPlayer from ever emitting the progressive URL.
      var live = document.querySelector(
        "iframe[src*='abyssplayer'], iframe[src*='abyss.to'], iframe[src*='emb.cd-vs']"
      );
      if (live) {
        state.abyssMountSrc = live.src || state.abyssMountSrc;
        return "Abyss";
      }

      var target = alternatePlayerSrc();
      if (!target || !target.src) return null;

      // Already mounted this exact player once in this document.
      if (state.abyssMountSrc === target.src && state.abyssMountedOnce) {
        return target.label;
      }

      var container =
        document.querySelector(".aspect-video") ||
        document.querySelector("[class*='aspect-video']");
      if (!container) return null;
      try {
        var iframe = document.createElement("iframe");
        iframe.src = target.src;
        iframe.className = "w-full h-full";
        iframe.style.cssText = "width:100%;height:100%;border:0;";
        iframe.setAttribute("allowfullscreen", "true");
        iframe.setAttribute(
          "allow",
          "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
        );
        container.innerHTML = "";
        container.appendChild(iframe);
        state.abyssMountSrc = target.src;
        state.abyssMountedOnce = true;
      } catch (e) {
        return null;
      }
      return target.label;
    }

    function watchAndRestoreAlternateFrame() {
      if (state.abyssRestoreObserver) return;
      var pending = null;
      var restorations = 0;
      state.abyssRestoreObserver = new MutationObserver(function () {
        if (hasAlternatePlayerFrame()) return;
        if (!state.abyssMountSrc) return;
        if (pending) return;
        pending = setTimeout(function () {
          pending = null;
          if (hasAlternatePlayerFrame()) return;
          if (restorations >= 2) {
            try {
              state.abyssRestoreObserver.disconnect();
            } catch (e) {}
            return;
          }
          restorations++;
          state.abyssMountedOnce = false;
          forceAlternatePlayerFrame();
        }, 750);
      });
      try {
        state.abyssRestoreObserver.observe(document.documentElement, {
          childList: true,
          subtree: true,
        });
      } catch (e) {}
      setTimeout(function () {
        try {
          state.abyssRestoreObserver && state.abyssRestoreObserver.disconnect();
        } catch (e2) {}
      }, 15000);
    }

    function schedulePreferAlternatePlaybackServer(preferredNames) {
      var names = preferredNames || [
        "Abyss",
        "Embed Source",
        "Embed",
        "Google",
        "XFast",
      ];
      if (hasAlternatePlayerFrame()) {
        state.alternateSwitchDone = state.alternateSwitchDone || "Abyss";
        return state.alternateSwitchDone;
      }
      if (state.alternateSwitchScheduled) {
        return state.alternateSwitchDone || true;
      }
      state.alternateSwitchScheduled = true;
      var delays = [0, 500, 1500, 3000, 6000];
      delays.forEach(function (delay) {
        setTimeout(function () {
          if (hasAlternatePlayerFrame()) {
            if (!state.alternateSwitchDone) {
              state.alternateSwitchDone = "Abyss";
            }
            return;
          }
          preferAlternatePlaybackServer(names);
        }, delay);
      });
      return preferAlternatePlaybackServer(names) || true;
    }

    function pageHasAlternatePlaybackServer() {
      var labels = ["Abyss", "Embed Source", "Embed", "Google", "XFast"];
      var buttons = document.querySelectorAll("button, [role='button'], a");
      for (var i = 0; i < buttons.length; i++) {
        var label = (buttons[i].textContent || "").replace(/\s+/g, " ").trim();
        for (var j = 0; j < labels.length; j++) {
          if (label.indexOf(labels[j]) !== -1) return true;
        }
      }
      return !!alternatePlayerSrc();
    }
    /// Post Abyss stream URLs that may lack a media extension (`/sora/…`).
    function postForced(url, source, hints) {
      if (!url || typeof url !== "string") return;
      if (url.indexOf("blob:") === 0 || url.indexOf("data:") === 0) return;
      if (url.indexOf("/#") === 0) return;
      if (isPlayerAssetURL(url)) return;
      if (shouldSkipAbyssNonSoraURL(url)) return;
      if (/\.mp4#/i.test(url)) url = url.split("#")[0];
      var absolute = normalizeURL(url) || absoluteURL(url);
      if (!absolute || absolute.indexOf("http") !== 0) return;
      if (isPlayerAssetURL(absolute) || !isAbyssStreamURL(absolute)) return;
      if (state.forcedPosted && state.forcedPosted[absolute]) return;
      state.forcedPosted = state.forcedPosted || {};
      state.forcedPosted[absolute] = true;

      var candidate = classifyCandidate(absolute, source || "jwplayer", hints);
      if (!candidate) {
        candidate = {
          url: absolute,
          source: source || "jwplayer",
          sitePriority: -13,
          priority: 1,
          mediaType: "unknown",
          progressive: true,
          preview: false,
          sameSite: false,
          qualityRank: 100,
          replaceActive: true,
          preferNewest: false,
        };
      } else {
        candidate.sitePriority = Math.min(candidate.sitePriority || 0, -13);
        candidate.progressive = true;
        candidate.replaceActive = true;
      }
      // Only the decrypted selected /sora/ URL should displace an earlier
      // candidate. Marking every /sora/ variant preferNewest last-wins a
      // lower quality when multiple sizes are posted.
      if (hints && hints.preferNewest) {
        candidate.preferNewest = true;
      }
      // postForced only runs in Abyss player frames (incl. GCS `.mp4`); always set hint.
      if (!candidate.refererHint) {
        candidate.refererHint = abyssPlayerReferer();
      }
      candidate.pageURL = location.href;
      if (!pageHasMediaElement()) {
        pendingMediaCandidates[candidate.url] = candidate;
        return;
      }
      flushPendingMediaCandidates();
      sendCandidate(candidate);
    }

    function tryDismissAbyssOverlay() {
      try {
        // Remove the play gate; do not click it (ad window.open breaks JWPlayer in WKWebView).
        // Only force play() when the gate was actually present. Calling play() on
        // every poll (no overlay) desyncs JWPlayer controls on WKWebView
        // (MB-23290: animesub.site / anime3s embed — pause/play button missing).
        var overlay = document.getElementById("overlay");
        if (!overlay) {
          return;
        }
        try {
          overlay.onclick = null;
          overlay.ontouchend = null;
        } catch (e) {}
        try {
          overlay.remove();
        } catch (e2) {}
        if (typeof window.jwplayer === "function") {
          var player = window.jwplayer();
          if (player && typeof player.play === "function") {
            try {
              player.play();
            } catch (e3) {}
          }
        }
      } catch (e) {}
    }
    // --- embed: decrypt page datas → /sora/ URLs ----------------------------
    function bootAbyssEmbedPage() {
      if (!isOnAbyssEmbedPage()) return;

      const DEFAULT_QUALITY = "h";
      const DATAS_REGEX = /const\s+datas\s*=\s*"([^"]*)"/;

      function md5SafeAdd(x, y) {
        const lsw = (x & 0xffff) + (y & 0xffff);
        const msw = (x >> 16) + (y >> 16) + (lsw >> 16);
        return (msw << 16) | (lsw & 0xffff);
      }

      function md5BitRotateLeft(num, cnt) {
        return (num << cnt) | (num >>> (32 - cnt));
      }

      function md5cmn(q, a, b, x, s, t) {
        return md5SafeAdd(
          md5BitRotateLeft(md5SafeAdd(md5SafeAdd(a, q), md5SafeAdd(x, t)), s),
          b
        );
      }

      function md5ff(a, b, c, d, x, s, t) {
        return md5cmn((b & c) | (~b & d), a, b, x, s, t);
      }

      function md5gg(a, b, c, d, x, s, t) {
        return md5cmn((b & d) | (c & ~d), a, b, x, s, t);
      }

      function md5hh(a, b, c, d, x, s, t) {
        return md5cmn(b ^ c ^ d, a, b, x, s, t);
      }

      function md5ii(a, b, c, d, x, s, t) {
        return md5cmn(c ^ (b | ~d), a, b, x, s, t);
      }

      function md5BinlMD5(x, len) {
        x[len >> 5] |= 0x80 << len % 32;
        x[(((len + 64) >>> 9) << 4) + 14] = len;

        let a = 1732584193;
        let b = -271733879;
        let c = -1732584194;
        let d = 271733878;

        for (let i = 0; i < x.length; i += 16) {
          const olda = a;
          const oldb = b;
          const oldc = c;
          const oldd = d;

          a = md5ff(a, b, c, d, x[i], 7, -680876936);
          d = md5ff(d, a, b, c, x[i + 1], 12, -389564586);
          c = md5ff(c, d, a, b, x[i + 2], 17, 606105819);
          b = md5ff(b, c, d, a, x[i + 3], 22, -1044525330);
          a = md5ff(a, b, c, d, x[i + 4], 7, -176418897);
          d = md5ff(d, a, b, c, x[i + 5], 12, 1200080426);
          c = md5ff(c, d, a, b, x[i + 6], 17, -1473231341);
          b = md5ff(b, c, d, a, x[i + 7], 22, -45705983);
          a = md5ff(a, b, c, d, x[i + 8], 7, 1770035416);
          d = md5ff(d, a, b, c, x[i + 9], 12, -1958414417);
          c = md5ff(c, d, a, b, x[i + 10], 17, -42063);
          b = md5ff(b, c, d, a, x[i + 11], 22, -1990404162);
          a = md5ff(a, b, c, d, x[i + 12], 7, 1804603682);
          d = md5ff(d, a, b, c, x[i + 13], 12, -40341101);
          c = md5ff(c, d, a, b, x[i + 14], 17, -1502002290);
          b = md5ff(b, c, d, a, x[i + 15], 22, 1236535329);

          a = md5gg(a, b, c, d, x[i + 1], 5, -165796510);
          d = md5gg(d, a, b, c, x[i + 6], 9, -1069501632);
          c = md5gg(c, d, a, b, x[i + 11], 14, 643717713);
          b = md5gg(b, c, d, a, x[i], 20, -373897302);
          a = md5gg(a, b, c, d, x[i + 5], 5, -701558691);
          d = md5gg(d, a, b, c, x[i + 10], 9, 38016083);
          c = md5gg(c, d, a, b, x[i + 15], 14, -660478335);
          b = md5gg(b, c, d, a, x[i + 4], 20, -405537848);
          a = md5gg(a, b, c, d, x[i + 9], 5, 568446438);
          d = md5gg(d, a, b, c, x[i + 14], 9, -1019803690);
          c = md5gg(c, d, a, b, x[i + 3], 14, -187363961);
          b = md5gg(b, c, d, a, x[i + 8], 20, 1163531501);
          a = md5gg(a, b, c, d, x[i + 13], 5, -1444681467);
          d = md5gg(d, a, b, c, x[i + 2], 9, -51403784);
          c = md5gg(c, d, a, b, x[i + 7], 14, 1735328473);
          b = md5gg(b, c, d, a, x[i + 12], 20, -1926607734);

          a = md5hh(a, b, c, d, x[i + 5], 4, -378558);
          d = md5hh(d, a, b, c, x[i + 8], 11, -2022574463);
          c = md5hh(c, d, a, b, x[i + 11], 16, 1839030562);
          b = md5hh(b, c, d, a, x[i + 14], 23, -35309556);
          a = md5hh(a, b, c, d, x[i + 1], 4, -1530992060);
          d = md5hh(d, a, b, c, x[i + 4], 11, 1272893353);
          c = md5hh(c, d, a, b, x[i + 7], 16, -155497632);
          b = md5hh(b, c, d, a, x[i + 10], 23, -1094730640);
          a = md5hh(a, b, c, d, x[i + 13], 4, 681279174);
          d = md5hh(d, a, b, c, x[i], 11, -358537222);
          c = md5hh(c, d, a, b, x[i + 3], 16, -722521979);
          b = md5hh(b, c, d, a, x[i + 6], 23, 76029189);
          a = md5hh(a, b, c, d, x[i + 9], 4, -640364487);
          d = md5hh(d, a, b, c, x[i + 12], 11, -421815835);
          c = md5hh(c, d, a, b, x[i + 15], 16, 530742520);
          b = md5hh(b, c, d, a, x[i + 2], 23, -995338651);

          a = md5ii(a, b, c, d, x[i], 6, -198630844);
          d = md5ii(d, a, b, c, x[i + 7], 10, 1126891415);
          c = md5ii(c, d, a, b, x[i + 14], 15, -1416354905);
          b = md5ii(b, c, d, a, x[i + 5], 21, -57434055);
          a = md5ii(a, b, c, d, x[i + 12], 6, 1700485571);
          d = md5ii(d, a, b, c, x[i + 3], 10, -1894986606);
          c = md5ii(c, d, a, b, x[i + 10], 15, -1051523);
          b = md5ii(b, c, d, a, x[i + 1], 21, -2054922799);
          a = md5ii(a, b, c, d, x[i + 8], 6, 1873313359);
          d = md5ii(d, a, b, c, x[i + 15], 10, -30611744);
          c = md5ii(c, d, a, b, x[i + 6], 15, -1560198380);
          b = md5ii(b, c, d, a, x[i + 13], 21, 1309151649);
          a = md5ii(a, b, c, d, x[i + 4], 6, -145523070);
          d = md5ii(d, a, b, c, x[i + 11], 10, -1120210379);
          c = md5ii(c, d, a, b, x[i + 2], 15, 718787259);
          b = md5ii(b, c, d, a, x[i + 9], 21, -343485551);

          a = md5SafeAdd(a, olda);
          b = md5SafeAdd(b, oldb);
          c = md5SafeAdd(c, oldc);
          d = md5SafeAdd(d, oldd);
        }

        return [a, b, c, d];
      }

      function md5Rstr2Binl(input) {
        const output = [];
        output[(input.length >> 2) - 1] = undefined;
        for (let i = 0; i < output.length; i += 1) {
          output[i] = 0;
        }
        const length8 = input.length * 8;
        for (let i = 0; i < length8; i += 8) {
          output[i >> 5] |= (input.charCodeAt(i / 8) & 0xff) << i % 32;
        }
        return output;
      }

      function md5Binl2Rstr(input) {
        let output = "";
        const length32 = input.length * 32;
        for (let i = 0; i < length32; i += 8) {
          output += String.fromCharCode((input[i >> 5] >>> i % 32) & 0xff);
        }
        return output;
      }

      function md5Rstr2Hex(input) {
        const hexTab = "0123456789abcdef";
        let output = "";
        for (let i = 0; i < input.length; i += 1) {
          const x = input.charCodeAt(i);
          output += hexTab.charAt((x >>> 4) & 0x0f) + hexTab.charAt(x & 0x0f);
        }
        return output;
      }

      function md5Hex(inputBytes) {
        const bytes =
          inputBytes instanceof Uint8Array
            ? inputBytes
            : new Uint8Array(inputBytes);
        let raw = "";
        for (let i = 0; i < bytes.length; i += 1) {
          raw += String.fromCharCode(bytes[i]);
        }
        const digest = md5Binl2Rstr(
          md5BinlMD5(md5Rstr2Binl(raw), raw.length * 8)
        );
        return md5Rstr2Hex(digest);
      }

      function getKey(value) {
        let bytes;

        if (
          typeof value === "number" ||
          (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value))
        ) {
          bytes = new Uint8Array(
            String(value)
              .split("")
              .map((char) =>
                /\d/.test(char) ? Number(char) : char.charCodeAt(0)
              )
          );
        } else {
          bytes = new TextEncoder().encode(String(value ?? ""));
        }

        return md5Hex(bytes);
      }

      async function importAesCtrKey(keyHex) {
        const keyBytes = new TextEncoder().encode(keyHex);
        return crypto.subtle.importKey(
          "raw",
          keyBytes,
          { name: "AES-CTR" },
          false,
          ["encrypt", "decrypt"]
        );
      }

      async function decryptString(cipherText, keyHex) {
        const keyBytes = new TextEncoder().encode(keyHex);
        const iv = keyBytes.slice(0, 16);
        const data = new Uint8Array(
          [...cipherText].map((char) => char.charCodeAt(0) & 0xff)
        );
        const cryptoKey = await importAesCtrKey(keyHex);
        const plain = await crypto.subtle.decrypt(
          { name: "AES-CTR", counter: iv, length: 128 },
          cryptoKey,
          data
        );
        return new TextDecoder().decode(plain);
      }

      async function encryptAESCTR(data, keyHex) {
        const keyBytes = new TextEncoder().encode(keyHex);
        const iv = keyBytes.slice(0, 16);
        const cryptoKey = await importAesCtrKey(keyHex);
        const cipher = await crypto.subtle.encrypt(
          { name: "AES-CTR", counter: iv, length: 128 },
          cryptoKey,
          new TextEncoder().encode(data)
        );
        return String.fromCharCode(...new Uint8Array(cipher));
      }

      function doubleEncodeToBase64(input) {
        const first = btoa(input).replace(/=/g, "");
        const firstUtf8 = new TextEncoder().encode(first);
        let binary = "";
        for (let i = 0; i < firstUtf8.length; i += 1) {
          binary += String.fromCharCode(firstUtf8[i]);
        }
        return btoa(binary).replace(/=/g, "");
      }

      function buildCdnBaseUrl(domain, sub) {
        if (!domain || !sub) return null;
        const dot = domain.indexOf(".");
        const suffix = dot >= 0 ? domain.slice(dot + 1) : domain;
        return `https://${sub}.${suffix}`;
      }

      function findFirstData(mp4, source) {
        const firstDatas = mp4.firstDatas ?? mp4.fristDatas ?? [];
        return (
          firstDatas.find((entry) => entry?.res_id === source?.res_id) ?? null
        );
      }

      async function buildSoraUrl(metadata, source) {
        const { md5_id: md5Id, slug, mp4 } = metadata;
        const size = source.size;
        if (!md5Id || !slug || !size || source.res_id == null) return null;

        const cdn = buildCdnBaseUrl(mp4.domains?.[0], source.sub);
        if (!cdn) return null;

        const path = `/mp4/${md5Id}/${source.res_id}/${size}?v=${slug}`;
        const token = doubleEncodeToBase64(
          await encryptAESCTR(path, getKey(size))
        );
        return `${cdn}/sora/${size}/${token}`;
      }

      function sortSourcesByQuality(sources) {
        return [...sources].sort((a, b) => {
          const aSize = Number(a?.size ?? 0);
          const bSize = Number(b?.size ?? 0);
          if (aSize !== bSize) return aSize - bSize;

          const aLabel = Number(String(a?.label ?? "").replace(/\D/g, "")) || 0;
          const bLabel = Number(String(b?.label ?? "").replace(/\D/g, "")) || 0;
          return aLabel - bLabel;
        });
      }

      function pickSource(sources, options) {
        const available = sources.filter(Boolean);
        if (!available.length) return null;

        if (options.resolution) {
          return (
            available.find((source) => source.label === options.resolution) ??
            null
          );
        }

        const sorted = sortSourcesByQuality(available);
        switch (options.quality) {
          case "l":
            return sorted[0];
          case "m":
            return sorted[Math.floor((sorted.length - 1) / 2)];
          case "h":
          default:
            return sorted[sorted.length - 1];
        }
      }

      function extractDatasB64FromPage() {
        const scripts = document.getElementsByTagName("script");
        for (let i = 0; i < scripts.length; i += 1) {
          const html = scripts[i].textContent || scripts[i].innerHTML || "";
          const match = html.match(DATAS_REGEX);
          if (match?.[1]) return match[1];
        }
        return null;
      }

      function waitForDatas(timeoutMs) {
        const deadline = Date.now() + timeoutMs;
        return new Promise((resolve, reject) => {
          const check = () => {
            const datas = extractDatasB64FromPage();
            if (datas) {
              resolve(datas);
              return;
            }
            if (Date.now() > deadline) {
              reject(
                new Error(
                  "Timed out waiting for encrypted video metadata on the page."
                )
              );
              return;
            }
            setTimeout(check, 100);
          };
          check();
        });
      }

      async function parseEncryptedMetadata(datasB64) {
        const decodedDatas = atob(datasB64);
        const metadata = JSON.parse(decodedDatas);

        if (!metadata.media) {
          throw new Error("Encrypted media payload is missing from metadata.");
        }

        const mediaKey = `${metadata.user_id}:${metadata.slug}:${metadata.md5_id}`;
        const decryptionKey = getKey(mediaKey);
        const decrypted = await decryptString(metadata.media, decryptionKey);
        const video = JSON.parse(decrypted);
        const mp4 = video.mp4;

        if (!mp4?.sources?.length) {
          throw new Error("No playable sources found after decryption.");
        }

        return {
          slug: metadata.slug,
          md5_id: metadata.md5_id,
          mp4: {
            ...mp4,
            slug: metadata.slug,
            md5_id: metadata.md5_id,
          },
        };
      }

      async function extractDirectUrls(options) {
        const opts = {
          quality: DEFAULT_QUALITY,
          resolution: null,
          timeoutMs: 15000,
          ...options,
        };

        const datasB64 = await waitForDatas(opts.timeoutMs);
        const metadata = await parseEncryptedMetadata(datasB64);

        const sources = [];
        for (const source of metadata.mp4.sources.filter(Boolean)) {
          const firstData = findFirstData(metadata.mp4, source);
          sources.push({
            label: source.label,
            size: source.size,
            codec: source.codec,
            res_id: source.res_id,
            url: await buildSoraUrl(metadata, source),
            partSize: firstData?.partSize ?? null,
          });
        }

        const selectedSource = pickSource(metadata.mp4.sources, opts);
        const selected = selectedSource
          ? sources.find((entry) => entry.res_id === selectedSource.res_id) ??
            null
          : null;

        return {
          videoId: metadata.slug,
          md5_id: metadata.md5_id,
          pageUrl: window.location.href,
          selected,
          sources,
        };
      }

      const orderAbyssSourcesWithSelectedFirst = (sources, selected) => {
        if (!selected || selected.res_id == null) {
          return sources;
        }
        const selectedResId = selected.res_id;
        return [
          ...sources.filter((source) => source.res_id === selectedResId),
          ...sources.filter((source) => source.res_id !== selectedResId),
        ];
      };

      const applyAbyssDirectUrls = (result) => {
        const validSources = (result.sources || []).filter(
          (source) => source && source.url
        );
        if (!validSources.length) {
          return;
        }

        const orderedSources = orderAbyssSourcesWithSelectedFirst(
          validSources,
          result.selected
        );

        state.capturedAbyssSources = orderedSources;
        state.capturedAbyssMetadata = {
          videoId: result.videoId,
          md5_id: result.md5_id,
          selected: result.selected,
          pageUrl: result.pageUrl,
        };

        const selectedUrl =
          (result.selected && result.selected.url) || orderedSources[0].url;
        if (selectedUrl) {
          postForced(selectedUrl, "jwplayer", { preferNewest: true });
        }
        scanForPanelMedia();
      };

      extractDirectUrls()
        .then(applyAbyssDirectUrls)
        .catch(function () {});
    }
    var urls = {
      isOnEmbedPage: isOnAbyssEmbedPage,
      isStreamURL: isAbyssStreamURL,
      shouldSkipNonSoraURL: shouldSkipAbyssNonSoraURL,
      needsPlayerReferer: needsAbyssPlayerReferer,
      playerReferer: abyssPlayerReferer,
      isDUPlaylistURL: isAnimeVietsubDUPlaylistURL,
    };
    var panel = {
      qualitySources: abyssQualitySources,
      selectedCandidate: capturedAbyssSelectedCandidate,
      isPreferredBlobPanelElement: isPreferredBlobPanelElement,
    };
    // alternate helpers (tryDismiss*, preferAlternate*, isSoraURL) stay private.
    var alternate = {
      postForced: postForced,
    };
    var embed = {
      boot: bootAbyssEmbedPage,
    };

    // Facade keeps core / peer call sites stable (units.abyss.X).
    return {
      isOnEmbedPage: urls.isOnEmbedPage,
      qualitySources: panel.qualitySources,
      playerReferer: urls.playerReferer,
      selectedCandidate: panel.selectedCandidate,
      isStreamURL: urls.isStreamURL,
      shouldSkipNonSoraURL: urls.shouldSkipNonSoraURL,
      needsPlayerReferer: urls.needsPlayerReferer,
      isDUPlaylistURL: urls.isDUPlaylistURL,
      postForced: alternate.postForced,
      boot: embed.boot,
      install: embed.boot,
      isPreferredBlobPanelElement: panel.isPreferredBlobPanelElement,
    };
  })();

  // ---------------------------------------------------------------------------
  // Unit: Player hooks — SoTrym, Playerjs, JWPlayer file capture
  // Public: hookSoTrym, hookPlayerjs, hookJWPlayer, captureJWInstance, install
  // Note: JW post path filters via units.abyss (Sora skip + postForced) —
  // shared capture for Abyss/HH3D/streamfree players, not site-agnostic.
  // ---------------------------------------------------------------------------
  units.playerHooks = (function () {
    function postJWPlayerFile(file) {
      if (!file) return;
      var url = String(file);
      if (units.abyss.shouldSkipNonSoraURL(url)) return;
      post(url, "jwplayer");
      units.abyss.postForced(url, "jwplayer");
    }

    function captureJWPlayerEntry(entry) {
      if (!entry) return;
      postJWPlayerFile(entry.file);
      if (Array.isArray(entry.sources)) {
        entry.sources.forEach(function (source) {
          if (source) postJWPlayerFile(source.file);
        });
      }
    }

    function captureJWPlayerConfig(config) {
      if (!config) return;
      configureAssembledHarvest(config);
      try {
        captureJWPlayerEntry(config);
        if (Array.isArray(config.playlist)) {
          config.playlist.forEach(captureJWPlayerEntry);
        }
      } catch (e) {}
    }

    function captureJWPlayerInstance(player) {
      if (!player) return;
      try {
        var item =
          typeof player.getPlaylistItem === "function" &&
          player.getPlaylistItem();
        if (item) postJWPlayerFile(item.file);
        var playlist =
          typeof player.getPlaylist === "function" && player.getPlaylist();
        if (Array.isArray(playlist)) {
          playlist.forEach(function (entry) {
            if (entry) postJWPlayerFile(entry.file);
          });
        }
      } catch (e) {}
    }

    /// Abyss boot calls window.SoTrym(config) after lite.bundle loads.
    function hookSoTrymCapture() {
      if (priv.soTrymHooked) return;
      priv.soTrymHooked = true;

      function wrapSoTrym(fn) {
        if (!fn || isWrapped(fn)) return fn;
        function wrapped(config) {
          var result = fn.apply(this, arguments);
          function grab() {
            try {
              if (typeof window.jwplayer === "function") {
                captureJWPlayerInstance(window.jwplayer());
              }
            } catch (e) {}
          }
          grab();
          setTimeout(grab, 500);
          setTimeout(grab, 2000);
          return result;
        }
        markWrapped(wrapped);
        try {
          Object.keys(fn).forEach(function (k) {
            try {
              wrapped[k] = fn[k];
            } catch (e) {}
          });
        } catch (e2) {}
        return wrapped;
      }

      function tryWrap() {
        if (typeof window.SoTrym === "function" && !isWrapped(window.SoTrym)) {
          window.SoTrym = wrapSoTrym(window.SoTrym);
          return true;
        }
        return (
          typeof window.SoTrym === "function" && !!isWrapped(window.SoTrym)
        );
      }

      if (tryWrap()) return;

      try {
        var pending = null;
        Object.defineProperty(window, "SoTrym", {
          configurable: true,
          enumerable: true,
          get: function () {
            return pending;
          },
          set: function (fn) {
            pending = wrapSoTrym(fn);
          },
        });
      } catch (e) {}

      var n = 0;
      var id = setInterval(function () {
        if (tryWrap() || ++n > 120) clearInterval(id);
      }, 50);
    }

    /// Capture Halim Playerjs constructor / api("file") (HH3D HLS URL).
    function hookPlayerjsFileCapture() {
      if (priv.playerjsHooked) return;
      priv.playerjsHooked = true;

      function captureConfig(config) {
        if (!config) return;
        try {
          if (config.file) post(String(config.file), "playerjs");
        } catch (e) {}
      }

      function wrapInstance(instance) {
        if (!instance || apiHooked.has(instance)) return instance;
        apiHooked.mark(instance);
        if (typeof instance.api === "function") {
          var origApi = instance.api.bind(instance);
          instance.api = function (cmd, arg) {
            try {
              if (String(cmd).toLowerCase() === "file" && arg) {
                post(String(arg), "playerjs");
              }
            } catch (e) {}
            return origApi.apply(this, arguments);
          };
        }
        return instance;
      }

      function wrapPlayerjs(Orig) {
        if (!Orig || isWrapped(Orig)) return Orig;
        function Wrapped(config) {
          captureConfig(config);
          var instance = new Orig(config);
          return wrapInstance(instance);
        }
        try {
          Wrapped.prototype = Orig.prototype;
          Object.setPrototypeOf(Wrapped, Orig);
        } catch (e) {}
        try {
          Object.keys(Orig).forEach(function (k) {
            try {
              Wrapped[k] = Orig[k];
            } catch (e2) {}
          });
        } catch (e3) {}
        markWrapped(Wrapped);
        try {
          Wrapped.toString = function () {
            return "function Playerjs() { [native code] }";
          };
        } catch (e4) {}
        return Wrapped;
      }

      function installExisting() {
        if (typeof window.Playerjs !== "function") return false;
        if (isWrapped(window.Playerjs)) return true;
        window.Playerjs = wrapPlayerjs(window.Playerjs);
        return true;
      }

      try {
        var pending =
          typeof window.Playerjs === "function"
            ? wrapPlayerjs(window.Playerjs)
            : null;
        Object.defineProperty(window, "Playerjs", {
          configurable: true,
          enumerable: true,
          get: function () {
            return pending;
          },
          set: function (fn) {
            pending = wrapPlayerjs(fn);
          },
        });
      } catch (e) {
        installExisting();
      }

      var n = 0;
      var id = setInterval(function () {
        if (installExisting() || ++n > 120) clearInterval(id);
      }, 50);
    }

    /// Capture JWPlayer setup / playlist file (Abyss progressive URL).
    function hookJWPlayerFileCapture() {
      if (priv.jwHooked) return;
      priv.jwHooked = true;

      function wrapPlayer(player) {
        if (!player || setupHooked.has(player)) return player;
        setupHooked.mark(player);
        if (typeof player.setup === "function") {
          var origSetup = player.setup.bind(player);
          player.setup = function (config) {
            captureJWPlayerConfig(config);
            var result = origSetup(config);
            setTimeout(function () {
              captureJWPlayerInstance(player);
            }, 300);
            return result;
          };
        }
        try {
          if (typeof player.on === "function") {
            player.on("ready", function () {
              captureJWPlayerInstance(player);
            });
          }
        } catch (e) {}
        captureJWPlayerInstance(player);
        return player;
      }

      function wrapJwplayer(orig) {
        if (!orig || isWrapped(orig)) return orig;
        function wrapped() {
          return wrapPlayer(orig.apply(this, arguments));
        }
        try {
          Object.keys(orig).forEach(function (k) {
            try {
              wrapped[k] = orig[k];
            } catch (e) {}
          });
        } catch (e) {}
        markWrapped(wrapped);
        try {
          wrapped.toString = function () {
            return "function jwplayer() { [native code] }";
          };
        } catch (e2) {}
        return wrapped;
      }

      function installExisting() {
        if (typeof window.jwplayer !== "function") return false;
        if (isWrapped(window.jwplayer)) return true;
        window.jwplayer = wrapJwplayer(window.jwplayer);
        try {
          wrapPlayer(window.jwplayer());
        } catch (e) {}
        return true;
      }

      try {
        var pending =
          typeof window.jwplayer === "function"
            ? wrapJwplayer(window.jwplayer)
            : null;
        Object.defineProperty(window, "jwplayer", {
          configurable: true,
          enumerable: true,
          get: function () {
            return pending;
          },
          set: function (fn) {
            pending = wrapJwplayer(fn);
          },
        });
      } catch (e) {
        installExisting();
      }

      var n = 0;
      var id = setInterval(function () {
        if (installExisting() || ++n > 100) clearInterval(id);
      }, 100);
    }
    function installPlayerHooks() {
      // Abyss boot calls SoTrym on window load — wrap before lite.bundle assigns it.
      if (hostMatches(SITE_HOSTS.soTrymJWPlayers)) {
        hookSoTrymCapture();
        hookJWPlayerFileCapture();
      }
      if (hostMatches(SITE_HOSTS.encryptedPlayerJSPlayers)) {
        hookPlayerjsFileCapture();
        hookJWPlayerFileCapture();
      }
    }
    return {
      hookSoTrym: hookSoTrymCapture,
      hookPlayerjs: hookPlayerjsFileCapture,
      hookJWPlayer: hookJWPlayerFileCapture,
      captureJWInstance: captureJWPlayerInstance,
      install: installPlayerHooks,
    };
  })();

  // ---------------------------------------------------------------------------
  // Unit: NJav watch pages — Keepshare magnet landing pages and Surrit HLS
  // Public: isKeepshareMagnetPageURL, isRetainedPlaylistURL,
  //         decorateCandidate, preferredPanelCandidate
  // The magnet and its Keepshare landing page are not media. The player uses
  // Surrit HLS; bind the observed master to the sole eligible player so the
  // media panel uses the same stream as Savior.
  // ---------------------------------------------------------------------------
  units.njav = (function () {
    function isHostPage() {
      return (
        ccbrUtils.urlBelongsToDomain(location.href, "njavtv.com") ||
        ccbrUtils.urlBelongsToDomain(document.referrer, "njavtv.com")
      );
    }

    function matchesURLPath(url, domain, pathPattern) {
      if (!url || typeof url !== "string") return false;
      try {
        var parsed = new URL(url, location.href);
        return (
          ccbrUtils.urlBelongsToDomain(parsed.href, domain) &&
          pathPattern.test(parsed.pathname)
        );
      } catch (e) {
        return false;
      }
    }

    function isKeepshareMagnetPageURL(url) {
      return matchesURLPath(url, "keepshare.org", /(?:^|\/)magnet(?::|%3a)\/?$/i);
    }

    function isPlaylistURL(url) {
      return matchesURLPath(url, "surrit.com", /\/playlist\.m3u8$/i);
    }

    function isRetainedPlaylistURL(url) {
      return isHostPage() && isPlaylistURL(url);
    }

    function decorateCandidate(candidate) {
      if (!candidate || !isRetainedPlaylistURL(candidate.url)) {
        return false;
      }
      candidate.sitePriority = -12;
      return true;
    }

    function preferredPanelCandidate(element, siblings, isBetter) {
      if (!element || !isHostPage()) return null;
      var src = element.currentSrc || element.src || "";
      if (src && !shouldSkipMediaElementSourceURL(src, "")) return null;
      var eligible = collectEligiblePageMediaElements();
      if (eligible.length !== 1 || eligible[0] !== element) return null;
      var best = null;
      var list = siblings || [];
      for (var i = 0; i < list.length; i++) {
        var sibling = list[i];
        if (!sibling || !isPlaylistURL(sibling.url)) continue;
        // An unrelated preload may share the page; do not guess its player.
        if (best && sibling.url !== best.url) return null;
        if (!best || isBetter(sibling, best)) best = sibling;
      }
      return best;
    }

    return {
      isKeepshareMagnetPageURL: isKeepshareMagnetPageURL,
      isRetainedPlaylistURL: isRetainedPlaylistURL,
      decorateCandidate: decorateCandidate,
      preferredPanelCandidate: preferredPanelCandidate,
    };
  })();

  // ---------------------------------------------------------------------------
  // Unit: jpeg-disguised HLS CDNs (surrit / mrstcdn)
  // Public: isCDNURL, applyHints
  // Nested segments ignore AVAsset credentials and may emit HTTP 403 as a
  // mid-stream throttle. Prefer credential-aware HLS assembly; treat 403 as
  // throttle. Formerly a native host allowlist — decision lives here now.
  // Uses applyHints (not decorateCandidate) so decorateSiteCandidate never
  // treats transport policy as a ranking claim.
  // ---------------------------------------------------------------------------
  units.jpegDisguisedHls = (function () {
    function isCDNHost(hostname) {
      var host = String(hostname || "").toLowerCase();
      return (
        /(?:^|\.)surrit\.com$/i.test(host) ||
        /(?:^|\.)mrstcdn\.store$/i.test(host)
      );
    }

    function isCDNURL(url) {
      if (!url || typeof url !== "string") return false;
      try {
        return isCDNHost(new URL(url, location.href).hostname);
      } catch (e) {
        return /(?:^|\/\/|\.)(?:surrit\.com|mrstcdn\.store)\//i.test(url);
      }
    }

    function applyHints(candidate) {
      if (!candidate || !isCDNURL(candidate.url)) return false;
      candidate.preferAssemblyBeforeAsset = true;
      candidate.treat403AsThrottle = true;
      return true;
    }

    return { isCDNURL: isCDNURL, applyHints: applyHints };
  })();

  // ---------------------------------------------------------------------------
  // Unit: Cloudflare Stream — media segment → VOD manifest (JS-owned fix)
  // Public: isStreamHost, isManifestURL, manifestURLFromMediaSegment,
  //         decorateCandidate, preferredDownloadCandidate,
  //         preferredPanelCandidate, preferElementSources
  // ---------------------------------------------------------------------------
  units.cloudflareStream = (function () {
    var SEGMENT_PATH_RE =
      /^\/([a-f0-9]{32})\/video\/\d+\/seg_\d+\.mp4\/?$/i;
    var MANIFEST_PATH_RE =
      /^\/([a-f0-9]{32})\/manifest\/video\.m3u8\/?$/i;
    var STREAM_HOST_RE =
      /(?:^|\.)(?:videodelivery\.net|cloudflarestream\.com)$/i;

    function isStreamHost(hostname) {
      return STREAM_HOST_RE.test(String(hostname || ""));
    }

    function uidFromSegmentOrManifestURL(url) {
      if (!url || typeof url !== "string") return null;
      try {
        var parsed = new URL(url, location.href);
        if (!isStreamHost(parsed.hostname)) return null;
        var match =
          (parsed.pathname || "").match(SEGMENT_PATH_RE) ||
          (parsed.pathname || "").match(MANIFEST_PATH_RE);
        return match ? String(match[1]).toLowerCase() : null;
      } catch (e) {
        return null;
      }
    }

    function isSegmentURL(url) {
      if (!url || typeof url !== "string") return false;
      try {
        var parsed = new URL(url, location.href);
        return (
          isStreamHost(parsed.hostname) &&
          SEGMENT_PATH_RE.test(parsed.pathname || "")
        );
      } catch (e) {
        return false;
      }
    }

    function isManifestURL(url) {
      if (!url || typeof url !== "string") return false;
      try {
        var parsed = new URL(url, location.href);
        return (
          isStreamHost(parsed.hostname) &&
          MANIFEST_PATH_RE.test(parsed.pathname || "")
        );
      } catch (e) {
        return false;
      }
    }

    function pinManifestCandidate(candidate, manifestURL) {
      candidate.url = manifestURL;
      candidate.sitePriority = -8;
      candidate.mediaType = "hls";
      candidate.progressive = false;
      candidate.replaceActive = true;
      candidate.preferAssemblyBeforeAsset = true;
      candidate.deferNative = false;
      return candidate;
    }

    // /{uid}/video/{height}/seg_{n}.mp4 → /{uid}/manifest/video.m3u8
    // Drop segment-only JWT keys (p/s); keep access tokens (token=) + hash.
    function manifestURLFromMediaSegment(url) {
      if (!url || typeof url !== "string") return null;
      try {
        var parsed = new URL(url, location.href);
        if (!isStreamHost(parsed.hostname)) return null;
        var match = (parsed.pathname || "").match(SEGMENT_PATH_RE);
        if (!match) return null;
        parsed.pathname = "/" + match[1] + "/manifest/video.m3u8";
        var href = parsed.href;
        return (
          absoluteURLByDroppingQueryParts(href, function (key) {
            var k = String(key || "").toLowerCase();
            return k === "p" || k === "s";
          }) || href
        );
      } catch (e) {
        return null;
      }
    }

    // Prefer access-token manifests over bare same-uid siblings (signed 403).
    function manifestSignStrength(url) {
      if (!url || typeof url !== "string") return 0;
      try {
        var search = new URL(url, location.href).search || "";
        if (/[?&]token=/i.test(search)) return 2;
        return search && search !== "?" ? 1 : 0;
      } catch (e) {
        return 0;
      }
    }

    function isBetterManifest(a, b, isBetter) {
      if (!a) return false;
      if (!b) return true;
      var as = manifestSignStrength(a.url);
      var bs = manifestSignStrength(b.url);
      if (as !== bs) return as > bs;
      return !!(isBetter && isBetter(a, b));
    }

    function bestManifest(siblings, isBetter, uid) {
      if (!uid) return null;
      var want = String(uid).toLowerCase();
      var best = null;
      for (var i = 0; i < (siblings || []).length; i++) {
        var sibling = siblings[i];
        if (!sibling || !isManifestURL(sibling.url) || sibling.deferNative) {
          continue;
        }
        if (uidFromSegmentOrManifestURL(sibling.url) !== want) continue;
        if (isBetterManifest(sibling, best, isBetter)) best = sibling;
      }
      return best;
    }

    function decorateCandidate(candidate) {
      if (!candidate || !candidate.url) return false;
      if (!isManifestURL(candidate.url)) return false;
      pinManifestCandidate(candidate, candidate.url);
      return true;
    }

    // Segments / manifests only — never displace progressive /downloads/.
    function preferredDownloadCandidate(candidate, siblings, isBetter) {
      if (!candidate || !candidate.url) return null;
      if (!isSegmentURL(candidate.url) && !isManifestURL(candidate.url)) {
        return null;
      }
      var uid = uidFromSegmentOrManifestURL(candidate.url);
      if (!uid) return null;
      var best = bestManifest(siblings, isBetter, uid);
      var synthesized = isManifestURL(candidate.url)
        ? candidate.url
        : manifestURLFromMediaSegment(candidate.url);
      // Observed sibling wins only when it is at least as strongly signed as
      // the segment rewrite (do not replace token= with a bare manifest).
      if (
        best &&
        best.url !== candidate.url &&
        (!synthesized ||
          manifestSignStrength(best.url) >=
            manifestSignStrength(synthesized))
      ) {
        return best;
      }
      if (
        !synthesized ||
        synthesized === candidate.url ||
        !isSegmentURL(candidate.url)
      ) {
        return null;
      }
      return pinManifestCandidate(Object.assign({}, candidate), synthesized);
    }

    // Bind same-uid VOD playlist for seg/manifest src, or blob/MSE when this
    // element's last post was CF. No sole-<video> / sole-uid guesses.
    // Same sign-strength gate as preferredDownloadCandidate so a bare sibling
    // cannot replace a token= rewrite on the panel path.
    function preferredPanelCandidate(element, siblings, isBetter) {
      if (!element) return null;
      var src = element.currentSrc || element.src || "";
      var uid = uidFromSegmentOrManifestURL(src);
      if (!uid) {
        if (!isBlobOrDataMediaElement(element)) return null;
        if (
          lastPostedNativeCandidateElement !== element ||
          !lastPostedNativeCandidate
        ) {
          return null;
        }
        src = lastPostedNativeCandidate.url || "";
        uid = uidFromSegmentOrManifestURL(src);
        if (!uid) return null;
      }
      var best = bestManifest(siblings, isBetter, uid);
      var synthesized = isManifestURL(src)
        ? src
        : manifestURLFromMediaSegment(src);
      if (
        best &&
        (!synthesized ||
          manifestSignStrength(best.url) >=
            manifestSignStrength(synthesized))
      ) {
        return best;
      }
      if (!synthesized) return best;
      if (best && best.url === synthesized) return best;
      return pinManifestCandidate(
        { url: synthesized, sitePriority: -8 },
        synthesized
      );
    }

    function preferElementSources(sources, preferred, opts) {
      if (!preferred || !isManifestURL(preferred.url)) return sources || [];
      if (isForbiddenDownloadURL(preferred.url)) return sources || [];
      var mediaKind =
        opts && opts.mediaKind === "audio" ? "audio" : "video";
      var mimeType =
        (opts && opts.mimeType) ||
        mimeTypeForCandidate(preferred) ||
        "application/vnd.apple.mpegurl";
      return [
        {
          url: preferred.url,
          title: preferred.mediaType === "hls" ? "HLS" : "Auto",
          type: mediaKind,
          mimeType: mimeType,
          preferHlsAssembly: true,
        },
      ];
    }

    return {
      isStreamHost: isStreamHost,
      isManifestURL: isManifestURL,
      manifestURLFromMediaSegment: manifestURLFromMediaSegment,
      decorateCandidate: decorateCandidate,
      preferredDownloadCandidate: preferredDownloadCandidate,
      preferredPanelCandidate: preferredPanelCandidate,
      preferElementSources: preferElementSources,
    };
  })();

  // ---------------------------------------------------------------------------
  // Unit: streamc — aesgcm-v2 opaque playlists + PNG-disguised segments
  // Public: isPlaylistURL, decorateCandidate, preferredDownloadCandidate,
  //         install
  // ---------------------------------------------------------------------------
  units.streamc = (function () {
    function isStreamcHost(hostname) {
      return /(?:^|\.)streamc\.xyz$/i.test(String(hostname || ""));
    }

    // StreamC's guard pauses playback when bundled filters block ad probes
    // (e.g. phimhdplus.com /phim/ embeds). Stub before the player boots so
    // filtering can stay on while the actual player initializes.
    function installPlayerGuard() {
      try {
        if (!/^embed[0-9]*\.streamc\.xyz$/i.test(location.hostname || "")) {
          return;
        }
        window.streamGuard = {
          version: "guard-7",
          ready: Promise.resolve(),
          isBlocked: function () {
            return false;
          },
          waitForAccess: function () {
            return Promise.resolve();
          },
          registerPlayer: function () {},
          reportAdResource: function () {},
          status: function () {
            return {
              version: "guard-7",
              devtoolsBuild: "iframe-local-5",
              detectDevtools: true,
              blocked: false,
            };
          },
        };
      } catch (e) {}
    }

    // Opaque base64 path tokens on embed*.streamc.xyz (no .m3u8). Native
    // unwraps the #ENC-AESGCM envelope during HLS assembly.
    function isPlaylistURL(url) {
      if (!url || typeof url !== "string" || isPlayerAssetURL(url)) return false;
      try {
        var parsed = new URL(url, location.href);
        if (!isStreamcHost(parsed.hostname)) return false;
        var path = parsed.pathname || "";
        if (/\.(?:js|css|php|html?|map|png|jpe?g|gif|webp)(?:$|\?)/i.test(path))
          return false;
        if (/\/embed\.php$/i.test(path)) return false;
        return path.length >= 40;
      } catch (e) {
        return false;
      }
    }

    // Core ranking prefers progressive over HLS, so VAST/ad MP4s beat the
    // streamc playlist. Pin playlists above ads; on the embed host, keep
    // progressive out of Savior (they are almost never the episode).
    function decorateCandidate(candidate, opts) {
      if (!candidate) return false;
      if (isPlaylistURL(candidate.url)) {
        candidate.sitePriority = -100;
        candidate.mediaType = "hls";
        candidate.progressive = false;
        candidate.preview = false;
        candidate.replaceActive = true;
        candidate.preferNewest = true;
        candidate.deferNative = false;
        // aesgcm-v2 envelopes need assembly unwrap; AVAsset cannot decrypt.
        candidate.preferAssemblyBeforeAsset = true;
        return true;
      }
      if (hostMatches(SITE_HOSTS.streamcPlayers) && candidate.progressive) {
        candidate.sitePriority = Math.max(candidate.sitePriority || 0, 8);
        candidate.preview = true;
        candidate.replaceActive = false;
        candidate.deferNative = true;
        return true;
      }
      return false;
    }

    function preferredDownloadCandidate(candidate, siblings, isBetter) {
      if (!candidate) return null;
      if (isPlaylistURL(candidate.url)) return candidate;
      // Only upgrade ads/progressives on streamc embed pages — never replace
      // another site's candidate when preferSiteDownloadCandidate chains units.
      if (!hostMatches(SITE_HOSTS.streamcPlayers)) return candidate;
      var best = null;
      (siblings || []).forEach(function (sib) {
        if (!sib || !isPlaylistURL(sib.url)) return;
        if (!best || (isBetter && isBetter(sib, best))) best = sib;
      });
      return best || candidate;
    }

    return {
      isPlaylistURL: isPlaylistURL,
      decorateCandidate: decorateCandidate,
      preferredDownloadCandidate: preferredDownloadCandidate,
      // installDomainUnits (documentStart, all frames) — before page scripts.
      install: installPlayerGuard,
    };
  })();

  // ---------------------------------------------------------------------------
  // Unit: cliphot — XOR playlist served as /api/media/data.png?t=
  // Public: isPlaylistURL, decorateCandidate
  // ---------------------------------------------------------------------------
  units.cliphot = (function () {
    // XOR `#EXTM3U` (leading 0xff) disguised as /api/media/data.png. Any host:
    // mirrors rotate the domain. `t=` must be a real token so a bare image
    // at that path stays rejected.
    var MIN_TOKEN_LENGTH = 16;

    function isPlaylistURL(url) {
      if (!url || typeof url !== "string") return false;
      try {
        var parsed = new URL(url, location.href);
        if (!/\/api\/media\/data\.png$/i.test(parsed.pathname || "")) {
          return false;
        }
        var token = parsed.searchParams && parsed.searchParams.get("t");
        return !!(token && String(token).trim().length >= MIN_TOKEN_LENGTH);
      } catch (e) {
        return false;
      }
    }

    function decorateCandidate(candidate) {
      if (!candidate || !isPlaylistURL(candidate.url)) return false;
      candidate.sitePriority = -100;
      candidate.mediaType = "hls";
      candidate.progressive = false;
      candidate.preview = false;
      candidate.replaceActive = true;
      candidate.preferNewest = true;
      candidate.deferNative = false;
      candidate.preferAssemblyBeforeAsset = true;
      return true;
    }

    return {
      isPlaylistURL: isPlaylistURL,
      decorateCandidate: decorateCandidate,
    };
  })();

  // ---------------------------------------------------------------------------
  // Unit: Streamfree — assembled HLS harvest on embed host
  // Public: install
  // ---------------------------------------------------------------------------
  units.streamfree = (function () {
    // Signed / player-owned Streamfree playlists are not replayable. Defer
    // them and wait for harvest to post rewritten CDN segment URLs (see
    // VideoDownloader docs/Streamfree-Native-Download.md). Defer data:
    // playlists only on the embed host — embedders may still surface other
    // inline HLS that should stay native.
    registerPolicyAdapter({
      hosts: SITE_HOSTS.streamfreeDeferredPlaylistHosts,
      rules: [
        {
          url: /^https?:\/\/(?:[\w-]+\.)?streamfree\.vip\/hls\/[^?#]+\.m3u8(?:[?#]|$)/i,
          policy: { deferNative: true },
        },
        {
          url: /^data:application\/(?:vnd\.apple\.mpegurl|x-mpegurl);/i,
          when: function () {
            return hostMatches(SITE_HOSTS.streamfreePlayers);
          },
          policy: { deferNative: true },
        },
      ],
    });

    function isStreamfreeEmbedPath() {
      try {
        return (
          hostMatches(SITE_HOSTS.streamfreePlayers) &&
          /^\/embed\/v(?:t)?\//i.test(location.pathname || "")
        );
      } catch (e) {
        return false;
      }
    }

    // Streamfree overlay "tắt công cụ nhà phát triển (-2)" is `co()`: checkers
    // log a DOM node (id-getter) and look for `eruda`. An inspectable WKWebView
    // trips that, so harvest never reaches hlsLevelLoaded.
    function neutralizeDevtoolsDetectors() {
      var methods = [
        "log",
        "dir",
        "table",
        "debug",
        "info",
        "dirxml",
        "warn",
        "error",
      ];
      for (var i = 0; i < methods.length; i++) {
        try {
          console[methods[i]] = function () {
            return undefined;
          };
        } catch (e) {}
      }
      try {
        Object.defineProperty(window, "eruda", {
          configurable: true,
          enumerable: false,
          get: function () {
            return undefined;
          },
          set: function () {},
        });
      } catch (e2) {}
    }

    // MB-23419: clear Streamfree `#overlay` play-gate, and on iOS disable native
    // <video controls> / video hit-testing when JW chrome is present so forceMSE
    // taps reach JWPlayer (not the native control bar). Do not strip JW absolute
    // chrome — that kills controls (MB-23290).
    function tryDismissStreamfreeBlockers() {
      try {
        var overlay = document.getElementById("overlay");
        if (overlay) {
          overlay.onclick = null;
          overlay.ontouchend = null;
          overlay.remove();
        }
        var videos = document.querySelectorAll("video");
        for (var i = 0; i < videos.length; i++) {
          var video = videos[i];
          // Only JW-owned videos lose native controls / hit-testing; VAST
          // preroll siblings outside .jwplayer keep theirs (MB-23419).
          if (!(video.closest && video.closest(".jwplayer"))) {
            continue;
          }
          video.controls = false;
          video.removeAttribute("controls");
          video.style.pointerEvents = "none";
        }
      } catch (e0) {}
    }

    // Streamfree decrypts fragment URLs in two modes: an eager walk of every
    // playlist entry (then an inline data: playlist), or a service-worker path
    // that only resolves the HLS buffer window. Harvest needs the eager list.
    // On iOS the player runs that walk when `ucapi` is present; it then still
    // prefers SW if `serviceWorker` is visible, which throws the rewritten list
    // away. Hide SW (`in` + get) and keep the iOS gate so hlsLevelLoaded sees
    // every URL.
    function hideNavigatorServiceWorker() {
      try {
        var real = navigator;
        var proxy = new Proxy(real, {
          get: function (target, prop) {
            if (prop === "serviceWorker") return undefined;
            var value = Reflect.get(target, prop, target);
            if (typeof value === "function") {
              try {
                return value.bind(target);
              } catch (e) {
                return value;
              }
            }
            return value;
          },
          has: function (target, prop) {
            if (prop === "serviceWorker") return false;
            return Reflect.has(target, prop);
          },
        });
        Object.defineProperty(window, "navigator", {
          configurable: true,
          enumerable: true,
          get: function () {
            return proxy;
          },
        });
      } catch (e) {}
    }

    function streamfreeHlsjsConfig(config) {
      if (!config || typeof config !== "object") return null;
      var hc = config.hlsjsConfig;
      if (!hc || typeof hc !== "object") {
        hc =
          config.playback && typeof config.playback.hlsjsConfig === "object"
            ? config.playback.hlsjsConfig
            : {};
        config.hlsjsConfig = hc;
      }
      if (
        config.playback &&
        typeof config.playback === "object" &&
        !config.playback.hlsjsConfig
      ) {
        config.playback.hlsjsConfig = hc;
      }
      // Current Streamfree embeds default to WebKit native HLS on iOS; that
      // path never calls onHlsInit, so there are no rewritten URLs to harvest.
      // MSE keeps playback and exposes the VOD fragment list. Match
      // VideoDownloader: forceMSE + preferManagedMediaSource=false (hls.js
      // still falls back to ManagedMediaSource when classic MSE is absent).
      config.forceMSE = true;
      hc.preferManagedMediaSource = false;
      // MB-23419: draw JW chrome and disable iOS native video controls so taps
      // reach pause/seek instead of being swallowed by the <video> layer.
      config.mobilecontrols = true;
      return hc;
    }

    // Assigned when harvest installs; updates module-level refs declared above §5.
    var streamfreeHarvestInstalled = false;
    var streamfreeBlockerPollId = null;

    function startStreamfreeBlockerPoll() {
      // Single-flight: a mid-install throw must not stack 500ms intervals on retry.
      if (streamfreeBlockerPollId != null) {
        return;
      }
      tryDismissStreamfreeBlockers();
      var polls = 0;
      streamfreeBlockerPollId = setInterval(function () {
        tryDismissStreamfreeBlockers();
        if (++polls > 40) {
          clearInterval(streamfreeBlockerPollId);
          streamfreeBlockerPollId = null;
        }
      }, 500);
    }

    function forgetPostedWebviewHls() {
      function scrub(map) {
        if (!map) return;
        Object.keys(map).forEach(function (key) {
          var candidate = map[key];
          if (isWebviewHlsCandidate(candidate)) delete map[key];
        });
      }
      scrub(postedNativeCandidatesByUrl);
      scrub(pendingNativeCandidatesBurst);
      if (isWebviewHlsCandidate(lastPostedNativeCandidate)) {
        lastPostedNativeCandidate = null;
        lastPostedNativeCandidateElement = null;
      }
    }

    // Streamfree harvest: once the player exposes rewritten HTTP(S) segment URLs
    // on a finite VOD level, build an inline HLS data: playlist and post it as a
    // normal candidate. Native already accepts inline mpegurl and assembles it.
    // Do not post through classifyCandidate — the Streamfree defer policy would
    // also suppress this harvested data: URL.
    function installStreamfreeAssembledHarvest() {
      if (!isStreamfreeEmbedPath()) return;
      if (streamfreeHarvestInstalled) return;
      try {
        if (!("ucapi" in window)) window.ucapi = true;
      } catch (e) {}
      neutralizeDevtoolsDetectors();
      hideNavigatorServiceWorker();
      // MB-23419: clear play-gate layers that steal control taps. Immediate
      // dismiss here; poll starts only after hooks wire (below) so a mid-install
      // throw does not stack intervals. Do not touch Abyss `state` (out of scope).
      tryDismissStreamfreeBlockers();

      var isProtectedFragmentPath = function (pathname) {
        return /^\/hls\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\.[0-9a-z]+)?$/i.test(
          pathname || ""
        );
      };

      var resolveReplayableHttpURL = function (raw) {
        if (typeof raw !== "string" || raw.length < 8 || raw.length > 4096)
          return null;
        var parsed;
        try {
          parsed = new URL(raw, location.href);
        } catch (e) {
          return null;
        }
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
          return null;
        if (isProtectedFragmentPath(parsed.pathname)) return null;
        return parsed.href;
      };

      var hlsQuotedURI = function (url) {
        return '"' + String(url).replace(/"/g, "%22") + '"';
      };

      var hexFromBytes = function (bytes) {
        if (!bytes) return "";
        var view = null;
        try {
          if (bytes instanceof ArrayBuffer) {
            view = new Uint8Array(bytes);
          } else if (typeof bytes.byteLength === "number" && bytes.buffer) {
            view = new Uint8Array(
              bytes.buffer,
              bytes.byteOffset || 0,
              bytes.byteLength
            );
          } else if (typeof bytes.length === "number") {
            view = bytes;
          }
        } catch (e) {
          return "";
        }
        if (!view || !view.length) return "";
        var hex = "";
        for (var i = 0; i < view.length; i++) {
          var part = (view[i] & 0xff).toString(16);
          hex += part.length === 1 ? "0" + part : part;
        }
        return hex;
      };

      var fragmentDuration = function (frag) {
        var duration = frag && frag.duration;
        if (typeof duration === "number" && isFinite(duration) && duration > 0)
          return duration;
        return 1;
      };

      var keyLineFromDecryptData = function (data) {
        if (!data) return { line: "", required: false };
        var method = String(data.method || "")
          .trim()
          .toUpperCase();
        if (!method || method === "NONE") return { line: "", required: false };
        // Streamfree advertises SAMPLE-AES / FairPlay on playlists whose
        // rewritten CDN segments are clear MPEG-TS after a PNG+Service01
        // envelope (VideoDownloader Streamfree-Native-Download.md §5). Emit
        // METHOD=NONE so native does not DRM-reject and any prior AES-128
        // key does not stick; assembler unwraps the wire format. Real
        // FairPlay ciphertext would still fail unwrap/validation later.
        // Real AES-128 still needs a replayable key URI.
        if (
          method === "SAMPLE-AES" ||
          method === "SAMPLE-AES-CTR" ||
          /2dfa3a2e-bb7a-447d-a7b1-3d15b81f5b62/i.test(
            String(data.keyFormat || "")
          )
        ) {
          return { line: "#EXT-X-KEY:METHOD=NONE", required: false };
        }
        if (method !== "AES-128") return { line: "", required: true };
        var uri = resolveReplayableHttpURL(data.uri || data.url);
        if (!uri) return { line: "", required: true };
        var line = "#EXT-X-KEY:METHOD=" + method + ",URI=" + hlsQuotedURI(uri);
        if (data.keyFormat) {
          line += ",KEYFORMAT=" + hlsQuotedURI(String(data.keyFormat));
        }
        var ivHex = hexFromBytes(data.iv);
        if (ivHex) {
          if (ivHex.length > 32) return { line: "", required: true };
          line += ",IV=0x" + ivHex;
        }
        return { line: line, required: false };
      };

      var initSegmentURL = function (details, fragments) {
        var init = details && details.initSegment;
        if (!init && fragments && fragments[0]) init = fragments[0].initSegment;
        if (!init || !init.url) return { url: "", required: false };
        var href = resolveReplayableHttpURL(init.url);
        if (!href) return { url: "", required: true };
        return { url: href, required: false };
      };

      var encodeInlinePlaylist = encodeInlineHLSPlaylist;

      // Streamfree V1 shuffled fMP4 (VideoDownloader media_candidate_detection
      // installStreamfreeAssembledHarvest): observe the player's hex key decode
      // + PNG `0xbb` transform, then carry key + init on the inline playlist.
      var segmentKind = null;
      var shuffleKeyHex = null;
      var activeHarvestHls = null;
      var pendingHarvest = null;
      var nativeSubarray = Uint8Array.prototype.subarray;
      var nativeSubstr = String.prototype.substr;
      var recentHex = [];
      var restoreShuffleProbe = function () {
        Uint8Array.prototype.subarray = nativeSubarray;
        String.prototype.substr = nativeSubstr;
      };
      var boxTypeAt = function (bytes) {
        if (!bytes || bytes.length < 8) return "";
        return String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
      };
      var isMP4Payload = function (bytes) {
        if (!bytes || bytes.length < 16) return false;
        var size =
          ((bytes[0] * 0x1000000 + (bytes[1] << 16) + (bytes[2] << 8) +
            bytes[3]) >>>
            0);
        return (
          size >= 8 &&
          size <= bytes.length &&
          /^(?:styp|ftyp|moof|moov)$/.test(boxTypeAt(bytes))
        );
      };
      var isInlineInitBytes = function (bytes) {
        return (
          bytes &&
          bytes.length >= 16 &&
          bytes.length <= 1024 * 1024 &&
          /^(?:ftyp|moov)$/.test(boxTypeAt(bytes))
        );
      };
      var resolveShuffleInitBytes = function (details, fragments) {
        var fromConfig =
          activeHarvestHls &&
          activeHarvestHls.config &&
          activeHarvestHls.config.initSegments &&
          activeHarvestHls.config.initSegments.default;
        if (isInlineInitBytes(fromConfig)) return fromConfig;
        var initFrag =
          (details && details.initSegment) ||
          (fragments && fragments[0] && fragments[0].initSegment);
        var fromFrag = initFrag && (initFrag.data || initFrag);
        return isInlineInitBytes(fromFrag) ? fromFrag : null;
      };
      var unshufflePayload = function (input, key) {
        var bytes = new Uint8Array(input.length);
        bytes.set(input);
        var n = bytes.length;
        var j = 0;
        var k = n - 1;
        var count = Math.min(n, Math.max(n >> 3, 4 * key.length));
        var pairs = [];
        for (var i = 0; i < count; i++) {
          j = (j + key[i % key.length] + i) % n;
          k = (k + key[(i + 1) % key.length] + i + 1) % n;
          if (j === k) k = (k + 1) % n;
          pairs.push([j, k]);
        }
        for (var p = pairs.length - 1; p >= 0; p--) {
          var a = pairs[p][0];
          var b = pairs[p][1];
          var value = bytes[a];
          bytes[a] = bytes[b];
          bytes[b] = value;
        }
        return bytes;
      };
      var bytesToBase64 = function (bytes) {
        if (!bytes || !bytes.length || bytes.length > 1024 * 1024) return "";
        if (typeof btoa !== "function") return "";
        var binary = "";
        for (var part = 0; part < bytes.length; part += 8192) {
          binary += String.fromCharCode.apply(
            null,
            nativeSubarray.call(
              bytes,
              part,
              Math.min(bytes.length, part + 8192)
            )
          );
        }
        try {
          return btoa(binary);
        } catch (e) {
          return "";
        }
      };
      var tryAnnouncePendingHarvest = null;
      // HHPANDA /embed/vt/: valid tiny PNG, then 0xbb, then Service01 and
      // aligned clear MPEG-TS. The 0xbb byte is the envelope marker here, not
      // a shuffled fMP4 transform (VideoDownloader Streamfree-Native-Download
      // §5, 2026-10-23).
      var isService01TSPayload = function (bytes) {
        var kPacket = 188;
        var kProbePackets = 4;
        var kNeed = kPacket * kProbePackets;
        var service = "Service01";
        if (
          !bytes ||
          bytes.length < 8 + 12 + 12 + service.length + kNeed ||
          bytes[0] !== 0x89 ||
          bytes[1] !== 0x50 ||
          bytes[2] !== 0x4e ||
          bytes[3] !== 0x47
        ) {
          return false;
        }
        var offset = 8;
        var sawIHDR = false;
        var pngEnd = 0;
        var limit = Math.min(bytes.length, 4096);
        while (offset + 12 <= limit) {
          var length =
            ((bytes[offset] * 0x1000000 +
              (bytes[offset + 1] << 16) +
              (bytes[offset + 2] << 8) +
              bytes[offset + 3]) >>>
              0);
          if (length > limit - offset - 12) return false;
          var type = String.fromCharCode(
            bytes[offset + 4],
            bytes[offset + 5],
            bytes[offset + 6],
            bytes[offset + 7]
          );
          if (!sawIHDR && type !== "IHDR") return false;
          sawIHDR = true;
          offset += length + 12;
          if (type === "IEND") {
            pngEnd = offset;
            break;
          }
        }
        if (!pngEnd) return false;
        // First Service01 in the 32-byte window. A failed TS probe does not
        // try a later copy (same rule as CCBRStreamfreeService01TSOffset).
        var markerEnd = Math.min(bytes.length, pngEnd + 32);
        var marker = -1;
        for (var at = pngEnd; at + service.length <= markerEnd; at++) {
          var matched = true;
          for (var s = 0; s < service.length; s++) {
            if (bytes[at + s] !== service.charCodeAt(s)) {
              matched = false;
              break;
            }
          }
          if (matched) {
            marker = at;
            break;
          }
        }
        if (marker < 0) return false;
        var scanEnd = Math.min(bytes.length, marker + 512);
        for (
          var packet = marker + service.length;
          packet < scanEnd;
          packet++
        ) {
          if (packet + kNeed > bytes.length) break;
          var remaining = bytes.length - packet;
          if (remaining < kNeed || remaining % kPacket !== 0) continue;
          var aligned = true;
          for (var n = 0; n < kProbePackets; n++) {
            if (bytes[packet + n * kPacket] !== 0x47) {
              aligned = false;
              break;
            }
          }
          if (aligned) return true;
        }
        return false;
      };
      // Player walks the hex key with substr(0, 2) on a String (primitive or
      // boxed). Capture the full hex `this` value either way.
      String.prototype.substr = function (start, length) {
        if (start === 0 && length === 2) {
          var value = String(this);
          if (
            value.length >= 8 &&
            value.length <= 256 &&
            value.length % 2 === 0 &&
            /^[0-9a-f]+$/i.test(value)
          ) {
            recentHex.push(value);
            if (recentHex.length > 8) recentHex.shift();
          }
        }
        return nativeSubstr.apply(this, arguments);
      };
      Uint8Array.prototype.subarray = function (start) {
        // Service01 after 0xbb is clear TS. Classify it before the shuffle
        // probe and drop the hooks so that same 0xbb cannot upgrade later.
        if (
          segmentKind !== "shuffle" &&
          this.length > 1000 &&
          start <= 71 &&
          this[70] === 0xbb &&
          isService01TSPayload(this)
        ) {
          if (!segmentKind) {
            segmentKind = "clear";
            if (typeof tryAnnouncePendingHarvest === "function") {
              tryAnnouncePendingHarvest();
            }
          }
          restoreShuffleProbe();
        } else if (
          // Allow clear→shuffle upgrade: a TS/`0xaa` PNG peek can arrive before
          // the first `0xbb` transform. Keep probes armed on clear.
          segmentKind !== "shuffle" &&
          this.length > 1000 &&
          start === 71 &&
          this[0] === 0x89 &&
          this[1] === 0x50 &&
          this[2] === 0x4e &&
          this[3] === 0x47 &&
          this[70] === 0xbb
        ) {
          var payload = nativeSubarray.call(this, 71);
          for (var c = recentHex.length - 1; c >= 0; c--) {
            var hex = recentHex[c];
            var key = [];
            for (var h = 0; h < hex.length; h += 2) {
              key.push(parseInt(hex.slice(h, h + 2), 16));
            }
            if (isMP4Payload(unshufflePayload(payload, key))) {
              var upgradedFromClear = segmentKind === "clear";
              shuffleKeyHex = hex.toLowerCase();
              segmentKind = "shuffle";
              restoreShuffleProbe();
              if (upgradedFromClear) {
                // Drop a premature clear harvest so the tagged playlist can
                // replace it (same duration/rank would otherwise be skipped).
                forgetPostedWebviewHls();
                harvestReplacePending = true;
                // Clear post already nulled pendingHarvest — re-arm from the
                // active level so tryAnnounce can rebuild with shuffle tags.
                if (
                  !pendingHarvest &&
                  activeHarvestHls &&
                  Array.isArray(activeHarvestHls.levels)
                ) {
                  for (
                    var li = 0;
                    li < activeHarvestHls.levels.length;
                    li++
                  ) {
                    var lvl = activeHarvestHls.levels[li];
                    if (lvl && lvl.details && !lvl.details.live) {
                      pendingHarvest = {
                        hls: activeHarvestHls,
                        result: { level: li, details: lvl.details },
                        details: lvl.details,
                      };
                      break;
                    }
                  }
                }
              }
              if (typeof tryAnnouncePendingHarvest === "function") {
                tryAnnouncePendingHarvest();
              }
              break;
            }
          }
        } else if (
          !segmentKind &&
          this.length > 1000 &&
          start <= 71 &&
          (this[0] === 0x47 ||
            (this[0] === 0x89 &&
              this[1] === 0x50 &&
              this[2] === 0x4e &&
              this[3] === 0x47 &&
              this[70] !== 0xbb))
        ) {
          segmentKind = "clear";
          if (typeof tryAnnouncePendingHarvest === "function") {
            tryAnnouncePendingHarvest();
          }
          // Keep probes ~20s so a later `0xbb` can still upgrade to shuffle.
          setTimeout(function () {
            if (segmentKind === "clear") restoreShuffleProbe();
          }, 20000);
        }
        return nativeSubarray.apply(this, arguments);
      };

      var buildAssembledPlaylist = function (details) {
        var fragments = (details && details.fragments) || [];
        if (!fragments.length || fragments.length > 10000) return null;
        var shuffled = segmentKind === "shuffle";
        if (shuffled && !shuffleKeyHex) return null;
        var inlineInitB64 = "";
        if (shuffled) {
          // Prefer Streamfree's config.initSegments.default (proven in VD);
          // fall back to hls.js init fragment bytes when present.
          var initBytes = resolveShuffleInitBytes(details, fragments);
          inlineInitB64 = bytesToBase64(initBytes);
          if (!inlineInitB64) return null;
        }
        var init = shuffled
          ? { url: "", required: false }
          : initSegmentURL(details, fragments);
        if (init.required) return null;
        // EXT-X-MAP requires protocol version 6; MPEG-TS / shuffle stay at 3.
        var lines = [
          "#EXTM3U",
          "#EXT-X-VERSION:" + (init.url ? 6 : 3),
        ];
        var maxDur = 0;
        var totalDur = 0;
        var lastKeyLine = "";
        var lastCC =
          fragments[0] && typeof fragments[0].cc === "number"
            ? fragments[0].cc
            : null;
        var body = [];
        for (var i = 0; i < fragments.length; i++) {
          var frag = fragments[i];
          var href = resolveReplayableHttpURL(frag && frag.url);
          if (!href) return null;
          var keyInfo = keyLineFromDecryptData(frag && frag.decryptdata);
          if (keyInfo.required) return null;
          if (keyInfo.line && keyInfo.line !== lastKeyLine) {
            body.push(keyInfo.line);
            lastKeyLine = keyInfo.line;
          }
          var cc = frag && frag.cc;
          if (
            typeof lastCC === "number" &&
            typeof cc === "number" &&
            cc !== lastCC
          ) {
            body.push("#EXT-X-DISCONTINUITY");
          }
          lastCC = cc;
          var duration = fragmentDuration(frag);
          if (duration > maxDur) maxDur = duration;
          totalDur += duration;
          body.push("#EXTINF:" + Math.round(duration * 1000) / 1000 + ",");
          body.push(href);
        }
        var target = details.targetduration;
        if (typeof target !== "number" || !isFinite(target) || target < 1) {
          target = Math.max(1, Math.ceil(maxDur));
        } else {
          target = Math.max(1, Math.ceil(target));
        }
        lines.push("#EXT-X-TARGETDURATION:" + target);
        lines.push("#EXT-X-PLAYLIST-TYPE:VOD");
        var startSN = details.startSN;
        if (typeof startSN === "number" && isFinite(startSN) && startSN >= 0) {
          lines.push("#EXT-X-MEDIA-SEQUENCE:" + startSN);
        }
        if (shuffled) {
          lines.push("#EXT-X-CCBR-SF-SHUFFLE-KEY:" + shuffleKeyHex);
          lines.push("#EXT-X-CCBR-SF-INIT:" + inlineInitB64);
        } else if (init.url) {
          lines.push("#EXT-X-MAP:URI=" + hlsQuotedURI(init.url));
        }
        var text = lines.concat(body, ["#EXT-X-ENDLIST"]).join("\n") + "\n";
        var playlistURL = encodeInlinePlaylist(text);
        if (!playlistURL) return null;
        var reported = details.totalduration;
        return {
          url: playlistURL,
          duration:
            typeof reported === "number" && isFinite(reported) && reported > 0
              ? reported
              : totalDur,
        };
      };

      var harvestQualityRank = function (hls, result) {
        var levels = hls && hls.levels;
        var index =
          result && typeof result.level === "number" ? result.level : -1;
        var level = levels && index >= 0 ? levels[index] : null;
        var height = (level && level.height) || 0;
        var bitrate = (level && (level.bitrate || level.maxBitrate)) || 0;
        if (height > 0) return -height;
        if (bitrate > 0) return -Math.round(bitrate / 1000);
        // hls.js levels are bitrate-sorted; use index when metadata is missing.
        if (index >= 0) return -index;
        return 100;
      };

      // A preroll Hls instance must not overwrite a longer content harvest.
      // Owner loadSource sets harvestReplacePending so the next episode can
      // replace even when duration and rank look the same.
      var harvestOwnerHls = null;
      var harvestReplacePending = false;

      var shouldSkipAssembledHarvest = function (hls, assembled, rank) {
        if (isKnownShortMediaDuration(assembled && assembled.duration)) {
          return true;
        }
        var existing = bestPostedWebviewHlsCandidate();
        if (!existing) return false;
        if (hls && hls === harvestOwnerHls && harvestReplacePending) {
          return false;
        }
        var existingDur =
          typeof existing.duration === "number" && isFinite(existing.duration)
            ? existing.duration
            : 0;
        var existingRank =
          typeof existing.qualityRank === "number"
            ? existing.qualityRank
            : Infinity;
        var duration = assembled && assembled.duration;
        var newDur =
          typeof duration === "number" && isFinite(duration) ? duration : 0;
        if (
          existingDur >= SHORT_MEDIA_DURATION_SECONDS &&
          newDur + 0.25 < existingDur * 0.8
        ) {
          return true;
        }
        if (rank > existingRank) return true;
        if (rank === existingRank && newDur <= existingDur + 0.25) return true;
        return false;
      };

      var postAssembledHarvest = function (hls, assembled, rank) {
        harvestOwnerHls = hls;
        harvestReplacePending = false;
        forgetPostedWebviewHls();
        // Shuffled `0xbb` PNG fMP4 cannot go through AVAsset/movpkg — native
        // reads prefer_hls_assembly from the download URL sticky hint.
        sendCandidate({
          url: assembled.url,
          source: "webview-hls",
          mediaType: "hls",
          sitePriority: -100,
          priority: 0,
          progressive: false,
          preview: false,
          sameSite: false,
          qualityRank: rank,
          duration: assembled.duration,
          replaceActive: true,
          preferHlsAssembly: segmentKind === "shuffle",
          pageURL: location.href,
          pageTitle: pageSuggestedTitle(),
        });
      };

      var attachStreamfreeHarvestToHls = function (hls) {
        if (!hls || typeof hls.on !== "function") return;
        if (streamfreeHarvestHooked.has(hls)) return;
        streamfreeHarvestHooked.mark(hls);
        activeHarvestHls = hls;

        var considerHarvest = function (result) {
          var details = result && result.details;
          if (!details || details.live) return false;
          var rank = harvestQualityRank(hls, result);
          var reported = details.totalduration;
          if (
            typeof reported === "number" &&
            isFinite(reported) &&
            reported > 0 &&
            shouldSkipAssembledHarvest(hls, { duration: reported }, rank)
          ) {
            return true;
          }
          // Wait until the PNG/TS probe classifies clear vs shuffled so
          // shuffled titles get #EXT-X-CCBR-SF-SHUFFLE-KEY + INIT tags.
          pendingHarvest = { hls: hls, result: result, details: details };
          if (!segmentKind) return false;
          var assembled = buildAssembledPlaylist(details);
          if (!assembled) return false;
          if (shouldSkipAssembledHarvest(hls, assembled, rank)) return true;
          pendingHarvest = null;
          postAssembledHarvest(hls, assembled, rank);
          return true;
        };

        tryAnnouncePendingHarvest = function () {
          if (!pendingHarvest || !segmentKind) return;
          considerHarvest(pendingHarvest.result);
        };

        // If the PNG/TS probe never fires (player API drift), still harvest as
        // clear so webview-hls is not blocked forever.
        setTimeout(function () {
          if (segmentKind) return;
          segmentKind = "clear";
          restoreShuffleProbe();
          if (typeof tryAnnouncePendingHarvest === "function") {
            tryAnnouncePendingHarvest();
          }
        }, 30000);

        // Rewrite can finish after LEVEL_LOADED with no further events. One
        // delayed retry covers that; FRAG_LOADING retries as fragments resolve.
        var harvestLevel = function (result) {
          if (considerHarvest(result)) return;
          var details = result && result.details;
          if (!details || details.live || harvestRetry.has(details)) return;
          harvestRetry.mark(details);
          setTimeout(function () {
            considerHarvest(result);
          }, 500);
        };

        hls.on("hlsManifestLoaded", function () {
          if (harvestOwnerHls === hls) harvestReplacePending = true;
        });
        hls.on("hlsLevelLoaded", function (event, result) {
          harvestLevel(result);
        });
        hls.on("hlsFragLoading", function (event, data) {
          var frag = data && data.frag;
          if (!frag || typeof frag.level !== "number") return;
          var level = hls.levels && hls.levels[frag.level];
          if (level && level.details) {
            considerHarvest({ level: frag.level, details: level.details });
          }
        });
        if (Array.isArray(hls.levels)) {
          for (var li = 0; li < hls.levels.length; li++) {
            var existing = hls.levels[li];
            if (existing && existing.details) {
              harvestLevel({ level: li, details: existing.details });
            }
          }
        }
      };

      attachStreamfreeHarvestToHlsInstance = attachStreamfreeHarvestToHls;

      configureAssembledHarvest = function (config) {
        try {
          var hc = streamfreeHlsjsConfig(config);
          if (!hc) return;
          if (assembledHarvest.has(hc)) return;
          assembledHarvest.mark(hc);
          // Do not force autostart/startPosition — that desyncs JWPlayer UI vs
          // the media element on WKWebView (MB-23290 / MB-23419).
          var init = hc.onHlsInit;
          hc.onHlsInit = function (hls) {
            try {
              attachStreamfreeHarvestToHls(hls);
              tryDismissStreamfreeBlockers();
            } catch (e2) {}
            return typeof init === "function"
              ? init.apply(this, arguments)
              : undefined;
          };
        } catch (e) {}
      };
      units.playerHooks.hookJWPlayer();
      // Poll ~20s after hooks: JW <video> and #overlay can mount after setup().
      startStreamfreeBlockerPoll();
      streamfreeHarvestInstalled = true;
    }
    return {
      install: installStreamfreeAssembledHarvest,
    };
  })();

  // ---------------------------------------------------------------------------
  // Unit: Fast-stream progressive (Javtiful)
  // Public: none (registers adapters/policies only)
  // ---------------------------------------------------------------------------
  units.fastStream = (function () {
    // Javtiful's player uses a signed, extensionless progressive URL on the
    // fast-stream.jav.si CDN. The opaque path is intentionally shape-matched;
    // individual media tokens must never become site policy.
    registerPolicyAdapter({
      hosts: SITE_HOSTS.fastStreamProgressivePlayers,
      rules: [
        {
          url: /^https?:\/\/fast-stream\.jav\.si\/p\/[A-Za-z0-9-]{32,}\/?(?:[?#].*)?$/i,
          policy: {
            sitePriority: -10,
            progressive: true,
            replaceActive: true,
          },
        },
      ],
    });
    return {};
  })();

  // ---------------------------------------------------------------------------
  // Unit: Signed segment CDN players
  // Public: none (registers adapters/policies only)
  // ---------------------------------------------------------------------------
  units.signedSegment = (function () {
    // Nested players using this adapter expose a signed progressive endpoint
    // without a file extension. The media request is made from the innermost
    // /streaming frame, whose URL must remain the Referer for the download.
    registerPolicyAdapter({
      hosts: SITE_HOSTS.signedSegmentPlayers,
      rules: [
        {
          url: function (url) {
            try {
              var parsed = new URL(url, location.href);
              return (
                /^cdn\d*\./i.test(parsed.hostname) &&
                urlHostMatches(parsed.href, SITE_HOSTS.signedSegmentPlayers) &&
                /^\/segment\/[a-f0-9]{16,}\/?$/i.test(parsed.pathname) &&
                parsed.searchParams.has("token1") &&
                parsed.searchParams.has("token3")
              );
            } catch (e) {
              return false;
            }
          },
          policy: {
            sitePriority: -10,
            progressive: true,
            replaceActive: true,
            useFrameReferer: true,
          },
        },
      ],
    });
    return {};
  })();

  // ---------------------------------------------------------------------------
  // Unit: Embedded playAddr / downloadAddr JSON + CDN (tiktok.com)
  // Public: none (registers adapters/policies only)
  // ---------------------------------------------------------------------------
  units.embeddedVideoJSON = (function () {
    // Pages that embed playAddr / downloadAddr in inline JSON plus extensionless
    // CDN video paths (tiktok.com).
    registerAdapter(
      function () {
        return hostMatches(SITE_HOSTS.embeddedVideoJSONPlayers);
      },
      function (add) {
        function decode(raw) {
          try {
            return JSON.parse('"' + raw + '"');
          } catch (e) {}
          return raw.replace(/\\u002F/gi, "/").replace(/\\\//g, "/");
        }
        document.querySelectorAll("script:not([src])").forEach(function (s) {
          var text = s.textContent || "";
          var re = /"(playAddr|downloadAddr)":"(https?:[^"]+)"/g;
          var m;
          while ((m = re.exec(text)) !== null) {
            add(
              decode(m[2]),
              m[1] === "downloadAddr" ? "tiktok-download" : "tiktok-play"
            );
          }
        });
      },
      {
        matchURL: function (url) {
          return (
            /\.tiktok\.com\/video\//i.test(url) ||
            /tiktokcdn\.com.*\/video\//i.test(url) ||
            /v[0-9]+-webapp[^/]*\.tiktok\.com\/video\//i.test(url)
          );
        },
        classifyURL: function (candidate) {
          if (candidate.source === "tiktok-download") {
            return {
              sitePriority: -8,
              progressive: true,
              replaceActive: true,
              preservePreviousAsFallback: true,
            };
          }
          if (
            candidate.source === "tiktok-play" ||
            /\.tiktok\.com\/video\//i.test(candidate.url)
          ) {
            return { sitePriority: -7, progressive: true };
          }
          return null;
        },
      }
    );
    return {};
  })();

  // ---------------------------------------------------------------------------
  // Unit: Encrypted KenCrypt jPlayer playlists (radiosach.com)
  // Public: none (registers adapters/policies only)
  // ---------------------------------------------------------------------------
  units.encryptedJPlayer = (function () {
    // KenCrypt-encrypted jPlayer playlist pages (radiosach.com).
    registerAdapter(
      function () {
        return (
          hostMatches(SITE_HOSTS.encryptedJPlayerPages) ||
          !!(window.jQuery && jQuery("#jquery_jplayer_1").length) ||
          typeof KenCryptJson !== "undefined" ||
          !!document.querySelector("[data-src][data-title]")
        );
      },
      function (add) {
        if (window.jQuery) {
          var jp = jQuery("#jquery_jplayer_1").data("jPlayer");
          if (jp && jp.status && jp.status.src) {
            add(jp.status.src, "radiosach-jplayer");
            return;
          }
        }
        if (typeof KenCryptJson === "undefined") return;

        function kenDecode(s) {
          var e = {},
            i,
            b = 0,
            c,
            x,
            l = 0,
            a,
            r = "",
            w = String.fromCharCode,
            L = s.length;
          var A =
            "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
          for (i = 0; i < 64; i++) e[A.charAt(i)] = i;
          for (x = 0; x < L; x++) {
            c = e[s.charAt(x)];
            b = (b << 6) + c;
            l += 6;
            while (l >= 8) {
              ((a = (b >>> (l -= 8)) & 0xff) || x < L - 2) && (r += w(a));
            }
          }
          return r;
        }

        var key = location.origin + "/";
        document
          .querySelectorAll("[data-src][data-title]")
          .forEach(function (el) {
            try {
              var tracks = KenCryptJson.decrypt(
                kenDecode(el.getAttribute("data-src")),
                key
              );
              if (!Array.isArray(tracks) || !tracks.length) return;
              var t = tracks[0];
              var src = t.source || t.mp3;
              if (src) add(src, "radiosach-playlist");
            } catch (e) {}
          });
      },
      {
        matchURL: function (url) {
          return (
            /\/audio-files\//i.test(url) ||
            /archive\.org\/download\//i.test(url)
          );
        },
        classifyURL: function (candidate) {
          if (/archive\.org\/download\//i.test(candidate.url)) {
            return {
              sitePriority: -10,
              progressive: true,
              replaceActive: true,
              preferNewest: true,
            };
          }
          if (candidate.source === "radiosach-jplayer") {
            return {
              sitePriority: -9,
              progressive: true,
              replaceActive: true,
              preferNewest: true,
            };
          }
          if (
            candidate.source === "radiosach-playlist" ||
            /\/audio-files\//i.test(candidate.url)
          ) {
            return {
              sitePriority: -8,
              progressive: true,
              replaceActive: true,
              preferNewest: true,
            };
          }
          return null;
        },
      }
    );
    return {};
  })();

  // ---------------------------------------------------------------------------
  // Unit: Prefer progressive MP4 over HLS (vidyard.com)
  // Public: none (registers adapters/policies only)
  // ---------------------------------------------------------------------------
  units.progressivePreferred = (function () {
    // Prefer CDN progressive MP4 over HLS master — AVAsset often fails on the
    // urlset playlist while the sd/hd .mp4 downloads cleanly (vidyard.com).
    registerPolicyAdapter({
      match: function () {
        return (
          hostMatches(SITE_HOSTS.progressivePreferredPlayers) ||
          /cdn\.vidyard\.com/i.test(location.href)
        );
      },
      rules: [
        {
          url: /cdn\.vidyard\.com\/videos\/.*\.mp4/i,
          policy: {
            progressive: true,
            sitePriority: -10,
            replaceActive: true,
            preservePreviousAsFallback: true,
          },
        },
        { mediaType: "hls", policy: { sitePriority: 5 } },
        {
          url: /cdn\.vidyard\.com\/media\/hls\//i,
          policy: { sitePriority: 5 },
        },
      ],
    });
    return {};
  })();

  // ---------------------------------------------------------------------------
  // Unit: Defer until live element HLS (SITE_HOSTS.liveElementHlsPlayers)
  // Public: none (registers adapters/policies only)
  // ---------------------------------------------------------------------------
  units.liveElementHls = (function () {
    // These players can expose wrapper/static URLs before resolving a signed
    // HLS URL. Defer all non-live candidates so video.currentSrc becomes the
    // first downloadable URL once ready.
    registerPolicyAdapter({
      hosts: SITE_HOSTS.liveElementHlsPlayers,
      rules: [
        {
          when: function (candidate) {
            return (
              (candidate.source === "video-element" ||
                candidate.source === "audio-element" ||
                candidate.source === "media-src" ||
                candidate.source === "media-play" ||
                candidate.source === "media-event" ||
                candidate.source === "hlsjs") &&
              candidate.mediaType === "hls"
            );
          },
          policy: {
            sitePriority: -10,
            replaceActive: true,
            preferNewest: true,
          },
        },
        {
          when: function () {
            return true;
          },
          policy: {
            sitePriority: 5,
            replaceActive: false,
          },
        },
      ],
    });
    return {};
  })();

  // ---------------------------------------------------------------------------
  // Unit: Deferred embed wrappers (ePorner / vnchich)
  // Public: none (registers adapters/policies only)
  // ---------------------------------------------------------------------------
  units.deferredEmbed = (function () {
    // Some players expose an HTML embed document through the media element
    // before assigning the actual media URL. Defer the wrapper for all such
    // hosts; the ePorner-specific rules below remain host-gated.
    registerPolicyAdapter({
      hosts: SITE_HOSTS.deferredEmbedWrapperPlayers,
      rules: [
        {
          url: /\/embed\//i,
          policy: {
            // Never download the wrapper page; wait for the player’s actual
            // media request.
            sitePriority: 5,
            progressive: false,
            replaceActive: false,
            deferNative: true,
          },
        },
        {
          url: function (url) {
            try {
              var parsed = new URL(url, location.href);
              return (
                /^(?:gvideo\.)?eporner\.com$/i.test(parsed.hostname) &&
                /\/[^/]+\/[^/]+\.mp4(?:[/?#]|$)/i.test(parsed.pathname)
              );
            } catch (e) {
              return false;
            }
          },
          policy: function () {
            // The gvideo MP4 is stale/blocked on the current player regardless
            // of which page collector reports it. The live <video> element
            // exposes the signed HLS master instead.
            return {
              sitePriority: 5,
              progressive: true,
              replaceActive: false,
              deferNative: true,
            };
          },
        },
        {
          url: function (url) {
            try {
              var parsed = new URL(url, location.href);
              return (
                /\.eporner\.com$/i.test(parsed.hostname) &&
                /\/hls\/.*\.m3u8(?:[?#]|$)/i.test(
                  parsed.pathname + parsed.search
                )
              );
            } catch (e) {
              return false;
            }
          },
          policy: {
            sitePriority: -10,
            mediaType: "hls",
            progressive: false,
            replaceActive: true,
            preferNewest: true,
          },
        },
      ],
    });
    return {};
  })();

  // ---------------------------------------------------------------------------
  // Unit: KVS deferred /get_file players
  // Public: stripPlaylistFormatParam, rewriteSiteHostedMediaHlsHost
  // ---------------------------------------------------------------------------
  units.kvs = (function () {
    // Player HLS mode (`f=video.m3u8`) on a signed /get_file/*.mp4 URL returns a
    // master whose absolute-path variants (`/key=…/media=hlsA/…`) only exist on
    // the CDN host (ahcdn.*). Stripping `f=*.m3u8` restores progressive MP4.
    function stripPlaylistFormatParam(url) {
      if (!url || typeof url !== "string") return url;
      if (!/\/get_file\/[^?#]*\.mp4(?:\/|[?#]|$)/i.test(url)) return url;
      return absoluteURLByDroppingQueryParts(url, function (key, val) {
        return (
          String(key).toLowerCase() === "f" && /\.m3u8$/i.test(String(val))
        );
      });
    }

    // Site-hosted absolute `/media=hls(A)/` paths 404 on the page host; the
    // player descriptor uses ahcdn.<apex>. Prefer this over native playlist
    // URI rewriting.
    function rewriteSiteHostedMediaHlsHost(url) {
      if (!url || typeof url !== "string") return url;
      if (!/\/media=hls(?:a)?\//i.test(url)) return url;
      try {
        var parsed = new URL(url);
        var host = String(parsed.hostname || "").toLowerCase();
        if (!host || host.indexOf("ahcdn.") === 0) return url;
        var apex =
          host.indexOf("www.") === 0 && host.length > 4 ? host.slice(4) : host;
        parsed.hostname = "ahcdn." + apex;
        return parsed.href;
      } catch (e) {
        return url;
      }
    }

    registerPolicyAdapter({
      hosts: SITE_HOSTS.deferredKVSPlayers,
      rules: [
        {
          url: /\/embed\/\d+(?:[/?#]|$)/i,
          when: function () {
            return hostMatches(SITE_HOSTS.deferredEmbedKVSPlayers);
          },
          policy: {
            sitePriority: 5,
            progressive: false,
            replaceActive: false,
          },
        },
        {
          url: /\/pv\/[^?#]*\.mp4(?:[/?#]|$)/i,
          when: function () {
            return hostMatches(["pornoxo.com"]);
          },
          policy: {
            sitePriority: 5,
            progressive: true,
            preview: true,
            replaceActive: false,
          },
        },
        {
          url: /\/get_file\/.*\.mp4(?:\/|[?#]|$)/i,
          policy: function (candidate) {
            // JSON-LD exposes the same file path without the player's short-lived
            // access token. Defer that known-403 candidate until the signed player
            // config arrives; source ranking alone is timing-dependent because
            // JSON-LD can be harvested before the player script is inserted.
            var isDeferredEmbedKVS = hostMatches(
              SITE_HOSTS.deferredEmbedKVSPlayers
            );
            var signedPlayerURL =
              isDeferredEmbedKVS ||
              /[?&]v-acctoken=[^&#]+/i.test(candidate.url);
            var requiresEmbedToken = hostMatches(
              SITE_HOSTS.embedTokenRequiredKVSPlayers
            );
            // Its event_reporting2 tracker is a signed /get_file/*.mp4 URL too,
            // but returns image/gif. The real player media URL carries embed=true.
            var readySignedPlayerURL =
              signedPlayerURL &&
              (!(requiresEmbedToken || hostMatches(["pornoxo.com"])) ||
                /[?&]embed=true(?:[&#]|$)/i.test(candidate.url));
            var policy = {
              sitePriority: readySignedPlayerURL ? -10 : 5,
              priority: readySignedPlayerURL ? 0 : candidate.priority,
              progressive: true,
              replaceActive: readySignedPlayerURL,
              preservePreviousAsFallback:
                isDeferredEmbedKVS && readySignedPlayerURL,
              // Generic classifier support resolves this to location.href.
              useFrameReferer: readySignedPlayerURL && requiresEmbedToken,
            };
            return policy;
          },
        },
        {
          // Redirect target used by KVS storage hosts. Its media extension is in
          // the `file` query value, so generic extension recognition cannot see it.
          url: /\/remote_control\.php\?[^#]*\bfile=[^&#]*\.mp4(?:&|$)/i,
          policy: {
            sitePriority: -10,
            priority: 0,
            progressive: true,
            replaceActive: true,
          },
        },
      ],
    });
    return {
      stripPlaylistFormatParam: stripPlaylistFormatParam,
      rewriteSiteHostedMediaHlsHost: rewriteSiteHostedMediaHlsHost,
    };
  })();

  // ---------------------------------------------------------------------------
  // Unit: Preview HLS routes (xh* / similar KVS preview)
  // Public: none (registers adapters/policies only)
  // ---------------------------------------------------------------------------
  units.previewHls = (function () {
    // These players expose a short preview through the CDN's
    // media=hlsA/_TPL_.mp4 route before the full player URL is available. Keep
    // that preview from auto-starting; the direct /get_file/*.mp4 candidate is
    // the full download route when it appears.
    registerPolicyAdapter({
      hosts: SITE_HOSTS.previewPlayers.deferred,
      rules: [
        {
          url: /\/media=hlsA\/.*\/videos\/[^/]+\/[^/]+\/[^/]+\/_TPL_\.mp4(?:[/?#]|$)/i,
          policy: {
            sitePriority: 5,
            mediaType: "hls",
            progressive: false,
            preview: true,
            replaceActive: false,
            deferNative: true,
          },
        },
        {
          url: /\/get_file\/[^?#]*\.mp4(?:[/?#]|$)/i,
          policy: {
            sitePriority: -10,
            progressive: true,
            replaceActive: true,
            preservePreviousAsFallback: true,
          },
        },
      ],
    });
    return {};
  })();

  // ---------------------------------------------------------------------------
  // Unit: Defer /preview.mp4, promote UUID HLS (missav.media / missav.ws / 123av.org)
  // Public: none (registers adapters/policies only)
  // ---------------------------------------------------------------------------
  units.previewRoute = (function () {
    // These players first expose a CDN `/preview.mp4` before live HLS
    // (missav.media / missav.ws / 123av.org). Keep that path from auto-starting
    // and promote the UUID/quality playlist when the video element is mounted.
    registerPolicyAdapter({
      hosts: SITE_HOSTS.previewPlayers.route,
      rules: [
        {
          url: PREVIEW_MEDIA_RE,
          policy: {
            sitePriority: 5,
            progressive: true,
            preview: true,
            replaceActive: false,
            deferNative: true,
          },
        },
        {
          url: /\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\/[0-9]{3,4}p\/video\.m3u8(?:[/?#]|$)/i,
          policy: {
            sitePriority: -10,
            mediaType: "hls",
            progressive: false,
            replaceActive: true,
            preferNewest: true,
          },
        },
      ],
    });
    return {};
  })();

  // ---------------------------------------------------------------------------
  // Unit: Defer /static/media preview MP4s (xnhau.hot / xnhau.ink)
  // Public: none (registers adapters/policies only)
  // ---------------------------------------------------------------------------
  units.staticMediaPreview = (function () {
    // Short preview renditions through /static/media/*.mp4 before the full
    // stream (xnhau.hot / xnhau.ink). Defer those files so they cannot cross
    // the native bridge as the download candidate.
    registerPolicyAdapter({
      hosts: SITE_HOSTS.staticMediaPreviewPlayers,
      rules: [
        {
          url: /\/static\/media\/[^/?#]+\.mp4(?:[/?#]|$)/i,
          policy: {
            sitePriority: 5,
            progressive: true,
            preview: true,
            replaceActive: false,
            deferNative: true,
          },
        },
      ],
    });
    return {};
  })();

  // ---------------------------------------------------------------------------
  // Unit: Bunny Stream (fikfap / vz-*.b-cdn.net) — master over demuxed leaves
  // Public: isStreamURL, isMasterPlaylistURL, isDemuxedLeafURL, contentRootKey,
  //         isPlayerChromeURL, decorateCandidate, preferredDownloadCandidate,
  //         applyHints
  // ---------------------------------------------------------------------------
  units.bunnyStream = (function () {
    // Path-token or pull-zone VOD: `{uuid}/playlist.m3u8` carries
    // `#EXT-X-MEDIA` audio; `{uuid}/720p/video.m3u8` / `vp9_720p/video.m3u8`
    // / `audio/audio.m3u8` are demuxed leaves (silent or audio-only alone).
    var UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
    var MASTER_RE = new RegExp("\\/" + UUID + "\\/playlist\\.m3u8$", "i");
    var LEAF_RE = new RegExp(
      "\\/" +
        UUID +
        "\\/(?:audio\\/audio|(?:vp9_)?[0-9]{3,4}p\\/video)\\.m3u8$",
      "i"
    );
    var UUID_IN_PATH_RE = new RegExp("\\/(" + UUID + ")\\/", "i");
    var PATH_TOKEN_RE = /\/bcdn_token=/i;
    // fikfap MSE capability probe (~50ms) on the frontend pull zone — not VOD.
    var PLAYER_CHROME_PATH_RE = /\/assets\/m\.mp4$/i;

    function pathnameOf(url) {
      try {
        return new URL(url, location.href).pathname;
      } catch (e) {
        return "";
      }
    }

    function isPlayerChromeURL(url) {
      if (!url || typeof url !== "string") return false;
      try {
        var parsed = new URL(url, location.href);
        if (!PLAYER_CHROME_PATH_RE.test(parsed.pathname || "")) return false;
        // Frontend asset CDN (fikfap-*-b-cdn / host contains fikfap), not VOD.
        return (
          /(?:^|\.)b-cdn\.net$/i.test(parsed.hostname) ||
          /fikfap/i.test(parsed.hostname)
        );
      } catch (e) {
        return false;
      }
    }

    function isStreamURL(url) {
      if (!url || typeof url !== "string") return false;
      try {
        var parsed = new URL(url, location.href);
        var path = parsed.pathname || "";
        if (!/\.m3u8$/i.test(path)) return false;
        if (PATH_TOKEN_RE.test(path)) return true;
        return /^vz-[a-z0-9-]+\.b-cdn\.net$/i.test(parsed.hostname);
      } catch (e) {
        return false;
      }
    }

    function isMasterPlaylistURL(url) {
      return isStreamURL(url) && MASTER_RE.test(pathnameOf(url));
    }

    function isDemuxedLeafURL(url) {
      return isStreamURL(url) && LEAF_RE.test(pathnameOf(url));
    }

    function contentRootKey(url) {
      if (!isStreamURL(url)) return "";
      try {
        var parsed = new URL(url, location.href);
        var match = UUID_IN_PATH_RE.exec(parsed.pathname || "");
        return match
          ? parsed.origin.toLowerCase() + "/" + match[1].toLowerCase()
          : "";
      } catch (e) {
        return "";
      }
    }

    // Path-embedded `bcdn_token=&expires=` (no query) — assemble before expiry.
    // applyHints (not decorateCandidate) so ranking ownership stays with pin*.
    function applyHints(candidate) {
      if (!candidate || !candidate.url || !isStreamURL(candidate.url)) return;
      if (PATH_TOKEN_RE.test(pathnameOf(candidate.url))) {
        candidate.preferAssemblyBeforeAsset = true;
      }
    }

    function pinMaster(candidate) {
      candidate.sitePriority = -10;
      candidate.mediaType = "hls";
      candidate.progressive = false;
      candidate.replaceActive = true;
      candidate.preferNewest = true;
    }

    function pinDemuxedLeaf(candidate) {
      // Keep leaves out of Savior / video_loaded. The master is what
      // loadSource posts; native variant pick needs `#EXT-X-MEDIA` audio.
      candidate.sitePriority = 5;
      candidate.mediaType = "hls";
      candidate.progressive = false;
      candidate.replaceActive = false;
      candidate.preferNewest = false;
      candidate.deferNative = true;
    }

    function decorateCandidate(candidate) {
      if (!candidate || !candidate.url || !isStreamURL(candidate.url)) {
        return false;
      }
      if (isMasterPlaylistURL(candidate.url)) {
        pinMaster(candidate);
        return true;
      }
      if (isDemuxedLeafURL(candidate.url)) {
        pinDemuxedLeaf(candidate);
        return true;
      }
      return false;
    }

    function preferredDownloadCandidate(candidate, siblings, isBetter) {
      if (!candidate || !candidate.url || !isDemuxedLeafURL(candidate.url)) {
        return candidate;
      }
      var family = contentRootKey(candidate.url);
      if (!family) return candidate;
      var best = candidate;
      var list = siblings || [];
      for (var i = 0; i < list.length; i++) {
        var other = list[i];
        if (!other || !other.url) continue;
        if (contentRootKey(other.url) !== family) continue;
        if (!isMasterPlaylistURL(other.url)) continue;
        // While best is still the demuxed leaf, any observed master wins —
        // undecorated / mid-flight leaves may lack sitePriority, so
        // isBetterNativeCandidate would keep the leaf. Among masters, rank.
        if (
          isDemuxedLeafURL(best.url) ||
          (typeof isBetter === "function" ? isBetter(other, best) : true)
        ) {
          best = other;
        }
      }
      return best;
    }

    return {
      isStreamURL: isStreamURL,
      isMasterPlaylistURL: isMasterPlaylistURL,
      isDemuxedLeafURL: isDemuxedLeafURL,
      contentRootKey: contentRootKey,
      isPlayerChromeURL: isPlayerChromeURL,
      applyHints: applyHints,
      decorateCandidate: decorateCandidate,
      preferredDownloadCandidate: preferredDownloadCandidate,
    };
  })();

  // ---------------------------------------------------------------------------
  // Unit: DailyMotion (dmcdn.net) — silent leaf → muxed / inline master
  // Public: isSilentLeafURL, decorateCandidate, preferredDownloadCandidate,
  //         preferredPanelCandidate, preferElementSources
  // ---------------------------------------------------------------------------
  units.dailymotion = (function () {
    // Path-signed fMP4: `/aac_*/` audio; bare `/h264_*/` video; `/h264_aac_*/`
    // muxed (`_aac_` ≠ `/aac_`). HMAC — never invent siblings; else inline
    // `#EXT-X-MEDIA` master (same pattern as dramaWaveAdaptive).
    var AUDIO_LEAF_RE = /\/aac_[^/]+\//i;
    var MUXED_LEAF_RE = /\/h264_aac_[^/]+\//i;
    var H264_LEAF_RE = /\/h264_[^/]+\//i;
    var CONTENT_RE = /\/video\/fmp4\/(\d+)\//i;
    // …/{aac_|h264_*}/{N}/manifest.m3u8 — prefer same N when pairing.
    var LEAF_INDEX_RE = /\/(?:aac_|h264_)[^/]+\/(\d+)\//i;
    // muxed pinned; audio posted for pairing; bare video demoted vs muxed.
    var PIN = { muxed: [-8, true], audio: [6, false], video: [4, false] };

    function parseStream(url) {
      if (!url || typeof url !== "string") return null;
      try {
        var parsed = new URL(url, location.href);
        if (!/(?:^|\.)dmcdn\.net$/i.test(parsed.hostname || "")) return null;
        if (!/\.m3u8$/i.test(parsed.pathname || "")) return null;
        return parsed;
      } catch (e) {
        return null;
      }
    }

    // "audio" | "muxed" | "video" | ""
    function leafKind(url) {
      var parsed = parseStream(url);
      if (!parsed) return "";
      var path = parsed.pathname || "";
      if (AUDIO_LEAF_RE.test(path)) return "audio";
      if (MUXED_LEAF_RE.test(path)) return "muxed";
      if (H264_LEAF_RE.test(path)) return "video";
      return "";
    }

    function isSilentLeafURL(url) {
      var kind = leafKind(url);
      return kind === "audio" || kind === "video";
    }

    function isPreferredUpgradeURL(url) {
      return leafKind(url) === "muxed" || isInlineHLSDataURL(url);
    }

    function contentRootKey(url) {
      var parsed = parseStream(url);
      if (!parsed) return "";
      var match = CONTENT_RE.exec(parsed.pathname || "");
      return match
        ? parsed.origin.toLowerCase() + "/video/fmp4/" + match[1]
        : "";
    }

    function leafIndex(url) {
      var parsed = parseStream(url);
      if (!parsed) return "";
      var match = LEAF_INDEX_RE.exec(parsed.pathname || "");
      return match ? match[1] : "";
    }

    function pinLeaf(candidate, priority, replaceActive) {
      candidate.sitePriority = priority;
      candidate.mediaType = "hls";
      candidate.progressive = false;
      candidate.replaceActive = replaceActive;
      candidate.preferNewest = replaceActive;
    }

    function decorateCandidate(candidate) {
      if (!candidate || !candidate.url) return false;
      var pin = PIN[leafKind(candidate.url)];
      if (!pin) return false;
      pinLeaf(candidate, pin[0], pin[1]);
      return true;
    }

    function pickSibling(list, family, kind, isBetter, predicate) {
      var best = null;
      for (var i = 0; i < (list || []).length; i++) {
        var other = list[i];
        if (!other || !other.url) continue;
        if (contentRootKey(other.url) !== family) continue;
        if (leafKind(other.url) !== kind) continue;
        if (typeof predicate === "function" && !predicate(other)) continue;
        if (
          !best ||
          (typeof isBetter === "function" ? isBetter(other, best) : true)
        ) {
          best = other;
        }
      }
      return best;
    }

    // Same path index first (…/h264_sd/3/ ↔ …/aac_*/3/); else any family leaf.
    function pickCompanion(list, family, kind, peerURL, isBetter) {
      var want = leafIndex(peerURL);
      return (
        (want &&
          pickSibling(list, family, kind, isBetter, function (other) {
            return leafIndex(other.url) === want;
          })) ||
        pickSibling(list, family, kind, isBetter)
      );
    }

    function synthesizeInlineMaster(videoURL, audioURL) {
      if (
        !videoURL ||
        !audioURL ||
        leafKind(videoURL) !== "video" ||
        leafKind(audioURL) !== "audio" ||
        isInlineHLSDataURL(videoURL) ||
        isInlineHLSDataURL(audioURL)
      ) {
        return null;
      }
      var audioURI = String(audioURL)
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"');
      var text =
        "#EXTM3U\n" +
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Audio",DEFAULT=YES,' +
        'AUTOSELECT=YES,URI="' +
        audioURI +
        '"\n' +
        '#EXT-X-STREAM-INF:BANDWIDTH=1,AUDIO="audio"\n' +
        videoURL +
        "\n";
      return encodeInlineHLSPlaylist(text);
    }

    function withInlineMaster(videoCandidate, audioCandidate) {
      if (!videoCandidate || !audioCandidate || !audioCandidate.url) {
        return null;
      }
      var masterURL = synthesizeInlineMaster(
        videoCandidate.url,
        audioCandidate.url
      );
      if (!masterURL) return null;
      var next = Object.assign({}, videoCandidate, { url: masterURL });
      pinLeaf(next, -10, true);
      // data: masters: AVAsset is unreliable — assemble + mux demuxed audio.
      next.preferAssemblyBeforeAsset = true;
      return next;
    }

    function preferredDownloadCandidate(candidate, siblings, isBetter) {
      if (!candidate || !candidate.url) return candidate;
      var kind = leafKind(candidate.url);
      if (kind !== "audio" && kind !== "video") return candidate;
      var family = contentRootKey(candidate.url);
      if (!family) return candidate;
      var list = siblings || [];
      var bestMuxed = pickSibling(list, family, "muxed", isBetter);
      if (bestMuxed) return bestMuxed;

      var video =
        kind === "video"
          ? candidate
          : pickCompanion(list, family, "video", candidate.url, isBetter);
      var audio =
        kind === "audio"
          ? candidate
          : pickCompanion(list, family, "audio", candidate.url, isBetter);
      if (video && audio) {
        return withInlineMaster(video, audio) || candidate;
      }
      return candidate;
    }

    function preferredPanelCandidate(element, siblings, isBetter) {
      if (!element) return null;
      var src = element.currentSrc || element.src || "";
      if (!isSilentLeafURL(src)) return null;
      var upgraded = preferredDownloadCandidate(
        { url: src },
        siblings,
        isBetter
      );
      if (!upgraded || upgraded.url === src) return null;
      return isPreferredUpgradeURL(upgraded.url) ? upgraded : null;
    }

    // Swap live silent leaf currentSrc for muxed / inline master fallback.
    function preferElementSources(sources, preferred, opts) {
      if (!preferred || !isPreferredUpgradeURL(preferred.url)) {
        return sources || [];
      }
      var mediaKind =
        opts && opts.mediaKind === "audio" ? "audio" : "video";
      var row = {
        url: preferred.url,
        title: preferred.mediaType === "hls" ? "HLS" : "Auto",
        type: mediaKind,
        mimeType:
          (opts && opts.mimeType) ||
          mimeTypeForCandidate(preferred) ||
          "application/vnd.apple.mpegurl",
      };
      if (isInlineHLSDataURL(preferred.url)) {
        row.preferHlsAssembly = true;
      }
      return [row];
    }

    return {
      isSilentLeafURL: isSilentLeafURL,
      decorateCandidate: decorateCandidate,
      preferredDownloadCandidate: preferredDownloadCandidate,
      preferredPanelCandidate: preferredPanelCandidate,
      preferElementSources: preferElementSources,
    };
  })();

  // ---------------------------------------------------------------------------
  // Unit: tv360.vn — XHR HLS over JSON-LD + demuxed → observed master
  // Public: decorateCandidate, preferredDownloadCandidate,
  //         isDemuxedMediaPlaylistURL, isHLSMasterPlaylistURL
  // ---------------------------------------------------------------------------
  units.tv360 = (function () {
    // Page/JSON-LD often wins before the real stream XHR. Prefer XHR HLS, but
    // never let demuxed `video/avc1/…/media.m3u8` (or audio/subtitle leaves)
    // replace an observed Bento4 `master.m3u8` that carries `#EXT-X-MEDIA`
    // audio — AVAsset on the leaf packages video-only (silent MP4). Do not
    // invent master paths: CDN HMAC is path-bound and returns HTTP 403.
    var DEMUXED_LEAF_RE =
      /\/(?:video\/(?:avc1|hev1|hvc1)\/[^/]+\/(?:media|iframes)|audio\/[^/]+\/[^/]+\/media|subtitles\/[^/]+\/media)\.m3u8$/i;
    // Tested against URL.pathname only (no query/hash).
    var MASTER_RE = /\/master\.m3u8$/i;

    function isTv360HostURL(url) {
      return urlHostMatches(url, SITE_HOSTS.tv360Players);
    }

    function pathnameOf(url) {
      try {
        return new URL(url, location.href).pathname;
      } catch (e) {
        return "";
      }
    }

    function isDemuxedMediaPlaylistURL(url) {
      return isTv360HostURL(url) && DEMUXED_LEAF_RE.test(pathnameOf(url));
    }

    function isHLSMasterPlaylistURL(url) {
      return isTv360HostURL(url) && MASTER_RE.test(pathnameOf(url));
    }

    // Stable content id under the path-signed CDN prefix
    // (`/{hmac}/{expiry}/video1/…/{id}/{n}/…`). Never invent master.m3u8 by
    // rewriting that prefix — HMAC is path-bound and returns HTTP 403.
    function contentRootKey(url) {
      if (!url) return "";
      try {
        var parsed = new URL(url, location.href);
        var path = parsed.pathname
          .replace(DEMUXED_LEAF_RE, "/")
          .replace(MASTER_RE, "/");
        var content = path.match(/\/video1\/.+/i);
        return parsed.origin + (content ? content[0] : path);
      } catch (e) {
        return "";
      }
    }

    function pinMaster(candidate) {
      candidate.sitePriority = -10;
      candidate.mediaType = "hls";
      candidate.progressive = false;
      candidate.replaceActive = true;
      // Masters may refresh signed tokens; demuxed leaves stay preferNewest off.
      candidate.preferNewest = true;
    }

    function pinDemuxed(candidate) {
      // Below master so preferNewest cannot starve `#EXT-X-MEDIA` audio.
      candidate.sitePriority = 4;
      candidate.mediaType = "hls";
      candidate.progressive = false;
      candidate.replaceActive = false;
      candidate.preferNewest = false;
    }

    function decorateCandidate(candidate) {
      if (!candidate || !candidate.url || !isTv360HostURL(candidate.url)) {
        return false;
      }
      if (isHLSMasterPlaylistURL(candidate.url)) {
        pinMaster(candidate);
        return true;
      }
      if (isDemuxedMediaPlaylistURL(candidate.url)) {
        pinDemuxed(candidate);
        return true;
      }
      return false;
    }

    function preferredDownloadCandidate(candidate, siblings, isBetter) {
      if (
        !candidate ||
        !candidate.url ||
        !isDemuxedMediaPlaylistURL(candidate.url)
      ) {
        return candidate;
      }
      var family = contentRootKey(candidate.url);
      if (!family) return candidate;
      var best = candidate;
      var list = siblings || [];
      for (var i = 0; i < list.length; i++) {
        var other = list[i];
        if (!other || !other.url) continue;
        if (contentRootKey(other.url) !== family) continue;
        if (!isHLSMasterPlaylistURL(other.url)) continue;
        if (typeof isBetter === "function" ? isBetter(other, best) : true) {
          best = other;
        }
      }
      // Only an observed master is safe (path-signed CDN). Do not synthesize.
      return best;
    }

    // Defer JSON-LD so XHR playlists can win. Runs after decorateCandidate and
    // must clear preferNewest — master pins would otherwise linger on ties.
    registerPolicyAdapter({
      hosts: SITE_HOSTS.tv360Players,
      rules: [
        {
          when: function (candidate) {
            return candidate.source === "json-ld";
          },
          policy: {
            sitePriority: 5,
            replaceActive: false,
            preferNewest: false,
          },
        },
      ],
    });

    return {
      decorateCandidate: decorateCandidate,
      preferredDownloadCandidate: preferredDownloadCandidate,
      isDemuxedMediaPlaylistURL: isDemuxedMediaPlaylistURL,
      isHLSMasterPlaylistURL: isHLSMasterPlaylistURL,
    };
  })();

  // ---------------------------------------------------------------------------
  // Unit: DramaWave adaptiveDynamicStreaming demuxed HLS
  // Public: streamKind, familyKey, isCdnMasterURL, posterIdFromElement,
  //         masterURLForPosterId, isInitSegmentURL, synthesizeInlineMaster,
  //         decorateCandidate, preferredDownloadCandidate,
  //         preferredPanelCandidate, preferElementSources, resetForNavigation
  // ---------------------------------------------------------------------------
  units.dramaWaveAdaptive = (function () {
    // Phimora / mydramawave CDN leaves share a stem
    // `…_adaptiveDynamicStreaming_{id}` then diverge:
    //   video             `_{n}.m3u8`
    //   audio HLS         `_{n}_{track}.aac.m3u8`
    //   audio progressive `_{n}_{…}.aac.mp4` (audio-only — defer)
    //   stub              `_{…}.mp4` (tiny / non-title — defer)
    //   init              `_{n}_init.mp4` / `_{n}_init_{track}.aac.mp4`
    // Native remux only sees demuxed audio from master `#EXT-X-MEDIA`. These
    // CDNs expose leaves only — synthesize an inline master that points at
    // observed absolute video + audio URLs (never invent CDN master paths).
    // Multi-<video> MSE (no window.Hls): bind blob elements via poster cover
    // id → Nuxt `…/cover/episode/{id}.jpg` next to `h264-*.m3u8`.
    var STEM_RE = /^(.*adaptiveDynamicStreaming_\d+)/i;
    var VIDEO_LEAF_RE = /adaptiveDynamicStreaming_\d+_\d+\.m3u8$/i;
    var AUDIO_HLS_RE = /adaptiveDynamicStreaming_\d+_\d+(?:_\d+)*\.aac\.m3u8$/i;
    var AUDIO_MP4_RE = /adaptiveDynamicStreaming_\d+_\d+(?:_\d+)*\.aac\.mp4$/i;
    // Non-AAC `.mp4` under the stem (digit stubs). `.aac.mp4` is audio first.
    var PROGRESSIVE_RE = /adaptiveDynamicStreaming_\d+(?:_\d+)+\.mp4$/i;
    // fMP4 init — owned here; core `isHLSInitSegmentURL` delegates.
    var INIT_RE =
      /adaptiveDynamicStreaming_\d+(?:_\d+)*_init(?:_\d+)*\.(?:aac\.)?mp4$/i;
    var CDN_MASTER_RE = /\/h264-[^/]+\.m3u8$/i;
    var POSTER_ID_RE = /\/(?:vt\/)?video\/cover\/episode\/([0-9a-f]{16,})\./i;
    // Nuxt/devalue: cover jpg then h264 master as consecutive string values.
    var POSTER_MASTER_RE =
      /\/(?:vt\/)?video\/cover\/episode\/([0-9a-f]+)\.[^"]*"\s*,\s*"(https:\/\/[^"]+\/h264-[^"]+\.m3u8)"/gi;
    // Merge scans into cache so late Nuxt/hydration pairs can appear.
    var posterIdToMaster = null;

    function pathnameOf(url) {
      try {
        return new URL(url, location.href).pathname;
      } catch (e) {
        return "";
      }
    }

    function isCdnMasterURL(url) {
      return !!url && CDN_MASTER_RE.test(pathnameOf(url));
    }

    function familyKey(url) {
      if (!url) return "";
      var match = pathnameOf(url).match(STEM_RE);
      return match ? match[1].toLowerCase() : "";
    }

    function isInitSegmentURL(url) {
      return !!url && INIT_RE.test(pathnameOf(url));
    }

    function isHlsAudioURL(url) {
      return AUDIO_HLS_RE.test(pathnameOf(url));
    }

    function posterIdFromElement(element) {
      if (!element || typeof element.getAttribute !== "function") return "";
      var poster = element.getAttribute("poster") || "";
      var match = poster.match(POSTER_ID_RE);
      return match ? match[1].toLowerCase() : "";
    }

    function ensurePosterMasterMap() {
      try {
        var scripts = document.getElementsByTagName("script");
        for (var i = 0; i < scripts.length; i++) {
          if (scripts[i].src) continue;
          var text = (scripts[i].textContent || "")
            .replace(/\\u002f/gi, "/")
            .replace(/\\\//g, "/");
          if (
            text.indexOf("h264-") === -1 ||
            text.indexOf("cover/episode") === -1
          ) {
            continue;
          }
          POSTER_MASTER_RE.lastIndex = 0;
          var match;
          while ((match = POSTER_MASTER_RE.exec(text))) {
            if (!match[1] || !match[2] || !isCdnMasterURL(match[2])) continue;
            if (!posterIdToMaster) posterIdToMaster = {};
            posterIdToMaster[match[1].toLowerCase()] = match[2];
          }
        }
      } catch (e) {}
      return posterIdToMaster || {};
    }

    function masterURLForPosterId(posterId) {
      if (!posterId) return "";
      return ensurePosterMasterMap()[String(posterId).toLowerCase()] || "";
    }

    function candidateForMasterURL(masterURL, siblings) {
      if (!masterURL || !isCdnMasterURL(masterURL)) return null;
      var list = siblings || [];
      for (var i = 0; i < list.length; i++) {
        if (list[i] && list[i].url === masterURL) {
          return markVideoCandidate(Object.assign({}, list[i]), -10);
        }
      }
      return markVideoCandidate(
        {
          url: masterURL,
          mediaType: "hls",
          source: "dramawave-poster",
        },
        -10
      );
    }

    // "video" | "audio" | "progressive" | ""
    function streamKind(url) {
      var path = pathnameOf(url);
      if (!path || path.indexOf("adaptiveDynamicStreaming_") === -1) {
        return "";
      }
      // Init objects are deferred stubs (not title audio / progressive).
      if (isInitSegmentURL(url)) return "progressive";
      if (AUDIO_HLS_RE.test(path) || AUDIO_MP4_RE.test(path)) return "audio";
      if (VIDEO_LEAF_RE.test(path)) return "video";
      if (PROGRESSIVE_RE.test(path)) return "progressive";
      return "";
    }

    function audioMatchesVideo(videoURL, audioURL) {
      // `…_0.m3u8` ↔ `…_0_1.aac.m3u8` (or progressive `.aac.mp4`).
      // Remainder must start with `_` so `…_1` does not prefix-match `…_10_…`.
      var videoPath = pathnameOf(videoURL).replace(/\.m3u8$/i, "");
      var audioPath = pathnameOf(audioURL);
      if (!videoPath || audioPath.indexOf(videoPath) !== 0) return false;
      return /^_\d+(?:_\d+)*\.aac\.(?:m3u8|mp4)$/i.test(
        audioPath.slice(videoPath.length)
      );
    }

    // Bare demuxed leaf: -8. Inline / CDN master: -10 so a later muxed upgrade
    // beats an already-posted silent leaf in shouldPostVideoLoadedCandidate.
    function markVideoCandidate(candidate, sitePriority) {
      candidate.sitePriority = sitePriority == null ? -8 : sitePriority;
      candidate.mediaType = "hls";
      candidate.progressive = false;
      candidate.replaceActive = true;
      return candidate;
    }

    function decorateCandidate(candidate) {
      if (!candidate || !candidate.url) return false;
      if (isCdnMasterURL(candidate.url)) {
        markVideoCandidate(candidate, -10);
        return true;
      }
      var kind = streamKind(candidate.url);
      if (kind === "video") {
        markVideoCandidate(candidate);
        return true;
      }
      if (kind !== "audio" && kind !== "progressive") return false;
      candidate.sitePriority = kind === "audio" ? 6 : 5;
      candidate.replaceActive = false;
      candidate.preferNewest = false;
      if (kind === "audio" && isHlsAudioURL(candidate.url)) {
        // Postable so preferredDownloadCandidate can pair into a master.
        candidate.mediaType = "hls";
        candidate.progressive = false;
      } else {
        candidate.progressive = true;
        candidate.preview = true;
        candidate.deferNative = true;
      }
      return true;
    }

    function pickSibling(list, family, wantKind, isBetter, predicate) {
      var best = null;
      for (var i = 0; i < list.length; i++) {
        var other = list[i];
        if (!other || !other.url) continue;
        if (familyKey(other.url) !== family) continue;
        if (streamKind(other.url) !== wantKind) continue;
        if (typeof predicate === "function" && !predicate(other)) continue;
        if (
          !best ||
          (typeof isBetter === "function" ? isBetter(other, best) : true)
        ) {
          best = other;
        }
      }
      return best;
    }

    // Variant-matched HLS audio first; else any HLS audio in the family
    // (`_1.m3u8` still needs observed `_0_*.aac.m3u8`).
    function pickCompanionAudio(list, family, videoURL, isBetter) {
      return (
        pickSibling(list, family, "audio", isBetter, function (other) {
          return (
            isHlsAudioURL(other.url) && audioMatchesVideo(videoURL, other.url)
          );
        }) ||
        pickSibling(list, family, "audio", isBetter, function (other) {
          return isHlsAudioURL(other.url);
        })
      );
    }

    // Inline master so native quality-pick sees `#EXT-X-MEDIA` audio and
    // assembly remuxes after AVAsset fails — no native companionAudioURL path.
    function synthesizeInlineMaster(videoURL, audioURL) {
      if (
        !videoURL ||
        !audioURL ||
        !isHlsAudioURL(audioURL) ||
        isInlineHLSDataURL(videoURL) ||
        isInlineHLSDataURL(audioURL)
      ) {
        return null;
      }
      var audioURI = String(audioURL)
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"');
      var text =
        "#EXTM3U\n" +
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Audio",DEFAULT=YES,' +
        'AUTOSELECT=YES,URI="' +
        audioURI +
        '"\n' +
        '#EXT-X-STREAM-INF:BANDWIDTH=1,AUDIO="audio"\n' +
        videoURL +
        "\n";
      return encodeInlineHLSPlaylist(text);
    }

    function withInlineMaster(videoCandidate, audioCandidate) {
      if (!videoCandidate || !audioCandidate || !audioCandidate.url) {
        return videoCandidate;
      }
      var masterURL = synthesizeInlineMaster(
        videoCandidate.url,
        audioCandidate.url
      );
      if (!masterURL) return videoCandidate;
      var next = markVideoCandidate(
        Object.assign({}, videoCandidate, { url: masterURL }),
        -10
      );
      delete next.companionAudioURL;
      return next;
    }

    function preferredDownloadCandidate(candidate, siblings, isBetter) {
      if (!candidate || !candidate.url) return candidate;
      var kind = streamKind(candidate.url);
      if (!kind) return candidate;
      var family = familyKey(candidate.url);
      if (!family) return candidate;
      var list = siblings || [];

      var video =
        kind === "video"
          ? candidate
          : kind === "audio"
            ? pickSibling(list, family, "video", isBetter, function (other) {
                return audioMatchesVideo(other.url, candidate.url);
              }) || pickSibling(list, family, "video", isBetter)
            : pickSibling(list, family, "video", isBetter);
      if (!video || !video.url) return candidate;

      var audio =
        pickCompanionAudio(list, family, video.url, isBetter) ||
        (kind === "audio" && isHlsAudioURL(candidate.url) ? candidate : null);
      if (audio) return withInlineMaster(video, audio);
      // No HLS audio yet — keep the original URL. Do not promote stubs /
      // .aac.mp4 onto a silent video leaf.
      return candidate;
    }

    // Deferred stubs / .aac.mp4 never enter posted maps. Resolve the panel
    // candidate from element currentSrc (or last post on blob MSE) so
    // preferElementSources has a preferred URL to swap onto.
    function preferredPanelCandidate(element, siblings, isBetter) {
      if (!element) return null;
      // Multi-blob MSE: poster cover id → Nuxt h264 master (before lastPosted
      // leaf upgrade, which can be stale when the same <video> is reused).
      if (isBlobOrDataMediaElement(element)) {
        var fromPoster = candidateForMasterURL(
          masterURLForPosterId(posterIdFromElement(element)),
          siblings
        );
        if (fromPoster) return fromPoster;
      }
      var src = element.currentSrc || element.src || "";
      if (!streamKind(src) && isBlobOrDataMediaElement(element)) {
        if (
          lastPostedNativeCandidateElement === element &&
          lastPostedNativeCandidate &&
          lastPostedNativeCandidate.url
        ) {
          src = lastPostedNativeCandidate.url;
        }
      }
      if (!streamKind(src)) return null;
      var upgraded = preferredDownloadCandidate(
        { url: src },
        siblings,
        isBetter
      );
      return upgraded && isInlineHLSDataURL(upgraded.url) ? upgraded : null;
    }

    // Panel builds sources from live currentSrc first (stub / leaf / .aac.mp4).
    // Swap onto inline or CDN h264 master — never a silent leaf alone.
    function preferElementSources(sources, preferred, opts) {
      if (
        !preferred ||
        !(isInlineHLSDataURL(preferred.url) || isCdnMasterURL(preferred.url))
      ) {
        return sources || [];
      }
      var mediaKind =
        opts && opts.mediaKind === "audio" ? "audio" : "video";
      return [
        {
          url: preferred.url,
          title: preferred.mediaType === "hls" ? "HLS" : "Auto",
          type: mediaKind,
          mimeType:
            (opts && opts.mimeType) ||
            mimeTypeForCandidate(preferred) ||
            "application/vnd.apple.mpegurl",
          preferHlsAssembly: true,
        },
      ];
    }

    function resetForNavigation() {
      posterIdToMaster = null;
    }

    return {
      streamKind: streamKind,
      familyKey: familyKey,
      isCdnMasterURL: isCdnMasterURL,
      posterIdFromElement: posterIdFromElement,
      masterURLForPosterId: masterURLForPosterId,
      isInitSegmentURL: isInitSegmentURL,
      synthesizeInlineMaster: synthesizeInlineMaster,
      decorateCandidate: decorateCandidate,
      preferredDownloadCandidate: preferredDownloadCandidate,
      preferredPanelCandidate: preferredPanelCandidate,
      preferElementSources: preferElementSources,
      resetForNavigation: resetForNavigation,
    };
  })();

  // ---------------------------------------------------------------------------
  // Unit: Extensionless /play/.../manifest HLS (gayforfans.com)
  // Public: none (registers adapters/policies only)
  // ---------------------------------------------------------------------------
  units.extensionlessManifest = (function () {
    // Players that serve HLS via /play/.../manifest without a .m3u8 suffix
    // (gayforfans.com).
    registerPolicyAdapter({
      hosts: SITE_HOSTS.extensionlessManifestPlayers,
      rules: [
        {
          url: /\/play\/[A-Za-z0-9_-]+\/manifest(?:[/?#]|$)/i,
          policy: {
            sitePriority: -5,
            mediaType: "hls",
            progressive: false,
          },
        },
      ],
    });
    return {};
  })();

  // ---------------------------------------------------------------------------
  // Unit: Next.js — promote #__NEXT_DATA__ media sources
  // Public: none (registers adapters/policies only)
  // ---------------------------------------------------------------------------
  units.nextData = (function () {
    // Next.js pages often ship broken SSR metadata while the real stream lives in
    // #__NEXT_DATA__. Promote those URLs above JSON-LD/script noise.
    registerPolicyAdapter({
      match: function () {
        return !!document.getElementById("__NEXT_DATA__");
      },
      rules: [
        {
          when: function (candidate) {
            return candidate.source === "next-data";
          },
          policy: {
            sitePriority: -10,
            replaceActive: true,
            preferNewest: true,
          },
        },
      ],
    });
    return {};
  })();

  // ===========================================================================
  // §6 Install — wire hooks, observers, domain unit boot
  // ===========================================================================

  function installDomainUnits() {
    // Order matters: SoundCloud Audio ctor wrap before site scripts; StreamC
    // player guard + Streamfree harvest stubs before Hls hooks; player hooks
    // before Abyss SoTrym boot. VK install refreshes watch shadow tracking
    // (adapter already registered at unit load).
    var order = [
      "soundcloud",
      "streamc",
      "streamfree",
      "playerHooks",
      "abyss",
      "vk",
      "phimhdcEdge",
      "ssplay",
    ];
    for (var i = 0; i < order.length; i++) {
      var unit = units[order[i]];
      if (!unit || typeof unit.install !== "function") continue;
      try {
        unit.install();
      } catch (eInstall) {
        // One unit must not abort the rest (e.g. Streamfree harvest hooks).
      }
    }
  }

  function install() {
    if (priv.installed) return;
    priv.installed = true;

    installDomainUnits();
    hookMedia();
    hookNetwork();
    hookResourceTiming();
    hookHlsLibraries();
    hookMediaEvents();
    installPanelBridgeEvents();
    scan(post);
    installMutationObserver();
    if (window.MutationObserver && !mutationObserverInstalled) {
      var mutationObserverRetry = setInterval(function () {
        if (installMutationObserver()) clearInterval(mutationObserverRetry);
      }, 100);
    }
    // Network/media hooks and the mutation observer handle normal player
    // updates. Keep a slower safety scan for players that expose no observable
    // DOM or network event.
    setInterval(function () {
      scan(post);
    }, 5000);
    document.addEventListener("DOMContentLoaded", function () {
      installMutationObserver();
      scan(post);
    });
  }

  // Node smoke harness only (MCD_SMOKE=1). Never set in WK.
  if (
    typeof process !== "undefined" &&
    process.env &&
    process.env.MCD_SMOKE === "1"
  ) {
    globalThis.__gCrMediaSmoke = {
      units: units,
      classifyCandidate: classifyCandidate,
      looksLikeMedia: looksLikeMedia,
      isForbiddenDownloadURL: isForbiddenDownloadURL,
      isLiveStreamDownloadURL: isLiveStreamDownloadURL,
      isNonDownloadablePageURL: isNonDownloadablePageURL,
      qualityLabelForURL: qualityLabelForURL,
      progressiveQualityFamilyKey: progressiveQualityFamilyKey,
      preferSiteDownloadCandidate: preferSiteDownloadCandidate,
      rememberPostedCandidate: function (candidate) {
        if (!candidate || !candidate.url) return;
        postedNativeCandidatesByUrl[mediaStreamKey(candidate.url)] = candidate;
      },
      decorateSiteCandidate: decorateSiteCandidate,
      stampAssemblyHintsOnSourceList: stampAssemblyHintsOnSourceList,
      attachCompanionAudioToSources: attachCompanionAudioToSources,
      candidateToNativeEvent: candidateToNativeEvent,
      stripPlayerStreamingParams: stripPlayerStreamingParams,
      safeXHRResponseText: safeXHRResponseText,
      mediaStreamKey: mediaStreamKey,
      resetNativeCandidatesForNavigation: resetNativeCandidatesForNavigation,
      shouldPruneNetworkCandidate: shouldPruneNetworkCandidate,
      scan: scan,
      post: post,
      isInlineHLSDataURL: isInlineHLSDataURL,
      noteHlsLoadSource: noteHlsLoadSource,
      noteHlsAttachMedia: noteHlsAttachMedia,
      panelCandidateForElement: panelCandidateForElement,
      collectPageMediaElements: collectPageMediaElements,
      mediaElementToItem: mediaElementToItem,
      looksLikeHlsBundleURL: looksLikeHlsBundleURL,
      looksLikeHashedHlsModuleURL: looksLikeHashedHlsModuleURL,
      isHlsLikeConstructor: isHlsLikeConstructor,
      syncNativeItemsList: syncNativeItemsList,
      looksLikeShortLivedSignedPlaylist: looksLikeShortLivedSignedPlaylist,
    };
  } else {
    install();
  }
})();
