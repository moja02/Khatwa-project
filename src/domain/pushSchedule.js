export const PUSH_TYPES = Object.freeze([
  'morning',
  'afternoon',
  'evening',
  'night',
  'recap',
  'backup',
]);

export const DAILY_PUSH_SLOTS = Object.freeze(['morning', 'afternoon', 'evening', 'night']);

export const DEFAULT_PUSH_PREFS = Object.freeze({
  enabled: false,
  enabledAt: null,
  timezone: 'UTC',
  morningEnabled: true,
  morningTime: '12:00',
  afternoonEnabled: true,
  afternoonTime: '15:00',
  eveningEnabled: true,
  eveningTime: '18:00',
  nightEnabled: true,
  nightTime: '21:00',
  recapEnabled: true,
  recapTime: '10:00',
  backupEnabled: true,
  backupTime: '11:00',
  lastBackupExportedAt: null,
  createdAt: null,
});

export const PUSH_MESSAGES = Object.freeze({
  morning: {
    title: 'خطوة',
    body: 'كيف كان صباحك؟ سجّل لحظة منه',
    action: 'open_add',
  },
  afternoon: {
    title: 'خطوة',
    body: 'شن صار معاك لين توا؟',
    action: 'open_add',
  },
  evening: {
    title: 'خطوة',
    body: 'فيه لقطة تستاهل تتذكرها؟',
    action: 'open_add',
  },
  night: {
    title: 'خطوة',
    body: 'قبل ما يخلص يومك، شن أهم حاجة فيه؟',
    action: 'open_add',
  },
  recap: {
    title: 'خطوة',
    body: 'ملخص شهرك جاهز',
    action: 'open_recap',
  },
  backup: {
    title: 'خطوة',
    body: 'صدّر نسخة احتياطية من أحداثك وصورك',
    action: 'open_settings',
  },
});

const ONE_HOUR_MS = 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const SCHEDULE_WINDOW_MINUTES = 15;

export function parseTimeToMinutes(hhmm) {
  if (typeof hhmm !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hhmm)) {
    return null;
  }
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function normalizeTimezone(tz) {
  if (typeof tz !== 'string' || !tz.trim()) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz.trim() }).format(new Date());
    return tz.trim();
  } catch {
    return 'UTC';
  }
}

export function getLocalClockParts(nowMs, timeZone = 'UTC') {
  const safeTz = normalizeTimezone(timeZone);
  const date = new Date(nowMs);
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  });

  const parts = {};
  for (const part of fmt.formatToParts(date)) {
    if (part.type !== 'literal') {
      parts[part.type] = part.value;
    }
  }

  const year = Number(parts.year);
  const month = Number(parts.month); // 1..12
  const day = Number(parts.day); // 1..31
  const hour = Number(parts.hour) % 24;
  const minute = Number(parts.minute);
  const weekdayShort = String(parts.weekday || '').slice(0, 3);

  const pad2 = (n) => String(n).padStart(2, '0');
  const dateKey = `${year}-${pad2(month)}-${pad2(day)}`;
  const monthKey = `${year}-${pad2(month)}`;

  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevMonthKey = `${prevYear}-${pad2(prevMonth)}`;
  const prevMonthDays = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
  const prevMonthStartKey = `${prevMonthKey}-01`;
  const prevMonthEndKey = `${prevMonthKey}-${pad2(prevMonthDays)}`;

  return {
    year,
    month,
    day,
    hour,
    minute,
    weekdayShort,
    minutesOfDay: hour * 60 + minute,
    dateKey,
    monthKey,
    prevMonthKey,
    prevMonthStartKey,
    prevMonthEndKey,
  };
}

export function matchesScheduleWindow(targetHHMM, currentMinutesOfDay, windowMinutes = SCHEDULE_WINDOW_MINUTES) {
  const targetMinutes = parseTimeToMinutes(targetHHMM);
  if (targetMinutes === null) {
    return { matches: false, wrappedPrevDay: false };
  }
  const diff = (currentMinutesOfDay - targetMinutes + 1440) % 1440;
  return {
    matches: diff >= 0 && diff < windowMinutes,
    wrappedPrevDay: currentMinutesOfDay < targetMinutes && diff < windowMinutes,
  };
}

export function hasRecentEventWithin60Min(recentCreatedAtIsoList = [], nowMs = Date.now()) {
  for (const iso of recentCreatedAtIsoList) {
    if (!iso) continue;
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) continue;
    const age = nowMs - ms;
    if (age >= 0 && age <= ONE_HOUR_MS) {
      return true;
    }
  }
  return false;
}

function getPreviousDateKey(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d - 1));
  const pad2 = (n) => String(n).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

/**
 * Evaluates which Web Push notifications (daily, monthly recap, weekly backup)
 * are due for a single user at `nowMs`. Pure & deterministic for unit tests + Edge Function.
 */
export function evaluateDuePushNotifications({
  prefs,
  nowMs = Date.now(),
  recentCreatedAtIsoList = [],
  prevMonthHasEvents = false,
  deliveredSet = new Set(),
}) {
  if (!prefs?.enabled) return [];

  const tz = normalizeTimezone(prefs.timezone);
  const clock = getLocalClockParts(nowMs, tz);
  const due = [];

  const skippedDueToRecentEvent = hasRecentEventWithin60Min(recentCreatedAtIsoList, nowMs);

  const slotConfigs = [
    { type: 'morning', enabled: prefs.morning_enabled ?? prefs.morningEnabled ?? true, time: prefs.morning_time ?? prefs.morningTime ?? '12:00' },
    { type: 'afternoon', enabled: prefs.afternoon_enabled ?? prefs.afternoonEnabled ?? true, time: prefs.afternoon_time ?? prefs.afternoonTime ?? '15:00' },
    { type: 'evening', enabled: prefs.evening_enabled ?? prefs.eveningEnabled ?? true, time: prefs.evening_time ?? prefs.eveningTime ?? '18:00' },
    { type: 'night', enabled: prefs.night_enabled ?? prefs.nightEnabled ?? true, time: prefs.night_time ?? prefs.nightTime ?? '21:00' },
  ];

  for (const slot of slotConfigs) {
    if (!slot.enabled) continue;
    const win = matchesScheduleWindow(slot.time, clock.minutesOfDay);
    if (!win.matches) continue;
    if (skippedDueToRecentEvent) continue;

    const periodKey = win.wrappedPrevDay ? getPreviousDateKey(clock.dateKey) : clock.dateKey;
    if (deliveredSet.has(`${slot.type}:${periodKey}`)) continue;

    due.push({
      type: slot.type,
      periodKey,
      ...PUSH_MESSAGES[slot.type],
    });
  }

  // Monthly recap: 1st day of local month around recap_time, only if previous month has events
  const recapEnabled = prefs.recap_enabled ?? prefs.recapEnabled ?? true;
  const recapTime = prefs.recap_time ?? prefs.recapTime ?? '10:00';
  if (recapEnabled && clock.day === 1 && prevMonthHasEvents) {
    const win = matchesScheduleWindow(recapTime, clock.minutesOfDay);
    if (win.matches && !win.wrappedPrevDay) {
      const periodKey = clock.prevMonthKey;
      if (!deliveredSet.has(`recap:${periodKey}`)) {
        due.push({
          type: 'recap',
          periodKey,
          monthKey: clock.prevMonthKey,
          ...PUSH_MESSAGES.recap,
        });
      }
    }
  }

  // Weekly backup: Friday around backup_time, if >= 7 days since last export (or since enabled_at if never exported)
  const backupEnabled = prefs.backup_enabled ?? prefs.backupEnabled ?? true;
  const backupTime = prefs.backup_time ?? prefs.backupTime ?? '11:00';
  if (backupEnabled && clock.weekdayShort === 'Fri') {
    const win = matchesScheduleWindow(backupTime, clock.minutesOfDay);
    if (win.matches && !win.wrappedPrevDay) {
      const baselineIso =
        prefs.last_backup_exported_at ??
        prefs.lastBackupExportedAt ??
        prefs.enabled_at ??
        prefs.enabledAt ??
        prefs.created_at ??
        prefs.createdAt;
      const baselineMs = baselineIso ? Date.parse(baselineIso) : NaN;

      if (Number.isFinite(baselineMs) && nowMs - baselineMs >= SEVEN_DAYS_MS) {
        const periodKey = clock.dateKey;
        if (!deliveredSet.has(`backup:${periodKey}`)) {
          due.push({
            type: 'backup',
            periodKey,
            ...PUSH_MESSAGES.backup,
          });
        }
      }
    }
  }

  return due;
}
