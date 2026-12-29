import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createEvent, validateImportedEvent } from '../src/domain/event.js';

describe('event domain model', () => {
  it('creates an event with defaults and sync-ready metadata', () => {
    const evt = createEvent({
      title: '  شرب القهوة  ',
      dateKey: '2026-12-27',
      time: '09:15',
    });

    assert.ok(evt.id);
    assert.equal(evt.title, 'شرب القهوة');
    assert.equal(evt.category, 'other');
    assert.equal(evt.amount, null);
    assert.equal(evt.isImportant, false);
    assert.equal(evt.syncStatus, 'local');
    assert.equal(evt.version, 1);
  });

  it('keeps optional amount only for expense category', () => {
    const expense = createEvent({
      title: 'غداء',
      category: 'expense',
      amount: '45.5',
      dateKey: '2026-12-27',
      time: '14:00',
    });
    assert.equal(expense.amount, 45.5);

    const expenseNoAmount = createEvent({
      title: 'شراء سريع',
      category: 'expense',
      dateKey: '2026-12-27',
      time: '15:00',
    });
    assert.equal(expenseNoAmount.amount, null);

    const nonExpense = createEvent({
      title: 'اجتماع',
      category: 'work',
      amount: 100,
      dateKey: '2026-12-27',
      time: '10:00',
    });
    assert.equal(nonExpense.amount, null);
  });

  it('supports reading and entertainment categories cleanly with icons and Arabic labels', () => {
    const readingEvt = createEvent({
      title: 'قراءة كتاب',
      category: 'reading',
      dateKey: '2026-12-30',
      time: '18:00',
    });
    const entertainmentEvt = createEvent({
      title: 'مشاهدة فيلم',
      category: 'entertainment',
      dateKey: '2026-12-30',
      time: '21:00',
    });

    assert.equal(readingEvt.category, 'reading');
    assert.equal(entertainmentEvt.category, 'entertainment');
  });

  it('rejects empty titles and invalid imported records', () => {
    assert.throws(() => createEvent({ title: '   ' }));
    assert.equal(validateImportedEvent(null), null);
    assert.equal(validateImportedEvent({ title: 'اختبار', dateKey: 'bad', time: '10:00' }), null);
    assert.equal(validateImportedEvent({ title: 'اختبار', dateKey: '2026-12-27', time: '99:00' }), null);
    assert.equal(
      validateImportedEvent({
        title: 'مصروف',
        category: 'expense',
        amount: -10,
        dateKey: '2026-12-27',
        time: '10:00',
      }),
      null
    );
  });
});
