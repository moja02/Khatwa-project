export const APP_NAME = 'Khatwa';
export const APP_VERSION = '1.0.0';
export const SCHEMA_VERSION = 1;

export const CATEGORIES = Object.freeze([
  { id: 'work', colorVar: '--cat-work' },
  { id: 'family', colorVar: '--cat-family' },
  { id: 'health', colorVar: '--cat-health' },
  { id: 'expense', colorVar: '--cat-expense' },
  { id: 'other', colorVar: '--cat-other' },
]);

export const CATEGORY_IDS = Object.freeze(CATEGORIES.map((c) => c.id));
export const DEFAULT_CATEGORY = 'other';
export const EXPENSE_CATEGORY = 'expense';

export const THEME_MODES = Object.freeze({
  LIGHT: 'light',
  DARK: 'dark',
});

export const VIEWS = Object.freeze({
  DAY: 'day',
  WEEK: 'week',
  MONTH: 'month',
  SETTINGS: 'settings',
});

export const DB_CONFIG = Object.freeze({
  NAME: 'khatwa_db',
  VERSION: 1,
  STORES: {
    EVENTS: 'events',
    SETTINGS: 'settings',
  },
});

export const DEFAULT_LOCALE = 'ar';
export const WEEK_START_DAY = 6; // Saturday (0=Sun ... 6=Sat)
export const BACKUP_REMINDER_DAYS = 7;
export const UNDO_DURATION_MS = 6000;
export const MAX_QUICK_SUGGESTIONS = 5;
