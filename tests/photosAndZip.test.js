import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createEvent, validateImportedEvent } from '../src/domain/event.js';
import { EventService } from '../src/services/eventService.js';
import {
  createZipBackupBytes,
  mergeBackupIntoStorage,
  parseAndValidateZipBackup,
} from '../src/storage/backupService.js';
import { MemoryStorage } from '../src/storage/storagePort.js';
import { calculateScaledDimensions } from '../src/utils/imageCompressor.js';
import { createZipBytes, parseZipBytes } from '../src/utils/zip.js';

describe('Photos, 1600px compression math, summaries & ZIP backup', () => {
  it('scales image dimensions so the longest side never exceeds 1600px', () => {
    assert.deepEqual(calculateScaledDimensions(4000, 3000, 1600), { width: 1600, height: 1200 });
    assert.deepEqual(calculateScaledDimensions(2000, 4000, 1600), { width: 800, height: 1600 });
    assert.deepEqual(calculateScaledDimensions(1200, 900, 1600), { width: 1200, height: 900 });
    assert.throws(() => calculateScaledDimensions(0, 100), /INVALID_IMAGE_DIMENSIONS/);
  });

  it('allows photo-only events without text while rejecting empty events', () => {
    const photoOnly = createEvent({
      title: '',
      photoId: '11111111-1111-4111-8111-111111111111',
      dateKey: '2026-12-27',
      time: '12:00',
    });
    assert.equal(photoOnly.title, '');
    assert.equal(photoOnly.photoId, '11111111-1111-4111-8111-111111111111');

    assert.throws(() => createEvent({ title: '   ', photoId: null }), /Event title or photo is required/);

    const validImported = validateImportedEvent({
      title: '',
      photoId: '11111111-1111-4111-8111-111111111111',
      dateKey: '2026-12-27',
      time: '12:00',
    });
    assert.ok(validImported);
    assert.equal(validImported.photoId, '11111111-1111-4111-8111-111111111111');
  });

  it('picks featuredPhotoId in Week and Month summaries prioritizing starred events', async () => {
    const storage = new MemoryStorage();
    const service = new EventService(storage);

    await service.addEvent({
      title: 'صورة عادية',
      photoId: 'photo-normal',
      dateKey: '2026-12-27',
      time: '09:00',
      isImportant: false,
    });
    await service.addEvent({
      title: 'صورة مهمة',
      photoId: 'photo-star',
      dateKey: '2026-12-27',
      time: '15:00',
      isImportant: true,
    });

    const all = await service.getAllEvents();
    const week = service.buildWeekSummary(all, '2026-12-26');
    const sunday = week.days.find((d) => d.dateKey === '2026-12-27');
    assert.equal(sunday.featuredPhotoId, 'photo-star');

    const month = service.buildMonthSummary(all, 2026, 11);
    const cell = month.weeks.flatMap((w) => w.days).find((c) => c.dateKey === '2026-12-27');
    assert.equal(cell.featuredPhotoId, 'photo-star');
  });

  it('creates and parses standard ZIP archives with UTF-8 filenames and binary data', async () => {
    const payloadA = new TextEncoder().encode('مرحبا خطوة');
    const payloadB = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

    const zipBytes = createZipBytes([
      { name: 'backup.json', data: payloadA },
      { name: 'photos/صورة-1.jpg', data: payloadB },
    ]);

    const parsed = await parseZipBytes(zipBytes);
    assert.deepEqual(parsed.get('backup.json'), payloadA);
    assert.deepEqual(parsed.get('photos/صورة-1.jpg'), payloadB);
  });

  it('exports and imports ZIP backup including events and photos without duplicates', async () => {
    const photoId = '22222222-2222-4222-8222-222222222222';
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 10, 20, 30, 40]);

    const evtWithPhoto = createEvent({
      id: '33333333-3333-4333-8333-333333333333',
      title: '',
      photoId,
      dateKey: '2026-12-27',
      time: '16:20',
    });

    const sourceStorage = new MemoryStorage([evtWithPhoto], {}, [
      {
        id: photoId,
        bytes: fakeJpeg,
        mimeType: 'image/jpeg',
        width: 1600,
        height: 1200,
        sizeBytes: fakeJpeg.length,
      },
    ]);

    const zipBytes = await createZipBackupBytes(
      await sourceStorage.getAllEvents(),
      await sourceStorage.getAllPhotos(),
      { theme: 'light', locale: 'ar' }
    );

    // Import into a target storage that already has one unrelated event
    const existingLocal = createEvent({
      id: '44444444-4444-4444-8444-444444444444',
      title: 'حدث موجود مسبقاً',
      dateKey: '2026-12-26',
      time: '10:00',
    });
    const targetStorage = new MemoryStorage([existingLocal]);

    const validatedZip = await parseAndValidateZipBackup(zipBytes);
    const mergeRes = await mergeBackupIntoStorage(targetStorage, validatedZip);

    assert.equal(mergeRes.addedCount, 1);
    assert.equal(mergeRes.addedPhotosCount, 1);
    assert.equal(mergeRes.totalAfter, 2);

    const restoredPhoto = await targetStorage.getPhoto(photoId);
    assert.ok(restoredPhoto);
    assert.equal(restoredPhoto.width, 1600);
    assert.equal(restoredPhoto.sizeBytes, fakeJpeg.length);
    const stats = await targetStorage.getPhotosStats();
    assert.equal(stats.count, 1);
    assert.equal(stats.totalBytes, fakeJpeg.length);

    // Re-importing the exact same ZIP does not duplicate events or photos
    const secondMerge = await mergeBackupIntoStorage(targetStorage, validatedZip);
    assert.equal(secondMerge.addedCount, 0);
    assert.equal(secondMerge.addedPhotosCount, 0);
    assert.equal(secondMerge.skippedCount, 1);
  });
});
