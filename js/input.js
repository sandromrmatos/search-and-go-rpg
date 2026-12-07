/**
 * Keyboard + touch input, boiled down to a small set of logical buttons.
 * Scenes poll `pressed()` for edge-triggered presses and `held()` for
 * held-down movement.
 */
export const BUTTONS = ['up', 'down', 'left', 'right', 'a', 'b', 'start'];

const KEYMAP = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right',
  KeyZ: 'a', Enter: 'a', Space: 'a',
  KeyX: 'b', Escape: 'b', Backspace: 'b',
  ShiftLeft: 'start', KeyM: 'start'
};

const down = new Set();     // currently held
const edge = new Set();     // pressed since last consume

export function initInput(root) {
  window.addEventListener('keydown', e => {
    const b = KEYMAP[e.code];
    if (!b) return;
    e.preventDefault();
    if (!down.has(b)) edge.add(b);
    down.add(b);
  });
  window.addEventListener('keyup', e => {
    const b = KEYMAP[e.code];
    if (b) { down.delete(b); e.preventDefault(); }
  });
  window.addEventListener('blur', () => down.clear());

  // Touch controls
  root.querySelectorAll('[data-btn]').forEach(el => {
    const b = el.getAttribute('data-btn');
    const press = e => { e.preventDefault(); if (!down.has(b)) edge.add(b); down.add(b); el.classList.add('active'); };
    const release = e => { e.preventDefault(); down.delete(b); el.classList.remove('active'); };
    el.addEventListener('touchstart', press, { passive: false });
    el.addEventListener('touchend', release, { passive: false });
    el.addEventListener('touchcancel', release, { passive: false });
    el.addEventListener('mousedown', press);
    el.addEventListener('mouseup', release);
    el.addEventListener('mouseleave', release);
  });
}

/** Test seam: lets headless tests inject a press. No effect in normal play. */
export function __injectPress(b) { edge.add(b); down.add(b); }
export function __injectRelease(b) { down.delete(b); }

export const held = b => down.has(b);
export const anyHeldDir = () => ['up', 'down', 'left', 'right'].find(d => down.has(d)) || null;

/** True once per physical press. */
export function pressed(b) {
  if (edge.has(b)) { edge.delete(b); return true; }
  return false;
}
export function consumeEdges() { edge.clear(); }
export function firstPressedDir() {
  for (const d of ['up', 'down', 'left', 'right']) if (edge.has(d)) { edge.delete(d); return d; }
  return null;
}
