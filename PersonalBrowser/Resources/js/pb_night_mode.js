// Night mode: inverts the page and re-inverts media so photos keep their colors.
// Toggled from native through window.__pbNight.set(bool).
(function () {
  if (window.__pbNight) return;

  var state = {
    on: false,
    style: null,
    set: function (enabled) {
      state.on = !!enabled;
      var root = document.documentElement;
      if (!root) return;

      if (state.on) {
        if (!state.style) {
          state.style = document.createElement("style");
          state.style.id = "__pb_night_style";
          root.appendChild(state.style);
        }
        state.style.textContent = [
          "html{filter:invert(1) hue-rotate(180deg) !important;background:#f2f2f2 !important;}",
          "img,video,picture,canvas,svg,iframe,[style*='background-image']{filter:invert(1) hue-rotate(180deg) !important;}",
          "a:link,a:visited{color:#1a4fa0 !important;}",
          "::selection{background:#f3c14b !important;color:#111 !important;}"
        ].join("\n");
        root.setAttribute("data-pb-night", "1");
      } else {
        if (state.style) state.style.textContent = "";
        root.removeAttribute("data-pb-night");
      }
    }
  };

  window.__pbNight = state;

  if (window.__pbNightDefault === true) {
    if (document.documentElement) {
      state.set(true);
    } else {
      document.addEventListener("DOMContentLoaded", function () { state.set(true); });
    }
  }
})();
