/** Save/load to localStorage. One slot. */
import { SAVE_KEY } from './config.js';
import { G, pauseClock, resumeClock, reclampParty, migrateSave } from './state.js';

export function saveGame() {
  try {
    pauseClock();          // fold elapsed play time into playMs before writing
    localStorage.setItem(SAVE_KEY, JSON.stringify(G.save));
    resumeClock();         // keep the clock running after the save
    return true;
  } catch (e) {
    console.warn('Save failed', e);
    return false;
  }
}

export function hasSave() {
  return !!localStorage.getItem(SAVE_KEY);
}

export function loadGame() {
  const raw = localStorage.getItem(SAVE_KEY);
  if (!raw) return false;
  try {
    G.save = migrateSave(JSON.parse(raw));
    reclampParty();        // keep saved HP/PP valid if the CSVs changed since saving
    return true;
  } catch (e) {
    console.warn('Load failed', e);
    return false;
  }
}

export function deleteSave() { localStorage.removeItem(SAVE_KEY); }
