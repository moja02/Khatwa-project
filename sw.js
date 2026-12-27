const CACHE_NAME = 'khatwa-shell-v1';
const FONT_CACHE_NAME = 'khatwa-fonts-v1';

const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './styles/tokens.css',
  './styles/base.css',
  './styles/components.css',
  './styles/views.css',
  './src/main.js',
  './src/config/constants.js',
  './src/utils/dateUtils.js',
  './src/i18n/index.js',
  './src/i18n/locales/ar.js',
  './src/domain/event.js',
  './src/storage/storagePort.js',
  './src/storage/indexedDbStorage.js',
  './src/storage/backupService.js',
  './src/services/syncPort.js',
  './src/services/settingsService.js',
  './src/services/eventService.js',
  './src/ui/icons.js',
  './src/ui/state.js',
  './src/ui/components/Header.js',
  './src/ui/components/SearchFilterBar.js',
  './src/ui/components/BottomNav.js',
  './src/ui/components/Toast.js',
  './src/ui/components/ConfirmDialog.js',
  './src/ui/components/EventSheet.js',
  './src/ui/views/DayView.js',
  './src/ui/views/WeekView.js',
  './src/ui/views/MonthView.js',
  './src/ui/views/SettingsView.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_NAME && k !== FONT_CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Cache-first with background refresh for Google Fonts (IBM Plex Sans Arabic)
  if (url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com') {
    event.respondWith(
      caches.open(FONT_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        const fetchPromise = fetch(request)
          .then((networkRes) => {
            if (networkRes && networkRes.ok) {
              cache.put(request, networkRes.clone());
            }
            return networkRes;
          })
          .catch(() => cached);
        return cached || fetchPromise;
      })
    );
    return;
  }

  // Same-origin app shell: cache-first, fallback to network, then index.html for navigations
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request)
          .then((networkRes) => {
            if (networkRes && networkRes.ok) {
              const copy = networkRes.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
            }
            return networkRes;
          })
          .catch(() => {
            if (request.mode === 'navigate') {
              return caches.match('./index.html');
            }
            return undefined;
          });
      })
    );
  }
});
