import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paxText, paxWords } from '../src/services/paxText.js';

test('los infantes siempre figuran', () => {
  assert.equal(paxText(2, 1, 1), '2 ad · 1 men · 1 inf');
  assert.equal(paxText(2, 0), '2 ad · 0 men');
  assert.equal(paxWords(0, 0, 1), '1 infante');
  assert.equal(paxWords(2, 1, 0), '2 adultos, 1 menor');
});
