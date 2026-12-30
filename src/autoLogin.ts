import type { CredentialSnapshot } from './credentials';
import { isPcareUrl } from './engine';

export function isPcareLoginUrl(url: string): boolean {
  if (!isPcareUrl(url)) return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname.toLowerCase() === 'pcarejkn.bpjs-kesehatan.go.id' &&
      /(?:^|\/)login(?:\/|$)/i.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

/** True on authenticated PCARE app pages (excludes login and SSO subdomains). */
export function isPcareAppUrl(url: string): boolean {
  if (!isPcareUrl(url) || isPcareLoginUrl(url)) return false;
  try {
    const parsed = new URL(url);
    return parsed.hostname.toLowerCase() === 'pcarejkn.bpjs-kesehatan.go.id';
  } catch {
    return false;
  }
}

const LOGIN_DIAG_SNIPPET = `
  function installLoginDiag() {
    try {
      var jq = window.jQuery || window.$;
      if (!jq || typeof jq !== 'function' || window.__pcareLoginDiag) return;
      window.__pcareLoginDiag = true;
      function reportLoginXhr(xhr, settings) {
        try {
          if (!xhr || xhr.__pcareLoginDiagDone) return;
          var url = String((settings && settings.url) || '');
          if (!/\\/Login\\/login(?:\\?|$)/i.test(url)) return;
          if (xhr.readyState !== 4) return;
          xhr.__pcareLoginDiagDone = true;
          var json = xhr.responseJSON;
          var code = json && json.metaData ? json.metaData.code : null;
          var httpStatus = xhr.status || 0;
          if (httpStatus >= 400 || (code !== null && String(code) !== '200')) {
            var mixed = settings && settings.data
              ? (typeof settings.data === 'string' ? settings.data : JSON.stringify(settings.data))
              : '';
            var ver = /v3(?:%3A|:)/i.test(mixed) ? 'v3' : /v2(?:%3A|:)/i.test(mixed) ? 'v2' : 'v1';
            var hasHp = !!(settings && settings.headers && settings.headers['x-headerplus']);
            var tag = String(code || httpStatus || 'err') + ' ' + ver + (hasHp ? '' : ' !hp');
            var csrfEl = document.querySelector('input[name="__RequestVerificationToken"]');
            var csrfLen = csrfEl ? String(csrfEl.value || '').length : 0;
            var tsLen = 0;
            try {
              var tsVal = window.turnstile && typeof window.turnstile.getResponse === 'function'
                ? window.turnstile.getResponse() : '';
              tsLen = String(tsVal || '').length;
            } catch (e) {}
            var ckNames = String(document.cookie || '')
              .split(';')
              .map(function (p) { return p.split('=')[0].trim(); })
              .filter(Boolean)
              .join(',');
            var pem = String(window.HYBRID_SERVER_PUBKEY_PEM || '').replace(/-----[^-]+-----/g, '').replace(/\\s+/g, '');
            var respText = String(xhr.responseText || '').replace(/\\s+/g, ' ').slice(0, 220);
            var detail =
              'HTTP ' + httpStatus + ' | ' + ver + ' len=' + mixed.length +
              ' | hp=' + (hasHp ? 1 : 0) + ' csrf=' + csrfLen + ' ts=' + tsLen +
              ' | pub=' + pem.slice(0, 12) +
              '\\nck: ' + (ckNames || '(none)') +
              '\\nua: ' + String(navigator.userAgent || '') +
              '\\nresp: ' + (respText || '(empty)');
            if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === 'function') {
              window.ReactNativeWebView.postMessage(JSON.stringify({
                type: 'loginStatus',
                text: 'Login error (' + tag + ')'
              }));
              window.ReactNativeWebView.postMessage(JSON.stringify({
                type: 'loginErrorDetail',
                detail: detail
              }));
            }
          }
        } catch (err) {}
      }
      // Also inspect the XHR directly after ajaxSend because PCARE's SharedJS
      // errorHandler throws on plain-text 403/500/502, skipping ajaxComplete.
      jq(document).on('ajaxSend.pcareLoginDiag', function (_e, xhr, settings) {
        try {
          var url = String((settings && settings.url) || '');
          if (!xhr || !/\\/Login\\/login(?:\\?|$)/i.test(url)) return;
          var ticks = 0;
          var poll = window.setInterval(function () {
            ticks += 1;
            if (xhr.readyState === 4 || xhr.__pcareLoginDiagDone || ticks >= 70) {
              window.clearInterval(poll);
              if (xhr.readyState === 4) reportLoginXhr(xhr, settings);
            }
          }, 300);
        } catch (err) {}
      });
      jq(document).on('ajaxComplete.pcareLoginDiag', function (_e, xhr, settings) {
        reportLoginXhr(xhr, settings);
      });
    } catch (err) {}
  }
`;

export const STOP_AUTO_LOGIN_INJECTION = `
(function () {
  var state = window.__pcareAutoLogin;
  if (state && typeof state.stop === 'function') state.stop();
  window.__pcareAutoLogin = null;
  ${LOGIN_DIAG_SNIPPET}
  installLoginDiag();
})();
true;
`;

/**
 * Produces an ES5-compatible script for older Android WebViews. The script is
 * injected only on the PCARE login page, fills the site's randomized input
 * IDs, waits for its own login handler and human-check token, then submits a
 * single time. A failed login is never retried in a loop, which avoids account
 * lockouts when saved credentials are stale.
 */
export function createAutoLoginInjection(
  credentials: Pick<CredentialSnapshot, 'username' | 'password' | 'revision'>,
): string {
  const payload = JSON.stringify({
    username: credentials.username,
    password: credentials.password,
    revision: credentials.revision,
  })
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

  return `
(function () {
  var config = ${payload};
  var host = String(window.location.hostname || '');
  var path = String(window.location.pathname || '');
  if (host.toLowerCase() !== 'pcarejkn.bpjs-kesehatan.go.id') return;
  if (!/(^|\\/)login(\\/|$)/i.test(path)) return;

  var previous = window.__pcareAutoLogin;
  if (previous && previous.revision === config.revision) {
    if (typeof previous.kick === 'function') previous.kick();
    return;
  }
  if (previous && typeof previous.stop === 'function') previous.stop();

  var state = {
    revision: config.revision,
    stopped: false,
    submitted: false,
    timer: null,
    lastStatus: '',
    usernameInput: null,
    passwordInput: null,
    kick: null,
    stop: null
  };

  function stop() {
    state.stopped = true;
    if (state.timer) window.clearInterval(state.timer);
    state.timer = null;
  }

  function report(text) {
    if (state.lastStatus === text) return;
    state.lastStatus = text;
    try {
      if (window.ReactNativeWebView &&
          typeof window.ReactNativeWebView.postMessage === 'function') {
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'loginStatus',
          text: text
        }));
      }
    } catch (error) {
      // Status reporting is helpful but must never block login.
    }
  }

  function dispatch(element, name) {
    var event = document.createEvent('Event');
    event.initEvent(name, true, true);
    element.dispatchEvent(event);
  }

  function fill(element, value) {
    element.removeAttribute('readonly');
    var descriptor = window.HTMLInputElement &&
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
    if (descriptor && descriptor.set) descriptor.set.call(element, value);
    else element.value = value;
    dispatch(element, 'input');
    dispatch(element, 'change');
    dispatch(element, 'keyup');
  }

  function turnstileToken() {
    // Match PCARE Login.js, which reads window.turnstile.getResponse() directly.
    try {
      if (window.turnstile && typeof window.turnstile.getResponse === 'function') {
        var response = window.turnstile.getResponse();
        if (response) return String(response).trim();
      }
    } catch (error) {
      // Ignore while Turnstile widget is still initializing.
    }
    var field = document.querySelector('input[name="cf-turnstile-response"]');
    var value = field ? String(field.value || '').trim() : '';
    return value;
  }

  ${LOGIN_DIAG_SNIPPET}

  function tick() {
    if (state.stopped || state.submitted) return;
    if (!/(^|\\/)login(\\/|$)/i.test(String(window.location.pathname || ''))) {
      stop();
      return;
    }

    var username = document.querySelector(
      'input[id^="username_"], input[name^="username_"], input[placeholder="Username"]'
    );
    var password = document.querySelector(
      'input[id^="password_"], input[name^="password_"], input.real-input[placeholder="Password"]'
    );
    var button = document.getElementById('btnLogin');

    // PCARE randomizes these IDs inside its jQuery-ready callback. Seeing the
    // randomized IDs confirms that its click handler is ready too.
    var usernameReady =
      username &&
      (/^username_/.test(username.id || '') || /^username_/.test(username.name || ''));
    var passwordReady =
      password &&
      (/^password_/.test(password.id || '') || /^password_/.test(password.name || ''));
    if (!usernameReady || !passwordReady || !button) {
      report('Preparing secure sign in…');
      return;
    }

    var captchaMode = document.getElementById('CaptchaMode');
    var captchaProvider = document.getElementById('CaptchaProvider');
    if (!captchaMode || !captchaProvider) {
      report('Preparing secure sign in…');
      return;
    }

    var modeRaw = 'value' in captchaMode && captchaMode.value ? captchaMode.value : captchaMode.textContent;
    var providerRaw = 'value' in captchaProvider && captchaProvider.value ? captchaProvider.value : captchaProvider.textContent;
    var captchaRequired = String(modeRaw || '').trim() === '1';
    var provider = String(providerRaw || '').trim().toLowerCase();
    if (captchaRequired && provider === 'turnstile' && !turnstileToken()) {
      // Leave inputs untouched while Turnstile is verifying so synthetic form
      // events don't interfere with the challenge.
      report('Solve the human check to sign in…');
      return;
    }

    if (state.usernameInput !== username || state.passwordInput !== password) {
      fill(username, config.username);
      fill(password, config.password);
      state.usernameInput = username;
      state.passwordInput = password;
    }

    if (captchaRequired && provider === 'botdetect') {
      // Typed text captcha: never auto-submit while the user is typing characters.
      report('Solve the human check, then tap Login');
      stop();
      return;
    }

    state.submitted = true;
    installLoginDiag();
    report('Signing in…');
    stop();
    button.click();
  }

  installLoginDiag();
  state.kick = tick;
  state.stop = stop;
  window.__pcareAutoLogin = state;
  state.timer = window.setInterval(tick, 800);
  tick();
})();
true;
`;
}
