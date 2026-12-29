import { EXPENSE_CATEGORY, MAX_QUICK_SUGGESTIONS } from '../config/constants.js';
import { createEvent } from '../domain/event.js';
import {
  getHourFromTime,
  getMonthGrid,
  getWeekDays,
} from '../utils/dateUtils.js';
import { LocalOnlySyncService } from './syncPort.js';

function normalizeSearchText(text) {
  return String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u065F]/g, '');
}

function sumExpenses(events) {
  let total = 0;
  for (const evt of events) {
    if (evt.category === EXPENSE_CATEGORY && typeof evt.amount === 'number' && Number.isFinite(evt.amount)) {
      total += evt.amount;
    }
  }
  return Math.round(total * 100) / 100;
}

function sortEventsChronologically(events) {
  return [...events].sort((a, b) => {
    if (a.dateKey !== b.dateKey) return a.dateKey < b.dateKey ? -1 : 1;
    if (a.time !== b.time) return a.time < b.time ? -1 : 1;
    return a.createdAt < b.createdAt ? -1 : 1;
  });
}

function getHeatmapLevel(count) {
  if (count <= 0) return 0;
  if (count <= 2) return 1;
  if (count <= 4) return 2;
  return 3;
}

export class EventService {
  constructor(storage, syncService = new LocalOnlySyncService()) {
    this.storage = storage;
    this.syncService = syncService;
    this.activeUserId = undefined;
  }

  setActiveUserId(userId) {
    this.activeUserId = userId || null;
  }

  async resolveOwnerId(explicitOwnerId) {
    if (explicitOwnerId !== undefined) return explicitOwnerId ?? null;
    if (this.activeUserId !== undefined) return this.activeUserId ?? null;
    const auth = await this.syncService.getAuthStatus().catch(() => ({ authenticated: false, userId: null }));
    return auth.authenticated ? auth.userId : null;
  }

  async getAllEvents(ownerId = undefined) {
    const targetOwner = await this.resolveOwnerId(ownerId);
    const events = await this.storage.getAllEvents();
    return sortEventsChronologically(
      events.filter((e) => !e.deletedAt && (e.userId ?? null) === targetOwner)
    );
  }

  async getUnlinkedGuestEvents() {
    const events = await this.storage.getAllEvents();
    return sortEventsChronologically(
      events.filter((e) => !e.deletedAt && (e.userId ?? null) === null)
    );
  }

  async linkGuestDataToUser(userId) {
    if (!userId) throw new Error('Target userId is required');
    const allEvents = await this.storage.getAllEvents();
    const guestEvents = allEvents.filter((e) => !e.deletedAt && (e.userId ?? null) === null);
    const linkedPhotoIds = new Set();

    for (const evt of guestEvents) {
      if (evt.photoId) linkedPhotoIds.add(evt.photoId);
      await this.storage.putEvent({
        ...evt,
        userId,
        syncStatus: 'pending',
        previouslySynced: false,
        updatedAt: new Date().toISOString(),
      });
    }

    if (linkedPhotoIds.size > 0 && typeof this.storage.getPhoto === 'function') {
      for (const pid of linkedPhotoIds) {
        const photo = await this.storage.getPhoto(pid);
        if (photo && (photo.userId ?? null) === null) {
          await this.storage.putPhoto({ ...photo, userId });
        }
      }
    }

    return guestEvents.length;
  }

  filterEvents(events, { search = '', category = 'all' } = {}) {
    const query = normalizeSearchText(search);
    return events.filter((evt) => {
      if (evt.deletedAt) return false;
      if (category && category !== 'all' && evt.category !== category) {
        return false;
      }
      if (query && !normalizeSearchText(evt.title).includes(query)) {
        return false;
      }
      return true;
    });
  }

  async addEvent(input) {
    const ownerId =
      input?.userId !== undefined ? input.userId ?? null : await this.resolveOwnerId(undefined);
    const event = createEvent({
      ...input,
      userId: ownerId,
      syncStatus: ownerId ? 'pending' : 'local',
      previouslySynced: Boolean(input?.previouslySynced),
      deletedAt: null,
    });
    await this.storage.putEvent(event);
    await this.syncService.markDirty(event.id);
    return event;
  }

  async updateEvent(id, patch) {
    const existing = await this.storage.getEvent(id);
    if (!existing) {
      throw new Error(`Event not found: ${id}`);
    }
    const ownerId = await this.resolveOwnerId(undefined);
    if ((existing.userId ?? null) !== ownerId) {
      throw new Error('FORBIDDEN_EVENT_ACCESS');
    }

    const updated = createEvent({
      ...existing,
      ...patch,
      id: existing.id,
      userId: existing.userId ?? ownerId,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
      deletedAt: patch.deletedAt !== undefined ? patch.deletedAt : existing.deletedAt,
      syncStatus: ownerId ? 'pending' : 'local',
      previouslySynced: Boolean(existing.previouslySynced || existing.syncStatus === 'synced'),
      version: (existing.version || 1) + 1,
    });
    await this.storage.putEvent(updated);
    await this.syncService.markDirty(updated.id);
    return updated;
  }

  async toggleImportant(id) {
    const existing = await this.storage.getEvent(id);
    if (!existing) {
      throw new Error(`Event not found: ${id}`);
    }
    return this.updateEvent(id, { isImportant: !existing.isImportant });
  }

  async deleteEvent(id) {
    const existing = await this.storage.getEvent(id);
    if (!existing) return null;

    const ownerId = await this.resolveOwnerId(undefined);
    if ((existing.userId ?? null) !== ownerId) {
      throw new Error('FORBIDDEN_EVENT_ACCESS');
    }

    if (existing.syncStatus === 'synced' || existing.previouslySynced || existing.userId) {
      const tombstone = {
        ...existing,
        deletedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        syncStatus: 'deleted',
        previouslySynced: Boolean(existing.previouslySynced || existing.syncStatus === 'synced'),
        version: (existing.version || 1) + 1,
      };
      await this.storage.putEvent(tombstone);
      await this.syncService.markDeleted(id);
    } else {
      await this.storage.deleteEvent(id);
    }
    return existing;
  }

  async restoreEvent(snapshot) {
    if (!snapshot || !snapshot.id) {
      throw new Error('Invalid event snapshot for restore');
    }
    const ownerId = await this.resolveOwnerId(undefined);
    if ((snapshot.userId ?? null) !== ownerId) {
      throw new Error('FORBIDDEN_EVENT_ACCESS');
    }

    const restored = createEvent({
      ...snapshot,
      deletedAt: null,
      syncStatus: ownerId ? 'pending' : 'local',
      previouslySynced: Boolean(snapshot.previouslySynced || snapshot.syncStatus === 'synced'),
      updatedAt: new Date().toISOString(),
      version: (snapshot.version || 1) + 1,
    });
    await this.storage.putEvent(restored);
    await this.syncService.markDirty(restored.id);
    return restored;
  }

  /**
   * Returns most frequent event titles across history for 1-tap quick fill.
   */
  getFrequentTitles(events, limit = MAX_QUICK_SUGGESTIONS) {
    const counts = new Map();
    for (const evt of events) {
      if (evt.deletedAt) continue;
      const title = typeof evt.title === 'string' ? evt.title.trim() : '';
      if (!title) continue;
      const prev = counts.get(title) || { title, count: 0, lastTs: 0 };
      prev.count += 1;
      prev.lastTs = Math.max(prev.lastTs, evt.timestamp || 0);
      counts.set(title, prev);
    }

    return Array.from(counts.values())
      .sort((a, b) => {
        if (b.count !== a.count) return b.count - a.count;
        return b.lastTs - a.lastTs;
      })
      .slice(0, limit)
      .map((item) => item.title);
  }

  async cleanupOrphanedPhotos() {
    if (typeof this.storage.getAllPhotos !== 'function') return 0;
    const [events, photos] = await Promise.all([
      this.storage.getAllEvents(),
      this.storage.getAllPhotos(),
    ]);
    const referenced = new Set(events.map((e) => e.photoId).filter(Boolean));
    let removed = 0;
    for (const photo of photos) {
      if (!referenced.has(photo.id)) {
        await this.storage.deletePhoto(photo.id);
        removed += 1;
      }
    }
    return removed;
  }

  buildDaySummary(allEvents, dateKey, filters = {}) {
    const filtered = this.filterEvents(allEvents, filters);
    const dayEvents = sortEventsChronologically(
      filtered.filter((evt) => evt.dateKey === dateKey)
    );

    const importantEvents = dayEvents.filter((evt) => evt.isImportant);

    const hourMap = new Map();
    for (const evt of dayEvents) {
      const hour = getHourFromTime(evt.time);
      if (!hourMap.has(hour)) hourMap.set(hour, []);
      hourMap.get(hour).push(evt);
    }

    const timelineHours = Array.from(hourMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([hour, events]) => ({ hour, events }));

    return {
      dateKey,
      events: dayEvents,
      importantEvents,
      timelineHours,
      totalCount: dayEvents.length,
      expenseTotal: sumExpenses(dayEvents),
    };
  }

  buildWeekSummary(allEvents, weekStartKey, filters = {}) {
    const filtered = this.filterEvents(allEvents, filters);
    const daysKeys = getWeekDays(weekStartKey);
    const byDate = new Map(daysKeys.map((k) => [k, []]));

    for (const evt of filtered) {
      if (byDate.has(evt.dateKey)) {
        byDate.get(evt.dateKey).push(evt);
      }
    }

    let totalCount = 0;
    let expenseTotal = 0;

    const days = daysKeys.map((dateKey) => {
      const dayEvents = sortEventsChronologically(byDate.get(dateKey) || []);
      const importantList = dayEvents.filter((e) => e.isImportant);
      const topEvent = importantList[0] || dayEvents[0] || null;
      const photoEvents = dayEvents.filter((e) => e.photoId);
      const featuredPhotoId =
        (photoEvents.find((e) => e.isImportant) || photoEvents[0])?.photoId || null;
      const dayExpenses = sumExpenses(dayEvents);
      totalCount += dayEvents.length;
      expenseTotal += dayExpenses;

      return {
        dateKey,
        count: dayEvents.length,
        hasImportant: importantList.length > 0,
        topEvent,
        featuredPhotoId,
        expenseTotal: dayExpenses,
      };
    });

    return {
      weekStartKey,
      weekEndKey: daysKeys[6],
      days,
      totalCount,
      expenseTotal: Math.round(expenseTotal * 100) / 100,
    };
  }

  buildMonthSummary(allEvents, year, monthIndex, filters = {}) {
    const filtered = this.filterEvents(allEvents, filters);
    const grid = getMonthGrid(year, monthIndex);

    const byDate = new Map();
    for (const evt of filtered) {
      if (!byDate.has(evt.dateKey)) byDate.set(evt.dateKey, []);
      byDate.get(evt.dateKey).push(evt);
    }

    let monthTotalCount = 0;
    let monthExpenseTotal = 0;

    const weeks = grid.map((weekCells, idx) => {
      let weekCount = 0;
      let weekImportant = 0;
      let weekExpenses = 0;
      const catCounts = new Map();
      const inMonthDays = [];

      const days = weekCells.map((cell) => {
        const dayEvents = byDate.get(cell.dateKey) || [];
        const count = dayEvents.length;
        const hasImportant = dayEvents.some((e) => e.isImportant);
        const photoEvents = dayEvents.filter((e) => e.photoId);
        const featuredPhotoId =
          (photoEvents.find((e) => e.isImportant) || photoEvents[0])?.photoId || null;

        if (cell.inCurrentMonth) {
          inMonthDays.push(cell.dateKey);
          weekCount += count;
          weekImportant += dayEvents.filter((e) => e.isImportant).length;
          weekExpenses += sumExpenses(dayEvents);
          for (const evt of dayEvents) {
            catCounts.set(evt.category, (catCounts.get(evt.category) || 0) + 1);
          }
        }

        return {
          ...cell,
          count,
          level: getHeatmapLevel(count),
          hasImportant,
          featuredPhotoId,
        };
      });

      let topCategory = null;
      let topCatCount = 0;
      for (const [cat, c] of catCounts.entries()) {
        if (c > topCatCount) {
          topCatCount = c;
          topCategory = cat;
        }
      }

      monthTotalCount += weekCount;
      monthExpenseTotal += weekExpenses;

      return {
        weekNumber: idx + 1,
        startKey: inMonthDays[0] || weekCells[0].dateKey,
        endKey: inMonthDays[inMonthDays.length - 1] || weekCells[6].dateKey,
        days,
        totalCount: weekCount,
        importantCount: weekImportant,
        topCategory,
        expenseTotal: Math.round(weekExpenses * 100) / 100,
      };
    });

    return {
      year,
      monthIndex,
      weeks,
      totalCount: monthTotalCount,
      expenseTotal: Math.round(monthExpenseTotal * 100) / 100,
    };
  }
}
