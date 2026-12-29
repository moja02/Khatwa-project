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
  TOUR_COMPLETED: 'tourCompleted',
  LAST_RECAP_NOTIFIED_MONTH: 'lastRecapNotifiedMonth',
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export class SettingsService {
  constructor(storage) {
    this.storage = storage;
    this.activeUserId = null;
    this.cache = {
      theme: THEME_MODES.LIGHT,
      locale: DEFAULT_LOCALE,
      lastBackupAt: null,
      backupReminderSnoozedAt: null,
      firstUseAt: null,
      tourCompleted: false,
      lastRecapNotifiedMonth: null,
    };
  }

  getScopePrefix(userId = this.activeUserId) {
    return `scope::${userId || 'guest'}::`;
  }

  scopedKey(key, userId = this.activeUserId) {
    return `${this.getScopePrefix(userId)}${key}`;
  }

  async load(userId = null) {
    this.activeUserId = userId || null;
    const saved = await this.storage.getAllSettings();
    const nowIso = new Date().toISOString();

    const prefix = this.getScopePrefix(this.activeUserId);

    // Non-destructive migration from legacy unscoped settings if this scope has not been initialized yet
    const hasScopedData = Object.keys(saved).some((k) => k.startsWith(prefix));
    if (!hasScopedData) {
      for (const k of Object.values(SETTINGS_KEYS)) {
        if (saved[k] !== undefined && saved[k] !== null) {
          const targetKey = `${prefix}${k}`;
          await this.storage.setSetting(targetKey, saved[k]);
          saved[targetKey] = saved[k];
        }
      }
    }

    const firstUseKey = this.scopedKey(SETTINGS_KEYS.FIRST_USE_AT);
    if (!saved[firstUseKey]) {
      await this.storage.setSetting(firstUseKey, nowIso);
      saved[firstUseKey] = nowIso;
    }

    const themeVal = saved[this.scopedKey(SETTINGS_KEYS.THEME)];
    const localeVal = saved[this.scopedKey(SETTINGS_KEYS.LOCALE)];
    const lastBackupVal = saved[this.scopedKey(SETTINGS_KEYS.LAST_BACKUP_AT)];
    const snoozedVal = saved[this.scopedKey(SETTINGS_KEYS.BACKUP_REMINDER_SNOOZED_AT)];
    const tourCompletedVal = saved[this.scopedKey(SETTINGS_KEYS.TOUR_COMPLETED)];
    const lastRecapMonthVal = saved[this.scopedKey(SETTINGS_KEYS.LAST_RECAP_NOTIFIED_MONTH)];

    this.cache = {
      theme: themeVal === THEME_MODES.DARK ? THEME_MODES.DARK : THEME_MODES.LIGHT,
      locale: localeVal || DEFAULT_LOCALE,
      lastBackupAt: lastBackupVal || null,
      backupReminderSnoozedAt: snoozedVal || null,
      firstUseAt: saved[firstUseKey],
      tourCompleted: Boolean(tourCompletedVal),
      lastRecapNotifiedMonth: lastRecapMonthVal || null,
    };

    return { ...this.cache };
  }

  getSettings() {
    return { ...this.cache };
  }

  async setTourCompleted(completed = true) {
    const next = Boolean(completed);
    this.cache.tourCompleted = next;
    await this.storage.setSetting(this.scopedKey(SETTINGS_KEYS.TOUR_COMPLETED), next);
    return next;
  }

  async setRecapNotifiedMonth(monthKey) {
    const next = monthKey || null;
    this.cache.lastRecapNotifiedMonth = next;
    await this.storage.setSetting(this.scopedKey(SETTINGS_KEYS.LAST_RECAP_NOTIFIED_MONTH), next);
    return next;
  }

  async setTheme(theme) {
    const next = theme === THEME_MODES.DARK ? THEME_MODES.DARK : THEME_MODES.LIGHT;
    this.cache.theme = next;
    await this.storage.setSetting(this.scopedKey(SETTINGS_KEYS.THEME), next);
    return next;
  }

  async toggleTheme() {
    return this.setTheme(this.cache.theme === THEME_MODES.DARK ? THEME_MODES.LIGHT : THEME_MODES.DARK);
  }

  async setLocale(locale) {
    this.cache.locale = locale;
    await this.storage.setSetting(this.scopedKey(SETTINGS_KEYS.LOCALE), locale);
    return locale;
  }

  async recordBackupExported(isoTimestamp = new Date().toISOString()) {
    this.cache.lastBackupAt = isoTimestamp;
    this.cache.backupReminderSnoozedAt = null;
    await this.storage.setSetting(this.scopedKey(SETTINGS_KEYS.LAST_BACKUP_AT), isoTimestamp);
    await this.storage.setSetting(this.scopedKey(SETTINGS_KEYS.BACKUP_REMINDER_SNOOZED_AT), null);
    return isoTimestamp;
  }

  async snoozeBackupReminder(isoTimestamp = new Date().toISOString()) {
    this.cache.backupReminderSnoozedAt = isoTimestamp;
    await this.storage.setSetting(
      this.scopedKey(SETTINGS_KEYS.BACKUP_REMINDER_SNOOZED_AT),
      isoTimestamp
    );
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
