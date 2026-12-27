import { i18n } from '../../i18n/index.js';
import { escapeHtml } from '../icons.js';

export function createConfirmDialog(container) {
  let activeResolve = null;

  function close(result) {
    container.hidden = true;
    container.innerHTML = '';
    if (activeResolve) {
      const resolve = activeResolve;
      activeResolve = null;
      resolve(result);
    }
  }

  function ask({ title, message, confirmText, cancelText, danger = true }) {
    if (activeResolve) close(false);

    container.hidden = false;
    container.innerHTML = `
      <div class="modal-backdrop" data-close="true">
        <div class="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-desc">
          <h3 id="confirm-title" class="confirm-dialog__title">${escapeHtml(title)}</h3>
          <p id="confirm-desc" class="confirm-dialog__message">${escapeHtml(message)}</p>
          <div class="confirm-dialog__actions">
            <button type="button" class="btn btn--ghost" id="confirm-cancel-btn">
              ${escapeHtml(cancelText || i18n.t('confirm.cancel'))}
            </button>
            <button type="button" class="btn ${danger ? 'btn--danger' : 'btn--primary'}" id="confirm-ok-btn">
              ${escapeHtml(confirmText || i18n.t('confirm.confirmDelete'))}
            </button>
          </div>
        </div>
      </div>
    `;

    const okBtn = container.querySelector('#confirm-ok-btn');
    const cancelBtn = container.querySelector('#confirm-cancel-btn');
    const backdrop = container.querySelector('.modal-backdrop');

    okBtn.addEventListener('click', () => close(true));
    cancelBtn.addEventListener('click', () => close(false));
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close(false);
    });

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        document.removeEventListener('keydown', onKeyDown);
        close(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);

    cancelBtn.focus();

    return new Promise((resolve) => {
      activeResolve = (val) => {
        document.removeEventListener('keydown', onKeyDown);
        resolve(val);
      };
    });
  }

  return { ask };
}
