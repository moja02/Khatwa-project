import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createEvent } from '../src/domain/event.js';
import { SettingsService } from '../src/services/settingsService.js';
import {
  createBackupPayload,
  mergeBackupIntoStorage,
  parseAndValidateBackup,
} from '../src/storage/backupService.js';
import { MemoryStorage } from '../src/storage/storagePort.js';

describe('backupService & reminder', () => {
  it('validates backup files and rejects corrupt or unrelated JSON', () => {
    assert.throws(() => parseAndValidateBackup(''), /EMPTY_BACKUP_FILE/);
    assert.throws(() => parseAndValidateBackup('{bad json'), /INVALID_JSON/);
    assert.throws(() => parseAndValidateBackup('{"app":"OtherApp","events":[]}'), /UNRECOGNIZED_BACKUP_APP/);
    assert.throws(() => parseAndValidateBackup('{"app":"Khatwa"}'), /MISSING_EVENTS_ARRAY/);
    assert.throws(
      () => parseAndValidateBackup('{"app":"Khatwa","events":[{"title":""}]}'),
      /CORRUPT_EVENT_RECORD/
    );
  });

  it('merges imported events without duplicating or deleting existing data', async () => {
    const existing1 = createEvent({
      id: 'id-1',
      title: 'حدث حالي',
      dateKey: '2026-12-26',
      time: '10:00',
    });
    const existing2 = createEvent({
      id: 'id-2',
      title: 'حدث خاص بالجهاز فقط',
      dateKey: '2026-12-27',
      time: '11:00',
    });

    const storage = new MemoryStorage([existing1, existing2]);

    const backupObj = createBackupPayload([
      existing1, // same id -> skipped
      createEvent({
        id: 'different-id-same-content',
        title: 'حدث خاص بالجهاز فقط',
        dateKey: '2026-12-27',
        time: '11:00',
      }), // same content signature -> skipped
      createEvent({
        id: 'id-3',
        title: 'حدث جديد من النسخة',
        category: 'expense',
        amount: 30,
        dateKey: '2026-12-25',
        time: '16:00',
      }), // new -> added
    ]);

    const parsed = parseAndValidateBackup(JSON.stringify(backupObj));
    const result = await mergeBackupIntoStorage(storage, parsed);

    assert.equal(result.addedCount, 1);
    assert.equal(result.skippedCount, 2);
    assert.equal(result.totalAfter, 3);

    const all = await storage.getAllEvents();
    assert.equal(all.length, 3);
    assert.ok(all.some((e) => e.id === 'id-2'));
    assert.ok(all.some((e) => e.id === 'id-3'));
  });

  it('triggers backup reminder after 7 days without export and clears on export', async () => {
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    const storage = new MemoryStorage([], {
      firstUseAt: eightDaysAgo,
    });
    const settings = new SettingsService(storage);
    await settings.load();

    // No events yet -> no reminder
    assert.equal(settings.shouldShowBackupReminder(0), false);
    // Has events and >7 days without backup -> show reminder
    assert.equal(settings.shouldShowBackupReminder(3), true);

    // Snooze hides reminder temporarily
    await settings.snoozeBackupReminder();
    assert.equal(settings.shouldShowBackupReminder(3), false);

    // Exporting clears reminder for another 7 days
    await settings.recordBackupExported();
    assert.equal(settings.shouldShowBackupReminder(3), false);
  });
});
