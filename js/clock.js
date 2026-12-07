/**
 * Play-time clock (plan section 9). Time only advances while the game is
 * running and not paused, so day/night and weather are driven by how long the
 * player has actually played, not the device clock.
 *
 * `playMs` is stored on the save; everything here is derived from it, which
 * keeps the two in sync across a reload.
 */
import { DAY_NIGHT_MS, WEATHER_MS, WEATHER_WEIGHTS } from './config.js';
import { mulberry32 } from './formulas.js';

export function isNight(playMs) {
  return Math.floor(playMs / DAY_NIGHT_MS) % 2 === 1;
}

export function timeOfDay(playMs) {
  return isNight(playMs) ? 'Night' : 'Day';
}

export function msUntilToggle(playMs) {
  return DAY_NIGHT_MS - (playMs % DAY_NIGHT_MS);
}

/** Each 20-minute window re-rolls the weather from a seed, so it's stable within a window and across reloads. */
export function weatherAt(playMs, seed = 0) {
  const window = Math.floor(playMs / WEATHER_MS);
  const rng = mulberry32((seed ^ 0x9e3779b9) + window * 2654435761);
  const entries = Object.entries(WEATHER_WEIGHTS);
  const total = entries.reduce((s, [, w]) => s + w, 0);
  let r = rng() * total;
  for (const [name, w] of entries) { r -= w; if (r < 0) return name; }
  return entries[0][0];
}

export function msUntilWeather(playMs) {
  return WEATHER_MS - (playMs % WEATHER_MS);
}

/** What the player sees: Sunny is shown as "Clear" at night. */
export function displayWeather(playMs, seed = 0) {
  const w = weatherAt(playMs, seed);
  return isNight(playMs) && w === 'Sunny' ? 'Clear' : w;
}

export function fmtDuration(ms) {
  const totalSec = Math.ceil(ms / 1000);
  const m = Math.floor(totalSec / 60), s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function fmtPlayTime(ms) {
  const totalMin = Math.floor(ms / 60000);
  const h = Math.floor(totalMin / 60), m = totalMin % 60;
  return `${h}:${String(m).padStart(2, '0')}`;
}
