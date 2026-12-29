import { createEvent, generateEventId, isUuid } from '../domain/event.js';
import { getSupabaseClient } from './supabaseClient.js';
import { SyncPort } from './syncPort.js';

const LAST_SYNC_KEY_PREFIX = 'supabase_last_sync_';
const PROFILE_NAME_KEY_PREFIX = 'profile_name_';
const PROFILE_PENDING_KEY_PREFIX = 'profile_pending_';
export const TOMBSTONE_STALE_DAYS = 29;
const TOMBSTONE_STALE_MS = TOMBSTONE_STALE_DAYS * 24 * 60 * 60 * 1000;
export const SYNC_PAGE_SIZE = 1000;
export const BULK_PRUNE_CONFIRM_THRESHOLD = 10;

export function extractFirstName(fullName) {
  const clean = typeof fullName === 'string' ? fullName.trim() : '';
  if (!clean) return '';
  return clean.split(/\s+/)[0] || '';
}

function toDbRow(evt, userId) {
  return {
    id: evt.id,
    user_id: userId,
    title: evt.title && evt.title.trim() ? evt.title : '📷',
    category: evt.category,
    amount: evt.amount,
    date_key: evt.dateKey,
    event_time: evt.time,
    event_timestamp: evt.timestamp,
    is_important: Boolean(evt.isImportant),
    version: evt.version || 1,
    deleted_at: evt.deletedAt || null,
    created_at: evt.createdAt,
  };
}

function fromDbRow(row, localExisting = null) {
  const preservePhotoId = localExisting?.photoId || null;
  const title =
    row.title === '📷' && preservePhotoId && localExisting?.title === ''
      ? ''
      : row.title;

  return createEvent({
    id: row.id,
    userId: row.user_id,
    title,
    photoId: preservePhotoId,
    category: row.category,
    amount: row.amount === null || row.amount === undefined ? null : Number(row.amount),
    dateKey: row.date_key,
    time: String(row.event_time).slice(0, 5),
    isImportant: Boolean(row.is_important),
    version: row.version || 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at || null,
    syncStatus: 'synced',
    previouslySynced: true,
  });
}

export class SupabaseSyncService extends SyncPort {
  constructor(
    storage,
    clientProvider = getSupabaseClient,
    { pageSize = SYNC_PAGE_SIZE, bulkPruneThreshold = BULK_PRUNE_CONFIRM_THRESHOLD } = {}
  ) {
    super();
    this.storage = storage;
    this.clientProvider = clientProvider;
    this.pageSize = pageSize;
    this.bulkPruneThreshold = bulkPruneThreshold;
    this.syncInFlight = null;
    this.debounceTimer = null;
    this.listeners = new Set();
    this.authUnsubscribe = null;
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(payload) {
    this.listeners.forEach((fn) => fn(payload));
  }

  async initAuthListener() {
    const client = await this.clientProvider();
    if (!client || this.authUnsubscribe) return;

    const { data } = client.auth.onAuthStateChange((event) => {
      this.emit({ type: 'auth', event });
      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
        this.scheduleSync(150);
      }
    });
    this.authUnsubscribe = () => data?.subscription?.unsubscribe();
  }

  /**
   * Verifies current session via getClaims() as recommended by Supabase docs.
   */
  async getAuthStatus() {
    const client = await this.clientProvider();
    if (!client) {
      return { authenticated: false, userId: null, email: null, offlineSdk: true };
    }

    try {
      const { data, error } = await client.auth.getClaims();
      if (error || !data?.claims?.sub) {
        return { authenticated: false, userId: null, email: null, offlineSdk: false };
      }
      return {
        authenticated: true,
        userId: data.claims.sub,
        email: data.claims.email || null,
        claims: data.claims,
        offlineSdk: false,
      };
    } catch {
      return { authenticated: false, userId: null, email: null, offlineSdk: false };
    }
  }

  /**
   * Route / action guard for protected cloud operations.
   */
  async requireAuthenticated() {
    const status = await this.getAuthStatus();
    if (!status.authenticated || !status.userId) {
      throw new Error('AUTH_REQUIRED');
    }
    return status;
  }

  async signInWithPassword(email, password) {
    const client = await this.clientProvider();
    if (!client) throw new Error('NETWORK_OR_SDK_UNAVAILABLE');

    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw error;
    return data;
  }

  async signUp(email, password, redirectTo) {
    const client = await this.clientProvider();
    if (!client) throw new Error('NETWORK_OR_SDK_UNAVAILABLE');

    const options = redirectTo ? { emailRedirectTo: redirectTo } : undefined;
    const { data, error } = await client.auth.signUp({ email, password, options });
    if (error) throw error;
    return {
      user: data.user,
      session: data.session,
      needsEmailConfirmation: Boolean(data.user && !data.session),
    };
  }

  async signInWithMagicLink(email, redirectTo) {
    const client = await this.clientProvider();
    if (!client) throw new Error('NETWORK_OR_SDK_UNAVAILABLE');

    const { error } = await client.auth.signInWithOtp({
      email,
      options: redirectTo ? { emailRedirectTo: redirectTo } : undefined,
    });
    if (error) throw error;
  }

  async signInWithGoogle(redirectTo) {
    const client = await this.clientProvider();
    if (!client) throw new Error('NETWORK_OR_SDK_UNAVAILABLE');

    const { data, error } = await client.auth.signInWithOAuth({
      provider: 'google',
      options: redirectTo ? { redirectTo } : undefined,
    });
    if (error) throw error;
    return data;
  }

  async signOut() {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    const client = await this.clientProvider();
    if (client) {
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      try {
        await (isOffline
          ? client.auth.signOut({ scope: 'local' })
          : client.auth.signOut());
      } catch {
        await client.auth.signOut({ scope: 'local' }).catch(() => {});
      }
    }
    this.emit({ type: 'auth', event: 'SIGNED_OUT' });
  }

  /**
   * Permanently deletes the authenticated user's cloud account (and cascades events/profile)
   * via the protected `delete-account` Edge Function, then clears only that account's local IndexedDB data.
   */
  async deleteAccountAndLocalData() {
    const auth = await this.getAuthStatus();

    if (auth.authenticated && auth.userId) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        throw new Error('NETWORK_OR_SDK_UNAVAILABLE');
      }
      const client = await this.clientProvider();
      if (!client) {
        throw new Error('NETWORK_OR_SDK_UNAVAILABLE');
      }

      const { data, error } = await client.functions.invoke('delete-account', {
        method: 'POST',
      });
      if (error || !data?.deleted) {
        throw error || new Error('ACCOUNT_DELETE_FAILED');
      }

      await client.auth.signOut({ scope: 'local' }).catch(() => {});
    }

    const ownerId = auth.authenticated && auth.userId ? auth.userId : null;
    await this.storage.clearAccountData(ownerId);
    this.emit({ type: 'auth', event: 'SIGNED_OUT' });
  }

  getSuggestedNameFromAuth(authStatus) {
    const meta = authStatus?.claims?.user_metadata;
    if (!meta || typeof meta !== 'object') return '';
    const candidate = meta.full_name || meta.name || meta.given_name || '';
    return typeof candidate === 'string' ? candidate.trim() : '';
  }

  async getProfileName() {
    const auth = await this.getAuthStatus();
    if (!auth.authenticated || !auth.userId) return null;

    const cacheKey = `${PROFILE_NAME_KEY_PREFIX}${auth.userId}`;
    const cached = await this.storage.getSetting(cacheKey);

    const client = await this.clientProvider();
    if (client && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      try {
        const { data, error } = await client
          .from('profiles')
          .select('full_name')
          .eq('id', auth.userId)
          .maybeSingle();
        if (!error && data?.full_name) {
          await this.storage.setSetting(cacheKey, data.full_name);
          return data.full_name;
        }
      } catch {
        // Fallback to cached local profile name when offline
      }
    }

    return cached || null;
  }

  async saveProfileName(fullName) {
    const auth = await this.requireAuthenticated();
    const clean = typeof fullName === 'string' ? fullName.trim().slice(0, 80) : '';
    if (!clean) {
      throw new Error('PROFILE_NAME_REQUIRED');
    }

    const cacheKey = `${PROFILE_NAME_KEY_PREFIX}${auth.userId}`;
    const pendingKey = `${PROFILE_PENDING_KEY_PREFIX}${auth.userId}`;
    await this.storage.setSetting(cacheKey, clean);

    const client = await this.clientProvider();
    if (client && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      const { error } = await client
        .from('profiles')
        .upsert({ id: auth.userId, full_name: clean }, { onConflict: 'id' });
      if (!error) {
        await this.storage.setSetting(pendingKey, null);
        return clean;
      }
    }

    await this.storage.setSetting(pendingKey, clean);
    return clean;
  }

  scheduleSync(delayMs = 600) {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      this.sync().catch(() => {
        // Silent background sync retry on next online/edit event
      });
    }, delayMs);
  }

  async markDirty(_eventId) {
    this.scheduleSync(600);
  }

  async markDeleted(_eventId) {
    this.scheduleSync(600);
  }

  async fetchAllPages(buildPageQuery) {
    const allRows = [];
    let offset = 0;

    while (true) {
      const from = offset;
      const to = offset + this.pageSize - 1;
      const { data, error } = await buildPageQuery(from, to);
      if (error) throw error;
      if (!Array.isArray(data)) {
        throw new Error('INCOMPLETE_REMOTE_RESPONSE');
      }
      allRows.push(...data);
      if (data.length < this.pageSize) {
        break;
      }
      offset += this.pageSize;
    }

    return allRows;
  }

  async cleanupOrphanedPhotos(candidatePhotoIds) {
    if (
      !candidatePhotoIds?.size ||
      typeof this.storage.getAllEvents !== 'function' ||
      typeof this.storage.deletePhoto !== 'function'
    ) {
      return [];
    }
    const remainingEvents = await this.storage.getAllEvents();
    const stillReferenced = new Set(remainingEvents.map((e) => e.photoId).filter(Boolean));
    const removedPhotoIds = [];
    for (const pid of candidatePhotoIds) {
      if (!stillReferenced.has(pid)) {
        await this.storage.deletePhoto(pid);
        removedPhotoIds.push(pid);
      }
    }
    return removedPhotoIds;
  }

  async sync({ nowMs = Date.now(), allowBulkPrune = false } = {}) {
    if (this.syncInFlight) return this.syncInFlight;

    this.syncInFlight = (async () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return { status: 'offline', pushedCount: 0, pulledCount: 0, purgedCount: 0 };
      }

      const auth = await this.getAuthStatus();
      if (!auth.authenticated || !auth.userId) {
        return { status: 'unauthenticated', pushedCount: 0, pulledCount: 0, purgedCount: 0 };
      }

      const client = await this.clientProvider();
      if (!client) {
        return { status: 'offline', pushedCount: 0, pulledCount: 0, purgedCount: 0 };
      }

      const userId = auth.userId;
      this.emit({ type: 'sync', state: 'syncing' });

      try {
        const syncKey = `${LAST_SYNC_KEY_PREFIX}${userId}`;
        const lastSyncAt = await this.storage.getSetting(syncKey);
        const lastSyncMs = lastSyncAt ? new Date(lastSyncAt).getTime() : NaN;
        const isStaleOffline =
          Boolean(lastSyncAt) &&
          Number.isFinite(lastSyncMs) &&
          nowMs - lastSyncMs >= TOMBSTONE_STALE_MS;

        let pulledCount = 0;
        let purgedCount = 0;
        let maxUpdatedAt = lastSyncAt || null;
        const candidatePhotoIdsForCleanup = new Set();

        if (isStaleOffline) {
          // Device was offline >= 29 days: paginate ALL active remote rows BEFORE touching any local data.
          const activeRows = await this.fetchAllPages((from, to) =>
            client
              .from('events')
              .select('*')
              .is('deleted_at', null)
              .order('updated_at', { ascending: true })
              .order('id', { ascending: true })
              .range(from, to)
          );

          const remoteActiveIds = new Set(activeRows.map((r) => r.id));
          const localSnapshot = await this.storage.getAllEvents();
          const toPrune = [];

          for (const evt of localSnapshot) {
            if (evt.userId !== userId) continue;
            const knownToServer =
              evt.syncStatus === 'synced' ||
              evt.previouslySynced === true ||
              evt.syncStatus === 'deleted' ||
              (lastSyncAt && evt.createdAt <= lastSyncAt);

            if (knownToServer && !remoteActiveIds.has(evt.id)) {
              toPrune.push(evt);
            }
          }

          const cloudEmpty = activeRows.length === 0;
          const needsConfirm =
            toPrune.length > 0 &&
            !allowBulkPrune &&
            (cloudEmpty || toPrune.length >= this.bulkPruneThreshold);

          if (needsConfirm) {
            const payload = {
              status: 'confirmation_required',
              pendingDeleteCount: toPrune.length,
              cloudEmpty,
              pushedCount: 0,
              pulledCount: 0,
              purgedCount: 0,
              isStaleOffline: true,
            };
            this.emit({ type: 'sync', state: 'idle' });
            this.emit({
              type: 'reconcile-confirmation-needed',
              pendingDeleteCount: toPrune.length,
              cloudEmpty,
            });
            return payload;
          }

          for (const evt of toPrune) {
            if (evt.photoId) candidatePhotoIdsForCleanup.add(evt.photoId);
            await this.storage.deleteEvent(evt.id);
            purgedCount += 1;
          }

          for (const row of activeRows) {
            if (!maxUpdatedAt || row.updated_at > maxUpdatedAt) {
              maxUpdatedAt = row.updated_at;
            }
            const local = await this.storage.getEvent(row.id);
            const remoteEvent = fromDbRow(row, local);
            if (!local) {
              await this.storage.putEvent(remoteEvent);
              pulledCount += 1;
            } else if (
              local.syncStatus !== 'pending' &&
              local.syncStatus !== 'deleted' &&
              row.updated_at >= local.updatedAt
            ) {
              await this.storage.putEvent(remoteEvent);
              pulledCount += 1;
            }
          }
        } else {
          // Normal incremental pull (< 29 days offline) in pages before push
          const remoteRows = await this.fetchAllPages((from, to) => {
            let q = client
              .from('events')
              .select('*')
              .order('updated_at', { ascending: true })
              .order('id', { ascending: true })
              .range(from, to);

            if (lastSyncAt) {
              q = q.gt('updated_at', lastSyncAt);
            }
            return q;
          });

          for (const row of remoteRows) {
            if (!maxUpdatedAt || row.updated_at > maxUpdatedAt) {
              maxUpdatedAt = row.updated_at;
            }

            const local = await this.storage.getEvent(row.id);

            if (row.deleted_at) {
              if (local && (local.syncStatus !== 'pending' || row.updated_at >= local.updatedAt)) {
                if (local.photoId) candidatePhotoIdsForCleanup.add(local.photoId);
                await this.storage.deleteEvent(row.id);
                pulledCount += 1;
              }
              continue;
            }

            const remoteEvent = fromDbRow(row, local);
            if (!local) {
              await this.storage.putEvent(remoteEvent);
              pulledCount += 1;
            } else if (
              local.syncStatus !== 'pending' &&
              local.syncStatus !== 'deleted' &&
              row.updated_at >= local.updatedAt
            ) {
              await this.storage.putEvent(remoteEvent);
              pulledCount += 1;
            }
          }
        }

        const removedPhotoIds = await this.cleanupOrphanedPhotos(candidatePhotoIdsForCleanup);

        // Push local pending/deleted records strictly owned by this account (never auto-claim guest data)
        const allLocal = await this.storage.getAllEvents();
        const toPush = [];

        for (const evt of allLocal) {
          const belongsHere = evt.userId === userId;
          if (!belongsHere) continue;

          const needsPush =
            evt.syncStatus === 'pending' ||
            evt.syncStatus === 'local' ||
            evt.syncStatus === 'deleted';

          if (!needsPush) continue;

          let normalized = evt;
          if (!isUuid(evt.id)) {
            const newId = generateEventId();
            await this.storage.deleteEvent(evt.id);
            normalized = { ...evt, id: newId };
            await this.storage.putEvent(normalized);
          }
          toPush.push(normalized);
        }

        let pushedCount = 0;
        if (toPush.length > 0) {
          const rows = toPush.map((evt) => toDbRow(evt, userId));
          const { error: upsertErr } = await client
            .from('events')
            .upsert(rows, { onConflict: 'id' });
          if (upsertErr) throw upsertErr;

          for (const evt of toPush) {
            if (evt.deletedAt) {
              await this.storage.deleteEvent(evt.id);
            } else {
              await this.storage.putEvent({
                ...evt,
                userId,
                syncStatus: 'synced',
                previouslySynced: true,
              });
            }
          }
          pushedCount = toPush.length;
        }

        const nowIso = new Date(nowMs).toISOString();
        const syncedAt = maxUpdatedAt && maxUpdatedAt > nowIso ? maxUpdatedAt : nowIso;
        await this.storage.setSetting(syncKey, syncedAt);

        // Sync pending profile name if saved offline
        const pendingProfileKey = `${PROFILE_PENDING_KEY_PREFIX}${userId}`;
        const pendingName = await this.storage.getSetting(pendingProfileKey);
        if (pendingName) {
          const { error: profErr } = await client
            .from('profiles')
            .upsert({ id: userId, full_name: pendingName }, { onConflict: 'id' });
          if (!profErr) {
            await this.storage.setSetting(pendingProfileKey, null);
          }
        }

        const result = {
          status: 'synced',
          pushedCount,
          pulledCount,
          purgedCount,
          removedPhotoIds,
          isStaleOffline,
          syncedAt,
        };
        this.emit({ type: 'sync', state: 'idle', result });
        return result;
      } catch (err) {
        this.emit({ type: 'sync', state: 'error', error: err });
        throw err;
      } finally {
        this.syncInFlight = null;
      }
    })();

    return this.syncInFlight;
  }
}
