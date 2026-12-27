import { PHOTO_MAX_DIMENSION, PHOTO_QUALITY } from '../../config/constants.js';
import { i18n } from '../../i18n/index.js';
import { calculateScaledDimensions, compressImageFile } from '../../utils/imageCompressor.js';
import { savePhotoToDevice } from '../../utils/savePhotoToDevice.js';
import { ICONS } from '../icons.js';

export function createCameraCaptureModal(container) {
  let isOpen = false;
  let activeStream = null;
  let facingMode = 'environment'; // 'environment' | 'user'
  let captured = null; // { blob, mimeType, width, height, sizeBytes }
  let previewUrl = null;
  let usePhotoCallback = null;
  let onKeyDownHandler = null;

  function stopStream() {
    if (activeStream) {
      activeStream.getTracks().forEach((t) => t.stop());
      activeStream = null;
    }
  }

  function revokePreview() {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      previewUrl = null;
    }
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    stopStream();
    revokePreview();
    captured = null;
    usePhotoCallback = null;
    container.hidden = true;
    container.innerHTML = '';
    if (onKeyDownHandler) {
      document.removeEventListener('keydown', onKeyDownHandler);
      onKeyDownHandler = null;
    }
  }

  async function startLiveView() {
    stopStream();
    revokePreview();
    captured = null;

    container.innerHTML = `
      <div class="camera-modal" role="dialog" aria-modal="true" aria-label="${i18n.t('camera.title')}">
        <div class="camera-modal__top">
          <button type="button" class="camera-icon-btn" id="camera-close-btn" aria-label="${i18n.t('sheet.close')}">
            ${ICONS.close}
          </button>
          <span class="camera-modal__title">${i18n.t('camera.liveTitle')}</span>
          <button type="button" class="camera-icon-btn" id="camera-switch-btn" aria-label="${i18n.t('camera.switchCamera')}">
            ${ICONS.refresh}
          </button>
        </div>

        <div class="camera-modal__stage">
          <video id="camera-video" class="camera-modal__video" autoplay playsinline muted></video>
          <div id="camera-fallback-box" class="camera-fallback" hidden>
            <div class="camera-fallback__icon">${ICONS.camera}</div>
            <p id="camera-fallback-msg" class="camera-fallback__msg">${i18n.t('camera.permissionHint')}</p>
            <div class="camera-fallback__actions">
              <button type="button" class="btn btn--primary" id="camera-retry-btn">
                ${i18n.t('camera.retryBtn')}
              </button>
              <label for="camera-native-input" class="btn btn--accent">
                ${ICONS.camera}
                <span>${i18n.t('camera.openNativeCamera')}</span>
                <input type="file" id="camera-native-input" accept="image/*" capture="environment" hidden />
              </label>
            </div>
          </div>
        </div>

        <div class="camera-modal__bottom" id="camera-live-controls">
          <button type="button" class="shutter-btn" id="camera-shutter-btn" aria-label="${i18n.t('camera.captureBtn')}">
            <span class="shutter-btn__inner"></span>
          </button>
        </div>
      </div>
    `;

    const videoEl = container.querySelector('#camera-video');
    const closeBtn = container.querySelector('#camera-close-btn');
    const switchBtn = container.querySelector('#camera-switch-btn');
    const shutterBtn = container.querySelector('#camera-shutter-btn');
    const liveControls = container.querySelector('#camera-live-controls');
    const fallbackBox = container.querySelector('#camera-fallback-box');
    const retryBtn = container.querySelector('#camera-retry-btn');
    const nativeInput = container.querySelector('#camera-native-input');

    closeBtn.addEventListener('click', close);

    switchBtn.addEventListener('click', () => {
      facingMode = facingMode === 'environment' ? 'user' : 'environment';
      startLiveView();
    });

    retryBtn.addEventListener('click', () => startLiveView());

    nativeInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      nativeInput.value = '';
      if (!file) return;
      try {
        captured = await compressImageFile(file, PHOTO_MAX_DIMENSION, PHOTO_QUALITY);
        showReviewScreen();
      } catch {
        // Stay on fallback screen if invalid capture
      }
    });

    shutterBtn.addEventListener('click', async () => {
      if (!videoEl.videoWidth || !videoEl.videoHeight) return;
      shutterBtn.disabled = true;

      const { width, height } = calculateScaledDimensions(
        videoEl.videoWidth,
        videoEl.videoHeight,
        PHOTO_MAX_DIMENSION
      );

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        shutterBtn.disabled = false;
        return;
      }

      if (facingMode === 'user') {
        ctx.translate(width, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(videoEl, 0, 0, width, height);

      const blob = await new Promise((resolve) =>
        canvas.toBlob((res) => resolve(res), 'image/jpeg', PHOTO_QUALITY)
      );

      if (!blob) {
        shutterBtn.disabled = false;
        return;
      }

      captured = {
        blob,
        mimeType: blob.type || 'image/jpeg',
        width,
        height,
        sizeBytes: blob.size,
      };
      stopStream();
      showReviewScreen();
    });

    if (!navigator.mediaDevices?.getUserMedia) {
      videoEl.hidden = true;
      liveControls.hidden = true;
      switchBtn.hidden = true;
      fallbackBox.hidden = false;
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: facingMode },
          width: { ideal: PHOTO_MAX_DIMENSION },
          height: { ideal: PHOTO_MAX_DIMENSION },
        },
        audio: false,
      });

      if (!isOpen) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      activeStream = stream;
      videoEl.srcObject = stream;
      if (facingMode === 'user') {
        videoEl.classList.add('is-mirrored');
      }
      await videoEl.play().catch(() => {});
    } catch {
      if (!isOpen) return;
      videoEl.hidden = true;
      liveControls.hidden = true;
      switchBtn.hidden = true;
      fallbackBox.hidden = false;
    }
  }

  function showReviewScreen() {
    if (!captured) return;
    revokePreview();
    previewUrl = URL.createObjectURL(captured.blob);
    const kb = Math.max(1, Math.round(captured.sizeBytes / 1024));

    container.innerHTML = `
      <div class="camera-modal" role="dialog" aria-modal="true" aria-label="${i18n.t('camera.reviewTitle')}">
        <div class="camera-modal__top">
          <button type="button" class="camera-icon-btn" id="review-close-btn" aria-label="${i18n.t('sheet.close')}">
            ${ICONS.close}
          </button>
          <span class="camera-modal__title">${i18n.t('camera.reviewTitle')}</span>
          <span class="camera-modal__meta" dir="ltr">${captured.width}×${captured.height} · ${kb} KB</span>
        </div>

        <div class="camera-modal__stage">
          <img src="${previewUrl}" alt="${i18n.t('camera.reviewTitle')}" class="camera-modal__preview" />
        </div>

        <div class="camera-review__controls">
          <p class="camera-review__question">${i18n.t('camera.reviewQuestion')}</p>
          <div class="camera-review__btns">
            <button type="button" class="btn btn--ghost" id="review-retake-btn">
              ${ICONS.refresh}
              <span>${i18n.t('camera.retakeBtn')}</span>
            </button>
            <button type="button" class="btn btn--primary" id="review-use-btn">
              ${i18n.t('camera.usePhotoBtn')}
            </button>
          </div>
          <button type="button" class="btn btn--save-gallery btn--full" id="review-save-gallery-btn">
            ${ICONS.download}
            <span>${i18n.t('camera.saveToGalleryBtn')}</span>
          </button>
        </div>
      </div>
    `;

    const closeBtn = container.querySelector('#review-close-btn');
    const retakeBtn = container.querySelector('#review-retake-btn');
    const useBtn = container.querySelector('#review-use-btn');
    const saveGalleryBtn = container.querySelector('#review-save-gallery-btn');

    closeBtn.addEventListener('click', close);
    retakeBtn.addEventListener('click', () => startLiveView());

    useBtn.addEventListener('click', () => {
      const result = captured;
      const cb = usePhotoCallback;
      close();
      if (cb && result) cb(result);
    });

    saveGalleryBtn.addEventListener('click', async () => {
      if (!captured) return;
      saveGalleryBtn.disabled = true;
      try {
        const res = await savePhotoToDevice(captured.blob);
        if (res.method !== 'cancelled') {
          saveGalleryBtn.querySelector('span').textContent = i18n.t('camera.savedToGallery');
        }
      } finally {
        setTimeout(() => {
          if (saveGalleryBtn.isConnected) {
            saveGalleryBtn.disabled = false;
          }
        }, 1200);
      }
    });
  }

  function open(onUsePhoto) {
    if (isOpen) return;
    isOpen = true;
    usePhotoCallback = onUsePhoto;
    container.hidden = false;

    onKeyDownHandler = (e) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKeyDownHandler);

    startLiveView();
  }

  return { open, close };
}
