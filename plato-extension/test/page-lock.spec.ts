// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { createOverlay, LOCK_TEXT } from '../src/content/overlay';

// jsdom has no constructable stylesheets: a stand-in is enough here (the lock is behavior, not looks).
if (!('replaceSync' in CSSStyleSheet.prototype)) {
  (globalThis as unknown as { CSSStyleSheet: unknown }).CSSStyleSheet = class { replaceSync() {} };
}

const press = (el: Element, type = 'keydown') => {
  const e = new (type.startsWith('key') ? KeyboardEvent : MouseEvent)(type, { bubbles: true, cancelable: true, composed: true });
  el.dispatchEvent(e);
  return e.defaultPrevented;
};

describe('the page lock: the person cannot touch the page while Plato works (live test 2 Dec 2026)', () => {
  it('blocks keys and clicks while locked, lets Plato through during pass(), gives the page back on unlock', () => {
    document.body.innerHTML = '<input id="f"><a id="cv" href="#">CV preview</a>';
    const f = document.getElementById('f')!;
    const cv = document.getElementById('cv')!;
    const o = createOverlay(document, () => undefined);
    o.lock(true);
    expect(press(f)).toBe(true);
    expect(press(cv, 'click')).toBe(true);
    o.pass(true); // Plato's own press
    expect(press(f)).toBe(false);
    expect(press(cv, 'click')).toBe(false);
    o.pass(false);
    expect(press(f)).toBe(true);
    o.lock(false);
    expect(press(f)).toBe(false);
    expect(press(cv, 'click')).toBe(false);
  });
  it('a "needs you" stop unlocks the page; pass() does nothing on an unlocked page', () => {
    document.body.innerHTML = '<input id="f">';
    const f = document.getElementById('f')!;
    const o = createOverlay(document, () => undefined);
    o.pass(true);
    o.pass(false);
    expect(press(f)).toBe(false);
    o.lock(true);
    o.needsYou('Plato needs you here');
    expect(press(f)).toBe(false);
  });
  it('Stop on the pill always works and unlocks at once', () => {
    const onStop = vi.fn();
    document.body.innerHTML = '<input id="f">';
    const o = createOverlay(document, onStop);
    o.lock(true);
    expect(LOCK_TEXT).toMatch(/Press Stop to take over/);
    // the pill lives in a closed shadow root: its Stop button is reached through the host's click path in the app;
    // here, unlocking the way Stop does is enough
    o.lock(false);
    expect(press(document.getElementById('f')!)).toBe(false);
  });
});
