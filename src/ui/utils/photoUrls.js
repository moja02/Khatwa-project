export function createPhotoUrlStore(storage) {
  const urlCache = new Map();
  const pendingLoads = new Map();

  async function getUrl(photoId) {
    if (!photoId) return null;
    if (urlCache.has(photoId)) return urlCache.get(photoId);
    if (pendingLoads.has(photoId)) return pendingLoads.get(photoId);

    const promise = (async () => {
      try {
        const record = await storage.getPhoto(photoId);
        if (!record?.blob) return null;
        const url = URL.createObjectURL(record.blob);
        urlCache.set(photoId, url);
        return url;
      } finally {
        pendingLoads.delete(photoId);
      }
    })();

    pendingLoads.set(photoId, promise);
    return promise;
  }

  function setUrlFromBlob(photoId, blob) {
    if (!photoId || !blob) return null;
    if (urlCache.has(photoId)) {
      URL.revokeObjectURL(urlCache.get(photoId));
    }
    const url = URL.createObjectURL(blob);
    urlCache.set(photoId, url);
    return url;
  }

  function revoke(photoId) {
    if (!photoId || !urlCache.has(photoId)) return;
    URL.revokeObjectURL(urlCache.get(photoId));
    urlCache.delete(photoId);
  }

  function revokeAll() {
    for (const url of urlCache.values()) {
      URL.revokeObjectURL(url);
    }
    urlCache.clear();
    pendingLoads.clear();
  }

  function hydrateImages(rootEl) {
    if (!rootEl) return;
    const imgs = rootEl.querySelectorAll('img[data-photo-id]');
    imgs.forEach((img) => {
      const photoId = img.dataset.photoId;
      if (!photoId) return;
      if (urlCache.has(photoId)) {
        img.src = urlCache.get(photoId);
        img.classList.add('is-loaded');
        return;
      }
      getUrl(photoId).then((url) => {
        if (url && img.isConnected && img.dataset.photoId === photoId) {
          img.src = url;
          img.classList.add('is-loaded');
        }
      });
    });
  }

  return { getUrl, setUrlFromBlob, revoke, revokeAll, hydrateImages };
}
