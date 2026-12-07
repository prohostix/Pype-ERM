// Run: npx tsx --test tests/workReportRules.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ageBucket, enrollmentOrigin, enteredAt, forecast, isLate, targetWindow, teamOf } from '../src/utils/workReportRules.js';

test('people are put in the team they work in', () => {
  assert.equal(teamOf('sales_sub_admin'), 'sales');
  assert.equal(teamOf('employee', 'operations'), 'operations');
  assert.equal(teamOf('collections', null), 'finance');
  assert.equal(teamOf('hr_admin'), 'others');
  assert.equal(teamOf('student'), null);
  assert.equal(teamOf('ceo'), null);
});

test('link and direct enrollments are told apart, in either history shape', () => {
  assert.equal(enrollmentOrigin([{ actorId: 'student', note: 'Student submitted application via sales invite link' }]), 'link');
  assert.equal(enrollmentOrigin([{ actorId: 'u', note: 'Sales rep A directly enrolled student' }]), 'direct');
  assert.equal(enrollmentOrigin({ push: { status: 'receipt_submitted' } }), 'direct');
});

test('waiting time counts from the latest move into the stage', () => {
  const history = [
    { status: 'finance_review', timestamp: '2026-01-01T00:00:00Z' },
    { status: 'finance_review', timestamp: '2026-01-05T00:00:00Z' },
  ];
  const fallback = new Date('2025-12-01');
  assert.equal(enteredAt(history, ['finance_review'], fallback).toISOString(), '2026-01-05T00:00:00.000Z');
  assert.equal(enteredAt(history, ['finance_review'], fallback, new Date('2026-01-02')).toISOString(), '2026-01-01T00:00:00.000Z');
  assert.equal(enteredAt([], ['finance_review'], fallback), fallback);
  assert.deepEqual([0, 2, 7, 8, 31].map(ageBucket), [0, 1, 2, 3, 4]);
  assert.deepEqual([1, 3, 30, 31].map(isLate), [false, true, true, false]);
});

test('a target is projected at the pace so far, only while its window is running', () => {
  assert.equal(forecast(25, '2026-06-01', '2026-06-30', '2026-06-10'), 75);
  assert.equal(forecast(25, '2026-06-01', '2026-06-30', '2026-07-02'), null);
});

test('target windows follow the calendar', () => {
  assert.deepEqual(targetWindow('monthly', '2026-02-10'), { from: '2026-02-01', to: '2026-02-28' });
  assert.deepEqual(targetWindow('weekly', '2026-12-07'), { from: '2026-12-07', to: '2026-12-13' });
  assert.deepEqual(targetWindow('quarterly', '2026-05-20'), { from: '2026-04-01', to: '2026-06-30' });
});
