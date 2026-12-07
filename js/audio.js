/**
 * Chiptune-style sound effects synthesised with Web Audio, so there are no
 * audio files to ship. Browsers only allow audio after a key press or tap,
 * so main.js calls unlockAudio() on the first input.
 */
import { SETTINGS } from './settings.js';

let ac = null;

function audio() {
  if (typeof window === 'undefined') return null;
  if (!ac) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ac = new AC();
  }
  if (ac.state === 'suspended') ac.resume().catch(() => {});
  return ac;
}

export function unlockAudio() { audio(); }

/** One note. `slide` glides the pitch to that frequency by the end. */
function tone(a, freq, start, dur, { type = 'square', vol = 0.07, slide = null } = {}) {
  const osc = a.createOscillator();
  const gain = a.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (slide) osc.frequency.exponentialRampToValueAtTime(slide, start + dur);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(vol, start + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(gain).connect(a.destination);
  osc.start(start);
  osc.stop(start + dur + 0.02);
}

const N = { C4: 262, D4: 294, E4: 330, F4: 349, G4: 392, A4: 440, B4: 494, C5: 523, D5: 587, E5: 659, F5: 698, G5: 784, A5: 880, B5: 988, C6: 1047, E6: 1319, G6: 1568 };

export function sfx(name) {
  if (!SETTINGS.sound) return;
  const a = audio();
  if (!a) return;
  const t = a.currentTime + 0.01;
  switch (name) {
    case 'select':
      tone(a, N.A5, t, 0.05, { vol: 0.04 });
      break;
    case 'encounter': {
      // Alarm-like run that climbs over about 1.8s.
      const seq = [N.E5, N.C5, N.E5, N.C5, N.G5, N.E5, N.G5, N.E5, N.B5, N.G5, N.C6, N.A5, N.E6, N.C6];
      seq.forEach((f, i) => tone(a, f, t + i * 0.12, 0.11, { vol: 0.06 }));
      tone(a, 110, t, 1.7, { type: 'triangle', vol: 0.08, slide: 220 });
      break;
    }
    case 'heal': {
      // Classic rising heal jingle, about 1.8s.
      const seq = [[N.C5, 0.22], [N.E5, 0.22], [N.G5, 0.22], [N.C6, 0.36], [N.G5, 0.2], [N.C6, 0.6]];
      let at = t;
      for (const [f, d] of seq) { tone(a, f, at, d, { type: 'triangle', vol: 0.09 }); tone(a, f / 2, at, d, { vol: 0.03 }); at += d; }
      break;
    }
    case 'hit':
      tone(a, 180, t, 0.12, { type: 'sawtooth', vol: 0.08, slide: 60 });
      break;
    case 'bighit':
      tone(a, 240, t, 0.18, { type: 'sawtooth', vol: 0.1, slide: 50 });
      tone(a, 120, t + 0.02, 0.18, { vol: 0.06, slide: 40 });
      break;
    case 'faint':
      tone(a, 600, t, 0.55, { type: 'square', vol: 0.06, slide: 80 });
      break;
    case 'buff':
      [N.C5, N.E5, N.G5].forEach((f, i) => tone(a, f, t + i * 0.07, 0.08, { vol: 0.05 }));
      break;
    case 'debuff':
      [N.G5, N.E5, N.C5].forEach((f, i) => tone(a, f, t + i * 0.07, 0.08, { vol: 0.05 }));
      break;
    case 'throw':
      tone(a, 300, t, 0.3, { type: 'triangle', vol: 0.07, slide: 900 });
      break;
    case 'wobble':
      tone(a, 220, t, 0.06, { vol: 0.06 });
      break;
    case 'caught': {
      const seq = [N.G5, N.E5, N.G5, N.C6];
      seq.forEach((f, i) => tone(a, f, t + i * 0.13, 0.14, { vol: 0.07 }));
      break;
    }
    case 'breakfree':
      tone(a, 500, t, 0.2, { vol: 0.06, slide: 200 });
      break;
    case 'levelup': {
      [N.C5, N.E5, N.G5, N.C6, N.E6].forEach((f, i) => tone(a, f, t + i * 0.08, 0.1, { vol: 0.06 }));
      break;
    }
    case 'spotted':
      tone(a, N.E6, t, 0.08, { vol: 0.06 }); tone(a, N.G6, t + 0.09, 0.14, { vol: 0.06 });
      break;
    case 'door':
      tone(a, 160, t, 0.12, { type: 'triangle', vol: 0.06, slide: 90 });
      break;
    case 'bump':
      tone(a, 90, t, 0.07, { vol: 0.05 });
      break;
  }
}
