'use strict';

// watchapp専用キャッシュ名。
// GitHub Pagesではcheckappと同一オリジンのため、他アプリのキャッシュを消さないよう
// shot-record-shell-* とは別の名前空間を使う。
const CACHE_PREFIX = 'watchapp-shell-';
const CACHE_NAME = CACHE_PREFIX + 'v2';
const SCOPE_URL = self.registration.scope;
const INDEX_URL = new URL('index.html', SCOPE_URL).href;
const MANIFEST_URL = new URL('manifest.webmanifest', SCOPE_URL).href;
const ICON_URLS = ['apple-touch-icon.png', 'icon-192.png', 'icon-512.png']
  .map(name => new URL(name, SCOPE_URL).href);

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);

    // アプリ本体は必須。取得に失敗した場合はinstall自体を失敗させ、
    // 不完全な状態でオフライン準備完了にしない。
    const response = await fetch(INDEX_URL, { cache: 'reload' });
    if (!response.ok) throw new Error('アプリ本体を取得できません: ' + response.status);
    await cache.put(INDEX_URL, response.clone());
    await cache.put(SCOPE_URL, response.clone());

    // manifest/iconは補助資産。取得失敗だけでアプリ本体の導入を妨げない。
    for (const url of [MANIFEST_URL, ...ICON_URLS]) {
      try {
        const asset = await fetch(url, { cache: 'reload' });
        if (asset.ok) await cache.put(url, asset);
      } catch (_) {}
    }

    // 新しい版を有効化。アプリ本体は単一HTMLで、画面コードを途中で分割しない。
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    // watchapp-shell-* だけを整理。他アプリ（checkapp等）のキャッシュには触れない。
    await Promise.all(keys
      .filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !url.href.startsWith(SCOPE_URL)) return;

  if (request.mode === 'navigate') {
    // アプリ本体のURLだけを制御する。browser.html等の補助ページは
    // キャッシュにも応答にも使わず、通常のネットワーク処理に任せる。
    const scopePath = new URL(SCOPE_URL).pathname;
    const indexPath = new URL(INDEX_URL).pathname;
    if (url.pathname !== scopePath && url.pathname !== indexPath) return;

    // 起動URLはwatchapp専用キャッシュを最優先する。
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      return (await cache.match(INDEX_URL)) ||
        (await cache.match(SCOPE_URL)) ||
        fetch(request);
    })());

    // アプリ本体のURLだけを次回起動用に更新する。
    event.waitUntil((async () => {
      try {
        const response = await fetch(request);
        if (response && response.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(INDEX_URL, response.clone());
          await cache.put(SCOPE_URL, response.clone());
        }
      } catch (_) {}
    })());
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    if (cached) return cached;
    try {
      const response = await fetch(request);
      if (response && response.ok) await cache.put(request, response.clone());
      return response;
    } catch (_) {
      return new Response('', { status: 503, statusText: 'Offline' });
    }
  })());
});
