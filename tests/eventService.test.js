import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventService } from '../src/services/eventService.js';
import { MemoryStorage } from '../src/storage/storagePort.js';

describe('EventService', () => {
  it('supports add, edit, star toggle, delete, and undo restore', async () => {
    const storage = new MemoryStorage();
    const service = new EventService(storage);

    const created = await service.addEvent({
      title: 'مكالمة العميل',
      category: 'work',
      dateKey: '2026-12-27',
      time: '10:30',
      isImportant: false,
    });

    const starred = await service.toggleImportant(created.id);
    assert.equal(starred.isImportant, true);

    const updated = await service.updateEvent(created.id, {
      title: 'مكالمة العميل النهائية',
      category: 'expense',
      amount: 120,
    });
    assert.equal(updated.title, 'مكالمة العميل النهائية');
    assert.equal(updated.amount, 120);
    assert.equal(updated.version, 3);

    const deletedSnapshot = await service.deleteEvent(created.id);
    assert.ok(deletedSnapshot);
    assert.equal((await service.getAllEvents()).length, 0);

    await service.restoreEvent(deletedSnapshot);
    const allAfterRestore = await service.getAllEvents();
    assert.equal(allAfterRestore.length, 1);
    assert.equal(allAfterRestore[0].title, 'مكالمة العميل النهائية');
  });

  it('computes frequent titles ordered by frequency', async () => {
    const storage = new MemoryStorage();
    const service = new EventService(storage);

    await service.addEvent({ title: 'قهوة', dateKey: '2026-12-25', time: '08:00' });
    await service.addEvent({ title: 'مشي', dateKey: '2026-12-25', time: '17:00' });
    await service.addEvent({ title: 'قهوة', dateKey: '2026-12-26', time: '08:30' });
    await service.addEvent({ title: 'قهوة', dateKey: '2026-12-27', time: '09:00' });
    await service.addEvent({ title: 'مشي', dateKey: '2026-12-27', time: '18:00' });
    await service.addEvent({ title: 'قراءة', dateKey: '2026-12-27', time: '20:00' });

    const all = await service.getAllEvents();
    const top = service.getFrequentTitles(all, 3);
    assert.deepEqual(top, ['قهوة', 'مشي', 'قراءة']);
  });

  it('builds day, week (Saturday-start), and month summaries with expense totals', async () => {
    const storage = new MemoryStorage();
    const service = new EventService(storage);

    await service.addEvent({
      title: 'إفطار عائلي',
      category: 'family',
      dateKey: '2026-12-26', // Saturday
      time: '09:00',
      isImportant: true,
    });
    await service.addEvent({
      title: 'بقالة',
      category: 'expense',
      amount: 85.5,
      dateKey: '2026-12-26',
      time: '13:00',
    });
    await service.addEvent({
      title: 'تمرين',
      category: 'health',
      dateKey: '2026-12-27', // Sunday
      time: '09:30',
    });
    await service.addEvent({
      title: 'وقود',
      category: 'expense',
      amount: 50,
      dateKey: '2026-12-27',
      time: '18:15',
      isImportant: true,
    });

    const all = await service.getAllEvents();

    // Day summary for 2026-12-27
    const day = service.buildDaySummary(all, '2026-12-27');
    assert.equal(day.totalCount, 2);
    assert.equal(day.importantEvents.length, 1);
    assert.equal(day.timelineHours.length, 2);
    assert.equal(day.expenseTotal, 50);

    // Week summary starting Saturday 2026-12-26
    const week = service.buildWeekSummary(all, '2026-12-26');
    assert.equal(week.days.length, 7);
    assert.equal(week.totalCount, 4);
    assert.equal(week.expenseTotal, 135.5);
    assert.equal(week.days[0].topEvent.title, 'إفطار عائلي');
    assert.equal(week.days[1].topEvent.title, 'وقود'); // Starred prioritized over unstarred

    // Month summary for December 2026
    const month = service.buildMonthSummary(all, 2026, 11);
    assert.equal(month.totalCount, 4);
    assert.equal(month.expenseTotal, 135.5);

    // Search with Arabic alef normalization
    const searched = service.buildDaySummary(all, '2026-12-26', { search: 'افطار' });
    assert.equal(searched.totalCount, 1);
  });
});
