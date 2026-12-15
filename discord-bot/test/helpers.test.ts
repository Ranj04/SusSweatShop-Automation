import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ordinal, replaceVariables, safeJsonParse, truncate } from '../src/utils/helpers';

test('ordinal adds the right suffix', () => {
  assert.equal(ordinal(1), '1st');
  assert.equal(ordinal(2), '2nd');
  assert.equal(ordinal(3), '3rd');
  assert.equal(ordinal(4), '4th');
  assert.equal(ordinal(11), '11th');
  assert.equal(ordinal(12), '12th');
  assert.equal(ordinal(13), '13th');
  assert.equal(ordinal(21), '21st');
  assert.equal(ordinal(102), '102nd');
});

test('truncate keeps short strings and shortens long ones to maxLength', () => {
  assert.equal(truncate('abc', 5), 'abc');
  assert.equal(truncate('abcdefgh', 6), 'abc...');
  assert.equal(truncate('abcdefgh', 6).length, 6);
});

test('replaceVariables fills known keys and leaves unknown ones', () => {
  assert.equal(replaceVariables('Hi {name}, {missing}', { name: 'Sam' }), 'Hi Sam, {missing}');
});

test('safeJsonParse returns the fallback on bad JSON', () => {
  assert.deepEqual(safeJsonParse('{"a":1}', {}), { a: 1 });
  assert.deepEqual(safeJsonParse('not json', { ok: false }), { ok: false });
});
