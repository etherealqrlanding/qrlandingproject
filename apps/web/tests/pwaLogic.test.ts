import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectPlatform, installMode, isDismissed } from '../src/lib/pwaLogic.ts';

const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const IPHONE_CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/123.0 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0 Mobile Safari/537.36';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';

test('detecta la plataforma', () => {
  assert.equal(detectPlatform(IPHONE_SAFARI), 'ios-safari');
  assert.equal(detectPlatform(IPHONE_CHROME), 'ios-chrome');
  assert.equal(detectPlatform(IPHONE_CHROME.replace('CriOS/123.0', 'EdgiOS/123.0')), 'ios-chrome');
  assert.equal(detectPlatform(IPHONE_CHROME.replace('CriOS/123.0', 'FxiOS/123.0')), 'ios-other');
  assert.equal(detectPlatform(IPHONE_SAFARI + ' Instagram 300.0'), 'ios-other');
  assert.equal(detectPlatform(ANDROID), 'android');
  assert.equal(detectPlatform(MAC), 'other');
  assert.equal(detectPlatform(MAC, 5), 'ios-safari'); // iPad que se presenta como Mac
});

test('qué se muestra', () => {
  const base = { platform: 'android' as const, standalone: false, hasPrompt: true, dismissed: false };
  assert.equal(installMode(base), 'prompt');
  assert.equal(installMode({ ...base, hasPrompt: false }), 'none');
  assert.equal(installMode({ ...base, standalone: true }), 'none');
  assert.equal(installMode({ ...base, dismissed: true }), 'none');
  assert.equal(installMode({ ...base, platform: 'ios-safari', hasPrompt: false }), 'ios-steps');
  assert.equal(installMode({ ...base, platform: 'ios-chrome', hasPrompt: false }), 'ios-chrome-steps');
  assert.equal(installMode({ ...base, platform: 'ios-other', hasPrompt: false }), 'ios-open-safari');
  assert.equal(installMode({ ...base, platform: 'other' }), 'none');
});

test('el cartel cerrado no vuelve por 30 días', () => {
  const dia = 24 * 3600 * 1000;
  assert.equal(isDismissed(null, 1000), false);
  assert.equal(isDismissed(0, 29 * dia), true);
  assert.equal(isDismissed(0, 31 * dia), false);
});
