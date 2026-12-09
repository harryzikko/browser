// Records a recent user gesture so the native popup policy can tell a real
// tap-driven window.open from a scripted popunder.
(function () {
  if (window.__pbGesture) return;
  window.__pbGesture = true;

  var last = 0;
  function send() {
    var now = Date.now();
    if (now - last < 400) return;
    last = now;
    try {
      window.webkit.messageHandlers.CCBRPopupGesture.postMessage(now);
    } catch (e) {}
  }

  ["touchstart", "touchend", "mousedown", "click", "keydown"].forEach(function (type) {
    window.addEventListener(type, send, true);
  });
})();
