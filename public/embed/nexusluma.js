/*! Nexus Luma checkout & delivery embed — https://<your-site>/embed/nexusluma.js
 *
 * SALES PAGE: paste the product's Pay URL into your Buy Now button as a normal link:
 *   <a href="https://<your-site>/pay/smart-credit">Buy Now</a>
 * and load this script once per page. It keeps the affiliate click id (?nlc=…) that the /go link added —
 * across every page of the sales site — and attaches it to every link pointing to a Pay URL.
 * (data-nexusluma-buy="<slug>" on any element also works.) Checkout is created by the Nexus Luma server
 * at the product's real price; nothing on the page can change the price, commission or affiliate.
 *
 * THANK-YOU PAGE: add <div data-nexusluma-download></div>. After a verified payment the buyer arrives with
 * ?nl_access=<token>; the box shows the product name and a secure Download button.
 *
 * Load once per page:  <script src="https://<your-site>/embed/nexusluma.js" defer></script>
 */
(function () {
  'use strict';
  var script = document.currentScript;
  var BASE;
  try { BASE = new URL(script && script.src ? script.src : '').origin; } catch (e) { return; }
  var NLC_RE = /^[0-9a-fA-F-]{36}\.[A-Za-z0-9_-]{10,40}$/;
  var SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
  var KEY = 'nexusluma_nlc';
  var TTL = 30 * 864e5;

  function store(k, v) { try { localStorage.setItem(k, JSON.stringify({ v: v, t: Date.now() })); } catch (e) { /* storage blocked */ } }
  function load(k) {
    try { var o = JSON.parse(localStorage.getItem(k) || 'null'); return o && Date.now() - o.t < TTL ? o.v : null; } catch (e) { return null; }
  }
  function cookie(k, v) {
    try { document.cookie = k + '=' + encodeURIComponent(v) + '; Max-Age=' + TTL / 1000 + '; Path=/; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : ''); } catch (e) { /* ignore */ }
  }
  function readCookie(k) {
    var m = document.cookie.match(new RegExp('(?:^|; )' + k + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : null;
  }

  // ---- 1. Affiliate click id: from the URL (fresh /go click wins), else remembered on this domain.
  var params = new URLSearchParams(location.search);
  var fresh = params.get('nlc');
  var nlc = fresh && NLC_RE.test(fresh) ? fresh : null;
  if (nlc) { store(KEY, nlc); cookie(KEY, nlc); }
  else {
    var remembered = load(KEY) || readCookie(KEY);
    nlc = remembered && NLC_RE.test(remembered) ? remembered : null;
  }

  function buyUrl(slug) {
    var u = new URL('/pay/' + slug, BASE);
    if (nlc) u.searchParams.set('nlc', nlc);
    return u.toString();
  }

  // Slug from a link to this site's Pay URL (/pay/<slug>, or the /buy/<slug> alias), else null.
  function paySlug(href) {
    try {
      var u = new URL(href, location.href);
      if (u.origin !== BASE) return null;
      var m = u.pathname.match(/^\/(pay|buy)\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?$/);
      return m ? m[2] : null;
    } catch (e) { return null; }
  }

  function wireBuyButtons(root) {
    var scope = root || document;
    // 1) Plain links pasted with the Pay URL
    var links = scope.querySelectorAll('a[href]');
    for (var i = 0; i < links.length; i++) {
      var a = links[i];
      var slug = paySlug(a.getAttribute('href'));
      if (!slug) continue;
      var want = buyUrl(slug);
      if (a.href !== want) a.setAttribute('href', want);
    }
    // 2) Any element marked data-nexusluma-buy="<slug>"
    var els = scope.querySelectorAll('[data-nexusluma-buy]');
    for (var j = 0; j < els.length; j++) {
      (function (el) {
        var s = (el.getAttribute('data-nexusluma-buy') || '').trim().toLowerCase();
        if (!SLUG_RE.test(s)) return;
        var href = buyUrl(s);
        if (el.tagName === 'A') { if (el.href !== href) el.setAttribute('href', href); return; }
        if (el.__nlWired) return;
        el.__nlWired = true;
        el.addEventListener('click', function (ev) { ev.preventDefault(); location.href = buyUrl(s); });
      })(els[j]);
    }
  }

  // ---- 2. Thank-you page download box
  function el(tag, text, css) {
    var n = document.createElement(tag);
    if (text) n.textContent = text;
    if (css) n.setAttribute('style', css);
    return n;
  }
  var BTN = 'display:inline-block;padding:14px 22px;border-radius:999px;background:#2f6bff;color:#fff;font:600 16px/1.2 system-ui,sans-serif;text-decoration:none;';
  var BOX = 'font:16px/1.5 system-ui,sans-serif;padding:20px;border:1px solid rgba(127,127,127,.35);border-radius:16px;';

  function renderDownload(box) {
    if (box.__nlWired) return;
    box.__nlWired = true;
    var token = params.get('nl_access');
    if (token) {
      try { sessionStorage.setItem('nexusluma_access', token); } catch (e) { /* ignore */ }
      // Remove the token from the address bar so it is not shared or bookmarked by accident.
      try { params.delete('nl_access'); history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params : '') + location.hash); } catch (e) { /* ignore */ }
    } else {
      try { token = sessionStorage.getItem('nexusluma_access'); } catch (e) { token = null; }
    }
    box.setAttribute('style', (box.getAttribute('style') || '') + ';' + BOX);
    box.textContent = '';
    if (!token) {
      box.appendChild(el('p', 'Your download link has been emailed to you. Lost it?', 'margin:0 0 12px'));
      var rec = el('a', 'Email me my download link', BTN);
      rec.href = BASE + '/order/recover';
      box.appendChild(rec);
      return;
    }
    box.appendChild(el('p', 'Preparing your download…', 'margin:0'));
    fetch(BASE + '/api/access?t=' + encodeURIComponent(token), { credentials: 'omit' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        box.textContent = '';
        if (!d || !d.valid) {
          box.appendChild(el('p', 'This secure link has expired. Use the download link in your purchase email.', 'margin:0 0 12px'));
          var a = el('a', 'Email me a new link', BTN);
          a.href = BASE + '/order/recover';
          box.appendChild(a);
          return;
        }
        box.appendChild(el('p', 'Payment confirmed', 'margin:0;font-size:13px;letter-spacing:.08em;text-transform:uppercase;opacity:.7'));
        box.appendChild(el('h3', d.productName, 'margin:6px 0 14px;font-size:22px'));
        if (d.status === 'ready') {
          var btn = el('a', 'Download Now', BTN);
          btn.href = d.downloadUrl;
          box.appendChild(btn);
          box.appendChild(el('p', 'A copy of this link was also sent to your email.', 'margin:12px 0 0;font-size:14px;opacity:.75'));
        } else {
          box.appendChild(el('p', 'Access to this purchase is not available. Please contact support.', 'margin:0'));
        }
      })
      .catch(function () {
        box.textContent = '';
        var a = el('a', 'Open my download page', BTN);
        a.href = BASE + '/access?t=' + encodeURIComponent(token);
        box.appendChild(a);
      });
  }

  function init() {
    wireBuyButtons(document);
    var boxes = document.querySelectorAll('[data-nexusluma-download]');
    for (var i = 0; i < boxes.length; i++) renderDownload(boxes[i]);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  // Page builders sometimes insert buttons late.
  try { new MutationObserver(function () { wireBuyButtons(document); }).observe(document.documentElement, { childList: true, subtree: true }); } catch (e) { /* ignore */ }
  window.NexusLuma = { buyUrl: buyUrl, refresh: init };
})();
