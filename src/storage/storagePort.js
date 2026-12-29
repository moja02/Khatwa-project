/**
 * Abstract StoragePort contract.
 * Any storage backend (IndexedDB, In-Memory, Cloud-backed hybrid) implements these methods.
 */
export class StoragePort {
  async init() {
    throw new Error('Not implemented');
  }
  async getAllEvents() {
    throw new Error('Not implemented');
  }
  async getEvent(_id) {
    throw new Error('Not implemented');
  }
  async putEvent(_event) {
    throw new Error('Not implemented');
  }
  async bulkPutEvents(_events) {
    throw new Error('Not implemented');
  }
  async deleteEvent(_id) {
    throw new Error('Not implemented');
  }
  async putPhoto(_photo) {
    throw new Error('Not implemented');
  }
  async getPhoto(_id) {
    throw new Error('Not implemented');
  }
  async deletePhoto(_id) {
    throw new Error('Not implemented');
  }
  async getAllPhotos() {
    throw new Error('Not implemented');
  }
  async getPhotosStats() {
    throw new Error('Not implemented');
  }
  async getSetting(_key) {
    throw new Error('Not implemented');
  }
  async setSetting(_key, _value) {
    throw new Error('Not implemented');
  }
  async getAllSettings() {
    throw new Error('Not implemented');
  }
  async clearAllData() {
    throw new Error('Not implemented');
  }
}

/**
 * In-memory StoragePort implementation for unit testing and SSR/fallback.
 */
export class MemoryStorage extends StoragePort {
  constructor(initialEvents = [], initialSettings = {}, initialPhotos = []) {
    super();
    this.events = new Map(initialEvents.map((e) => [e.id, { ...e }]));
    this.settings = new Map(Object.entries(initialSettings));
    this.photos = new Map(initialPhotos.map((p) => [p.id, { ...p }]));
  }

  async init() {
    return this;
  }

  async getAllEvents() {
    return Array.from(this.events.values()).map((e) => ({ ...e }));
  }

  async getEvent(id) {
    const found = this.events.get(id);
    return found ? { ...found } : null;
  }

  async putEvent(event) {
    this.events.set(event.id, { ...event });
    return { ...event };
  }

  async bulkPutEvents(events) {
    for (const evt of events) {
      this.events.set(evt.id, { ...evt });
    }
    return events.length;
  }

  async deleteEvent(id) {
    this.events.delete(id);
  }

  async putPhoto(photo) {
    this.photos.set(photo.id, { ...photo });
    return { ...photo };
  }

  async getPhoto(id) {
    const found = this.photos.get(id);
    return found ? { ...found } : null;
  }

  async deletePhoto(id) {
    this.photos.delete(id);
  }

  async getAllPhotos() {
    return Array.from(this.photos.values()).map((p) => ({ ...p }));
  }

  async getPhotosStats() {
    let totalBytes = 0;
    for (const p of this.photos.values()) {
      totalBytes += p.sizeBytes || p.blob?.size || 0;
    }
    return { count: this.photos.size, totalBytes };
  }

  async getSetting(key) {
    return this.settings.has(key) ? this.settings.get(key) : null;
  }

  async setSetting(key, value) {
    this.settings.set(key, value);
    return value;
  }

  async getAllSettings() {
    return Object.fromEntries(this.settings.entries());
  }

  async clearAllData() {
    this.events.clear();
    this.photos.clear();
    this.settings.clear();
  }
}
