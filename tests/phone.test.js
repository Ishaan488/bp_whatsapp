import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhone, phonesMatch } from '../src/utils/phone.js';

test('normalizes Indian mobile formats to 91-prefixed digits', () => {
  assert.equal(normalizePhone('+91 98765-43210'), '919876543210');
  assert.equal(normalizePhone('09876543210'), '919876543210');
  assert.equal(normalizePhone('9876543210'), '919876543210');
  assert.equal(normalizePhone('919876543210'), '919876543210');
  assert.equal(normalizePhone('(+91) 60000.12345'), '916000012345');
  assert.equal(normalizePhone('00919876543210'), '919876543210');
});

test('keeps valid international numbers as digits only', () => {
  assert.equal(normalizePhone('+1 (555) 123-4567'), '15551234567');
  assert.equal(normalizePhone('+44 7911 123456'), '447911123456');
  assert.equal(normalizePhone('+971 50 123 4567'), '971501234567');
});

test('supports alternate default country codes', () => {
  assert.equal(normalizePhone('4155552671', '1'), '14155552671');
  assert.equal(normalizePhone('04155552671', '1'), '14155552671');
});

test('rejects empty, short, invalid, and non-numeric strings', () => {
  assert.equal(normalizePhone(''), null);
  assert.equal(normalizePhone(null), null);
  assert.equal(normalizePhone('12345'), null);
  assert.equal(normalizePhone('0123456789'), null);
  assert.equal(normalizePhone('5876543210'), null);
  assert.equal(normalizePhone('not-a-phone'), null);
  assert.equal(normalizePhone('98765abc10'), null);
  assert.equal(normalizePhone('9999999999999999'), null);
});

test('phonesMatch compares normalized numbers accurately', () => {
  assert.equal(phonesMatch('+91 98765-43210', '09876543210'), true);
  assert.equal(phonesMatch('9876543210', '919876543210'), true);
  assert.equal(phonesMatch('9876543210', '9876543211'), false);
  assert.equal(phonesMatch('invalid', '9876543210'), false);
});
