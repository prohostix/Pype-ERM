// Run: npx tsx --test tests/leavePeriod.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayCycleOf, isFirstDayOfLeaveMonth, leaveMonthOf, leaveWindows, todayInIndia } from '../src/utils/leavePeriod.js';

const cycle = dayCycleOf({ type: 'monthly_day', startDay: 26, endDay: 25, cycleMode: 'previous_to_current' });
const utc = (day: string) => new Date(`${day}T00:00:00Z`);
const india = (day: string) => new Date(`${day}T00:00:00+05:30`);
const holds = (range: { gte: Date; lt: Date }, date: Date) => date >= range.gte && date < range.lt;

test('a 26–25 cycle puts the 26th in the next month, however the date was saved', () => {
  for (const at of [utc, india]) {
    assert.deepEqual(leaveMonthOf(cycle, at('2026-10-25')), { year: 2026, month: 10 });
    assert.deepEqual(leaveMonthOf(cycle, at('2026-10-26')), { year: 2026, month: 11 });
    assert.deepEqual(leaveMonthOf(cycle, at('2026-11-25')), { year: 2026, month: 11 });
    assert.deepEqual(leaveMonthOf(cycle, at('2026-12-26')), { year: 2027, month: 1 });
  }
});

test('windows run from the cycle start to the cycle end', () => {
  const w = leaveWindows(cycle, { year: 2026, month: 11 });
  for (const at of [utc, india]) {
    for (const [range, first, last, before, after] of [
      [w.month, '2026-10-26', '2026-11-25', '2026-10-25', '2026-11-26'],
      [w.casual, '2026-08-26', '2026-11-25', '2026-08-25', '2026-11-26'],
      [w.year, '2025-12-26', '2026-12-25', '2025-12-25', '2026-12-26'],
    ] as const) {
      assert.ok(holds(range, at(first)) && holds(range, at(last)), `${first} to ${last}`);
      assert.ok(!holds(range, at(before)) && !holds(range, at(after)), `outside ${first} to ${last}`);
    }
  }
});

test('without a day cycle, leave months are calendar months', () => {
  for (const none of [dayCycleOf(undefined), dayCycleOf({ type: 'custom_range', startDay: 26, endDay: 25 }), dayCycleOf({ startDay: 1, endDay: 31, cycleMode: 'same_month' })]) {
    assert.deepEqual(leaveMonthOf(none, utc('2026-10-31')), { year: 2026, month: 10 });
    assert.deepEqual(leaveMonthOf(none, india('2026-11-01')), { year: 2026, month: 11 });
    assert.ok(isFirstDayOfLeaveMonth(none, utc('2027-01-01')));
  }
});

test('a new leave month starts on the 26th', () => {
  assert.ok(isFirstDayOfLeaveMonth(cycle, utc('2026-12-26')));
  assert.ok(!isFirstDayOfLeaveMonth(cycle, utc('2026-12-01')));
  // 00:01 in India on the 26th is still the 25th in UTC
  assert.ok(isFirstDayOfLeaveMonth(cycle, todayInIndia(new Date('2026-12-25T18:31:00Z'))));
});
