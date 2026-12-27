import {
  BACKUP_REMINDER_DAYS,
  DEFAULT_LOCALE,
  THEME_MODES,
} from '../config/constants.js';

const SETTINGS_KEYS = {
  THEME: 'theme',
  LOCALE: 'locale',
  LAST_BACKUP_AT: 'lastBackupAt',
  BACKUP_REMINDER_SNOOZED_AT: 'backupReminderSnoozedAt',
  FIRST_USE_AT: 'firstUseAt',
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export class SettingsService {
  constructor(storage) {
    this.storage = storage;
    this.cache = {
      theme: THEME_MODES.LIGHT,
      locale: DEFAULT_LOCALE,
      lastBackupAt: null,
      backupReminderSnoozedAt: null,
      firstUseAt: null,
    };
  }

  async load() {
    const saved = await this.storage.getAllSettings();
    const nowIso = new Date().toISOString();

    if (!saved[SETTINGS_KEYS.FIRST_USE_AT]) {
      await this.storage.setSetting(SETTINGS_KEYS.FIRST_USE_AT, nowIso);
      saved[SETTINGS_KEYS.FIRST_USE_AT] = nowIso;
    }

    this.cache = {
      theme: saved[SETTINGS_KEYS.THEME] === THEME_MODES.DARK ? THEME_MODES.DARK : THEME_MODES.LIGHT,
      locale: saved[SETTINGS_KEYS.LOCALE] || DEFAULT_LOCALE,
      lastBackupAt: saved[SETTINGS_KEYS.LAST_BACKUP_AT] || null,
      backupReminderSnoozedAt: saved[SETTINGS_KEYS.BACKUP_REMINDER_SNOOZED_AT] || null,
      firstUseAt: saved[SETTINGS_KEYS.FIRST_USE_AT],
    };

    return { ...this.cache };
  }

  getSettings() {
    return { ...this.cache };
  }

  async setTheme(theme) {
    const next = theme === THEME_MODES.DARK ? THEME_MODES.DARK : THEME_MODES.LIGHT;
    this.cache.theme = next;
    await this.storage.setSetting(SETTINGS_KEYS.THEME, next);
    return next;
  }

  async toggleTheme() {
    return this.setTheme(this.cache.theme === THEME_MODES.DARK ? THEME_MODES.LIGHT : THEME_MODES.DARK);
  }

  async setLocale(locale) {
    this.cache.locale = locale;
    await this.storage.setSetting(SETTINGS_KEYS.LOCALE, locale);
    return locale;
  }

  async recordBackupExported(isoTimestamp = new Date().toISOString()) {
    this.cache.lastBackupAt = isoTimestamp;
    this.cache.backupReminderSnoozedAt = null;
    await this.storage.setSetting(SETTINGS_KEYS.LAST_BACKUP_AT, isoTimestamp);
    await this.storage.setSetting(SETTINGS_KEYS.BACKUP_REMINDER_SNOOZED_AT, null);
    return isoTimestamp;
  }

  async snoozeBackupReminder(isoTimestamp = new Date().toISOString()) {
    this.cache.backupReminderSnoozedAt = isoTimestamp;
    await this.storage.setSetting(SETTINGS_KEYS.BACKUP_REMINDER_SNOOZED_AT, isoTimestamp);
    return isoTimestamp;
  }

  /**
   * Returns true if >= 7 days have passed without exporting a backup
   * (and the user actually has events to back up, and hasn't snoozed within the last 24h).
   */
  shouldShowBackupReminder(eventsCount, nowMs = Date.now()) {
    if (!eventsCount || eventsCount <= 0) return false;

    const thresholdMs = BACKUP_REMINDER_DAYS * MS_PER_DAY;
    const referenceIso = this.cache.lastBackupAt || this.cache.firstUseAt;
    if (!referenceIso) return false;

    const referenceMs = new Date(referenceIso).getTime();
    if (Number.isNaN(referenceMs) || nowMs - referenceMs < thresholdMs) {
      return false;
    }

    if (this.cache.backupReminderSnoozedAt) {
      const snoozedMs = new Date(this.cache.backupReminderSnoozedAt).getTime();
      if (!Number.isNaN(snoozedMs) && nowMs - snoozedMs < MS_PER_DAY) {
        return false;
      }
    }

    return true;
  }
}
