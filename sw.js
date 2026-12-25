/* Ma Recette — service worker pour le fonctionnement hors ligne.
   Incrémenter CACHE_VERSION à chaque mise à jour de l'application :
   les anciens caches seront supprimés à l'activation du nouveau service worker.
   Les données de l'utilisateur restent dans localStorage et ne sont jamais touchées ici. */

const CACHE_VERSION = 'v2';
const CACHE_PREFIX = 'ma-recette-';
const CACHE_NAME = `${CACHE_PREFIX}static-${CACHE_VERSION}`;

// Chemins relatifs pour fonctionner aussi sous un sous-dossier GitHub Pages.
const APP_SHELL = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-192.png',
  './icons/icon-maskable-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      // « reload » force la récupération des fichiers frais auprès du serveur.
      const requests = APP_SHELL.map(
        (asset) => new Request(asset, { cache: 'reload' })
      );
      await cache.addAll(requests);
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Seuls les caches de l'application sont nettoyés : localStorage reste intact.
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  if (request.method !== 'GET') {
    return;
  }

  const url = new URL(request.url);

  if (url.origin !== self.location.origin) {
    return;
  }

  event.respondWith(
    (async () => {
      try {
        // Réseau d'abord : les mises à jour arrivent dès qu'un fichier change en ligne.
        const response = await fetch(request);

        if (response && response.ok && response.type === 'basic') {
          const cache = await caches.open(CACHE_NAME);

          try {
            await cache.put(request, response.clone());
          } catch {
            // Si la mise en cache échoue, la réponse réseau reste utilisable.
          }
        }

        return response;
      } catch (error) {
        // Hors ligne : on sert la version mise en cache.
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(request, {
          ignoreSearch: request.mode === 'navigate',
        });

        if (cached) {
          return cached;
        }

        if (request.mode === 'navigate') {
          const fallback =
            (await cache.match('./index.html')) || (await cache.match('./'));

          if (fallback) {
            return fallback;
          }
        }

        throw error;
      }
    })()
  );
});
