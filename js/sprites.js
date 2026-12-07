/** Loads creature images (normal and shiny) and the overworld character palettes. */
import { species } from './data.js';

const cache = new Map();

/** Shiny art lives in assets/shiny with the same filename as the normal art. */
export function creatureImage(speciesName, shiny = false) {
  const key = (shiny ? 'S:' : 'N:') + speciesName;
  if (cache.has(key)) return cache.get(key);
  const sp = species(speciesName);
  const file = sp ? sp.image : speciesName + '.png';
  const img = new Image();
  img.src = `assets/${shiny ? 'shiny' : 'creatures'}/${file}`;
  cache.set(key, img);
  return img;
}

export function preloadCreatures(names) {
  const imgs = names.flatMap(n => [creatureImage(n, false), creatureImage(n, true)]);
  return Promise.all(imgs.map(img => new Promise(res => {
    if (img.complete) return res();
    img.onload = () => res();
    img.onerror = () => res();
  })));
}

/** Palette for the little overworld people, keyed by the npc "sprite" name. */
export const CHAR_COLORS = {
  player: ['#e24b4b', '#2b2b2b', '#f1c6a0'],
  mum: ['#c75fae', '#5a3b52', '#f1c6a0'],
  prof: ['#dfe3e6', '#8a8f94', '#f1c6a0'],
  boy: ['#4b78e2', '#2b2b2b', '#f1c6a0'],
  girl: ['#e2a14b', '#7a4b2b', '#f1c6a0'],
  oldman: ['#9aa0a6', '#5a5f63', '#e8c9a8'],
  nurse: ['#f06b8e', '#d84f72', '#f1c6a0'],
  clerk: ['#4bb0a0', '#2b6b61', '#f1c6a0'],
  leader: ['#8a5de2', '#3a2b5a', '#f1c6a0']
};
