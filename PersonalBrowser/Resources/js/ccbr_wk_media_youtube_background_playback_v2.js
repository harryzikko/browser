// v2: used when kCocCocPiPBackgroundEnhancement is enabled.
// Keeps <video> playback when the tab is backgrounded (e.g. YouTube) by
// spoofing Page Visibility and resuming non-user pauses. Adapted from Firefox
// iOS MediaBackgrounding; install once per JS world. Injected in the main
// frame only; host guard limits behavior to YouTube sites.
(function () {
  var host = location.hostname;
  if (
    host !== "youtu.be" &&
    host !== "youtube.com" &&
    !host.endsWith(".youtube.com")
  ) {
    return;
  }

  if (typeof window.__ccbrMediaBackgroundingEnabled === "undefined") {
    window.__ccbrMediaBackgroundingEnabled = true;
  }
  window.__ccbrEnableMediaBackgrounding = function () {
    window.__ccbrMediaBackgroundingEnabled = true;
  };
  window.__ccbrDisableMediaBackgrounding = function () {
    window.__ccbrMediaBackgroundingEnabled = false;
  };
  if (typeof window.__ccbrMediaAppInBackground === "undefined") {
    window.__ccbrMediaAppInBackground = false;
  }
  if (typeof window.__ccbrMediaAppBackgroundedAt === "undefined") {
    window.__ccbrMediaAppBackgroundedAt = 0;
  }
  if (typeof window.__ccbrExternalAudioInterruption === "undefined") {
    window.__ccbrExternalAudioInterruption = false;
  }
  if (typeof window.__ccbrSleepTimerStopped === "undefined") {
    window.__ccbrSleepTimerStopped = false;
  }

  if (window.__ccbrMediaBackgroundingInstalled) {
    return;
  }
  window.__ccbrMediaBackgroundingInstalled = true;

  var visibilityStateDesc = Object.getOwnPropertyDescriptor(
    Document.prototype,
    "visibilityState"
  );
  if (!visibilityStateDesc || typeof visibilityStateDesc.get !== "function") {
    return;
  }

  var visibilityStateGet = visibilityStateDesc.get;

  var spoofDocumentProperty = function (name, spoofedValue) {
    var descriptor = Object.getOwnPropertyDescriptor(Document.prototype, name);
    if (!descriptor || typeof descriptor.get !== "function") {
      return;
    }
    var originalGet = descriptor.get;
    var originalSet = descriptor.set;
    var newDesc = {
      enumerable: descriptor.enumerable,
      configurable: descriptor.configurable,
      get: function () {
        if (!window.__ccbrMediaBackgroundingEnabled) {
          return originalGet.call(this);
        }
        return spoofedValue;
      },
    };
    if (typeof originalSet === "function") {
      newDesc.set = function (value) {
        originalSet.call(this, value);
      };
    }
    Object.defineProperty(Document.prototype, name, newDesc);
  };

  spoofDocumentProperty("visibilityState", "visible");
  spoofDocumentProperty("hidden", false);
  spoofDocumentProperty("webkitHidden", false);
  spoofDocumentProperty("webkitVisibilityState", "visible");

  Object.defineProperty(HTMLVideoElement.prototype, "userHitPause", {
    enumerable: false,
    configurable: false,
    writable: true,
    value: false,
  });

  Object.defineProperty(HTMLVideoElement.prototype, "pauseListener", {
    enumerable: false,
    configurable: false,
    writable: true,
    value: false,
  });

  Object.defineProperty(
    HTMLVideoElement.prototype,
    "presentationModeListener",
    {
      enumerable: false,
      configurable: false,
      writable: true,
      value: false,
    }
  );

  var recentUserGesture = false;
  var recentUserGestureTimeout = null;
  var markRecentUserGesture = function () {
    recentUserGesture = true;
    if (recentUserGestureTimeout) {
      clearTimeout(recentUserGestureTimeout);
    }
    recentUserGestureTimeout = setTimeout(function () {
      recentUserGesture = false;
      recentUserGestureTimeout = null;
    }, 500);
  };
  document.addEventListener("click", markRecentUserGesture, true);
  document.addEventListener("pointerup", markRecentUserGesture, true);

  // PiP enter/exit: YouTube often pauses while the page is still "visible"
  // (and the PiP tap left recentUserGesture). That must not stick as
  // userHitPause, or G never resumes (enter) and A2′ never resumes the next
  // inline background (exit: WebKit continues playback without play()).
  // After B5 stopped treating real-hidden as lock, enter also lost the
  // hidden-path resume — one-shot enter resume covers that only.
  var PIP_TRANSITION_GRACE_MS = 800;
  var pipTransitionAt = 0;
  var pipEnteredAt = 0;
  var pipEnterResumeGeneration = 0;
  var isPipTransitionGrace = function () {
    return (
      pipTransitionAt > 0 &&
      Date.now() - pipTransitionAt < PIP_TRANSITION_GRACE_MS
    );
  };
  // Enter-only. Do not use shared/exit grace for A2′ — that skipped the next
  // inline background after restore (Case 2).
  var isPipEnterGrace = function () {
    return (
      pipEnteredAt > 0 &&
      Date.now() - pipEnteredAt < PIP_TRANSITION_GRACE_MS
    );
  };

  var pauseControl = HTMLVideoElement.prototype.pause;
  HTMLVideoElement.prototype.pause = function () {
    if (window.__ccbrMediaBackgroundingEnabled) {
      // Skip during enter/exit grace: PiP-button gesture + visible would mark
      // a system transition-pause as user pause and block G / later A2′.
      if (!isPipTransitionGrace()) {
        if (
          recentUserGesture ||
          visibilityStateGet.call(document) == "visible" ||
          window.__ccbrMediaAppInBackground === true
        ) {
          this.userHitPause = true;
        }
      }
    }
    return pauseControl.call(this);
  };

  var playControl = HTMLVideoElement.prototype.play;

  // B3 kept (Slimming Step 4 failed): first play() often rejects on PiP enter.
  // Also used by lock B5 / tab-hide while Active. Gate before each try.
  var resumePlayback = function (element, reason) {
    var retryDelays = [100, 200, 300];
    var tryPlay = function (retryIndex) {
      if (
        window.__ccbrExternalAudioInterruption ||
        window.__ccbrSleepTimerStopped ||
        !window.__ccbrMediaBackgroundingEnabled ||
        element.userHitPause ||
        element.ended ||
        !element.paused
      ) {
        return;
      }
      if (reason.indexOf("pip_enter") === 0) {
        if (element.webkitPresentationMode !== "picture-in-picture") {
          return;
        }
        // After a hidden A2′ play, readyState is often still >= 2. play()
        // during settle flips PiP to inline (paused window + page loader).
        if (isPipEnterGrace()) {
          return;
        }
        if (element.readyState < 2) {
          return;
        }
      }
      var playPromise = playControl.call(element);
      if (!playPromise || typeof playPromise.catch !== "function") {
        return;
      }
      playPromise.catch(function () {
        if (
          window.__ccbrExternalAudioInterruption ||
          window.__ccbrSleepTimerStopped ||
          !window.__ccbrMediaBackgroundingEnabled ||
          element.userHitPause ||
          element.ended ||
          retryIndex >= retryDelays.length
        ) {
          return;
        }
        setTimeout(function () {
          tryPlay(retryIndex + 1);
        }, retryDelays[retryIndex]);
      });
    };
    tryPlay(0);
  };

  // Our enter resume only, after settle. Do not swallow YouTube/WebKit play()
  // during grace — that left Case 1 stuck on the loader.
  var resumePipEnterWhenReady = function (element, reason, generation) {
    var finished = false;
    var onReady;
    var onPause;
    var cleanup = function () {
      element.removeEventListener("loadeddata", onReady);
      element.removeEventListener("canplay", onReady);
      element.removeEventListener("pause", onPause);
    };
    var tryWhenReady = function (tag) {
      if (finished || generation !== pipEnterResumeGeneration) {
        return;
      }
      if (
        !window.__ccbrMediaBackgroundingEnabled ||
        element.webkitPresentationMode !== "picture-in-picture" ||
        element.userHitPause ||
        element.ended
      ) {
        finished = true;
        cleanup();
        return;
      }
      // Still playing: YouTube often pauses after mode change — keep waiting.
      if (!element.paused) {
        return;
      }
      if (isPipEnterGrace()) {
        return;
      }
      if (element.readyState < 2) {
        return;
      }
      finished = true;
      cleanup();
      resumePlayback(element, tag);
    };
    onReady = function () {
      tryWhenReady(reason + "_canplay");
    };
    onPause = function () {
      tryWhenReady(reason + "_pause");
    };
    element.addEventListener("loadeddata", onReady);
    element.addEventListener("canplay", onReady);
    element.addEventListener("pause", onPause);
    tryWhenReady(reason);
    setTimeout(function () {
      tryWhenReady(reason + "_settled");
    }, PIP_TRANSITION_GRACE_MS);
    setTimeout(function () {
      tryWhenReady(reason + "_timeout");
      cleanup();
    }, 1200);
  };

  // Lock auto-pauses PiP within ~200ms of deactivate (JS still running).
  // Later pauses are the user (background PiP / lock-screen widget).
  var PIP_LOCK_AUTO_RESUME_MS = 800;
  var shouldResumeBackgroundPipPause = function () {
    if (window.__ccbrExternalAudioInterruption) {
      return false;
    }
    if (window.__ccbrSleepTimerStopped) {
      return false;
    }
    if (window.__ccbrMediaAppInBackground !== true) {
      return false;
    }
    var backgroundedAt = window.__ccbrMediaAppBackgroundedAt || 0;
    return (
      backgroundedAt > 0 &&
      Date.now() - backgroundedAt < PIP_LOCK_AUTO_RESUME_MS
    );
  };

  // Lock-screen / bridge play() must retry if the promise rejects
  // (Release logs: play_called with no play_event). Slimming Step 3:
  // no 150 ms play_watchdog; play_rejected catch remains.
  HTMLVideoElement.prototype.play = function () {
    var element = this;
    if (window.__ccbrMediaBackgroundingEnabled) {
      // Soft gate (MB-23336): reject auto play() while sleep timer stopped.
      // AbortError is what sites expect when play is interrupted — avoids the
      // loading spinner from resolve-without-playing or play→pause loops.
      if (window.__ccbrSleepTimerStopped && !recentUserGesture) {
        element.userHitPause = true;
        return Promise.reject(
          new DOMException(
            "The play() request was interrupted by sleep timer",
            "AbortError"
          )
        );
      }
      if (recentUserGesture) {
        window.__ccbrSleepTimerStopped = false;
      }
      element.userHitPause = false;
    }
    var playPromise = playControl.call(element);
    if (
      window.__ccbrMediaBackgroundingEnabled &&
      element.webkitPresentationMode === "picture-in-picture"
    ) {
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(function () {
          if (!element.userHitPause && !element.ended) {
            resumePlayback(element, "play_rejected");
          }
        });
      }
    }
    return playPromise;
  };

  // A2': resume on real hide in capture before stopImmediatePropagation.
  // PiP in the foreground must NOT resume here — enter hide + early play()
  // tears the video to inline (black PiP, page audio). Lock PiP is B5 only.
  var stopVisibilityEvent = function (e) {
    if (window.__ccbrMediaBackgroundingEnabled) {
      if (visibilityStateGet.call(document) != "visible") {
        document.querySelectorAll("video").forEach(function (video) {
          if (video.paused && !video.userHitPause && !video.ended) {
            var isPip =
              video.webkitPresentationMode === "picture-in-picture";
            if (isPip) {
              return;
            }
            // Hide-before-mode on PiP enter: the tap is a user gesture. Hide
            // often fires before presentationMode is pip. After a hidden A2′
            // play the video is already paused, so play() here tears PiP.
            // Do not use exit grace here (that skipped A2′ after restore).
            if (recentUserGesture || isPipEnterGrace()) {
              return;
            }
            // Lock / Now Playing must not auto-resume inline.
            if (window.__ccbrMediaAppInBackground === true) {
              return;
            }
            // Phone / CallKit: native pause must stick until the call ends.
            if (window.__ccbrExternalAudioInterruption) {
              return;
            }
            // Sleep timer: keep paused across background tabs (MB-23336).
            if (window.__ccbrSleepTimerStopped) {
              return;
            }
            resumePlayback(video, "after_visibility_hidden");
          }
        });
      }
      e.stopImmediatePropagation();
    }
  };
  document.addEventListener("visibilitychange", stopVisibilityEvent, true);
  document.addEventListener("webkitvisibilitychange", stopVisibilityEvent, true);

  var addListeners = function (element) {
    if (!element.pauseListener) {
      element.pauseListener = true;

      element.addEventListener(
        "pause",
        function () {
          if (!window.__ccbrMediaBackgroundingEnabled) {
            return;
          }
          if (element.userHitPause || element.ended) {
            return;
          }

          // B5: lock auto-pause only. Enter resume is G (canplay-gated) —
          // do not play from this listener during enter (black PiP).
          if (element.webkitPresentationMode === "picture-in-picture") {
            if (shouldResumeBackgroundPipPause()) {
              resumePlayback(element, "pip_pause");
            }
            return;
          }

          // Already hidden: do not auto-resume inline. Now Playing Pause
          // while locked is pause_called with user_hit_pause=0 because the
          // page is hidden (17:57:55 loop: already_hidden → play_event).
          // PiP lock resume is B5 above. Tab-hide resume is A2' visibilitychange.
          return;
        },
        false
      );
    }

    if (!element.presentationModeListener) {
      element.presentationModeListener = true;

      element.addEventListener(
        "webkitpresentationmodechanged",
        function (e) {
          if (!window.__ccbrMediaBackgroundingEnabled) {
            return;
          }
          e.stopPropagation();
          pipTransitionAt = Date.now();
          pipEnterResumeGeneration++;
          element.userHitPause = false;
          // G: play once after enter grace if still paused. Exit: do not
          // play() (tears PiP). Clear enter grace so A2′ is not skipped on
          // the next inline hide.
          if (element.webkitPresentationMode !== "picture-in-picture") {
            pipEnteredAt = 0;
            return;
          }
          pipEnteredAt = Date.now();
          resumePipEnterWhenReady(
            element,
            "pip_enter",
            pipEnterResumeGeneration
          );
        },
        true
      );
    }
  };

  var scanExistingVideos = function () {
    document.querySelectorAll("video").forEach(addListeners);
  };

  var queue = [];
  var onMutation = function () {
    for (var q = 0; q < queue.length; q++) {
      var mutations = queue[q];
      mutations.addedNodes.forEach(function (node) {
        if (node instanceof HTMLVideoElement) {
          addListeners(node);
        } else if (node.querySelectorAll) {
          node.querySelectorAll("video").forEach(addListeners);
        }
      });
    }
    queue.length = 0;
  };

  var observer = new MutationObserver(function (mutations) {
    if (!queue.length) {
      requestAnimationFrame(onMutation);
    }
    for (var i = 0; i < mutations.length; i++) {
      queue.push(mutations[i]);
    }
  });

  observer.observe(document, {
    childList: true,
    attributes: false,
    characterData: false,
    subtree: true,
    attributeOldValue: false,
    characterDataOldValue: false,
  });

  scanExistingVideos();
  if (document.readyState == "loading") {
    document.addEventListener("DOMContentLoaded", scanExistingVideos);
  }
})();
