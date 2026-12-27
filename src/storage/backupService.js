import { APP_NAME, APP_VERSION, SCHEMA_VERSION } from '../config/constants.js';
import { validateImportedEvent } from '../domain/event.js';

function getEventSignature(evt) {
  const amt = evt.amount === null || evt.amount === undefined ? '' : String(evt.amount);
  return `${evt.title.trim()}|${evt.dateKey}|${evt.time}|${evt.category}|${amt}|${evt.isImportant ? 1 : 0}`;
}

export function createBackupPayload(events, settings = {}) {
  const activeEvents = events.filter((e) => !e.deletedAt);
  return {
    app: APP_NAME,
    appVersion: APP_VERSION,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    eventsCount: activeEvents.length,
    events: activeEvents.map((e) => ({ ...e })),
    settings: {
      theme: settings.theme,
      locale: settings.locale,
    },
  };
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
    settings: parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {},
  };
}

/**
 * Merges validated backup events into storage without duplicating or deleting existing records.
 */
export async function mergeBackupIntoStorage(storage, backupPayload) {
  const existingEvents = (await storage.getAllEvents()).filter((e) => !e.deletedAt);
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
    toInsert.push(candidate);
  }

  if (toInsert.length > 0) {
    await storage.bulkPutEvents(toInsert);
  }

  return {
    addedCount: toInsert.length,
    skippedCount,
    totalAfter: existingEvents.length + toInsert.length,
  };
}
