import { i18n } from '../../i18n/index.js';
import { savePhotoToDevice } from '../../utils/savePhotoToDevice.js';
import { escapeHtml, ICONS } from '../icons.js';

export function createPhotoLightbox(container, photoUrlStore, storage) {
  let isOpen = false;
  let onKeyDownHandler = null;

  function close() {
    if (!isOpen) return;
    isOpen = false;
    container.hidden = true;
    container.innerHTML = '';
    if (onKeyDownHandler) {
      document.removeEventListener('keydown', onKeyDownHandler);
      onKeyDownHandler = null;
    }
  }

  async function open(photoId, caption = '') {
    if (!photoId) return;
    const url = await photoUrlStore.getUrl(photoId);
    if (!url) return;

    isOpen = true;
    container.hidden = false;
    container.innerHTML = `
      <div class="lightbox-backdrop" data-close="true" role="dialog" aria-modal="true" aria-label="${i18n.t('dayView.openPhotoLabel')}">
        <div class="lightbox__topbar">
          <button type="button" class="lightbox__close" id="lightbox-close-btn" aria-label="${i18n.t('sheet.close')}">
            ${ICONS.close}
          </button>
          <button type="button" class="btn btn--save-gallery" id="lightbox-save-btn">
            ${ICONS.download}
            <span>${i18n.t('camera.saveToGalleryBtn')}</span>
          </button>
        </div>
        <div class="lightbox__content">
          <img src="${url}" alt="${escapeHtml(caption || i18n.t('dayView.photoOnlyTitle'))}" class="lightbox__img" />
          ${caption ? `<p class="lightbox__caption">${escapeHtml(caption)}</p>` : ''}
        </div>
      </div>
    `;

    const backdrop = container.querySelector('.lightbox-backdrop');
    const closeBtn = container.querySelector('#lightbox-close-btn');
    const saveBtn = container.querySelector('#lightbox-save-btn');

    closeBtn.addEventListener('click', close);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });

    saveBtn.addEventListener('click', async () => {
      const record = storage ? await storage.getPhoto(photoId) : null;
      if (!record?.blob) return;
      const res = await savePhotoToDevice(record.blob);
      if (res.method !== 'cancelled') {
        saveBtn.querySelector('span').textContent = i18n.t('camera.savedToGallery');
      }
    });

    onKeyDownHandler = (e) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKeyDownHandler);
    closeBtn.focus();
  }

  return { open, close };
}
