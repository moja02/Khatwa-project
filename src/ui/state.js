import { VIEWS } from '../config/constants.js';
import { getTodayKey, getWeekStartKey, parseLocalDateKey } from '../utils/dateUtils.js';

export function createAppStore() {
  const todayKey = getTodayKey();
  const todayDate = parseLocalDateKey(todayKey);

  const state = {
    activeView: VIEWS.DAY,
    selectedDateKey: todayKey,
    weekStartKey: getWeekStartKey(todayKey),
    monthCursor: {
      year: todayDate.getFullYear(),
      monthIndex: todayDate.getMonth(),
    },
    search: '',
    categoryFilter: 'all',
    events: [],
    settings: {
      theme: 'light',
      locale: 'ar',
      lastBackupAt: null,
    },
    storageStatus: {
      supported: false,
      persisted: false,
      usageBytes: null,
      quotaBytes: null,
    },
    photosStats: {
      count: 0,
      totalBytes: 0,
    },
    authStatus: {
      authenticated: false,
      userId: null,
      email: null,
    },
    profileName: null,
    syncState: 'idle',
    showBackupReminder: false,
    monthlyRecapAlert: null,
    pushPrefs: null,
    pushEnv: null,
    installPromptEvent: null,
  };

  const listeners = new Set();

  return {
    getState() {
      return state;
    },
    setState(patch) {
      Object.assign(state, patch);
      listeners.forEach((fn) => fn(state));
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
