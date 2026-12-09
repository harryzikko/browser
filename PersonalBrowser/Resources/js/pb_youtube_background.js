/*
 * PersonalBrowser YouTube background playback (written for this project).
 *
 * YouTube's player pauses itself when the page reports `document.hidden`.
 * This script keeps the document reporting "visible" so playback continues
 * while the app sits in the app switcher or behind the lock screen. It only
 * runs on YouTube hosts, and the app activates its audio session + background
 * audio mode separately.
 *
 * `window.__pbAppInBackground` is written by the native side on scene changes;
 * when it is true a video that a player still managed to pause is nudged back
 * to playing.
 */
(function () {
  "use strict";

  var host = location.hostname || "";
  if (!(/(^|\.)youtube\.com$/i.test(host) ||
        /(^|\.)youtube-nocookie\.com$/i.test(host) ||
        /(^|\.)youtu\.be$/i.test(host))) {
    return;
  }
  if (window.__pbYouTubeHook) { return; }
  window.__pbYouTubeHook = true;

  function spoof(name, getter) {
    try {
      Object.defineProperty(document, name, { configurable: true, get: getter });
      return;
    } catch (e) {}
    try {
      Object.defineProperty(Document.prototype, name, { configurable: true, get: getter });
    } catch (e) {}
  }

  spoof("hidden", function () { return false; });
  spoof("visibilityState", function () { return "visible"; });
  spoof("webkitHidden", function () { return false; });
  spoof("webkitVisibilityState", function () { return "visible"; });

  try {
    document.hasFocus = function () { return true; };
  } catch (e) {}

  var appInBackground = false;
  try {
    Object.defineProperty(window, "__pbAppInBackground", {
      configurable: true,
      get: function () { return appInBackground; },
      set: function (value) { appInBackground = !!value; }
    });
  } catch (e) {
    appInBackground = !!window.__pbAppInBackground;
  }

  var lastPlaying = null;
  document.addEventListener("play", function (event) {
    lastPlaying = event.target;
  }, true);

  document.addEventListener("visibilitychange", function () {
    if (!appInBackground || !lastPlaying || !lastPlaying.paused) { return; }
    var player = lastPlaying;
    setTimeout(function () {
      try {
        if (player.paused) {
          var promise = player.play();
          if (promise && promise.catch) { promise.catch(function () {}); }
        }
      } catch (e) {}
    }, 300);
  }, true);

  window.__pbYouTubeBackground = {
    active: function () { return true; },
    setAppInBackground: function (value) { appInBackground = !!value; }
  };
})();
