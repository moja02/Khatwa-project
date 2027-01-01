import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateDuePushNotifications,
  hasRecentEventWithin60Min,
} from '../src/domain/pushSchedule.js';
import { ACTIVE_PUSH_USER_KEY, PushService } from '../src/services/pushService.js';
import { MemoryStorage } from '../src/storage/storagePort.js';

function createMockPushEnv({ claims = null, initialSubs = [], initialPrefs = new Map() } = {}) {
  const subs = new Map(initialSubs.map((s) => [s.endpoint, { ...s }]));
  const prefsMap = new Map(initialPrefs);
  let currentClaims = claims;
  let lastRpcCall = null;
  let browserSubscription = null;

  const mockReg = {
    pushManager: {
      async getSubscription() {
        return browserSubscription;
      },
      async subscribe() {
        browserSubscription = {
          endpoint: 'https://fcm.googleapis.com/fcm/send/device-endpoint-1',
          toJSON() {
            return {
              endpoint: this.endpoint,
              keys: {
                p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
                auth: 'tBHItJI5svbpez7KI4CCXg',
              },
            };
          },
          async unsubscribe() {
            browserSubscription = null;
            return true;
          },
        };
        return browserSubscription;
      },
    },
  };

  const client = {
    auth: {
      async getClaims() {
        return { data: currentClaims ? { claims: currentClaims } : { claims: null }, error: null };
      },
    },
    functions: {
      async invoke(name) {
        if (name === 'push-config') {
          return {
            data: {
              configured: true,
              publicKey: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
            },
            error: null,
          };
        }
        return { data: null, error: new Error('Unknown function') };
      },
    },
    async rpc(fnName, args) {
      lastRpcCall = { fnName, args };
      if (fnName === 'claim_push_subscription') {
        const uid = currentClaims?.sub;
        // Transfer device endpoint strictly to current account
        for (const [ep, row] of subs.entries()) {
          if (ep === args.p_endpoint && row.user_id !== uid) {
            subs.delete(ep);
          }
        }
        subs.set(args.p_endpoint, {
          user_id: uid,
          endpoint: args.p_endpoint,
          p256dh: args.p_p256dh,
          auth: args.p_auth,
          is_active: true,
        });
        return { data: null, error: null };
      }
      return { data: null, error: new Error('Unknown RPC') };
    },
    from(table) {
      if (table === 'push_preferences') {
        return {
          select() {
            let uidFilter = null;
            const chain = {
              eq(_col, val) {
                uidFilter = val;
                return chain;
              },
              async maybeSingle() {
                return { data: prefsMap.get(uidFilter) || null, error: null };
              },
            };
            return chain;
          },
          upsert(row) {
            const saved = { ...row, created_at: row.created_at || '2027-01-01T00:00:00.000Z' };
            prefsMap.set(row.user_id, saved);
            return {
              select() {
                return {
                  async single() {
                    return { data: saved, error: null };
                  },
                };
              },
              then(resolve) {
                resolve({ data: saved, error: null });
              },
            };
          },
          update(patch) {
            return {
              async eq(_col, uid) {
                const cur = prefsMap.get(uid);
                if (cur) prefsMap.set(uid, { ...cur, ...patch });
                return { error: null };
              },
            };
          },
        };
      }

      if (table === 'push_subscriptions') {
        return {
          delete() {
            const filters = {};
            const chain = {
              eq(col, val) {
                filters[col] = val;
                return chain;
              },
              then(resolve) {
                for (const [ep, row] of subs.entries()) {
                  if (
                    (!filters.user_id || row.user_id === filters.user_id) &&
                    (!filters.endpoint || row.endpoint === filters.endpoint)
                  ) {
                    subs.delete(ep);
                  }
                }
                resolve({ error: null });
              },
            };
            return chain;
          },
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    },
    _setClaims(next) {
      currentClaims = next;
    },
    _getSubs() {
      return Array.from(subs.values());
    },
    _getPrefs(uid) {
      return prefsMap.get(uid) || null;
    },
    _getBrowserSub() {
      return browserSubscription;
    },
    _getLastRpc() {
      return lastRpcCall;
    },
    _mockReg: mockReg,
  };

  return client;
}

describe('Web Push scheduling rules, conditions, and multi-account device isolation', () => {
  it('matches daily slots in user timezone and skips when an event was recorded within last 60 minutes (using created_at)', () => {
    const basePrefs = {
      enabled: true,
      timezone: 'Africa/Tripoli', // UTC+2
      morning_enabled: true,
      morning_time: '12:00',
      afternoon_enabled: true,
      afternoon_time: '15:00',
      evening_enabled: true,
      evening_time: '18:00',
      night_enabled: true,
      night_time: '21:00',
      recap_enabled: false,
      backup_enabled: false,
    };

    // 10:05 UTC == 12:05 Africa/Tripoli -> morning reminder due when no recent event
    const noonTripoliMs = Date.parse('2027-01-05T10:05:00.000Z');
    const dueNoEvent = evaluateDuePushNotifications({
      prefs: basePrefs,
      nowMs: noonTripoliMs,
      recentCreatedAtIsoList: [],
    });
    assert.deepEqual(dueNoEvent.map((d) => d.type), ['morning']);
    assert.equal(dueNoEvent[0].body, 'كيف كان صباحك؟ سجّل لحظة منه');
    assert.equal(dueNoEvent[0].action, 'open_add');

    // Event recorded 30 minutes ago (created_at) -> MUST skip even if user edited event date/time to yesterday
    const recorded30MinAgo = new Date(noonTripoliMs - 30 * 60 * 1000).toISOString();
    assert.equal(hasRecentEventWithin60Min([recorded30MinAgo], noonTripoliMs), true);
    const skipped = evaluateDuePushNotifications({
      prefs: basePrefs,
      nowMs: noonTripoliMs,
      recentCreatedAtIsoList: [recorded30MinAgo],
    });
    assert.equal(skipped.length, 0);

    // Event recorded 61 minutes ago (created_at) -> does NOT skip
    const recorded61MinAgo = new Date(noonTripoliMs - 61 * 60 * 1000).toISOString();
    const dueOldEvent = evaluateDuePushNotifications({
      prefs: basePrefs,
      nowMs: noonTripoliMs,
      recentCreatedAtIsoList: [recorded61MinAgo],
    });
    assert.deepEqual(dueOldEvent.map((d) => d.type), ['morning']);

    // Custom time 16:20 in Africa/Tripoli (= 14:20 UTC), tested at 14:30 UTC (16:30 local -> within 15m window)
    const customPrefs = { ...basePrefs, afternoon_time: '16:20' };
    const dueCustom = evaluateDuePushNotifications({
      prefs: customPrefs,
      nowMs: Date.parse('2027-01-05T14:30:00.000Z'),
    });
    assert.deepEqual(dueCustom.map((d) => d.type), ['afternoon']);
    assert.equal(dueCustom[0].body, 'شن صار معاك لين توا؟');

    // Deduplication: if already delivered for today, returns empty
    const deduped = evaluateDuePushNotifications({
      prefs: customPrefs,
      nowMs: Date.parse('2027-01-05T14:30:00.000Z'),
      deliveredSet: new Set(['afternoon:2027-01-05']),
    });
    assert.equal(deduped.length, 0);
  });

  it('triggers monthly recap on day 1 at 10:00 only when previous month is non-empty, and respects Friday backup 7-day baseline from enabled_at', () => {
    // 2027-01-01 is Friday! Local 10:00 Africa/Tripoli = 08:00 UTC
    const jan1MorningUtc = Date.parse('2027-01-01T08:05:00.000Z');
    const prefs = {
      enabled: true,
      enabled_at: '2026-12-30T10:00:00.000Z', // Enabled only 2 days ago, never exported!
      timezone: 'Africa/Tripoli',
      morning_enabled: false,
      afternoon_enabled: false,
      evening_enabled: false,
      night_enabled: false,
      recap_enabled: true,
      recap_time: '10:00',
      backup_enabled: true,
      backup_time: '11:00',
      last_backup_exported_at: null,
    };

    // Empty December -> NO recap
    assert.equal(
      evaluateDuePushNotifications({
        prefs,
        nowMs: jan1MorningUtc,
        prevMonthHasEvents: false,
      }).length,
      0
    );

    // Non-empty December -> triggers recap once with monthKey = 2026-12
    const recapDue = evaluateDuePushNotifications({
      prefs,
      nowMs: jan1MorningUtc,
      prevMonthHasEvents: true,
    });
    assert.deepEqual(recapDue.map((d) => d.type), ['recap']);
    assert.equal(recapDue[0].periodKey, '2026-12');
    assert.equal(recapDue[0].body, 'ملخص شهرك جاهز');
    assert.equal(recapDue[0].action, 'open_recap');

    // At 11:00 Friday (2027-01-01 09:05 UTC): enabled only 2 days ago with no export -> MUST NOT fire backup reminder immediately!
    const friday11Utc = Date.parse('2027-01-01T09:05:00.000Z');
    assert.equal(
      evaluateDuePushNotifications({ prefs, nowMs: friday11Utc }).length,
      0
    );

    // Next Friday (2027-01-08 09:05 UTC): 9 days after enabled_at and still no export -> triggers backup reminder!
    const nextFriday11Utc = Date.parse('2027-01-08T09:05:00.000Z');
    const backupDue = evaluateDuePushNotifications({ prefs, nowMs: nextFriday11Utc });
    assert.deepEqual(backupDue.map((d) => d.type), ['backup']);
    assert.equal(backupDue[0].body, 'صدّر نسخة احتياطية من أحداثك وصورك');
    assert.equal(backupDue[0].action, 'open_settings');
  });

  it('transfers single-device subscription cleanly across two accounts, revokes on offline sign-out, updates timezone, and syncs offline backup exports', async () => {
    const userA = 'aaaa1111-1111-4111-8111-111111111111';
    const userB = 'bbbb2222-2222-4222-8222-222222222222';
    const storage = new MemoryStorage();
    const mockClient = createMockPushEnv({ claims: { sub: userA } });

    const prevWindow = globalThis.window;
    const prevNotification = globalThis.Notification;
    const prevNavigator = globalThis.navigator;

    const setNavigator = ({ onLine, userAgent = 'Mozilla/5.0 Android Chrome' }) => {
      Object.defineProperty(globalThis, 'navigator', {
        value: {
          onLine,
          userAgent,
          serviceWorker: {
            ready: Promise.resolve(mockClient._mockReg),
          },
        },
        configurable: true,
      });
    };

    Object.defineProperty(globalThis, 'window', {
      value: {
        Notification: {},
        PushManager: {},
        matchMedia: () => ({ matches: true }),
      },
      configurable: true,
    });
    Object.defineProperty(globalThis, 'Notification', {
      value: {
        permission: 'granted',
        async requestPermission() {
          return 'granted';
        },
      },
      configurable: true,
    });

    try {
      setNavigator({ onLine: true });
      const pushService = new PushService(storage, async () => mockClient);
      pushService.getRegistration = async () => mockClient._mockReg;

      // 1. Account A enables reminders -> claims device subscription & sets active local user A
      const enableA = await pushService.enableAllReminders(userA);
      assert.equal(enableA.status, 'enabled');
      assert.equal(await storage.getSetting(ACTIVE_PUSH_USER_KEY), userA);
      assert.equal(mockClient._getSubs().length, 1);
      assert.equal(mockClient._getSubs()[0].user_id, userA);

      // 2. Account A exports backup while OFFLINE, then signs out while STILL OFFLINE
      setNavigator({ onLine: false });
      const offlineExportIso = '2027-01-05T12:00:00.000Z';
      await pushService.recordBackupExported(userA, offlineExportIso);
      assert.equal(mockClient._getPrefs(userA).last_backup_exported_at, null);

      await pushService.handleSignOut(userA);
      // Immediately cleared active user and unsubscribed browser PushSubscription even offline!
      assert.equal(await storage.getSetting(ACTIVE_PUSH_USER_KEY), null);
      assert.equal(mockClient._getBrowserSub(), null);

      // 3. Account B logs in ONLINE on the SAME device and enables reminders -> subscription belongs strictly to B!
      setNavigator({ onLine: true });
      mockClient._setClaims({ sub: userB });
      const enableB = await pushService.enableAllReminders(userB);
      assert.equal(enableB.status, 'enabled');
      assert.equal(await storage.getSetting(ACTIVE_PUSH_USER_KEY), userB);
      assert.equal(mockClient._getSubs().length, 1);
      assert.equal(mockClient._getSubs()[0].user_id, userB); // Endpoint transferred away from A!

      // 4. Account B updates timezone on open if remote timezone differed
      const bPrefsRow = mockClient._getPrefs(userB);
      bPrefsRow.timezone = 'Europe/London';
      const syncedB = await pushService.loadAndSyncPreferences(userB);
      assert.notEqual(syncedB.timezone, 'Europe/London');

      // 5. Return to Account A online -> queued offline backup timestamp syncs to server!
      mockClient._setClaims({ sub: userA });
      const syncedA = await pushService.loadAndSyncPreferences(userA);
      assert.equal(syncedA.lastBackupExportedAt, offlineExportIso);
      assert.equal(mockClient._getPrefs(userA).last_backup_exported_at, offlineExportIso);
    } finally {
      if (prevWindow !== undefined) {
        Object.defineProperty(globalThis, 'window', { value: prevWindow, configurable: true });
      } else {
        delete globalThis.window;
      }
      if (prevNotification !== undefined) {
        Object.defineProperty(globalThis, 'Notification', { value: prevNotification, configurable: true });
      } else {
        delete globalThis.Notification;
      }
      if (prevNavigator !== undefined) {
        Object.defineProperty(globalThis, 'navigator', { value: prevNavigator, configurable: true });
      } else {
        delete globalThis.navigator;
      }
    }
  });
});
