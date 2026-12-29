import { DB_CONFIG } from '../config/constants.js';
import { StoragePort } from './storagePort.js';

export class IndexedDbStorage extends StoragePort {
  constructor(dbName = DB_CONFIG.NAME, version = DB_CONFIG.VERSION) {
    super();
    this.dbName = dbName;
    this.version = version;
    this.db = null;
  }

  async init() {
    if (this.db) return this;
    if (typeof indexedDB === 'undefined') {
      throw new Error('IndexedDB is not supported in this environment');
    }

    this.db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(this.dbName, this.version);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(DB_CONFIG.STORES.EVENTS)) {
          const eventStore = db.createObjectStore(DB_CONFIG.STORES.EVENTS, { keyPath: 'id' });
          eventStore.createIndex('by_dateKey', 'dateKey', { unique: false });
          eventStore.createIndex('by_timestamp', 'timestamp', { unique: false });
          eventStore.createIndex('by_category', 'category', { unique: false });
        }
        if (!db.objectStoreNames.contains(DB_CONFIG.STORES.SETTINGS)) {
          db.createObjectStore(DB_CONFIG.STORES.SETTINGS, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(DB_CONFIG.STORES.PHOTOS)) {
          db.createObjectStore(DB_CONFIG.STORES.PHOTOS, { keyPath: 'id' });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Failed to open IndexedDB'));
    });

    return this;
  }

  async ensureDb() {
    if (!this.db) await this.init();
    return this.db;
  }

  async getAllEvents() {
    const db = await this.ensureDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_CONFIG.STORES.EVENTS, 'readonly');
      const store = tx.objectStore(DB_CONFIG.STORES.EVENTS);
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async getEvent(id) {
    const db = await this.ensureDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_CONFIG.STORES.EVENTS, 'readonly');
      const store = tx.objectStore(DB_CONFIG.STORES.EVENTS);
      const req = store.get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async putEvent(event) {
    const db = await this.ensureDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_CONFIG.STORES.EVENTS, 'readwrite');
      const store = tx.objectStore(DB_CONFIG.STORES.EVENTS);
      store.put(event);
      tx.oncomplete = () => resolve({ ...event });
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
    });
  }

  async bulkPutEvents(events) {
    if (!events.length) return 0;
    const db = await this.ensureDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_CONFIG.STORES.EVENTS, 'readwrite');
      const store = tx.objectStore(DB_CONFIG.STORES.EVENTS);
      for (const evt of events) {
        store.put(evt);
      }
      tx.oncomplete = () => resolve(events.length);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
    });
  }

  async deleteEvent(id) {
    const db = await this.ensureDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_CONFIG.STORES.EVENTS, 'readwrite');
      const store = tx.objectStore(DB_CONFIG.STORES.EVENTS);
      store.delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async putPhoto(photo) {
    const db = await this.ensureDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_CONFIG.STORES.PHOTOS, 'readwrite');
      const store = tx.objectStore(DB_CONFIG.STORES.PHOTOS);
      store.put(photo);
      tx.oncomplete = () => resolve({ ...photo });
      tx.onerror = () => reject(tx.error);
    });
  }

  async getPhoto(id) {
    if (!id) return null;
    const db = await this.ensureDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_CONFIG.STORES.PHOTOS, 'readonly');
      const store = tx.objectStore(DB_CONFIG.STORES.PHOTOS);
      const req = store.get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async deletePhoto(id) {
    if (!id) return;
    const db = await this.ensureDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_CONFIG.STORES.PHOTOS, 'readwrite');
      const store = tx.objectStore(DB_CONFIG.STORES.PHOTOS);
      store.delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async getAllPhotos() {
    const db = await this.ensureDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_CONFIG.STORES.PHOTOS, 'readonly');
      const store = tx.objectStore(DB_CONFIG.STORES.PHOTOS);
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async getPhotosStats(ownerId = undefined) {
    const photos = await this.getAllPhotos();
    let count = 0;
    let totalBytes = 0;
    for (const p of photos) {
      if (ownerId !== undefined && (p.userId ?? null) !== (ownerId ?? null)) {
        continue;
      }
      count += 1;
      totalBytes += p.sizeBytes || p.blob?.size || 0;
    }
    return { count, totalBytes };
  }

  async migrateLegacyOwnership() {
    const done = await this.getSetting('legacy_photo_ownership_v1');
    if (done) return;

    const [events, photos] = await Promise.all([
      this.getAllEvents(),
      this.getAllPhotos(),
    ]);

    const photoOwnerMap = new Map();
    for (const evt of events) {
      if (evt.photoId && evt.userId) {
        photoOwnerMap.set(evt.photoId, evt.userId);
      }
    }

    for (const photo of photos) {
      if (photo.userId === undefined) {
        await this.putPhoto({
          ...photo,
          userId: photoOwnerMap.get(photo.id) ?? null,
        });
      }
    }

    await this.setSetting('legacy_photo_ownership_v1', true);
  }

  async getSetting(key) {
    const db = await this.ensureDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_CONFIG.STORES.SETTINGS, 'readonly');
      const store = tx.objectStore(DB_CONFIG.STORES.SETTINGS);
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result ? req.result.value : null);
      req.onerror = () => reject(req.error);
    });
  }

  async setSetting(key, value) {
    const db = await this.ensureDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_CONFIG.STORES.SETTINGS, 'readwrite');
      const store = tx.objectStore(DB_CONFIG.STORES.SETTINGS);
      store.put({ key, value });
      tx.oncomplete = () => resolve(value);
      tx.onerror = () => reject(tx.error);
    });
  }

  async getAllSettings() {
    const db = await this.ensureDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_CONFIG.STORES.SETTINGS, 'readonly');
      const store = tx.objectStore(DB_CONFIG.STORES.SETTINGS);
      const req = store.getAll();
      req.onsuccess = () => {
        const result = {};
        for (const item of req.result || []) {
          result[item.key] = item.value;
        }
        resolve(result);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async clearAccountData(ownerId = null) {
    const normalizedOwner = ownerId ?? null;
    const [allEvents, allPhotos, allSettings] = await Promise.all([
      this.getAllEvents(),
      this.getAllPhotos(),
      this.getAllSettings(),
    ]);

    const otherReferencedPhotos = new Set();
    const eventIdsToDelete = [];
    for (const evt of allEvents) {
      if ((evt.userId ?? null) === normalizedOwner) {
        eventIdsToDelete.push(evt.id);
      } else if (evt.photoId) {
        otherReferencedPhotos.add(evt.photoId);
      }
    }

    const photoIdsToDelete = [];
    for (const photo of allPhotos) {
      if ((photo.userId ?? null) === normalizedOwner && !otherReferencedPhotos.has(photo.id)) {
        photoIdsToDelete.push(photo.id);
      }
    }

    const scopePrefix = `scope::${normalizedOwner || 'guest'}::`;
    const settingKeysToDelete = Object.keys(allSettings).filter(
      (key) =>
        key.startsWith(scopePrefix) ||
        (normalizedOwner &&
          (key === `supabase_last_sync_${normalizedOwner}` ||
            key === `profile_name_${normalizedOwner}` ||
            key === `profile_pending_${normalizedOwner}` ||
            key === `guest_prompt_skipped_${normalizedOwner}`))
    );

    const db = await this.ensureDb();
    const storeNames = [
      DB_CONFIG.STORES.EVENTS,
      DB_CONFIG.STORES.PHOTOS,
      DB_CONFIG.STORES.SETTINGS,
    ];
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeNames, 'readwrite');
      const evtStore = tx.objectStore(DB_CONFIG.STORES.EVENTS);
      const photoStore = tx.objectStore(DB_CONFIG.STORES.PHOTOS);
      const settingsStore = tx.objectStore(DB_CONFIG.STORES.SETTINGS);

      for (const id of eventIdsToDelete) evtStore.delete(id);
      for (const pid of photoIdsToDelete) photoStore.delete(pid);
      for (const key of settingKeysToDelete) settingsStore.delete(key);

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Account clear aborted'));
    });
  }

  async clearAllData() {
    const db = await this.ensureDb();
    const storeNames = [
      DB_CONFIG.STORES.EVENTS,
      DB_CONFIG.STORES.PHOTOS,
      DB_CONFIG.STORES.SETTINGS,
    ];
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeNames, 'readwrite');
      for (const name of storeNames) {
        tx.objectStore(name).clear();
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Clear aborted'));
    });
  }
}

/**
 * Requests persistent browser storage so IndexedDB won't be evicted under disk pressure.
 */
export async function requestPersistentStorage() {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) {
    return { supported: false, persisted: false };
  }
  try {
    const alreadyPersisted = navigator.storage.persisted
      ? await navigator.storage.persisted()
      : false;
    if (alreadyPersisted) {
      return { supported: true, persisted: true };
    }
    const granted = await navigator.storage.persist();
    return { supported: true, persisted: Boolean(granted) };
  } catch {
    return { supported: true, persisted: false };
  }
}

/**
 * Inspects current browser storage persistence and quota usage.
 */
export async function getStorageStatus() {
  if (typeof navigator === 'undefined' || !navigator.storage) {
    return { supported: false, persisted: false, usageBytes: null, quotaBytes: null };
  }
  let persisted = false;
  let usageBytes = null;
  let quotaBytes = null;

  try {
    if (navigator.storage.persisted) {
      persisted = await navigator.storage.persisted();
    }
    if (navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      usageBytes = typeof est.usage === 'number' ? est.usage : null;
      quotaBytes = typeof est.quota === 'number' ? est.quota : null;
    }
  } catch {
    // Ignore unsupported browser quirks
  }

  return {
    supported: Boolean(navigator.storage.persist),
    persisted,
    usageBytes,
    quotaBytes,
  };
}
