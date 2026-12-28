import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyContacts } from '../src/services/recipientDiff.js';

test('classifies ready, saved, opted_out, manual_excluded, and BSUID-only contacts', () => {
  const contacts = [
    { id: 1, phone: '919876543210', bsuid: null, opted_out: 0, manually_excluded: 0 },
    { id: 2, phone: '919876500001', bsuid: null, opted_out: 0, manually_excluded: 0 },
    { id: 3, phone: '919876500002', bsuid: null, opted_out: 1, manually_excluded: 0 },
    { id: 4, phone: '919876500003', bsuid: null, opted_out: 0, manually_excluded: 1 },
    { id: 5, phone: null, bsuid: 'BSUID.USER.99', opted_out: 0, manually_excluded: 0 },
  ];

  const savedSet = new Set(['919876500001']);
  const { counts, contacts: annotated } = classifyContacts(contacts, savedSet, '91');

  assert.deepEqual(counts, {
    total: 5,
    ready: 2,
    saved: 1,
    opted_out: 1,
    manual_excluded: 1,
  });

  assert.equal(annotated[0].status, 'ready');
  assert.equal(annotated[0].is_bsuid_only, false);

  assert.equal(annotated[1].status, 'saved');
  assert.equal(annotated[2].status, 'opted_out');
  assert.equal(annotated[3].status, 'manual_excluded');

  assert.equal(annotated[4].status, 'ready');
  assert.equal(annotated[4].is_bsuid_only, true);
  assert.equal(annotated[4].identifier, 'BSUID.USER.99');
});

test('opted_out takes priority over saved and manual_excluded', () => {
  const contacts = [
    { id: 1, phone: '919876500001', bsuid: null, opted_out: 1, manually_excluded: 1 },
  ];
  const savedSet = new Set(['919876500001']);
  const { counts, contacts: annotated } = classifyContacts(contacts, savedSet, '91');

  assert.equal(annotated[0].status, 'opted_out');
  assert.deepEqual(counts, {
    total: 1,
    ready: 0,
    saved: 0,
    opted_out: 1,
    manual_excluded: 0,
  });
});

test('saved takes priority over manual_excluded', () => {
  const contacts = [
    { id: 1, phone: '9876500001', bsuid: null, opted_out: 0, manually_excluded: 1 },
  ];
  const savedSet = new Set(['919876500001']);
  const { contacts: annotated } = classifyContacts(contacts, savedSet, '91');

  assert.equal(annotated[0].status, 'saved');
  assert.equal(annotated[0].phone, '919876500001');
});
