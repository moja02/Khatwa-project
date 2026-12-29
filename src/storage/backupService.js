import { APP_NAME, APP_VERSION, SCHEMA_VERSION } from '../config/constants.js';
import { validateImportedEvent } from '../domain/event.js';
import { createZipBytes, parseZipBytes } from '../utils/zip.js';

function getEventSignature(evt) {
  const amt = evt.amount === null || evt.amount === undefined ? '' : String(evt.amount);
  const pid = evt.photoId || '';
  return `${evt.title.trim()}|${pid}|${evt.dateKey}|${evt.time}|${evt.category}|${amt}|${evt.isImportant ? 1 : 0}`;
}

function extensionFromMime(mimeType) {
  if (mimeType === 'image/png') return 'png';
  if (mimeType === 'image/webp') return 'webp';
  return 'jpg';
}

function mimeFromFilename(name) {
  const lower = name.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

export function createBackupPayload(events, settings = {}, photoManifest = {}) {
  const activeEvents = events.filter((e) => !e.deletedAt);
  return {
    app: APP_NAME,
    appVersion: APP_VERSION,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    eventsCount: activeEvents.length,
    events: activeEvents.map((e) => ({ ...e })),
    photoManifest,
    settings: {
      theme: settings.theme,
      locale: settings.locale,
    },
  };
}

export async function createZipBackupBytes(events, photos = [], settings = {}) {
  const activeEvents = events.filter((e) => !e.deletedAt);
  const neededPhotoIds = new Set(activeEvents.map((e) => e.photoId).filter(Boolean));

  const photoManifest = {};
  const entries = [];

  for (const photo of photos) {
    if (!photo?.id || !neededPhotoIds.has(photo.id)) continue;
    const mimeType = photo.mimeType || photo.blob?.type || 'image/jpeg';
    const ext = extensionFromMime(mimeType);
    const filename = `photos/${photo.id}.${ext}`;

    let bytes;
    if (photo.bytes instanceof Uint8Array) {
      bytes = photo.bytes;
    } else if (photo.blob && typeof photo.blob.arrayBuffer === 'function') {
      bytes = new Uint8Array(await photo.blob.arrayBuffer());
    } else {
      continue;
    }

    photoManifest[photo.id] = {
      file: filename,
      mimeType,
      width: photo.width || null,
      height: photo.height || null,
      sizeBytes: bytes.length,
    };
    entries.push({ name: filename, data: bytes });
  }

  const payload = createBackupPayload(activeEvents, settings, photoManifest);
  const jsonBytes = new TextEncoder().encode(JSON.stringify(payload, null, 2));

  return createZipBytes([{ name: 'backup.json', data: jsonBytes }, ...entries]);
}

export function parseAndValidateBackup(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new Error('EMPTY_BACKUP_FILE');
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('INVALID_JSON');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('INVALID_BACKUP_ROOT');
  }

  if (parsed.app !== undefined && parsed.app !== APP_NAME) {
    throw new Error('UNRECOGNIZED_BACKUP_APP');
  }

  if (!Array.isArray(parsed.events)) {
    throw new Error('MISSING_EVENTS_ARRAY');
  }

  const validEvents = [];
  for (const item of parsed.events) {
    const validated = validateImportedEvent(item);
    if (!validated) {
      throw new Error('CORRUPT_EVENT_RECORD');
    }
    validEvents.push(validated);
  }

  return {
    schemaVersion: parsed.schemaVersion || SCHEMA_VERSION,
    exportedAt: parsed.exportedAt || null,
    events: validEvents,
    photoManifest:
      parsed.photoManifest && typeof parsed.photoManifest === 'object' ? parsed.photoManifest : {},
    settings: parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {},
  };
}

export async function parseAndValidateZipBackup(zipBufferOrBytes) {
  const filesMap = await parseZipBytes(zipBufferOrBytes);
  const jsonEntry = filesMap.get('backup.json');
  if (!jsonEntry) {
    throw new Error('MISSING_BACKUP_JSON_IN_ZIP');
  }

  const jsonText = new TextDecoder().decode(jsonEntry);
  const validated = parseAndValidateBackup(jsonText);

  const photos = [];
  const referencedIds = new Set(validated.events.map((e) => e.photoId).filter(Boolean));

  for (const photoId of referencedIds) {
    const meta = validated.photoManifest[photoId];
    let matchedName = meta?.file && filesMap.has(meta.file) ? meta.file : null;
    if (!matchedName) {
      for (const candidateName of filesMap.keys()) {
        if (candidateName.startsWith(`photos/${photoId}.`)) {
          matchedName = candidateName;
          break;
        }
      }
    }
    if (!matchedName) continue;

    const bytes = filesMap.get(matchedName);
    const mimeType = meta?.mimeType || mimeFromFilename(matchedName);
    photos.push({
      id: photoId,
      bytes,
      mimeType,
      width: meta?.width || null,
      height: meta?.height || null,
      sizeBytes: bytes.length,
    });
  }

  return {
    ...validated,
    photos,
  };
}

/**
 * Merges validated backup events into storage without duplicating or deleting existing records.
 */
export async function mergeBackupIntoStorage(storage, backupPayload, { ownerId = null } = {}) {
  const normalizedOwner = ownerId ?? null;
  const existingEvents = (await storage.getAllEvents()).filter(
    (e) => !e.deletedAt && (e.userId ?? null) === normalizedOwner
  );
  const existingIds = new Set(existingEvents.map((e) => e.id));
  const existingSignatures = new Set(existingEvents.map(getEventSignature));

  const toInsert = [];
  let skippedCount = 0;

  for (const candidate of backupPayload.events) {
    const sig = getEventSignature(candidate);
    if (existingIds.has(candidate.id) || existingSignatures.has(sig)) {
      skippedCount += 1;
      continue;
    }
    existingIds.add(candidate.id);
    existingSignatures.add(sig);
    toInsert.push({
      ...candidate,
      userId: normalizedOwner,
      syncStatus: normalizedOwner ? 'pending' : 'local',
    });
  }

  if (toInsert.length > 0) {
    await storage.bulkPutEvents(toInsert);
  }

  let addedPhotosCount = 0;
  if (Array.isArray(backupPayload.photos) && typeof storage.putPhoto === 'function') {
    for (const photo of backupPayload.photos) {
      const existingPhoto = await storage.getPhoto(photo.id);
      if (existingPhoto) continue;
      const blob =
        typeof Blob !== 'undefined' ? new Blob([photo.bytes], { type: photo.mimeType }) : null;
      await storage.putPhoto({
        id: photo.id,
        blob,
        mimeType: photo.mimeType,
        width: photo.width,
        height: photo.height,
        sizeBytes: photo.sizeBytes,
        userId: normalizedOwner,
        createdAt: new Date().toISOString(),
      });
      addedPhotosCount += 1;
    }
  }

  return {
    addedCount: toInsert.length,
    skippedCount,
    addedPhotosCount,
    totalAfter: existingEvents.length + toInsert.length,
  };
}
