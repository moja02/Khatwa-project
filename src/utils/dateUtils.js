import { WEEK_START_DAY } from '../config/constants.js';

function pad2(num) {
  return String(num).padStart(2, '0');
}

/**
 * Formats a Date into local 'YYYY-MM-DD' without UTC shift.
 */
export function toLocalDateKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/**
 * Formats a Date into local 'HH:MM' (24-hour).
 */
export function toLocalTimeString(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function getTodayKey() {
  return toLocalDateKey(new Date());
}

export function getCurrentTimeString() {
  return toLocalTimeString(new Date());
}

/**
 * Parses 'YYYY-MM-DD' into a local Date at 00:00:00.
 */
export function parseLocalDateKey(dateKey) {
  if (typeof dateKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    throw new Error(`Invalid dateKey: ${dateKey}`);
  }
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

export function isValidTimeString(timeStr) {
  return typeof timeStr === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(timeStr);
}

/**
 * Combines 'YYYY-MM-DD' and 'HH:MM' into epoch milliseconds (local time).
 */
export function combineDateAndTime(dateKey, timeStr = '00:00') {
  const date = parseLocalDateKey(dateKey);
  const [h, m] = (isValidTimeString(timeStr) ? timeStr : '00:00').split(':').map(Number);
  date.setHours(h, m, 0, 0);
  return date.getTime();
}

export function addDays(dateKey, delta) {
  const d = parseLocalDateKey(dateKey);
  d.setDate(d.getDate() + delta);
  return toLocalDateKey(d);
}

export function addMonths(year, monthIndex, delta) {
  const d = new Date(year, monthIndex + delta, 1);
  return { year: d.getFullYear(), monthIndex: d.getMonth() };
}

/**
 * Returns the start dateKey of the week containing `dateKey`.
 * Default weekStartDay = 6 (Saturday).
 */
export function getWeekStartKey(dateKey, weekStartDay = WEEK_START_DAY) {
  const d = parseLocalDateKey(dateKey);
  const diff = (d.getDay() - weekStartDay + 7) % 7;
  d.setDate(d.getDate() - diff);
  return toLocalDateKey(d);
}

/**
 * Returns an array of 7 dateKeys starting from `weekStartKey`.
 */
export function getWeekDays(weekStartKey) {
  return Array.from({ length: 7 }, (_, i) => addDays(weekStartKey, i));
}

/**
 * Builds a Saturday-first calendar grid for (year, monthIndex 0-11).
 * Returns an array of weeks, where each week has 7 day cell descriptors.
 */
export function getMonthGrid(year, monthIndex, weekStartDay = WEEK_START_DAY) {
  const firstDayOfMonth = new Date(year, monthIndex, 1);
  const lastDayOfMonth = new Date(year, monthIndex + 1, 0);
  const startKey = getWeekStartKey(toLocalDateKey(firstDayOfMonth), weekStartDay);
  const endWeekStart = getWeekStartKey(toLocalDateKey(lastDayOfMonth), weekStartDay);
  const endKey = addDays(endWeekStart, 6);

  const weeks = [];
  let cursor = startKey;
  while (cursor <= endKey) {
    const week = [];
    for (let i = 0; i < 7; i++) {
      const parsed = parseLocalDateKey(cursor);
      week.push({
        dateKey: cursor,
        dayNumber: parsed.getDate(),
        inCurrentMonth: parsed.getFullYear() === year && parsed.getMonth() === monthIndex,
      });
      cursor = addDays(cursor, 1);
    }
    weeks.push(week);
  }
  return weeks;
}

export function getHourFromTime(timeStr) {
  if (!isValidTimeString(timeStr)) return 0;
  return Number(timeStr.slice(0, 2));
}
