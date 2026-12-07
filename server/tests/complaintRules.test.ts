// Run: npx tsx --test tests/complaintRules.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowedActions, isStaff } from '../src/utils/complaintRules.js';

const open = { employeeId: 'filer', status: 'open', escalatedToId: null, confidential: false };

test('nobody handles their own complaint', () => {
  assert.deepEqual(allowedActions(open, 'filer', true), []);
});

test('only HR or the holder can act', () => {
  assert.deepEqual(allowedActions(open, 'someone', false), []);
  assert.ok(allowedActions(open, 'hr', true).includes('escalate'));
});

test('HR cannot decide an escalated complaint; the holder can', () => {
  const escalated = { ...open, status: 'in_progress', escalatedToId: 'gm' };
  assert.ok(!allowedActions(escalated, 'hr', true).includes('resolve'));
  assert.ok(allowedActions(escalated, 'gm', false).includes('resolve'));
  assert.ok(allowedActions(escalated, 'gm', false).includes('send_back'));
});

test('a complaint sent straight to management never reaches HR', () => {
  const direct = { ...open, escalatedToId: 'ceo', confidential: true };
  assert.deepEqual(allowedActions(direct, 'hr', true), []);
  assert.ok(!allowedActions(direct, 'ceo', false).includes('send_back'));
});

test('nothing more happens once decided', () => {
  assert.deepEqual(allowedActions({ ...open, status: 'resolved' }, 'hr', true), []);
});

test('staff only', () => {
  assert.equal(isStaff('employee'), true);
  assert.equal(isStaff('student'), false);
  assert.equal(isStaff('center_admin'), false);
});
