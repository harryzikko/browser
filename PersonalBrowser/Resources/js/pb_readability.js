// Lightweight article extraction for the reader sheet. Runs on demand from
// native; returns { title, url, html } or null.
(function () {
  if (window.__pbReader) return;

  var SKIP = [
    "script", "style", "noscript", "template", "svg", "nav", "header", "footer",
    "aside", "form", "button", "select", "input", "textarea", "iframe", "video",
    "canvas", "object", "embed"
  ].join(",");

  function paragraphScore(el) {
    var score = 0;
    var paragraphs = el.querySelectorAll("p");
    for (var i = 0; i < paragraphs.length; i++) {
      score += Math.min(paragraphs[i].textContent.length, 500);
    }
    score += el.querySelectorAll("img").length * 25;
    score -= el.querySelectorAll("div").length * 10;
    return score;
  }

  function hydrateImages(root) {
    var images = root.querySelectorAll("img");
    for (var i = 0; i < images.length; i++) {
      var img = images[i];
      var lazy = img.getAttribute("data-src") ||
                 img.getAttribute("data-lazy-src") ||
                 img.getAttribute("data-original") ||
                 img.getAttribute("data-url");
      if (lazy && !img.getAttribute("src")) {
        img.setAttribute("src", lazy);
      }
      img.removeAttribute("loading");
      img.removeAttribute("srcset");
      img.removeAttribute("sizes");
      img.removeAttribute("width");
      img.removeAttribute("height");
    }
  }

  window.__pbReader = {
    extract: function () {
      try {
        var title = document.title || "";
        var root = document.documentElement;
        if (!root) return null;

        var clone = root.cloneNode(true);
        var skipped = clone.querySelectorAll(SKIP);
        for (var i = skipped.length - 1; i >= 0; i--) {
          skipped[i].parentNode && skipped[i].parentNode.removeChild(skipped[i]);
        }
        hydrateImages(clone);

        var best = null;
        var bestScore = 0;
        var nodes = clone.querySelectorAll("article, main, [role='main'], section, div");
        for (var j = 0; j < nodes.length; j++) {
          var el = nodes[j];
          var score = paragraphScore(el);
          var tag = el.tagName;
          if (tag === "ARTICLE" || tag === "MAIN" || el.getAttribute("role") === "main") {
            score *= 1.6;
          }
          if (el.querySelector("article") || el.querySelector("main")) {
            score *= 0.6;
          }
          if (score > bestScore) {
            bestScore = score;
            best = el;
          }
        }

        if (!best || bestScore < 120) {
          var body = clone.querySelector("body");
          var bodyText = body ? (body.textContent || "").length : 0;
          if (!body || bodyText < 300) return null;
          best = body;
        }

        var html = best.innerHTML || "";
        if (html.length < 200) return null;
        if (html.length > 2500000) html = html.slice(0, 2500000);

        return { title: title, url: location.href, html: html };
      } catch (e) {
        return null;
      }
    }
  };
})();
