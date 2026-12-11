import { beforeEach, describe, expect, test } from 'vitest';
import { MOTION, MOTION_KEY, isPhoneView, loadMotion, nextMotion, saveMotion } from '../src/battle/motion';
import { motionButton } from '../src/battle/motion-button';
import type { MotionLevel } from '../src/battle/motion';

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '';
});

describe('loadMotion', () => {
  test('a stored value wins over the preference', () => {
    expect(loadMotion(() => 'off', () => true)).toBe('off');
  });
  test('nothing stored: reduced when the system prefers it, else full', () => {
    expect(loadMotion(() => null, () => true)).toBe('reduced');
    expect(loadMotion(() => null, () => false)).toBe('full');
  });
  test('garbage falls back to the default', () => {
    expect(loadMotion(() => 'wobbly', () => false)).toBe('full');
    expect(loadMotion(() => 'wobbly', () => true)).toBe('reduced');
  });
  test('a throwing read falls back to the default', () => {
    const boom = () => { throw new Error('blocked'); };
    expect(loadMotion(boom, () => false)).toBe('full');
    expect(loadMotion(() => null, boom)).toBe('full');
  });
  test('defaults use real localStorage', () => {
    saveMotion('reduced');
    expect(localStorage.getItem(MOTION_KEY)).toBe('reduced');
    expect(loadMotion()).toBe('reduced');
  });
});

describe('motion helpers', () => {
  test('saveMotion writes through the given writer', () => {
    const seen: string[] = [];
    saveMotion('off', (k, v) => seen.push(k, v));
    expect(seen).toEqual([MOTION_KEY, 'off']);
  });
  test('nextMotion cycles full -> reduced -> off -> full', () => {
    expect(nextMotion('full')).toBe('reduced');
    expect(nextMotion('reduced')).toBe('off');
    expect(nextMotion('off')).toBe('full');
  });
  test('looks', () => {
    expect(MOTION.full).toEqual({ shake: 1, roll: true, flash: 1, slowLook: true, pushIn: true, cutInSlide: true });
    expect(MOTION.reduced).toEqual({ shake: 0.25, roll: false, flash: 0.5, slowLook: false, pushIn: true, cutInSlide: true });
    expect(MOTION.off).toEqual({ shake: 0, roll: false, flash: 0, slowLook: false, pushIn: false, cutInSlide: false });
  });
  test('isPhoneView', () => {
    expect(isPhoneView(844, 390)).toBe(true);
    expect(isPhoneView(1280, 720)).toBe(false);
  });
});

describe('motionButton', () => {
  test('cycles on click, calls set, shows its label and toasts', () => {
    let level: MotionLevel = 'full';
    const set = (l: MotionLevel) => { level = l; };
    const btn = motionButton(() => level, set, 'btn');
    expect(btn.textContent).toBe('Shake: Full');
    btn.click();
    expect(level).toBe('reduced');
    expect(btn.textContent).toBe('Shake: Reduced');
    expect(document.getElementById('toast')?.textContent).toBe('Shake: Reduced');
    btn.click();
    expect(level).toBe('off');
    expect(btn.textContent).toBe('Shake: Off');
    btn.click();
    expect(btn.textContent).toBe('Shake: Full');
  });
});
