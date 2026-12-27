import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createEvent, isUuid } from '../src/domain/event.js';
import { EventService } from '../src/services/eventService.js';
import { SupabaseSyncService } from '../src/services/supabaseSyncService.js';
import { MemoryStorage } from '../src/storage/storagePort.js';

function createMockSupabaseClient({ claims = null, initialRemoteRows = [] } = {}) {
  const remoteRows = new Map(initialRemoteRows.map((r) => [r.id, { ...r }]));
  let currentClaims = claims;
  let lastUpserted = [];
  let lastOAuthCall = null;

  const client = {
    auth: {
      async getClaims() {
        return { data: currentClaims ? { claims: currentClaims } : { claims: null }, error: null };
      },
      async signInWithOAuth(args) {
        lastOAuthCall = args;
        return { data: { provider: args.provider, url: 'https://accounts.google.com/o/oauth2/auth' }, error: null };
      },
      onAuthStateChange() {
        return { data: { subscription: { unsubscribe() {} } } };
      },
      async signOut() {
        currentClaims = null;
        return { error: null };
      },
    },
    from(table) {
      assert.equal(table, 'events');
      return {
        async upsert(rows) {
          lastUpserted = rows;
          for (const row of rows) {
            remoteRows.set(row.id, {
              ...row,
              updated_at: new Date().toISOString(),
            });
          }
          return { error: null };
        },
        select() {
          let gtFilter = null;
          const chain = {
            order() {
              return chain;
            },
            gt(_col, val) {
              gtFilter = val;
              return chain;
            },
            then(resolve) {
              let data = Array.from(remoteRows.values());
              if (gtFilter) {
                data = data.filter((r) => r.updated_at > gtFilter);
              }
              resolve({ data, error: null });
            },
          };
          return chain;
        },
      };
    },
    _setClaims(next) {
      currentClaims = next;
    },
    _getRemoteRows() {
      return Array.from(remoteRows.values());
    },
    _getLastUpserted() {
      return lastUpserted;
    },
    _getLastOAuthCall() {
      return lastOAuthCall;
    },
  };

  return client;
}

describe('SupabaseSyncService (Auth Guard & Offline-First Sync)', () => {
  it('blocks protected operations when unauthenticated', async () => {
    const storage = new MemoryStorage();
    const mockClient = createMockSupabaseClient({ claims: null });
    const syncService = new SupabaseSyncService(storage, async () => mockClient);

    const status = await syncService.getAuthStatus();
    assert.equal(status.authenticated, false);

    await assert.rejects(() => syncService.requireAuthenticated(), /AUTH_REQUIRED/);

    const syncRes = await syncService.sync();
    assert.equal(syncRes.status, 'unauthenticated');
  });

  it('pushes unclaimed local events (normalizing non-UUIDs), syncs soft deletes, and pulls remote events', async () => {
    const userId = '11111111-1111-4111-8111-111111111111';
    const remoteEventId = '22222222-2222-4222-8222-222222222222';
    const deletedLocalId = '33333333-3333-4333-8333-333333333333';

    const localUnclaimed = createEvent({
      id: 'legacy-non-uuid-id',
      title: 'حدث محلي قبل التسجيل',
      dateKey: '2026-12-27',
      time: '09:00',
      syncStatus: 'local',
    });

    const syncedToDelete = createEvent({
      id: deletedLocalId,
      userId,
      title: 'سيُحذف أوفلاين',
      dateKey: '2026-12-27',
      time: '11:00',
      syncStatus: 'synced',
    });

    const storage = new MemoryStorage([localUnclaimed, syncedToDelete]);
    const mockClient = createMockSupabaseClient({
      claims: { sub: userId, email: 'user@khatwa.app' },
      initialRemoteRows: [
        {
          id: remoteEventId,
          user_id: userId,
          title: 'حدث من جهاز آخر',
          category: 'expense',
          amount: 25.5,
          date_key: '2026-12-27',
          event_time: '14:30',
          event_timestamp: 1798374600000,
          is_important: true,
          version: 1,
          deleted_at: null,
          created_at: '2026-12-27T12:00:00.000Z',
          updated_at: '2026-12-27T12:00:00.000Z',
        },
        {
          id: deletedLocalId,
          user_id: userId,
          title: 'سيُحذف أوفلاين',
          category: 'other',
          amount: null,
          date_key: '2026-12-27',
          event_time: '11:00',
          event_timestamp: 1798362000000,
          is_important: false,
          version: 1,
          deleted_at: null,
          created_at: '2026-12-27T09:00:00.000Z',
          updated_at: '2026-12-27T09:00:00.000Z',
        },
      ],
    });

    const syncService = new SupabaseSyncService(storage, async () => mockClient);
    const eventService = new EventService(storage, syncService);

    // Delete synced event locally -> creates soft-delete tombstone
    await eventService.deleteEvent(deletedLocalId);
    assert.equal((await eventService.getAllEvents()).length, 1);

    // Sync now
    const result = await syncService.sync();
    assert.equal(result.status, 'synced');
    assert.equal(result.pushedCount, 2);
    assert.equal(result.pulledCount, 1);

    // Legacy ID was replaced with valid UUID and marked synced
    const activeEvents = await eventService.getAllEvents();
    assert.equal(activeEvents.length, 2);
    const migratedLocal = activeEvents.find((e) => e.title === 'حدث محلي قبل التسجيل');
    assert.ok(migratedLocal && isUuid(migratedLocal.id));
    assert.equal(migratedLocal.syncStatus, 'synced');
    assert.equal(migratedLocal.userId, userId);

    // Remote event was pulled cleanly
    const pulled = activeEvents.find((e) => e.id === remoteEventId);
    assert.ok(pulled);
    assert.equal(pulled.amount, 25.5);
    assert.equal(pulled.isImportant, true);

    // Tombstone was pushed to Supabase and purged from local store
    const remoteDeletedRow = mockClient._getRemoteRows().find((r) => r.id === deletedLocalId);
    assert.ok(remoteDeletedRow.deleted_at);
    assert.equal(await storage.getEvent(deletedLocalId), null);
  });

  it('initiates Google OAuth sign-in with redirectTo', async () => {
    const storage = new MemoryStorage();
    const mockClient = createMockSupabaseClient();
    const syncService = new SupabaseSyncService(storage, async () => mockClient);

    await syncService.signInWithGoogle('https://moja02.github.io/Khatwa-project/');
    assert.deepEqual(mockClient._getLastOAuthCall(), {
      provider: 'google',
      options: { redirectTo: 'https://moja02.github.io/Khatwa-project/' },
    });
  });
});
