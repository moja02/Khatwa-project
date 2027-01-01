const CACHE_NAME = 'khatwa-shell-v20';
const FONT_CACHE_NAME = 'khatwa-fonts-v1';
const SDK_CACHE_NAME = 'khatwa-sdk-v1';

const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.webmanifest?v=2',
  './icons/logo.svg?v=2',
  './icons/icon.svg?v=2',
  './icons/favicon-32.png?v=2',
  './icons/icon-192.png?v=2',
  './icons/icon-512.png?v=2',
  './icons/icon-maskable-512.png?v=2',
  './icons/apple-touch-icon.png?v=2',
  './styles/tokens.css',
  './styles/base.css',
  './styles/components.css',
  './styles/views.css',
  './src/main.js',
  './src/config/constants.js',
  './src/config/supabaseConfig.js',
  './src/utils/dateUtils.js',
  './src/utils/imageCompressor.js',
  './src/utils/savePhotoToDevice.js',
  './src/utils/zip.js',
  './src/i18n/index.js',
  './src/i18n/locales/ar.js',
  './src/domain/event.js',
  './src/domain/monthlyRecap.js',
  './src/domain/pushSchedule.js',
  './src/storage/storagePort.js',
  './src/storage/indexedDbStorage.js',
  './src/storage/backupService.js',
  './src/services/syncPort.js',
  './src/services/settingsService.js',
  './src/services/eventService.js',
  './src/services/pushService.js',
  './src/services/supabaseClient.js',
  './src/services/supabaseSyncService.js',
  './src/ui/icons.js',
  './src/ui/state.js',
  './src/ui/utils/photoUrls.js',
  './src/ui/components/AuthModal.js',
  './src/ui/components/CameraCaptureModal.js',
  './src/ui/components/Header.js',
  './src/ui/components/MonthlyRecapModal.js',
  './src/ui/components/NamePromptModal.js',
  './src/ui/components/PhotoLightbox.js',
  './src/ui/components/SearchFilterBar.js',
  './src/ui/components/SpotlightTour.js',
  './src/ui/components/BottomNav.js',
  './src/ui/components/Toast.js',
  './src/ui/components/ConfirmDialog.js',
  './src/ui/components/EventSheet.js',
  './src/ui/views/DayView.js',
  './src/ui/views/WeekView.js',
  './src/ui/views/MonthView.js',
  './src/ui/views/SettingsView.js',
];

const KEEP_CACHES = new Set([CACHE_NAME, FONT_CACHE_NAME, SDK_CACHE_NAME]);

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
        Promise.all(keys.filter((k) => !KEEP_CACHES.has(k)).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never intercept Supabase API / Auth endpoints
  if (url.hostname.endsWith('.supabase.co')) {
    return;
  }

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

  // Cache pinned Supabase JS CDN modules for offline availability
  if (url.origin === 'https://cdn.jsdelivr.net') {
    event.respondWith(
      caches.open(SDK_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const networkRes = await fetch(request);
        if (networkRes && networkRes.ok) {
          cache.put(request, networkRes.clone());
        }
        return networkRes;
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

function readActivePushUserIdFromIdb() {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open('khatwa_db', 2);
      req.onerror = () => resolve(null);
      req.onupgradeneeded = () => {
        // Do not alter schema from SW; close cleanly if uninitialized
        resolve(null);
      };
      req.onsuccess = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains('settings')) {
            db.close();
            resolve(null);
            return;
          }
          const tx = db.transaction('settings', 'readonly');
          const store = tx.objectStore('settings');
          const getReq = store.get('khatwa_active_push_user_id');
          getReq.onsuccess = () => {
            const val = getReq.result ? getReq.result.value : null;
            db.close();
            resolve(val || null);
          };
          getReq.onerror = () => {
            db.close();
            resolve(null);
          };
        } catch {
          resolve(null);
        }
      };
    } catch {
      resolve(null);
    }
  });
}

self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      let data = {};
      try {
        data = event.data ? event.data.json() : {};
      } catch {
        data = { body: event.data ? event.data.text() : '' };
      }

      // Enforce device ownership isolation even if user signed out while offline
      if (data.targetUserId) {
        const activeUserId = await readActivePushUserIdFromIdb();
        if (!activeUserId || activeUserId !== data.targetUserId) {
          return;
        }
      }

      const title = data.title || 'خطوة';
      const options = {
        body: data.body || '',
        icon: './icons/icon-192.png?v=2',
        badge: './icons/favicon-32.png?v=2',
        dir: 'rtl',
        lang: 'ar',
        tag: data.tag || 'khatwa-reminder',
        renotify: Boolean(data.type === 'test'),
        data: {
          action: data.action || 'open_add',
          type: data.type || 'daily',
          monthKey: data.monthKey || null,
        },
      };

      await self.registration.showNotification(title, options);
    })()
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const payload = event.notification.data || {};
  const action = payload.action || 'open_add';
  const monthKey = payload.monthKey || null;

  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      const appBaseUrl = new URL('./index.html', self.location.href).href;
      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin)) {
          await client.focus();
          client.postMessage({
            type: 'khatwa-push-action',
            action,
            monthKey,
          });
          return;
        }
      }

      const params = new URLSearchParams();
      params.set('push_action', action);
      if (monthKey) params.set('month', monthKey);
      await self.clients.openWindow(`${appBaseUrl}?${params.toString()}`);
    })()
  );
});
