/**
 * Player settings (pace and sound). Stored separately from the save so they
 * apply on the title screen and survive starting a new game.
 */
const KEY = 'sag-rpg-settings';

export const SETTINGS = { pace: 'normal', sound: true };

/**
 * walk:   seconds per tile when walking
 * text:   characters per second for typewriter text
 * battle: multiplier on battle animation timings (bigger = slower)
 */
export const PACES = {
  slow:   { label: 'Slow',   walk: 0.32, text: 22, battle: 1.5 },
  normal: { label: 'Normal', walk: 0.25, text: 40, battle: 1.0 },
  fast:   { label: 'Fast',   walk: 0.16, text: 90, battle: 0.55 }
};
export const PACE_ORDER = ['slow', 'normal', 'fast'];

export const pace = () => PACES[SETTINGS.pace] || PACES.normal;

export function loadSettings() {
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(KEY);
    if (raw) Object.assign(SETTINGS, JSON.parse(raw));
    if (!PACES[SETTINGS.pace]) SETTINGS.pace = 'normal';
  } catch { /* keep defaults */ }
}

export function saveSettings() {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify(SETTINGS)); } catch { /* ignore */ }
}

export function cyclePace() {
  const i = PACE_ORDER.indexOf(SETTINGS.pace);
  SETTINGS.pace = PACE_ORDER[(i + 1) % PACE_ORDER.length];
  saveSettings();
}

export function toggleSound() { SETTINGS.sound = !SETTINGS.sound; saveSettings(); }

loadSettings();
