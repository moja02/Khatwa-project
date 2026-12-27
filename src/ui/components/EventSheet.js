import {
  CATEGORIES,
  DEFAULT_CATEGORY,
  EXPENSE_CATEGORY,
  MAX_QUICK_SUGGESTIONS,
} from '../../config/constants.js';
import { i18n } from '../../i18n/index.js';
import { getCurrentTimeString, getTodayKey } from '../../utils/dateUtils.js';
import { savePhotoToDevice } from '../../utils/savePhotoToDevice.js';
import { escapeHtml, getCategoryIcon, ICONS } from '../icons.js';

export function createEventSheet(container, photoUrlStore, handlers) {
  let isOpen = false;
  let currentMode = 'add';
  let editingId = null;
  let selectedCategory = DEFAULT_CATEGORY;
  let isImportant = false;
  let onKeyDownHandler = null;

  // Photo state for current sheet session
  let existingPhotoId = null;
  let newCompressedPhoto = null;
  let previewObjectUrl = null;

  function buildSuggestions(frequentTitles) {
    const seen = new Set();
    const result = [];
    for (const t of frequentTitles || []) {
      const clean = t.trim();
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        result.push(clean);
      }
      if (result.length >= MAX_QUICK_SUGGESTIONS) return result;
    }
    const defaults = i18n.t('sheet.defaultSuggestions') || [];
    for (const t of defaults) {
      if (!seen.has(t)) {
        seen.add(t);
        result.push(t);
      }
      if (result.length >= MAX_QUICK_SUGGESTIONS) break;
    }
    return result;
  }

  function revokeTempPreview() {
    if (previewObjectUrl) {
      URL.revokeObjectURL(previewObjectUrl);
      previewObjectUrl = null;
    }
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    revokeTempPreview();
    existingPhotoId = null;
    newCompressedPhoto = null;
    container.hidden = true;
    container.innerHTML = '';
    if (onKeyDownHandler) {
      document.removeEventListener('keydown', onKeyDownHandler);
      onKeyDownHandler = null;
    }
  }

  function open({ mode = 'add', event = null, defaultDateKey = null, frequentTitles = [] } = {}) {
    revokeTempPreview();
    currentMode = mode;
    editingId = mode === 'edit' && event ? event.id : null;
    selectedCategory = mode === 'edit' && event ? event.category : DEFAULT_CATEGORY;
    isImportant = mode === 'edit' && event ? Boolean(event.isImportant) : false;
    existingPhotoId = mode === 'edit' && event ? event.photoId || null : null;
    newCompressedPhoto = null;

    const initialTitle = mode === 'edit' && event ? event.title : '';
    const initialDate = mode === 'edit' && event ? event.dateKey : defaultDateKey || getTodayKey();
    const initialTime = mode === 'edit' && event ? event.time : getCurrentTimeString();
    const initialAmount =
      mode === 'edit' && event && event.amount !== null && event.amount !== undefined
        ? String(event.amount)
        : '';

    const suggestions = mode === 'add' ? buildSuggestions(frequentTitles) : [];

    const categoryButtonsHtml = CATEGORIES.map(
      (cat) => `
        <button
          type="button"
          class="cat-pill ${cat.id === selectedCategory ? 'is-active' : ''}"
          data-cat="${cat.id}"
          data-color="${cat.id}"
        >
          <span class="cat-pill__icon">${getCategoryIcon(cat.id)}</span>
          <span>${i18n.t(`categories.${cat.id}`)}</span>
        </button>
      `
    ).join('');

    const suggestionsHtml =
      suggestions.length > 0
        ? `
          <div class="sheet__section">
            <span class="sheet__label">${i18n.t('sheet.quickSuggestionsLabel')}</span>
            <div class="quick-suggestions">
              ${suggestions
                .map(
                  (text) => `
                    <button type="button" class="suggestion-chip" data-suggestion="${escapeHtml(text)}">
                      ${escapeHtml(text)}
                    </button>
                  `
                )
                .join('')}
            </div>
          </div>
        `
        : '';

    container.hidden = false;
    isOpen = true;
    container.innerHTML = `
      <div class="sheet-backdrop" data-close="true">
        <div class="event-sheet" role="dialog" aria-modal="true" aria-labelledby="event-sheet-title">
          <div class="sheet__handle" aria-hidden="true"></div>
          <div class="sheet__header">
            <h2 id="event-sheet-title" class="sheet__title">
              ${mode === 'edit' ? i18n.t('sheet.editTitle') : i18n.t('sheet.addTitle')}
            </h2>
            <button type="button" class="icon-btn" id="sheet-close-btn" aria-label="${i18n.t('sheet.close')}">
              ${ICONS.close}
            </button>
          </div>

          <form id="event-sheet-form" class="sheet__form" novalidate>
            <div class="sheet__input-row">
              <input
                type="text"
                id="sheet-title-input"
                class="sheet__title-input"
                placeholder="${i18n.t('sheet.titlePlaceholder')}"
                value="${escapeHtml(initialTitle)}"
                autocomplete="off"
                enterkeyhint="done"
                maxlength="240"
              />
              <button
                type="button"
                id="sheet-camera-btn"
                class="camera-toggle ${existingPhotoId ? 'is-active' : ''}"
                title="${i18n.t('sheet.addPhotoLabel')}"
                aria-label="${i18n.t('sheet.addPhotoLabel')}"
              >
                ${ICONS.camera}
              </button>
              <button
                type="button"
                id="sheet-star-btn"
                class="star-toggle ${isImportant ? 'is-active' : ''}"
                aria-pressed="${isImportant ? 'true' : 'false'}"
                aria-label="${i18n.t('sheet.importantLabel')}"
                title="${i18n.t('sheet.importantLabel')}"
              >
                ${isImportant ? ICONS.starFilled : ICONS.star}
              </button>
            </div>
            <p id="sheet-error-msg" class="sheet__error" hidden></p>

            <div id="sheet-photo-preview" class="sheet-photo-preview" hidden>
              <img id="sheet-photo-img" class="sheet-photo-preview__img" alt="" />
              <div class="sheet-photo-preview__actions">
                <span id="sheet-photo-status" class="sheet-photo-preview__meta"></span>
                <div class="sheet-photo-preview__btns">
                  <button type="button" id="sheet-photo-retake-btn" class="link-pill">
                    ${i18n.t('sheet.changePhotoLabel')}
                  </button>
                  <button type="button" id="sheet-photo-save-btn" class="link-pill">
                    ${i18n.t('sheet.savePhotoToGallery')}
                  </button>
                  <button type="button" id="sheet-photo-remove-btn" class="link-pill link-pill--danger">
                    ${i18n.t('sheet.removePhotoLabel')}
                  </button>
                </div>
              </div>
            </div>

            ${suggestionsHtml}

            <div class="sheet__section">
              <span class="sheet__label">${i18n.t('sheet.categoryLabel')}</span>
              <div class="cat-pills" role="radiogroup" aria-label="${i18n.t('sheet.categoryLabel')}">
                ${categoryButtonsHtml}
              </div>
            </div>

            <div class="sheet__section sheet__amount-row" id="sheet-amount-row" ${
              selectedCategory === EXPENSE_CATEGORY ? '' : 'hidden'
            }>
              <label class="sheet__label" for="sheet-amount-input">${i18n.t('sheet.amountLabel')}</label>
              <input
                type="number"
                id="sheet-amount-input"
                class="sheet__field-input"
                inputmode="decimal"
                step="any"
                min="0"
                placeholder="${i18n.t('sheet.amountPlaceholder')}"
                value="${escapeHtml(initialAmount)}"
              />
            </div>

            <div class="sheet__datetime-grid">
              <div class="sheet__field">
                <label class="sheet__label" for="sheet-date-input">${i18n.t('sheet.dateLabel')}</label>
                <input
                  type="date"
                  id="sheet-date-input"
                  class="sheet__field-input"
                  value="${escapeHtml(initialDate)}"
                  required
                />
              </div>
              <div class="sheet__field">
                <label class="sheet__label" for="sheet-time-input">${i18n.t('sheet.timeLabel')}</label>
                <input
                  type="time"
                  id="sheet-time-input"
                  class="sheet__field-input"
                  value="${escapeHtml(initialTime)}"
                  required
                />
              </div>
            </div>

            <div class="sheet__actions">
              ${
                mode === 'edit'
                  ? `<button type="button" id="sheet-delete-btn" class="btn btn--danger-outline">
                       ${ICONS.trash}
                       <span>${i18n.t('sheet.delete')}</span>
                     </button>`
                  : ''
              }
              <button type="submit" id="sheet-save-btn" class="btn btn--accent sheet__submit">
                ${mode === 'edit' ? i18n.t('sheet.update') : i18n.t('sheet.save')}
              </button>
            </div>
          </form>
        </div>
      </div>
    `;

    const backdrop = container.querySelector('.sheet-backdrop');
    const closeBtn = container.querySelector('#sheet-close-btn');
    const form = container.querySelector('#event-sheet-form');
    const titleInput = container.querySelector('#sheet-title-input');
    const cameraBtn = container.querySelector('#sheet-camera-btn');
    const photoPreviewBox = container.querySelector('#sheet-photo-preview');
    const photoImg = container.querySelector('#sheet-photo-img');
    const photoStatusEl = container.querySelector('#sheet-photo-status');
    const photoRetakeBtn = container.querySelector('#sheet-photo-retake-btn');
    const photoSaveGalleryBtn = container.querySelector('#sheet-photo-save-btn');
    const photoRemoveBtn = container.querySelector('#sheet-photo-remove-btn');
    const starBtn = container.querySelector('#sheet-star-btn');
    const amountRow = container.querySelector('#sheet-amount-row');
    const amountInput = container.querySelector('#sheet-amount-input');
    const dateInput = container.querySelector('#sheet-date-input');
    const timeInput = container.querySelector('#sheet-time-input');
    const errorEl = container.querySelector('#sheet-error-msg');
    const deleteBtn = container.querySelector('#sheet-delete-btn');

    // Focus synchronously inside user gesture so mobile keyboard opens immediately.
    titleInput.focus();
    if (mode === 'edit' && titleInput.value) {
      const len = titleInput.value.length;
      titleInput.setSelectionRange(len, len);
    }

    if (existingPhotoId && photoUrlStore) {
      photoUrlStore.getUrl(existingPhotoId).then((url) => {
        if (url && isOpen && existingPhotoId && !newCompressedPhoto) {
          photoImg.src = url;
          photoPreviewBox.hidden = false;
        }
      });
    }

    const showError = (msg) => {
      errorEl.textContent = msg;
      errorEl.hidden = false;
    };

    const clearError = () => {
      errorEl.hidden = true;
      errorEl.textContent = '';
    };

    const launchCamera = () => {
      clearError();
      handlers.onOpenCamera((compressed) => {
        if (!isOpen || !compressed) return;
        revokeTempPreview();
        newCompressedPhoto = compressed;
        existingPhotoId = null;
        previewObjectUrl = URL.createObjectURL(compressed.blob);
        photoImg.src = previewObjectUrl;
        const kb = Math.max(1, Math.round(compressed.sizeBytes / 1024));
        photoStatusEl.textContent = `${compressed.width}×${compressed.height} · ${kb} KB`;
        photoPreviewBox.hidden = false;
        cameraBtn.classList.add('is-active');
        photoSaveGalleryBtn.textContent = i18n.t('sheet.savePhotoToGallery');
      });
    };

    titleInput.addEventListener('input', clearError);
    cameraBtn.addEventListener('click', launchCamera);
    photoRetakeBtn.addEventListener('click', launchCamera);

    photoSaveGalleryBtn.addEventListener('click', async () => {
      let blobToSave = newCompressedPhoto?.blob || null;
      if (!blobToSave && existingPhotoId && handlers.onGetPhotoBlob) {
        blobToSave = await handlers.onGetPhotoBlob(existingPhotoId);
      }
      if (!blobToSave) return;
      const res = await savePhotoToDevice(blobToSave);
      if (res.method !== 'cancelled') {
        photoSaveGalleryBtn.textContent = i18n.t('camera.savedToGallery');
      }
    });

    photoRemoveBtn.addEventListener('click', () => {
      revokeTempPreview();
      newCompressedPhoto = null;
      existingPhotoId = null;
      photoImg.removeAttribute('src');
      photoStatusEl.textContent = '';
      photoPreviewBox.hidden = true;
      cameraBtn.classList.remove('is-active');
    });

    starBtn.addEventListener('click', () => {
      isImportant = !isImportant;
      starBtn.classList.toggle('is-active', isImportant);
      starBtn.setAttribute('aria-pressed', isImportant ? 'true' : 'false');
      starBtn.innerHTML = isImportant ? ICONS.starFilled : ICONS.star;
    });

    container.querySelectorAll('.cat-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedCategory = btn.dataset.cat;
        container.querySelectorAll('.cat-pill').forEach((b) => {
          b.classList.toggle('is-active', b.dataset.cat === selectedCategory);
        });
        const isExpense = selectedCategory === EXPENSE_CATEGORY;
        amountRow.hidden = !isExpense;
        if (!isExpense) {
          amountInput.value = '';
          clearError();
        }
      });
    });

    container.querySelectorAll('.suggestion-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        titleInput.value = btn.dataset.suggestion || '';
        clearError();
        titleInput.focus();
      });
    });

    closeBtn.addEventListener('click', close);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });

    if (deleteBtn && editingId) {
      deleteBtn.addEventListener('click', async () => {
        const deleted = await handlers.onRequestDelete(editingId);
        if (deleted) close();
      });
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();

      const title = titleInput.value.trim();
      const hasPhoto = Boolean(newCompressedPhoto || existingPhotoId);
      if (!title && !hasPhoto) {
        showError(i18n.t('sheet.validationEmpty'));
        titleInput.focus();
        return;
      }

      let amount = null;
      if (selectedCategory === EXPENSE_CATEGORY && amountInput.value.trim() !== '') {
        const num = Number(amountInput.value.trim());
        if (!Number.isFinite(num) || num < 0) {
          showError(i18n.t('sheet.validationAmount'));
          amountInput.focus();
          return;
        }
        amount = num;
      }

      const payload = {
        title,
        category: selectedCategory,
        amount,
        dateKey: dateInput.value || getTodayKey(),
        time: timeInput.value || getCurrentTimeString(),
        isImportant,
      };

      await handlers.onSubmit({
        mode: currentMode,
        id: editingId,
        payload,
        newCompressedPhoto,
        keepExistingPhotoId: existingPhotoId,
      });
      close();
    });

    onKeyDownHandler = (e) => {
      if (e.key === 'Escape' && document.getElementById('camera-root')?.hidden !== false) {
        close();
      }
    };
    document.addEventListener('keydown', onKeyDownHandler);
  }

  return { open, close };
}
