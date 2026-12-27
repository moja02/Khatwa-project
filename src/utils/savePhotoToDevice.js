/**
 * Saves a compressed image Blob to the user's device / gallery.
 */
export async function savePhotoToDevice(blob, filenamePrefix = 'khatwa-photo') {
  if (!blob) throw new Error('NO_PHOTO_BLOB');

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const ext = blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg';
  const filename = `${filenamePrefix}-${stamp}.${ext}`;

  const isIos =
    typeof navigator !== 'undefined' && /iPad|iPhone|iPod/.test(navigator.userAgent || '');

  // On iOS Safari, Web Share with a File lets the user tap "Save Image" straight to Apple Photos
  if (isIos && typeof navigator.share === 'function' && typeof File === 'function') {
    try {
      const file = new File([blob], filename, { type: blob.type || 'image/jpeg' });
      if (!navigator.canShare || navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: filename });
        return { method: 'share', filename };
      }
    } catch (err) {
      if (err?.name === 'AbortError') {
        return { method: 'cancelled', filename };
      }
    }
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return { method: 'download', filename };
}
