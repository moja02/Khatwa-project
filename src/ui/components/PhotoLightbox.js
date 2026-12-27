import { i18n } from '../../i18n/index.js';
import { escapeHtml, ICONS } from '../icons.js';

export function createPhotoLightbox(container, photoUrlStore) {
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
        <button type="button" class="lightbox__close" id="lightbox-close-btn" aria-label="${i18n.t('sheet.close')}">
          ${ICONS.close}
        </button>
        <div class="lightbox__content">
          <img src="${url}" alt="${escapeHtml(caption || i18n.t('dayView.photoOnlyTitle'))}" class="lightbox__img" />
          ${caption ? `<p class="lightbox__caption">${escapeHtml(caption)}</p>` : ''}
        </div>
      </div>
    `;

    const backdrop = container.querySelector('.lightbox-backdrop');
    const closeBtn = container.querySelector('#lightbox-close-btn');

    closeBtn.addEventListener('click', close);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });

    onKeyDownHandler = (e) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKeyDownHandler);
    closeBtn.focus();
  }

  return { open, close };
}
