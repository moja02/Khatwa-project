import {
  CATEGORY_IDS,
  DEFAULT_CATEGORY,
  EXPENSE_CATEGORY,
} from '../config/constants.js';
import {
  combineDateAndTime,
  getCurrentTimeString,
  getTodayKey,
  isValidTimeString,
  parseLocalDateKey,
} from '../utils/dateUtils.js';

export function generateEventId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizeAmount(rawAmount, category) {
  if (category !== EXPENSE_CATEGORY) return null;
  if (rawAmount === null || rawAmount === undefined || rawAmount === '') return null;
  const num = typeof rawAmount === 'number' ? rawAmount : Number(String(rawAmount).trim());
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100) / 100;
}

export function isValidDateKey(dateKey) {
  if (typeof dateKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return false;
  try {
    const parsed = parseLocalDateKey(dateKey);
    const [y, m, d] = dateKey.split('-').map(Number);
    return parsed.getFullYear() === y && parsed.getMonth() === m - 1 && parsed.getDate() === d;
  } catch {
    return false;
  }
}

/**
 * Creates a normalized Event entity ready for local storage and future cloud sync.
 */
export function createEvent(input) {
  const title = typeof input?.title === 'string' ? input.title.trim() : '';
  if (!title) {
    throw new Error('Event title is required');
  }

  const category = CATEGORY_IDS.includes(input?.category) ? input.category : DEFAULT_CATEGORY;
  const dateKey = isValidDateKey(input?.dateKey) ? input.dateKey : getTodayKey();
  const time = isValidTimeString(input?.time) ? input.time : getCurrentTimeString();
  const isImportant = Boolean(input?.isImportant);
  const amount = normalizeAmount(input?.amount, category);

  const nowIso = new Date().toISOString();
  const timestamp = combineDateAndTime(dateKey, time);

  return {
    id: typeof input?.id === 'string' && input.id.trim() ? input.id.trim() : generateEventId(),
    title,
    category,
    amount,
    dateKey,
    time,
    timestamp,
    isImportant,
    createdAt: typeof input?.createdAt === 'string' ? input.createdAt : nowIso,
    updatedAt: typeof input?.updatedAt === 'string' ? input.updatedAt : nowIso,
    // Sync & multi-account readiness
    userId: input?.userId ?? null,
    syncStatus: input?.syncStatus ?? 'local',
    version: Number.isInteger(input?.version) && input.version > 0 ? input.version : 1,
  };
}

/**
 * Validates and normalizes an untrusted event record (e.g. from JSON backup import).
 */
export function validateImportedEvent(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.title !== 'string' || !raw.title.trim()) return null;
  if (!isValidDateKey(raw.dateKey)) return null;
  if (!isValidTimeString(raw.time)) return null;

  const category = CATEGORY_IDS.includes(raw.category) ? raw.category : DEFAULT_CATEGORY;
  let amount = null;
  if (category === EXPENSE_CATEGORY && raw.amount !== null && raw.amount !== undefined && raw.amount !== '') {
    const parsedAmt = Number(raw.amount);
    if (!Number.isFinite(parsedAmt) || parsedAmt < 0) return null;
    amount = Math.round(parsedAmt * 100) / 100;
  }

  return createEvent({
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : generateEventId(),
    title: raw.title,
    category,
    amount,
    dateKey: raw.dateKey,
    time: raw.time,
    isImportant: Boolean(raw.isImportant),
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : undefined,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
    userId: raw.userId ?? null,
    syncStatus: 'local',
    version: Number.isInteger(raw.version) && raw.version > 0 ? raw.version : 1,
  });
}
