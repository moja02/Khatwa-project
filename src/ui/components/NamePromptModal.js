import { i18n } from '../../i18n/index.js';
import { escapeHtml, ICONS } from '../icons.js';

export function createNamePromptModal(container, handlers) {
  let isOpen = false;
  let onKeyDownHandler = null;

  function close(dismissed = true) {
    if (!isOpen) return;
    isOpen = false;
    container.hidden = true;
    container.innerHTML = '';
    if (onKeyDownHandler) {
      document.removeEventListener('keydown', onKeyDownHandler);
      onKeyDownHandler = null;
    }
    if (dismissed) {
      handlers.onDismiss?.();
    }
  }

  function open({ initialName = '', allowDismiss = true } = {}) {
    if (isOpen) return;
    isOpen = true;
    container.hidden = false;

    container.innerHTML = `
      <div class="modal-backdrop" data-close="true">
        <div class="confirm-dialog name-dialog" role="dialog" aria-modal="true" aria-labelledby="name-modal-title">
          <div class="sheet__header">
            <h2 id="name-modal-title" class="sheet__title">${i18n.t('auth.nameModalTitle')}</h2>
            ${
              allowDismiss
                ? `<button type="button" class="icon-btn" id="name-close-btn" aria-label="${i18n.t('sheet.close')}">
                     ${ICONS.close}
                   </button>`
                : ''
            }
          </div>
          <p class="auth-hint" style="margin-bottom: 0.85rem;">${i18n.t('auth.nameModalDesc')}</p>
          <form id="name-prompt-form" class="sheet__form" novalidate>
            <input
              type="text"
              id="profile-name-input"
              class="sheet__title-input"
              placeholder="${i18n.t('auth.nameInputPlaceholder')}"
              value="${escapeHtml(initialName)}"
              maxlength="80"
              autocomplete="name"
              required
            />
            <p id="name-error-msg" class="sheet__error" hidden></p>
            <button type="submit" id="name-save-btn" class="btn btn--primary btn--full">
              ${i18n.t('auth.saveNameBtn')}
            </button>
          </form>
        </div>
      </div>
    `;

    const backdrop = container.querySelector('.modal-backdrop');
    const closeBtn = container.querySelector('#name-close-btn');
    const form = container.querySelector('#name-prompt-form');
    const inputEl = container.querySelector('#profile-name-input');
    const errorEl = container.querySelector('#name-error-msg');
    const saveBtn = container.querySelector('#name-save-btn');

    inputEl.focus();
    if (inputEl.value) {
      inputEl.select();
    }

    inputEl.addEventListener('input', () => {
      errorEl.hidden = true;
    });

    if (allowDismiss) {
      closeBtn?.addEventListener('click', () => close(true));
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) close(true);
      });
      onKeyDownHandler = (e) => {
        if (e.key === 'Escape') close(true);
      };
      document.addEventListener('keydown', onKeyDownHandler);
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const val = inputEl.value.trim();
      if (!val) {
        errorEl.textContent = i18n.t('auth.nameValidationEmpty');
        errorEl.hidden = false;
        inputEl.focus();
        return;
      }
      saveBtn.disabled = true;
      try {
        await handlers.onSaveName(val);
        close(false);
      } catch {
        errorEl.textContent = i18n.t('toast.errorGeneric');
        errorEl.hidden = false;
        saveBtn.disabled = false;
      }
    });
  }

  return { open, close, isOpen: () => isOpen };
}
