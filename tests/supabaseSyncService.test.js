import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createEvent, isUuid } from '../src/domain/event.js';
import { EventService } from '../src/services/eventService.js';
import { extractFirstName, SupabaseSyncService } from '../src/services/supabaseSyncService.js';
import { MemoryStorage } from '../src/storage/storagePort.js';

function createMockSupabaseClient({
  claims = null,
  initialRemoteRows = [],
  initialProfile = null,
  failOnPageIndex = null,
} = {}) {
  const remoteRows = new Map(initialRemoteRows.map((r) => [r.id, { ...r }]));
  let profileRow = initialProfile ? { ...initialProfile } : null;
  let currentClaims = claims;
  let lastUpserted = [];
  let lastOAuthCall = null;
  let deleteAccountCalled = false;
  let selectCallCount = 0;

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
    functions: {
      async invoke(fnName) {
        if (fnName === 'delete-account') {
          deleteAccountCalled = true;
          remoteRows.clear();
          profileRow = null;
          return { data: { deleted: true }, error: null };
        }
        return { data: null, error: new Error('Unknown function') };
      },
    },
    from(table) {
      if (table === 'profiles') {
        return {
          select() {
            return {
              eq() {
                return {
                  async maybeSingle() {
                    return { data: profileRow, error: null };
                  },
                };
              },
            };
          },
          async upsert(row) {
            profileRow = { ...row };
            return { error: null };
          },
        };
      }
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
          let isNullCol = null;
          let rangeFrom = 0;
          let rangeTo = 999; // Simulate PostgREST default 1000-row cap
          const chain = {
            order() {
              return chain;
            },
            gt(_col, val) {
              gtFilter = val;
              return chain;
            },
            is(col, val) {
              if (val === null) isNullCol = col;
              return chain;
            },
            range(from, to) {
              rangeFrom = from;
              rangeTo = Math.min(to, from + 999);
              return chain;
            },
            then(resolve) {
              const callIdx = selectCallCount;
              selectCallCount += 1;
              if (failOnPageIndex !== null && callIdx === failOnPageIndex) {
                resolve({ data: null, error: new Error('NETWORK_TIMEOUT_MID_FETCH') });
                return;
              }
              let data = Array.from(remoteRows.values());
              if (isNullCol) {
                data = data.filter((r) => r[isNullCol] === null || r[isNullCol] === undefined);
              }
              if (gtFilter) {
                data = data.filter((r) => r.updated_at > gtFilter);
              }
              data.sort((a, b) =>
                a.updated_at !== b.updated_at
                  ? a.updated_at < b.updated_at ? -1 : 1
                  : a.id < b.id ? -1 : 1
              );
              resolve({ data: data.slice(rangeFrom, rangeTo + 1), error: null });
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
    _wasDeleteAccountCalled() {
      return deleteAccountCalled;
    },
    _getSelectCallCount() {
      return selectCallCount;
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

  it('extracts first name and saves/reads user profile name securely', async () => {
    assert.equal(extractFirstName('  محمد   جمال لطفي '), 'محمد');
    assert.equal(extractFirstName('سارة'), 'سارة');
    assert.equal(extractFirstName('   '), '');

    const userId = '11111111-1111-4111-8111-111111111111';
    const storage = new MemoryStorage();
    const mockClient = createMockSupabaseClient({
      claims: { sub: userId, email: 'user@khatwa.app' },
    });
    const syncService = new SupabaseSyncService(storage, async () => mockClient);

    assert.equal(await syncService.getProfileName(), null);
    await syncService.saveProfileName('  محمد جمال  ');
    assert.equal(await syncService.getProfileName(), 'محمد جمال');
    assert.equal(extractFirstName(await syncService.getProfileName()), 'محمد');
  });

  it('deletes cloud account via delete-account function and clears all local IndexedDB stores', async () => {
    const userId = '11111111-1111-4111-8111-111111111111';
    const evt = createEvent({
      userId,
      title: 'حدث سيتم حذفه',
      dateKey: '2026-12-29',
      time: '14:00',
      syncStatus: 'synced',
    });
    const storage = new MemoryStorage([evt], { theme: 'dark' }, [
      { id: 'p1', sizeBytes: 120 },
    ]);
    const mockClient = createMockSupabaseClient({
      claims: { sub: userId, email: 'user@khatwa.app' },
      initialRemoteRows: [{ id: evt.id, user_id: userId }],
      initialProfile: { id: userId, full_name: 'محمد' },
    });

    const syncService = new SupabaseSyncService(storage, async () => mockClient);
    await syncService.deleteAccountAndLocalData();

    assert.equal(mockClient._wasDeleteAccountCalled(), true);
    assert.equal((await storage.getAllEvents()).length, 0);
    assert.equal((await storage.getAllPhotos()).length, 0);
    assert.deepEqual(await storage.getAllSettings(), {});
    assert.equal((await syncService.getAuthStatus()).authenticated, false);
  });

  it('prevents >30-day offline devices from re-uploading or keeping purged deleted events visible', async () => {
    const userId = '11111111-1111-4111-8111-111111111111';
    const day0Iso = '2026-11-01T10:00:00.000Z';
    const day20Iso = '2026-11-21T10:00:00.000Z';
    const day34Iso = '2026-12-05T10:00:00.000Z';
    const day35Ms = new Date('2026-12-06T10:00:00.000Z').getTime();

    const purgedDeletedId = '55555555-5555-4555-8555-555555555555';
    const purgedEditedOfflineId = '66666666-6666-4666-8666-666666666666';
    const activeServerId = '77777777-7777-4777-8777-777777777777';
    const brandNewOfflineId = '88888888-8888-4888-8888-888888888888';

    // Device B local state after 35 days offline (pg_cron already purged the 2 deleted events on server)
    const localPurgedSynced = createEvent({
      id: purgedDeletedId,
      userId,
      title: 'حدث محذوف ومنظّف سحابياً',
      dateKey: '2026-11-01',
      time: '09:00',
      createdAt: day0Iso,
      updatedAt: day0Iso,
      syncStatus: 'synced',
      previouslySynced: true,
    });

    const localPurgedEdited = createEvent({
      id: purgedEditedOfflineId,
      userId,
      title: 'عدّلته أوفلاين بعد حذفه من جهاز آخر',
      dateKey: '2026-11-01',
      time: '10:00',
      createdAt: day0Iso,
      updatedAt: day20Iso,
      syncStatus: 'pending',
      previouslySynced: true,
    });

    const localNewOffline = createEvent({
      id: brandNewOfflineId,
      userId,
      title: 'حدث جديد أُنشئ أوفلاين في اليوم 34',
      dateKey: '2026-12-05',
      time: '14:00',
      createdAt: day34Iso,
      updatedAt: day34Iso,
      syncStatus: 'pending',
      previouslySynced: false,
    });

    const storage = new MemoryStorage(
      [localPurgedSynced, localPurgedEdited, localNewOffline],
      { [`supabase_last_sync_${userId}`]: day0Iso }
    );

    const mockClient = createMockSupabaseClient({
      claims: { sub: userId, email: 'user@khatwa.app' },
      // Notice: purgedDeletedId and purgedEditedOfflineId DO NOT exist on the server anymore!
      initialRemoteRows: [
        {
          id: activeServerId,
          user_id: userId,
          title: 'حدث نشط في السحابة',
          category: 'work',
          amount: null,
          date_key: '2026-12-01',
          event_time: '11:00',
          event_timestamp: 1796122800000,
          is_important: false,
          version: 1,
          deleted_at: null,
          created_at: day20Iso,
          updated_at: day20Iso,
        },
      ],
    });

    const syncService = new SupabaseSyncService(storage, async () => mockClient);
    const eventService = new EventService(storage, syncService);

    const res = await syncService.sync({ nowMs: day35Ms });
    assert.equal(res.status, 'synced');
    assert.equal(res.isStaleOffline, true);
    assert.equal(res.purgedCount, 2);
    assert.equal(res.pushedCount, 1); // ONLY brandNewOfflineId was pushed!
    assert.equal(res.pulledCount, 1); // ONLY activeServerId was pulled!

    // Verify local visible events: purged ones are GONE, active + brand new remain
    const visibleEvents = await eventService.getAllEvents();
    assert.deepEqual(
      visibleEvents.map((e) => e.id).sort(),
      [activeServerId, brandNewOfflineId].sort()
    );

    // Verify server remote rows: purged ones were NEVER resurrected/re-uploaded
    const remoteIds = mockClient._getRemoteRows().map((r) => r.id).sort();
    assert.deepEqual(remoteIds, [activeServerId, brandNewOfflineId].sort());
  });

  it('paginates >1000 events in batches during stale-offline reconcile without false deletions', async () => {
    const userId = '11111111-1111-4111-8111-111111111111';
    const day0Iso = '2026-11-01T10:00:00.000Z';
    const day35Ms = new Date('2026-12-06T10:00:00.000Z').getTime();

    const makeUuid = (n) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const totalRemote = 1250;
    const remoteRows = [];
    const localEvents = [];

    for (let i = 1; i <= totalRemote; i++) {
      const id = makeUuid(i);
      const updated = `2026-11-01T10:00:${String(i % 60).padStart(2, '0')}.000Z`;
      remoteRows.push({
        id,
        user_id: userId,
        title: `حدث رقم ${i}`,
        category: 'work',
        amount: null,
        date_key: '2026-11-01',
        event_time: '09:00',
        event_timestamp: 1793523600000 + i,
        is_important: false,
        version: 1,
        deleted_at: null,
        created_at: day0Iso,
        updated_at: updated,
      });
      localEvents.push(
        createEvent({
          id,
          userId,
          title: `حدث رقم ${i}`,
          category: 'work',
          dateKey: '2026-11-01',
          time: '09:00',
          createdAt: day0Iso,
          updatedAt: updated,
          syncStatus: 'synced',
          previouslySynced: true,
        })
      );
    }

    // Plus 1 event that really was deleted & purged on server
    const trulyDeletedId = makeUuid(9999);
    localEvents.push(
      createEvent({
        id: trulyDeletedId,
        userId,
        title: 'محذوف فعلاً',
        dateKey: '2026-11-01',
        time: '08:00',
        createdAt: day0Iso,
        updatedAt: day0Iso,
        syncStatus: 'synced',
        previouslySynced: true,
      })
    );

    const storage = new MemoryStorage(localEvents, { [`supabase_last_sync_${userId}`]: day0Iso });
    const mockClient = createMockSupabaseClient({
      claims: { sub: userId, email: 'user@khatwa.app' },
      initialRemoteRows: remoteRows,
    });

    const syncService = new SupabaseSyncService(storage, async () => mockClient);
    const res = await syncService.sync({ nowMs: day35Ms });

    assert.equal(res.status, 'synced');
    assert.equal(mockClient._getSelectCallCount(), 2); // 1000 + 250 = 2 paginated calls!
    assert.equal(res.purgedCount, 1);
    assert.equal((await storage.getAllEvents()).length, totalRemote);
    assert.equal(await storage.getEvent(trulyDeletedId), null);
  });

  it('deletes ZERO local events if paginated fetch fails mid-way', async () => {
    const userId = '11111111-1111-4111-8111-111111111111';
    const day0Iso = '2026-11-01T10:00:00.000Z';
    const day35Ms = new Date('2026-12-06T10:00:00.000Z').getTime();

    const makeUuid = (n) => `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const remoteRows = [];
    const localEvents = [];
    for (let i = 1; i <= 1100; i++) {
      const id = makeUuid(i);
      remoteRows.push({
        id,
        user_id: userId,
        title: `حدث ${i}`,
        category: 'other',
        amount: null,
        date_key: '2026-11-01',
        event_time: '09:00',
        event_timestamp: 1793523600000 + i,
        is_important: false,
        version: 1,
        deleted_at: null,
        created_at: day0Iso,
        updated_at: day0Iso,
      });
      localEvents.push(
        createEvent({
          id,
          userId,
          title: `حدث ${i}`,
          dateKey: '2026-11-01',
          time: '09:00',
          createdAt: day0Iso,
          updatedAt: day0Iso,
          syncStatus: 'synced',
          previouslySynced: true,
        })
      );
    }

    const storage = new MemoryStorage(localEvents, { [`supabase_last_sync_${userId}`]: day0Iso });
    const mockClient = createMockSupabaseClient({
      claims: { sub: userId, email: 'user@khatwa.app' },
      initialRemoteRows: remoteRows,
      failOnPageIndex: 1, // Page 0 succeeds (1000 rows), Page 1 throws!
    });

    const syncService = new SupabaseSyncService(storage, async () => mockClient);
    await assert.rejects(() => syncService.sync({ nowMs: day35Ms }), /NETWORK_TIMEOUT_MID_FETCH/);
    assert.equal((await storage.getAllEvents()).length, 1100);
  });

  it('requires user confirmation when cloud returns empty or bulk prune is triggered, and cleans orphaned photos after confirm', async () => {
    const userId = '11111111-1111-4111-8111-111111111111';
    const day0Iso = '2026-11-01T10:00:00.000Z';
    const day35Ms = new Date('2026-12-06T10:00:00.000Z').getTime();

    const evt1 = createEvent({
      id: '91111111-1111-4111-8111-111111111111',
      userId,
      title: 'حدث بصورة يتيمة',
      photoId: 'photo-orphan',
      dateKey: '2026-11-01',
      time: '09:00',
      createdAt: day0Iso,
      updatedAt: day0Iso,
      syncStatus: 'synced',
      previouslySynced: true,
    });
    const evt2 = createEvent({
      id: '92222222-2222-4222-8222-222222222222',
      userId,
      title: 'حدث بصورة مشتركة',
      photoId: 'photo-shared',
      dateKey: '2026-11-01',
      time: '10:00',
      createdAt: day0Iso,
      updatedAt: day0Iso,
      syncStatus: 'synced',
      previouslySynced: true,
    });
    // Another brand-new offline event still referencing photo-shared
    const evtNewUsingShared = createEvent({
      id: '93333333-3333-4333-8333-333333333333',
      userId,
      title: 'حدث جديد يستخدم نفس الصورة',
      photoId: 'photo-shared',
      dateKey: '2026-12-05',
      time: '12:00',
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:00:00.000Z',
      syncStatus: 'pending',
      previouslySynced: false,
    });

    const storage = new MemoryStorage(
      [evt1, evt2, evtNewUsingShared],
      { [`supabase_last_sync_${userId}`]: day0Iso },
      [
        { id: 'photo-orphan', sizeBytes: 500 },
        { id: 'photo-shared', sizeBytes: 700 },
      ]
    );

    const mockClient = createMockSupabaseClient({
      claims: { sub: userId, email: 'user@khatwa.app' },
      initialRemoteRows: [], // Cloud returned EMPTY!
    });

    const eventsEmitted = [];
    const syncService = new SupabaseSyncService(storage, async () => mockClient);
    syncService.onChange((e) => eventsEmitted.push(e));

    // Step 1: Without confirmation -> blocked, 0 events deleted, 0 photos deleted!
    const firstRes = await syncService.sync({ nowMs: day35Ms });
    assert.equal(firstRes.status, 'confirmation_required');
    assert.equal(firstRes.cloudEmpty, true);
    assert.equal(firstRes.pendingDeleteCount, 2);
    assert.equal((await storage.getAllEvents()).length, 3);
    assert.equal((await storage.getAllPhotos()).length, 2);
    assert.ok(eventsEmitted.some((e) => e.type === 'reconcile-confirmation-needed'));

    // Step 2: After user confirms -> prunes the 2 deleted events, removes ONLY photo-orphan, preserves photo-shared!
    const confirmedRes = await syncService.sync({ nowMs: day35Ms, allowBulkPrune: true });
    assert.equal(confirmedRes.status, 'synced');
    assert.equal(confirmedRes.purgedCount, 2);
    assert.deepEqual(confirmedRes.removedPhotoIds, ['photo-orphan']);
    assert.equal(await storage.getPhoto('photo-orphan'), null);
    assert.ok(await storage.getPhoto('photo-shared'));
    assert.equal((await storage.getAllEvents()).length, 1);
  });

  it('requires user confirmation when non-empty cloud would prune >=10 local events', async () => {
    const userId = '11111111-1111-4111-8111-111111111111';
    const day0Iso = '2026-11-01T10:00:00.000Z';
    const day35Ms = new Date('2026-12-06T10:00:00.000Z').getTime();
    const makeUuid = (n) => `cccccccc-0000-4000-8000-${String(n).padStart(12, '0')}`;

    const activeRow = {
      id: makeUuid(1),
      user_id: userId,
      title: 'حدث ما زال نشطاً',
      category: 'work',
      amount: null,
      date_key: '2026-11-01',
      event_time: '09:00',
      event_timestamp: 1793523600000,
      is_important: false,
      version: 1,
      deleted_at: null,
      created_at: day0Iso,
      updated_at: day0Iso,
    };

    const localEvents = [
      createEvent({
        id: activeRow.id,
        userId,
        title: activeRow.title,
        category: 'work',
        dateKey: '2026-11-01',
        time: '09:00',
        createdAt: day0Iso,
        updatedAt: day0Iso,
        syncStatus: 'synced',
        previouslySynced: true,
      }),
    ];

    for (let i = 2; i <= 13; i++) {
      localEvents.push(
        createEvent({
          id: makeUuid(i),
          userId,
          title: `محذوف ${i}`,
          dateKey: '2026-11-01',
          time: '10:00',
          createdAt: day0Iso,
          updatedAt: day0Iso,
          syncStatus: 'synced',
          previouslySynced: true,
        })
      );
    }

    const storage = new MemoryStorage(localEvents, { [`supabase_last_sync_${userId}`]: day0Iso });
    const mockClient = createMockSupabaseClient({
      claims: { sub: userId, email: 'user@khatwa.app' },
      initialRemoteRows: [activeRow],
    });

    const syncService = new SupabaseSyncService(storage, async () => mockClient);
    const res = await syncService.sync({ nowMs: day35Ms });

    assert.equal(res.status, 'confirmation_required');
    assert.equal(res.cloudEmpty, false);
    assert.equal(res.pendingDeleteCount, 12);
    assert.equal((await storage.getAllEvents()).length, 13);
  });
});
