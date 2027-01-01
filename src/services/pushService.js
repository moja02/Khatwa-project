import {
  DEFAULT_PUSH_PREFS,
  normalizeTimezone,
} from '../domain/pushSchedule.js';
import { getSupabaseClient } from './supabaseClient.js';

export const ACTIVE_PUSH_USER_KEY = 'khatwa_active_push_user_id';
const PENDING_UNSUBS_KEY = 'push_pending_unsubscribes';
const CACHED_VAPID_KEY = 'cached_vapid_public_key';
const PREFS_KEY_PREFIX = 'push_prefs_';
const PENDING_BACKUP_PREFIX = 'push_pending_backup_export_';
const PROMPT_ANSWERED_PREFIX = 'push_prompt_answered_';

export function getBrowserTimezone() {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return normalizeTimezone(tz);
  } catch {
    return 'UTC';
  }
}

export function urlBase64ToUint8Array(base64String) {
  const clean = String(base64String || '').trim();
  const padding = '='.repeat((4 - (clean.length % 4)) % 4);
  const base64 = (clean + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function getPushEnvironment() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      supported: false,
      isIos: false,
      isStandalone: false,
      needsIosHomeScreenInstall: false,
      permission: 'unsupported',
    };
  }

  const ua = navigator.userAgent || '';
  const isIos =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isStandalone =
    Boolean(window.matchMedia?.('(display-mode: standalone)').matches) ||
    Boolean(window.navigator?.standalone === true);

  const supported =
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window;

  const permission = 'Notification' in window ? Notification.permission : 'unsupported';

  return {
    supported,
    isIos,
    isStandalone,
    needsIosHomeScreenInstall: isIos && !isStandalone,
    permission,
  };
}

function dbRowToClientPrefs(row, fallbackTz = 'UTC') {
  if (!row) {
    return { ...DEFAULT_PUSH_PREFS, timezone: fallbackTz };
  }
  return {
    enabled: Boolean(row.enabled),
    enabledAt: row.enabled_at || null,
    timezone: normalizeTimezone(row.timezone || fallbackTz),
    morningEnabled: Boolean(row.morning_enabled),
    morningTime: String(row.morning_time || '12:00').slice(0, 5),
    afternoonEnabled: Boolean(row.afternoon_enabled),
    afternoonTime: String(row.afternoon_time || '15:00').slice(0, 5),
    eveningEnabled: Boolean(row.evening_enabled),
    eveningTime: String(row.evening_time || '18:00').slice(0, 5),
    nightEnabled: Boolean(row.night_enabled),
    nightTime: String(row.night_time || '21:00').slice(0, 5),
    recapEnabled: Boolean(row.recap_enabled),
    recapTime: String(row.recap_time || '10:00').slice(0, 5),
    backupEnabled: Boolean(row.backup_enabled),
    backupTime: String(row.backup_time || '11:00').slice(0, 5),
    lastBackupExportedAt: row.last_backup_exported_at || null,
    createdAt: row.created_at || null,
  };
}

function clientPrefsToDbRow(userId, prefs) {
  return {
    user_id: userId,
    enabled: Boolean(prefs.enabled),
    enabled_at: prefs.enabledAt || null,
    timezone: normalizeTimezone(prefs.timezone),
    morning_enabled: Boolean(prefs.morningEnabled),
    morning_time: prefs.morningTime || '12:00',
    afternoon_enabled: Boolean(prefs.afternoonEnabled),
    afternoon_time: prefs.afternoonTime || '15:00',
    evening_enabled: Boolean(prefs.eveningEnabled),
    evening_time: prefs.eveningTime || '18:00',
    night_enabled: Boolean(prefs.nightEnabled),
    night_time: prefs.nightTime || '21:00',
    recap_enabled: Boolean(prefs.recapEnabled),
    recap_time: prefs.recapTime || '10:00',
    backup_enabled: Boolean(prefs.backupEnabled),
    backup_time: prefs.backupTime || '11:00',
    last_backup_exported_at: prefs.lastBackupExportedAt || null,
  };
}

export class PushService {
  constructor(storage, clientProvider = getSupabaseClient) {
    this.storage = storage;
    this.clientProvider = clientProvider;
  }

  isOnline() {
    return typeof navigator === 'undefined' || navigator.onLine !== false;
  }

  async getCachedPrefs(userId) {
    const tz = getBrowserTimezone();
    if (!userId) return { ...DEFAULT_PUSH_PREFS, timezone: tz };
    const cached = await this.storage.getSetting(`${PREFS_KEY_PREFIX}${userId}`);
    return cached ? { ...DEFAULT_PUSH_PREFS, ...cached } : { ...DEFAULT_PUSH_PREFS, timezone: tz };
  }

  async setCachedPrefs(userId, prefs) {
    if (!userId) return;
    await this.storage.setSetting(`${PREFS_KEY_PREFIX}${userId}`, prefs);
  }

  async hasAnsweredPrompt(userId) {
    if (!userId) return true;
    return Boolean(await this.storage.getSetting(`${PROMPT_ANSWERED_PREFIX}${userId}`));
  }

  async markPromptAnswered(userId) {
    if (!userId) return;
    await this.storage.setSetting(`${PROMPT_ANSWERED_PREFIX}${userId}`, true);
  }

  async getVapidPublicKey() {
    const client = await this.clientProvider();
    if (client && this.isOnline()) {
      try {
        const { data, error } = await client.functions.invoke('push-config', { method: 'GET' });
        if (!error && data?.publicKey) {
          await this.storage.setSetting(CACHED_VAPID_KEY, data.publicKey);
          return data.publicKey;
        }
      } catch {
        // Fallback to cached key below
      }
    }
    const cached = await this.storage.getSetting(CACHED_VAPID_KEY);
    return cached || null;
  }

  async getRegistration() {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return null;
    }
    try {
      return await navigator.serviceWorker.ready;
    } catch {
      return null;
    }
  }

  async setActiveLocalUser(userId) {
    await this.storage.setSetting(ACTIVE_PUSH_USER_KEY, userId || null);
  }

  async queuePendingUnsubscribe(userId, endpoint) {
    if (!userId || !endpoint) return;
    const list = (await this.storage.getSetting(PENDING_UNSUBS_KEY)) || [];
    if (!list.some((item) => item.userId === userId && item.endpoint === endpoint)) {
      list.push({ userId, endpoint });
      await this.storage.setSetting(PENDING_UNSUBS_KEY, list);
    }
  }

  async syncPendingUnsubscribes(currentUserId) {
    if (!currentUserId || !this.isOnline()) return;
    const list = (await this.storage.getSetting(PENDING_UNSUBS_KEY)) || [];
    if (!Array.isArray(list) || list.length === 0) return;

    const client = await this.clientProvider();
    if (!client) return;

    const remaining = [];
    for (const item of list) {
      if (item.userId !== currentUserId) {
        remaining.push(item);
        continue;
      }
      try {
        const { error } = await client
          .from('push_subscriptions')
          .delete()
          .eq('user_id', currentUserId)
          .eq('endpoint', item.endpoint);
        if (error) remaining.push(item);
      } catch {
        remaining.push(item);
      }
    }
    await this.storage.setSetting(PENDING_UNSUBS_KEY, remaining);
  }

  /**
   * Ensures a single device only ever stays subscribed for the active signed-in account.
   * Works both online and offline: revokes browser PushSubscription locally right away so
   * expired endpoint stops deliveries, clears active user in IDB, and queues server cleanup.
   */
  async handleSignOut(prevUserId) {
    await this.setActiveLocalUser(null);

    const reg = await this.getRegistration();
    const existingSub = reg?.pushManager ? await reg.pushManager.getSubscription().catch(() => null) : null;
    const endpoint = existingSub?.endpoint || null;

    if (existingSub) {
      await existingSub.unsubscribe().catch(() => false);
    }

    if (prevUserId && endpoint) {
      let deletedOnServer = false;
      if (this.isOnline()) {
        try {
          const client = await this.clientProvider();
          if (client) {
            const { error } = await client
              .from('push_subscriptions')
              .delete()
              .eq('user_id', prevUserId)
              .eq('endpoint', endpoint);
            if (!error) deletedOnServer = true;
          }
        } catch {
          deletedOnServer = false;
        }
      }
      if (!deletedOnServer) {
        await this.queuePendingUnsubscribe(prevUserId, endpoint);
      }
    }
  }

  async recordBackupExported(userId, isoTimestamp = new Date().toISOString()) {
    if (!userId) return;
    const cached = await this.getCachedPrefs(userId);
    await this.setCachedPrefs(userId, { ...cached, lastBackupExportedAt: isoTimestamp });
    await this.storage.setSetting(`${PENDING_BACKUP_PREFIX}${userId}`, isoTimestamp);
    await this.syncPendingBackupExport(userId);
  }

  async syncPendingBackupExport(userId) {
    if (!userId || !this.isOnline()) return false;
    const pendingIso = await this.storage.getSetting(`${PENDING_BACKUP_PREFIX}${userId}`);
    if (!pendingIso) return false;

    const client = await this.clientProvider();
    if (!client) return false;

    try {
      const tz = getBrowserTimezone();
      const { data: existing } = await client
        .from('push_preferences')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();

      const nextRow = existing
        ? { ...existing, last_backup_exported_at: pendingIso, timezone: tz }
        : {
            ...clientPrefsToDbRow(userId, { ...DEFAULT_PUSH_PREFS, timezone: tz }),
            last_backup_exported_at: pendingIso,
          };

      const { error } = await client
        .from('push_preferences')
        .upsert(nextRow, { onConflict: 'user_id' });

      if (!error) {
        await this.storage.setSetting(`${PENDING_BACKUP_PREFIX}${userId}`, null);
        return true;
      }
    } catch {
      // Keep queued for next online window
    }
    return false;
  }

  async loadAndSyncPreferences(userId) {
    const currentTz = getBrowserTimezone();
    if (!userId) {
      await this.setActiveLocalUser(null);
      return { ...DEFAULT_PUSH_PREFS, timezone: currentTz };
    }

    let prefs = await this.getCachedPrefs(userId);
    const client = await this.clientProvider();

    if (client && this.isOnline()) {
      try {
        await this.syncPendingUnsubscribes(userId);
        await this.syncPendingBackupExport(userId);

        const { data, error } = await client
          .from('push_preferences')
          .select('*')
          .eq('user_id', userId)
          .maybeSingle();

        if (!error && data) {
          prefs = dbRowToClientPrefs(data, currentTz);

          // Automatically update timezone on app open if user's timezone changed
          if (data.timezone !== currentTz) {
            const { error: tzErr } = await client
              .from('push_preferences')
              .update({ timezone: currentTz })
              .eq('user_id', userId);
            if (!tzErr) {
              prefs.timezone = currentTz;
            }
          }

          await this.setCachedPrefs(userId, prefs);
        }

        if (prefs.enabled) {
          await this.setActiveLocalUser(userId);
          // Ensure current browser subscription is claimed exclusively for this account if permission is granted
          await this.ensureDeviceSubscriptionClaimed(userId).catch(() => {});
        } else {
          await this.setActiveLocalUser(null);
        }
      } catch {
        // Offline / transient network fallback uses cached preferences
      }
    }

    return prefs;
  }

  async ensureDeviceSubscriptionClaimed(userId) {
    const env = getPushEnvironment();
    if (!env.supported || env.permission !== 'granted' || !this.isOnline()) {
      return false;
    }

    const client = await this.clientProvider();
    const reg = await this.getRegistration();
    const publicKey = await this.getVapidPublicKey();
    if (!client || !reg?.pushManager || !publicKey) return false;

    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }

    const json = sub.toJSON();
    const p256dh = json.keys?.p256dh;
    const auth = json.keys?.auth;
    if (!json.endpoint || !p256dh || !auth) return false;

    const { error } = await client.rpc('claim_push_subscription', {
      p_endpoint: json.endpoint,
      p_p256dh: p256dh,
      p_auth: auth,
      p_user_agent: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 240) : null,
    });

    if (error) throw error;
    await this.setActiveLocalUser(userId);
    return true;
  }

  /**
   * Requests browser Notification permission ONLY after explicit user button click,
   * subscribes this device exclusively to `userId`, and enables all 6 reminders.
   */
  async enableAllReminders(userId) {
    if (!userId) return { status: 'auth_required' };
    const env = getPushEnvironment();

    if (env.needsIosHomeScreenInstall) {
      return { status: 'ios_install_required' };
    }
    if (!env.supported) {
      return { status: 'unsupported' };
    }
    if (!this.isOnline()) {
      return { status: 'offline' };
    }

    const permission = await Notification.requestPermission();
    if (permission === 'denied') {
      return { status: 'denied' };
    }
    if (permission !== 'granted') {
      return { status: 'dismissed' };
    }

    const client = await this.clientProvider();
    const reg = await this.getRegistration();
    const publicKey = await this.getVapidPublicKey();

    if (!client || !reg?.pushManager) {
      return { status: 'error', error: 'PUSH_SERVICE_UNAVAILABLE' };
    }
    if (!publicKey) {
      return { status: 'vapid_missing' };
    }

    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }

    const subJson = sub.toJSON();
    const p256dh = subJson.keys?.p256dh;
    const auth = subJson.keys?.auth;
    if (!subJson.endpoint || !p256dh || !auth) {
      return { status: 'error', error: 'INVALID_SUBSCRIPTION' };
    }

    const { error: claimErr } = await client.rpc('claim_push_subscription', {
      p_endpoint: subJson.endpoint,
      p_p256dh: p256dh,
      p_auth: auth,
      p_user_agent: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 240) : null,
    });
    if (claimErr) {
      return { status: 'error', error: claimErr.message };
    }

    const prevPrefs = await this.getCachedPrefs(userId);
    const pendingBackup = await this.storage.getSetting(`${PENDING_BACKUP_PREFIX}${userId}`);
    const nowIso = new Date().toISOString();

    const nextPrefs = {
      ...DEFAULT_PUSH_PREFS,
      ...prevPrefs,
      enabled: true,
      enabledAt: prevPrefs.enabledAt || nowIso,
      timezone: getBrowserTimezone(),
      morningEnabled: true,
      afternoonEnabled: true,
      eveningEnabled: true,
      nightEnabled: true,
      recapEnabled: true,
      backupEnabled: true,
      lastBackupExportedAt: pendingBackup || prevPrefs.lastBackupExportedAt || null,
    };

    const { data: savedRow, error: prefErr } = await client
      .from('push_preferences')
      .upsert(clientPrefsToDbRow(userId, nextPrefs), { onConflict: 'user_id' })
      .select('*')
      .single();

    if (prefErr) {
      return { status: 'error', error: prefErr.message };
    }

    if (pendingBackup) {
      await this.storage.setSetting(`${PENDING_BACKUP_PREFIX}${userId}`, null);
    }

    const normalized = dbRowToClientPrefs(savedRow, nextPrefs.timezone);
    await this.setCachedPrefs(userId, normalized);
    await this.setActiveLocalUser(userId);
    await this.markPromptAnswered(userId);

    return { status: 'enabled', prefs: normalized };
  }

  async disableAllReminders(userId) {
    if (!userId) return { ...DEFAULT_PUSH_PREFS, timezone: getBrowserTimezone() };

    const prevPrefs = await this.getCachedPrefs(userId);
    const nextPrefs = { ...prevPrefs, enabled: false };
    await this.setCachedPrefs(userId, nextPrefs);
    await this.handleSignOut(userId);

    if (this.isOnline()) {
      try {
        const client = await this.clientProvider();
        if (client) {
          await client
            .from('push_preferences')
            .update({ enabled: false, timezone: getBrowserTimezone() })
            .eq('user_id', userId);
        }
      } catch {
        // Ignore network failure while updating remote disabled state
      }
    }

    return nextPrefs;
  }

  async updatePreferencePatch(userId, patch) {
    if (!userId) return null;
    const prev = await this.getCachedPrefs(userId);
    const next = {
      ...prev,
      ...patch,
      timezone: getBrowserTimezone(),
    };
    await this.setCachedPrefs(userId, next);

    if (this.isOnline()) {
      const client = await this.clientProvider();
      if (client) {
        const { data, error } = await client
          .from('push_preferences')
          .upsert(clientPrefsToDbRow(userId, next), { onConflict: 'user_id' })
          .select('*')
          .single();
        if (!error && data) {
          const synced = dbRowToClientPrefs(data, next.timezone);
          await this.setCachedPrefs(userId, synced);
          return synced;
        }
      }
    }

    return next;
  }

  async sendTestPush(userId) {
    if (!userId) throw new Error('AUTH_REQUIRED');
    if (!this.isOnline()) throw new Error('NETWORK_OR_SDK_UNAVAILABLE');

    await this.ensureDeviceSubscriptionClaimed(userId);
    const client = await this.clientProvider();
    if (!client) throw new Error('NETWORK_OR_SDK_UNAVAILABLE');

    const { data, error } = await client.functions.invoke('send-test-push', {
      method: 'POST',
    });

    if (error) throw error;
    return data;
  }
}
