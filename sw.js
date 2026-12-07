/* Minimal offline cache. Bumping CACHE busts the old files. */
const CACHE = 'sag-rpg-v0_6';
const ASSETS = [
  './', './index.html', './styles.css', './manifest.webmanifest',
  './js/main.js', './js/config.js', './js/csv.js', './js/data.js', './js/formulas.js',
  './js/validate.js', './js/creature.js', './js/battle.js', './js/battleui.js',
  './js/clock.js', './js/state.js', './js/persist.js', './js/maps.js', './js/render.js',
  './js/sprites.js', './js/input.js', './js/ui.js', './js/world.js', './js/menus.js', './js/scripts.js',
  './js/settings.js', './js/audio.js',
  './data/species.csv', './data/learnsets.csv', './data/encounters.csv', './data/trainers.csv'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()).catch(() => {}));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  // Network first, so code and CSV edits show up on a normal refresh;
  // the cache is only used when offline.
  e.respondWith(
    fetch(e.request).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {});
      return res;
    }).catch(() => caches.match(e.request))
  );
});
