/**
 * Extension boundary for future authentication and cloud synchronization.
 * In v1 (local-first), LocalOnlySyncService acts as a clean no-op adapter.
 */
export class SyncPort {
  async getAuthStatus() {
    return { authenticated: false, userId: null };
  }
  async markDirty(_eventId) {}
  async markDeleted(_eventId) {}
  async sync() {
    return { status: 'local-only', syncedAt: null };
  }
}

export class LocalOnlySyncService extends SyncPort {}
