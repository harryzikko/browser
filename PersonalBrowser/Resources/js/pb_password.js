/*
 * PersonalBrowser login-form helper (written for this project).
 *
 * Reports a detected login form to native (`{type:"login-form", host}`) so the
 * toolbar can show a key button, and offers credentials on submit
 * (`{type:"credentials", host, username, password, url}`). Saving only happens
 * after the native confirmation sheet, never automatically.
 *
 * Native calls `window.__pbPasswordFill(username, password)` to fill the
 * visible login form. Values are set through the native property setter and
 * followed by input/change events so React/Vue listeners notice.
 */
(function () {
  "use strict";

  var bridge = window.webkit &&
               window.webkit.messageHandlers &&
               window.webkit.messageHandlers.PBCredentialBridge;
  if (!bridge || window.__pbPasswordHelper) { return; }
  window.__pbPasswordHelper = true;

  var lastReportAt = 0;
  var lastHost = "";

  function post(payload) {
    try { bridge.postMessage(JSON.stringify(payload)); } catch (e) {}
  }

  function isVisible(el) {
    try {
      if (!el || el.disabled || el.readOnly) { return false; }
      var rect = el.getBoundingClientRect();
      var style = window.getComputedStyle(el);
      return rect.width > 0 && rect.height > 0 &&
             style.visibility !== "hidden" && style.display !== "none";
    } catch (e) {
      return false;
    }
  }

  function passwordFields() {
    var nodes = document.querySelectorAll('input[type="password"]');
    var result = [];
    for (var i = 0; i < nodes.length; i += 1) {
      if (isVisible(nodes[i])) { result.push(nodes[i]); }
    }
    return result;
  }

  function usernameField(form) {
    var scope = form || document;
    var selector = [
      'input[autocomplete="username"]',
      'input[autocomplete="email"]',
      'input[type="email"]',
      'input[name*="user" i]',
      'input[name*="email" i]',
      'input[id*="user" i]',
      'input[id*="email" i]',
      'input[type="text"]'
    ].join(",");
    var nodes = scope.querySelectorAll(selector);
    for (var i = 0; i < nodes.length; i += 1) {
      if (isVisible(nodes[i])) { return nodes[i]; }
    }
    return null;
  }

  function reportForm() {
    if (!passwordFields().length) { return; }
    var now = Date.now();
    var host = location.hostname || "";
    if (now - lastReportAt < 3000 && host === lastHost) { return; }
    lastReportAt = now;
    lastHost = host;
    post({ type: "login-form", host: host });
  }

  function setValue(el, value) {
    if (!el) { return; }
    try {
      var prototype = Object.getPrototypeOf(el);
      var descriptor = Object.getOwnPropertyDescriptor(prototype, "value") ||
                       Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
      if (descriptor && descriptor.set) {
        descriptor.set.call(el, value);
      } else {
        el.value = value;
      }
    } catch (e) {
      try { el.value = value; } catch (err) {}
    }
    try {
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    } catch (e) {}
  }

  window.__pbPasswordFill = function (username, password) {
    var fields = passwordFields();
    if (!fields.length) { return false; }
    var passwordField = fields[0];
    var form = null;
    try { form = passwordField.closest("form"); } catch (e) {}
    var user = usernameField(form);
    if (username && user) { setValue(user, username); }
    setValue(passwordField, password);
    try { passwordField.focus(); } catch (e) {}
    return true;
  };

  function capture(form, passwordField) {
    try {
      if (!passwordField || !passwordField.value) { return; }
      var user = usernameField(form);
      post({
        type: "credentials",
        host: location.hostname || "",
        username: user ? user.value || "" : "",
        password: passwordField.value,
        url: location.href
      });
    } catch (e) {}
  }

  document.addEventListener("submit", function (event) {
    try {
      var form = event.target;
      var field = form && form.querySelector
        ? form.querySelector('input[type="password"]')
        : passwordFields()[0];
      capture(form, field);
    } catch (e) {}
  }, true);

  document.addEventListener("click", function (event) {
    try {
      var target = event.target;
      if (!target || !target.closest) { return; }
      var button = target.closest('button[type="submit"], input[type="submit"], [role="button"]');
      if (!button) { return; }
      // Only treat clicks inside a real <form> as a submit. A generic
      // role=button elsewhere on the page (show-password, CTA) must not
      // offer to save a half-typed credential.
      var form = button.closest("form");
      if (!form) { return; }
      var field = form.querySelector('input[type="password"]');
      if (field) { capture(form, field); }
    } catch (e) {}
  }, true);

  document.addEventListener("keydown", function (event) {
    if (event.key !== "Enter") { return; }
    var fields = passwordFields();
    if (!fields.length) { return; }
    var form = null;
    try { form = fields[0].closest("form"); } catch (e) {}
    capture(form, fields[0]);
  }, true);

  var observer = null;
  try {
    observer = new MutationObserver(function () { reportForm(); });
    if (document.documentElement) {
      observer.observe(document.documentElement, { childList: true, subtree: true });
    }
  } catch (e) {}

  setInterval(reportForm, 4000);
  reportForm();
})();
