/* Basic consent: no Google script or request before an explicit opt-in. */
(() => {
  'use strict';
  const ownScript = document.querySelector('script[data-ga-measurement-id]');
  const id = ownScript ? ownScript.dataset.gaMeasurementId : '';
  const origin = 'https://shikaku-dojo.pages.dev';
  const key = 'shikaku-dojo.analytics-consent.v1';
  const lifetime = 180 * 24 * 60 * 60 * 1000;
  const panel = document.querySelector('#analytics-consent');
  const status = document.querySelector('#analytics-status');
  const settings = document.querySelector('#analytics-settings');
  if (!panel || !status || !settings) return;
  let canonical = null;
  try {
    const link = document.querySelector('link[rel="canonical"]');
    if (link) canonical = new URL(link.href);
  } catch (_) {}
  const enabled = /^G-[A-Z0-9]+$/.test(id) && location.origin === origin && canonical &&
    canonical.origin === origin && !canonical.search && !canonical.hash && canonical.pathname !== '/404/';
  const disableKey = 'ga-disable-' + id;
  window[disableKey] = true;
  let loaded = false;
  let choice = null;
  let returnFocus = false;
  const read = () => {
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      return saved && ['granted', 'denied'].includes(saved.value) && Number.isFinite(saved.at) &&
        saved.at <= Date.now() && Date.now() - saved.at < lifetime ? saved.value : null;
    } catch (_) { return null; }
  };
  const clearCookies = () => {
    document.cookie.split(';').forEach(part => {
      const name = part.split('=')[0].trim();
      if (name !== '_ga' && !name.startsWith('_ga_')) return;
      ['', '; domain=' + location.hostname, '; domain=.' + location.hostname].forEach(domain => {
        document.cookie = name + '=; Max-Age=0; path=/' + domain + '; SameSite=Lax; Secure';
      });
    });
  };
  const start = () => {
    if (!enabled || loaded || choice !== 'granted') return;
    loaded = true;
    window.dataLayer = window.dataLayer || [];
    const gtag = function () { window.dataLayer.push(arguments); };
    gtag('consent', 'default', {analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied'});
    gtag('consent', 'update', {analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied'});
    let referrer = '';
    try {
      const ref = new URL(document.referrer);
      if (['http:', 'https:'].includes(ref.protocol) && ref.origin !== origin) referrer = ref.origin + '/';
    } catch (_) {}
    const safe = {page_location: canonical.href, page_referrer: referrer, page_title: document.title,
      allow_google_signals: false, allow_ad_personalization_signals: false,
      campaign_id: '', campaign_source: '', campaign_medium: '', campaign_name: '', campaign_term: '', campaign_content: '',
      cookie_domain: 'none', cookie_flags: 'SameSite=Lax;Secure', cookie_expires: 15552000, cookie_update: false};
    gtag('set', safe);
    gtag('js', new Date());
    window[disableKey] = false;
    gtag('config', id, {...safe, send_page_view: false});
    gtag('event', 'page_view', {send_to: id, ...safe});
    const script = document.createElement('script');
    script.async = true;
    script.referrerPolicy = 'no-referrer';
    script.src = 'https://www.googletagmanager.com/gtag/js?id=' + id;
    document.head.appendChild(script);
  };
  const apply = value => {
    choice = value;
    if (value === 'granted') {
      // Re-enabling a previously loaded tag requires a fresh page to avoid stale queues.
      if (loaded && window[disableKey]) { location.reload(); return; }
      start();
    } else {
      window[disableKey] = true;
      clearCookies();
    }
  };
  const close = () => { panel.hidden = true; if (returnFocus) settings.focus(); returnFocus = false; };
  const save = value => {
    let persisted = true;
    try { localStorage.setItem(key, JSON.stringify({value, at: Date.now()})); } catch (_) { persisted = false; }
    apply(value);
    status.textContent = (value === 'granted' ? 'アクセス解析を許可しました。' : 'アクセス解析を拒否しました。') +
      (persisted ? '設定はいつでも変更できます。' : 'このブラウザには設定を保存できないため、次のページで再確認します。');
    close();
  };
  document.querySelector('#analytics-accept').addEventListener('click', () => save('granted'));
  document.querySelector('#analytics-reject').addEventListener('click', () => save('denied'));
  document.querySelector('#analytics-close').addEventListener('click', close);
  settings.addEventListener('click', () => {
    returnFocus = true;
    panel.hidden = false;
    document.querySelector('#analytics-consent-title').focus();
  });
  window.addEventListener('storage', event => {
    if (event.key !== key && event.key !== null) return;
    apply(read());
    panel.hidden = choice !== null || !enabled;
    status.textContent = 'アクセス解析の設定を別のページで変更しました。';
  });
  apply(read());
  panel.hidden = !enabled || choice !== null;
  if (!enabled) {
    document.querySelector('#analytics-accept').disabled = true;
    status.textContent = 'このページではアクセス解析は動作していません。';
  }
})();
