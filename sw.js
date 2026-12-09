/* Offline support.
   On install it caches the whole game: code, data, icons, and every creature
   image (normal and shiny) listed in data/species.csv, so the list stays in
   sync with the CSV. While online it always fetches fresh files first (so
   edits show up on a normal refresh) and falls back to the cache offline.
   Bumping CACHE replaces the old copy. */
const CACHE = 'sag-rpg-v0_13';
const CORE = [
  './', './index.html', './styles.css', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png',
  './js/main.js', './js/config.js', './js/csv.js', './js/data.js', './js/formulas.js',
  './js/validate.js', './js/creature.js', './js/battle.js', './js/battleui.js',
  './js/clock.js', './js/state.js', './js/persist.js', './js/maps.js', './js/render.js',
  './js/sprites.js', './js/input.js', './js/ui.js', './js/world.js', './js/menus.js', './js/scripts.js',
  './js/settings.js', './js/audio.js', './js/moveinfo.js',
  './data/species.csv', './data/learnsets.csv', './data/encounters.csv', './data/trainers.csv',
  './data/abilities.csv', './data/raids.csv', './data/helditems.csv',
  './assets/items/growth_crystal.png', './assets/items/miracle_coin.png', './assets/items/strength_sigil.png', './assets/items/mechanic_shield.png',
  './assets/items/wind_cog.png', './assets/items/neutral_gem.png', './assets/items/mystic_shield.png', './assets/items/celestial_gem.png'
];

/** Image filenames from the Image column of species.csv. */
async function creatureImages() {
  try {
    const text = await (await fetch('./data/species.csv', { cache: 'no-store' })).text();
    const [head, ...rows] = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
    const col = head.split(',').map(h => h.trim()).indexOf('Image');
    if (col < 0) return [];
    const files = rows.map(r => r.split(',')[col]).filter(Boolean).map(f => f.trim());
    return files.flatMap(f => [`./assets/creatures/${f}`, `./assets/shiny/${f}`]);
  } catch { return []; }
}

/** Caches each URL with a time limit and a few at a time, so one slow or stuck
    request can't hold up (and eventually fail) the whole install. */
async function cacheAll(cache, urls, limit = 6, timeoutMs = 10000) {
  const queue = [...urls];
  const worker = async () => {
    while (queue.length) {
      const u = queue.shift();
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), timeoutMs);
      try {
        const res = await fetch(new Request(u, { cache: 'reload', signal: ctl.signal }));
        if (res.ok) await cache.put(u, res);
      } catch { /* skipped; it will be cached the next time it's loaded online */ }
      clearTimeout(t);
    }
  };
  await Promise.all(Array.from({ length: limit }, worker));
}

// Install: just the code and data (small), so offline support switches on in a second or two.
self.addEventListener('install', e => {
  e.waitUntil((async () => {
    await cacheAll(await caches.open(CACHE), CORE);
    await self.skipWaiting();
  })());
});

// Activate: drop old versions and take over the page. The page then requests
// every creature image (warmOfflineCache in main.js) and the fetch handler
// below stores each one.
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

// The page can ask which creature images aren't cached yet.
self.addEventListener('message', e => {
  if (e.data !== 'missing-images') return;
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const missing = [];
    for (const u of await creatureImages()) if (!(await cache.match(u))) missing.push(u);
    e.source.postMessage({ type: 'missing-images', urls: missing });
  })());
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return;
  e.respondWith(
    fetch(e.request).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {}); }
      return res;
    }).catch(async () => (await caches.match(e.request, { ignoreSearch: true })) || caches.match('./index.html'))
  );
});
