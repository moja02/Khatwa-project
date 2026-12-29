import { EXPENSE_CATEGORY } from '../config/constants.js';
import { addMonths, parseLocalDateKey } from '../utils/dateUtils.js';

export const RECAP_MIN_DURATION_MS = 30000;
export const RECAP_MAX_DURATION_MS = 45000;
export const SPARSE_MONTH_THRESHOLD = 2;
export const MAX_HIGHLIGHT_SLIDES = 4;

export function getMonthKey(year, monthIndex) {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
}

export function getPreviousMonthCursor(todayKey) {
  const today = parseLocalDateKey(todayKey);
  const prev = addMonths(today.getFullYear(), today.getMonth(), -1);
  return {
    year: prev.year,
    monthIndex: prev.monthIndex,
    monthKey: getMonthKey(prev.year, prev.monthIndex),
  };
}

function allocateSlideDurations(slides, shortened) {
  if (slides.length === 0) return slides;

  if (shortened) {
    return slides.map((slide) => ({
      ...slide,
      durationMs: 5500,
    }));
  }

  const rawTarget = slides.length * 6000;
  const totalDurationMs = Math.min(44000, Math.max(RECAP_MIN_DURATION_MS, rawTarget));
  const baseDuration = Math.floor(totalDurationMs / slides.length);
  const remainder = totalDurationMs - baseDuration * slides.length;

  return slides.map((slide, idx) => ({
    ...slide,
    durationMs: baseDuration + (idx === slides.length - 1 ? remainder : 0),
  }));
}

function selectHighlightEvents(monthEvents, maxItems = MAX_HIGHLIGHT_SLIDES) {
  const selected = [];
  const seenIds = new Set();

  const starred = monthEvents
    .filter((e) => e.isImportant)
    .sort((a, b) => {
      const photoDiff = Number(Boolean(b.photoId)) - Number(Boolean(a.photoId));
      if (photoDiff !== 0) return photoDiff;
      return (b.eventTimestamp || 0) - (a.eventTimestamp || 0);
    });

  for (const evt of starred) {
    if (selected.length >= maxItems) break;
    selected.push({ ...evt, highlightReason: 'important' });
    seenIds.add(evt.id);
  }

  // If starred events are few, complete with events that have photos
  if (selected.length < maxItems) {
    const withPhotos = monthEvents
      .filter((e) => e.photoId && !seenIds.has(e.id))
      .sort((a, b) => (b.eventTimestamp || 0) - (a.eventTimestamp || 0));

    for (const evt of withPhotos) {
      if (selected.length >= maxItems) break;
      selected.push({ ...evt, highlightReason: 'photo' });
      seenIds.add(evt.id);
    }
  }

  return selected;
}

/**
 * Builds an on-device animated story recap for a specific (year, monthIndex)
 * using only the provided (current account's) events. Returns null when the month is empty.
 */
export function buildMonthlyRecap({ events = [], year, monthIndex }) {
  const monthKey = getMonthKey(year, monthIndex);
  const monthPrefix = `${monthKey}-`;

  const monthEvents = (events || []).filter(
    (e) => !e.deletedAt && typeof e.dateKey === 'string' && e.dateKey.startsWith(monthPrefix)
  );

  if (monthEvents.length === 0) {
    return null;
  }

  const totalCount = monthEvents.length;
  const importantCount = monthEvents.filter((e) => e.isImportant).length;
  const photosCount = monthEvents.filter((e) => Boolean(e.photoId)).length;

  let expenseTotal = 0;
  const byDay = new Map();
  const catCounts = new Map();

  for (const evt of monthEvents) {
    if (evt.category === EXPENSE_CATEGORY && typeof evt.amount === 'number' && !Number.isNaN(evt.amount)) {
      expenseTotal += evt.amount;
    }

    catCounts.set(evt.category, (catCounts.get(evt.category) || 0) + 1);

    if (!byDay.has(evt.dateKey)) {
      byDay.set(evt.dateKey, []);
    }
    byDay.get(evt.dateKey).push(evt);
  }

  expenseTotal = Math.round(expenseTotal * 100) / 100;

  // Determine busiest day
  let busiestDay = null;
  for (const [dateKey, dayEvents] of byDay.entries()) {
    const dayImportant = dayEvents.filter((e) => e.isImportant).length;
    const candidatePhoto =
      (dayEvents.find((e) => e.photoId && e.isImportant) || dayEvents.find((e) => e.photoId))?.photoId ||
      null;
    const topEvent = dayEvents.find((e) => e.isImportant) || dayEvents[0];

    if (
      !busiestDay ||
      dayEvents.length > busiestDay.count ||
      (dayEvents.length === busiestDay.count && dayImportant > busiestDay.importantCount) ||
      (dayEvents.length === busiestDay.count &&
        dayImportant === busiestDay.importantCount &&
        dateKey > busiestDay.dateKey)
    ) {
      busiestDay = {
        dateKey,
        count: dayEvents.length,
        importantCount: dayImportant,
        photoId: candidatePhoto,
        sampleTitle: topEvent?.title || '',
      };
    }
  }

  // Determine top category
  let topCategory = null;
  for (const [id, count] of catCounts.entries()) {
    if (!topCategory || count > topCategory.count) {
      topCategory = {
        id,
        count,
        percentage: Math.round((count / totalCount) * 100),
      };
    }
  }

  const shortened = totalCount <= SPARSE_MONTH_THRESHOLD;
  const highlights = selectHighlightEvents(
    monthEvents,
    shortened ? 1 : MAX_HIGHLIGHT_SLIDES
  );

  const rawSlides = [];

  if (shortened) {
    rawSlides.push({
      id: 'count',
      type: 'count',
      shortened: true,
      totalCount,
      activeDaysCount: byDay.size,
      importantCount,
      photosCount,
      topCategory,
      busiestDay,
    });

    if (highlights.length > 0) {
      const h = highlights[0];
      rawSlides.push({
        id: `highlight-${h.id}`,
        type: 'highlight',
        event: h,
        photoId: h.photoId || null,
        highlightReason: h.highlightReason,
      });
    }

    rawSlides.push({
      id: 'closing',
      type: 'closing',
      shortened: true,
      totalCount,
      importantCount,
      photosCount,
      expenseTotal,
    });
  } else {
    rawSlides.push({
      id: 'count',
      type: 'count',
      shortened: false,
      totalCount,
      activeDaysCount: byDay.size,
      importantCount,
      photosCount,
    });

    rawSlides.push({
      id: 'busiest_day',
      type: 'busiest_day',
      busiestDay,
      photoId: busiestDay?.photoId || null,
    });

    rawSlides.push({
      id: 'top_category',
      type: 'top_category',
      topCategory,
      expenseTotal,
      totalCount,
    });

    highlights.forEach((h) => {
      rawSlides.push({
        id: `highlight-${h.id}`,
        type: 'highlight',
        event: h,
        photoId: h.photoId || null,
        highlightReason: h.highlightReason,
      });
    });

    rawSlides.push({
      id: 'closing',
      type: 'closing',
      shortened: false,
      totalCount,
      activeDaysCount: byDay.size,
      importantCount,
      photosCount,
      expenseTotal,
    });
  }

  const slides = allocateSlideDurations(rawSlides, shortened);
  const totalDurationMs = slides.reduce((sum, s) => sum + s.durationMs, 0);

  return {
    year,
    monthIndex,
    monthKey,
    totalCount,
    activeDaysCount: byDay.size,
    importantCount,
    photosCount,
    expenseTotal,
    busiestDay,
    topCategory,
    highlights,
    shortened,
    slides,
    totalDurationMs,
  };
}

/**
 * Coordinates the once-per-account in-app notification for the previous month's recap,
 * ensuring evaluation only happens after session + scoped settings finish loading.
 */
export function createRecapAlertCoordinator({
  settingsService,
  getState,
  setRecapAlert,
  isBlocked = () => false,
  getToday = null,
}) {
  let sessionReady = false;
  let loadedOwnerKey = undefined;
  let inFlight = false;

  function resolveOwnerKey(authStatus) {
    return authStatus?.authenticated && authStatus?.userId ? authStatus.userId : 'guest';
  }

  return {
    markLoadingScope() {
      loadedOwnerKey = undefined;
      setRecapAlert(null);
    },
    markScopeReady(authStatus) {
      sessionReady = true;
      loadedOwnerKey = resolveOwnerKey(authStatus);
    },
    async evaluate(todayKey) {
      if (!sessionReady || inFlight || isBlocked()) return null;
      const state = getState();
      const expectedKey = resolveOwnerKey(state.authStatus);
      if (loadedOwnerKey !== expectedKey) return null;

      const resolvedToday = todayKey || (getToday ? getToday() : null);
      if (!resolvedToday) return null;

      const prev = getPreviousMonthCursor(resolvedToday);
      if (state.settings?.lastRecapNotifiedMonth === prev.monthKey) {
        return null;
      }

      const recap = buildMonthlyRecap({
        events: state.events,
        year: prev.year,
        monthIndex: prev.monthIndex,
      });
      if (!recap) {
        return null;
      }

      inFlight = true;
      try {
        await settingsService.setRecapNotifiedMonth(prev.monthKey);
        const alert = {
          year: prev.year,
          monthIndex: prev.monthIndex,
          monthKey: prev.monthKey,
          totalCount: recap.totalCount,
        };
        setRecapAlert(alert, settingsService.getSettings());
        return alert;
      } finally {
        inFlight = false;
      }
    },
  };
}
