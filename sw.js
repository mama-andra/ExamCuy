var CACHE_NAME = 'examcuy-pwa-v1';
var SHELL_ASSETS = [
  '/manifest.json',
  '/style.css',
  '/icon-192.png',
  '/icon-512.png'
];

self.addEventListener('install', function(event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function(cache) {
      return cache.addAll(SHELL_ASSETS);
    }).then(function() {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function(event) {
  event.waitUntil(
    caches.keys().then(function(keys) {
      return Promise.all(
        keys.filter(function(k) { return k !== CACHE_NAME; })
          .map(function(k) { return caches['delete'](k); })
      );
    }).then(function() {
      return self.clients.claim();
    })
  );
});

// Network-first agar pembaruan di Vercel selalu langsung diterima siswa
self.addEventListener('fetch', function(event) {
  if (event.request.method !== 'GET') return;
  var url = event.request.url || '';
  if (url.indexOf('script.google.com') >= 0 || url.indexOf('script.googleusercontent.com') >= 0) {
    return;
  }

  event.respondWith(
    fetch(event.request).then(function(res) {
      if (res && res.status === 200 && url.indexOf(self.location.origin) === 0) {
        var copy = res.clone();
        caches.open(CACHE_NAME).then(function(cache) {
          cache.put(event.request, copy);
        });
      }
      return res;
    })['catch'](function() {
      return caches.match(event.request);
    })
  );
});
