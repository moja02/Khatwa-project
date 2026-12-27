import { createEvent, generateEventId, isUuid } from '../domain/event.js';
import { getSupabaseClient } from './supabaseClient.js';
import { SyncPort } from './syncPort.js';

const LAST_SYNC_KEY_PREFIX = 'supabase_last_sync_';

function toDbRow(evt, userId) {
  return {
    id: evt.id,
    user_id: userId,
    title: evt.title,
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

function fromDbRow(row) {
  return createEvent({
    id: row.id,
    userId: row.user_id,
    title: row.title,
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
  });
}

export class SupabaseSyncService extends SyncPort {
  constructor(storage, clientProvider = getSupabaseClient) {
    super();
    this.storage = storage;
    this.clientProvider = clientProvider;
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
    const client = await this.clientProvider();
    if (client) {
      await client.auth.signOut();
    }
    this.emit({ type: 'auth', event: 'SIGNED_OUT' });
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

  async sync() {
    if (this.syncInFlight) return this.syncInFlight;

    this.syncInFlight = (async () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return { status: 'offline', pushedCount: 0, pulledCount: 0 };
      }

      const auth = await this.getAuthStatus();
      if (!auth.authenticated || !auth.userId) {
        return { status: 'unauthenticated', pushedCount: 0, pulledCount: 0 };
      }

      const client = await this.clientProvider();
      if (!client) {
        return { status: 'offline', pushedCount: 0, pulledCount: 0 };
      }

      const userId = auth.userId;
      this.emit({ type: 'sync', state: 'syncing' });

      try {
        // 1. Push local pending/unclaimed/deleted records
        const allLocal = await this.storage.getAllEvents();
        const toPush = [];

        for (const evt of allLocal) {
          const belongsHere = evt.userId === userId || evt.userId === null;
          if (!belongsHere) continue;

          const needsPush =
            evt.syncStatus === 'pending' ||
            evt.syncStatus === 'local' ||
            evt.syncStatus === 'deleted' ||
            evt.userId === null;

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
        const pushedIds = new Set();
        if (toPush.length > 0) {
          const rows = toPush.map((evt) => toDbRow(evt, userId));
          const { error: upsertErr } = await client
            .from('events')
            .upsert(rows, { onConflict: 'id' });
          if (upsertErr) throw upsertErr;

          for (const evt of toPush) {
            pushedIds.add(evt.id);
            if (evt.deletedAt) {
              await this.storage.deleteEvent(evt.id);
            } else {
              await this.storage.putEvent({
                ...evt,
                userId,
                syncStatus: 'synced',
              });
            }
          }
          pushedCount = toPush.length;
        }

        // 2. Pull remote changes incrementally
        const syncKey = `${LAST_SYNC_KEY_PREFIX}${userId}`;
        const lastSyncAt = await this.storage.getSetting(syncKey);

        let query = client
          .from('events')
          .select('*')
          .order('updated_at', { ascending: true });

        if (lastSyncAt) {
          query = query.gt('updated_at', lastSyncAt);
        }

        const { data: remoteRows, error: pullErr } = await query;
        if (pullErr) throw pullErr;

        let pulledCount = 0;
        let maxUpdatedAt = lastSyncAt || null;

        for (const row of remoteRows || []) {
          if (!maxUpdatedAt || row.updated_at > maxUpdatedAt) {
            maxUpdatedAt = row.updated_at;
          }

          if (pushedIds.has(row.id)) {
            continue;
          }

          const local = await this.storage.getEvent(row.id);

          if (row.deleted_at) {
            if (local && (local.syncStatus !== 'pending' || row.updated_at >= local.updatedAt)) {
              await this.storage.deleteEvent(row.id);
              pulledCount += 1;
            }
            continue;
          }

          const remoteEvent = fromDbRow(row);
          if (!local) {
            await this.storage.putEvent(remoteEvent);
            pulledCount += 1;
          } else if (local.syncStatus !== 'pending' && row.updated_at >= local.updatedAt) {
            await this.storage.putEvent(remoteEvent);
            pulledCount += 1;
          }
        }

        const syncedAt = maxUpdatedAt || new Date().toISOString();
        await this.storage.setSetting(syncKey, syncedAt);

        const result = {
          status: 'synced',
          pushedCount,
          pulledCount,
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
