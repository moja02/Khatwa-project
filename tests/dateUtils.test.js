import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  getMonthGrid,
  getWeekDays,
  getWeekStartKey,
  parseLocalDateKey,
  toLocalDateKey,
} from '../src/utils/dateUtils.js';

describe('dateUtils', () => {
  it('computes Saturday-start week boundaries accurately', () => {
    // 2026-12-27 is Sunday -> week should start on Saturday 2026-12-26
    assert.equal(getWeekStartKey('2026-12-27'), '2026-12-26');
    // Saturday itself -> same day
    assert.equal(getWeekStartKey('2026-12-26'), '2026-12-26');
    // Friday 2027-01-01 -> week started Saturday 2026-12-26
    assert.equal(getWeekStartKey('2027-01-01'), '2026-12-26');

    const days = getWeekDays('2026-12-26');
    assert.equal(days.length, 7);
    assert.equal(days[0], '2026-12-26'); // Saturday
    assert.equal(days[6], '2027-01-01'); // Friday
    assert.equal(parseLocalDateKey(days[0]).getDay(), 6);
    assert.equal(parseLocalDateKey(days[6]).getDay(), 5);
  });

  it('adds days cleanly across month and year boundaries', () => {
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(addDays('2027-01-01', -1), '2026-12-31');
  });

  it('builds a Saturday-first month grid covering all days of the month', () => {
    // December 2026: Dec 1 is Tuesday -> grid starts Saturday Nov 28
    const weeks = getMonthGrid(2026, 11);
    assert.ok(weeks.length >= 4 && weeks.length <= 6);
    for (const w of weeks) {
      assert.equal(w.length, 7);
      assert.equal(parseLocalDateKey(w[0].dateKey).getDay(), 6);
      assert.equal(parseLocalDateKey(w[6].dateKey).getDay(), 5);
    }

    const inMonthDays = weeks.flat().filter((c) => c.inCurrentMonth);
    assert.equal(inMonthDays.length, 31);
    assert.equal(inMonthDays[0].dateKey, '2026-12-01');
    assert.equal(inMonthDays[30].dateKey, '2026-12-31');
  });

  it('formats local date without UTC shift', () => {
    const lateNightLocal = new Date(2026, 11, 27, 23, 55, 0);
    assert.equal(toLocalDateKey(lateNightLocal), '2026-12-27');
  });
});
