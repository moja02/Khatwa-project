import { DEFAULT_LOCALE } from '../config/constants.js';
import { parseLocalDateKey } from '../utils/dateUtils.js';
import ar from './locales/ar.js';

const LOCALES = {
  ar,
};

class I18nService {
  constructor(initialLocale = DEFAULT_LOCALE) {
    this.locale = LOCALES[initialLocale] ? initialLocale : DEFAULT_LOCALE;
    this.listeners = new Set();
  }

  getLocale() {
    return this.locale;
  }

  getDirection() {
    return LOCALES[this.locale]?.meta?.dir || 'rtl';
  }

  registerLocale(code, dictionary) {
    LOCALES[code] = dictionary;
  }

  setLocale(code) {
    if (!LOCALES[code]) return false;
    this.locale = code;
    this.listeners.forEach((fn) => fn(code));
    return true;
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  t(path, params = {}) {
    const dict = LOCALES[this.locale] || LOCALES[DEFAULT_LOCALE];
    const value = path.split('.').reduce((acc, part) => (acc && acc[part] !== undefined ? acc[part] : undefined), dict);
    if (value === undefined) return path;
    if (typeof value !== 'string') return value;
    return value.replace(/\{(\w+)\}/g, (_, key) => (params[key] !== undefined ? String(params[key]) : `{${key}}`));
  }

  formatEventCount(n) {
    if (n === 0) return this.t('counts.zero');
    if (n === 1) return this.t('counts.one');
    if (n === 2) return this.t('counts.two');
    const mod100 = n % 100;
    if (mod100 >= 3 && mod100 <= 10) return this.t('counts.few', { n });
    return this.t('counts.many', { n });
  }

  getGreeting(date = new Date()) {
    const hour = date.getHours();
    if (hour >= 5 && hour < 12) return this.t('greetings.morning');
    if (hour >= 12 && hour < 17) return this.t('greetings.afternoon');
    return this.t('greetings.evening');
  }

  getIntlLocale() {
    return this.locale === 'ar' ? 'ar-u-nu-latn' : this.locale;
  }

  formatFullDate(dateKey) {
    const date = parseLocalDateKey(dateKey);
    return new Intl.DateTimeFormat(this.getIntlLocale(), {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(date);
  }

  formatShortDate(dateKey) {
    const date = parseLocalDateKey(dateKey);
    return new Intl.DateTimeFormat(this.getIntlLocale(), {
      day: 'numeric',
      month: 'short',
    }).format(date);
  }

  formatWeekdayName(dateKey) {
    const date = parseLocalDateKey(dateKey);
    return new Intl.DateTimeFormat(this.getIntlLocale(), {
      weekday: 'long',
    }).format(date);
  }

  formatMonthYear(year, monthIndex) {
    const date = new Date(year, monthIndex, 1);
    return new Intl.DateTimeFormat(this.getIntlLocale(), {
      month: 'long',
      year: 'numeric',
    }).format(date);
  }

  formatHourLabel(hour) {
    const d = new Date(2026, 0, 1, hour, 0, 0);
    return new Intl.DateTimeFormat(this.getIntlLocale(), {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(d);
  }

  formatTime(timeStr) {
    const [h, m] = timeStr.split(':').map(Number);
    const d = new Date(2026, 0, 1, h, m, 0);
    return new Intl.DateTimeFormat(this.getIntlLocale(), {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(d);
  }

  formatAmount(amount) {
    if (typeof amount !== 'number' || !Number.isFinite(amount)) return '';
    return new Intl.NumberFormat(this.getIntlLocale(), {
      minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(amount);
  }

  formatDateTimeIso(isoString) {
    if (!isoString) return '';
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat(this.getIntlLocale(), {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(d);
  }
}

export const i18n = new I18nService();
export { I18nService };
