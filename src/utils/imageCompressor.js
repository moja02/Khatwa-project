import { PHOTO_MAX_DIMENSION, PHOTO_QUALITY } from '../config/constants.js';

/**
 * Pure helper to scale dimensions so the longest side does not exceed maxDimension.
 */
export function calculateScaledDimensions(width, height, maxDimension = PHOTO_MAX_DIMENSION) {
  if (!width || !height || width <= 0 || height <= 0) {
    throw new Error('INVALID_IMAGE_DIMENSIONS');
  }
  const longest = Math.max(width, height);
  if (longest <= maxDimension) {
    return { width, height };
  }
  const scale = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function loadViaImageElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ source: img, width: img.naturalWidth, height: img.naturalHeight, close: null });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('IMAGE_DECODE_FAILED'));
    };
    img.src = url;
  });
}

async function decodeImageSource(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        close: () => bitmap.close(),
      };
    } catch {
      // Fall back to HTMLImageElement for formats/environments where createImageBitmap rejects options
    }
  }
  return loadViaImageElement(file);
}

/**
 * Compresses an image File/Blob so its longest side <= maxDimension (default 1600px).
 */
export async function compressImageFile(
  file,
  maxDimension = PHOTO_MAX_DIMENSION,
  quality = PHOTO_QUALITY
) {
  if (!file || (file.type && !file.type.startsWith('image/'))) {
    throw new Error('INVALID_IMAGE_FILE');
  }

  const decoded = await decodeImageSource(file);
  try {
    const { width, height } = calculateScaledDimensions(
      decoded.width,
      decoded.height,
      maxDimension
    );

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('CANVAS_UNAVAILABLE');
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(decoded.source, 0, 0, width, height);

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) resolve(result);
          else reject(new Error('IMAGE_COMPRESS_FAILED'));
        },
        'image/jpeg',
        quality
      );
    });

    return {
      blob,
      mimeType: blob.type || 'image/jpeg',
      width,
      height,
      sizeBytes: blob.size,
    };
  } finally {
    if (decoded.close) decoded.close();
  }
}
