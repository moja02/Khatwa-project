import { UNDO_DURATION_MS } from '../../config/constants.js';
import { escapeHtml, ICONS } from '../icons.js';

export function createToastManager(container) {
  let activeTimer = null;

  function hide() {
    if (activeTimer) {
      clearTimeout(activeTimer);
      activeTimer = null;
    }
    container.innerHTML = '';
    container.classList.remove('is-visible');
  }

  function show({ message, type = 'info', actionLabel = null, onAction = null, durationMs = 3500 }) {
    if (activeTimer) {
      clearTimeout(activeTimer);
      activeTimer = null;
    }

    const effectiveDuration = actionLabel ? Math.max(durationMs, UNDO_DURATION_MS) : durationMs;

    container.innerHTML = `
      <div class="toast toast--${type}" role="status" aria-live="polite">
        <span class="toast__message">${escapeHtml(message)}</span>
        ${
          actionLabel
            ? `<button type="button" class="toast__action">
                 <span class="toast__action-icon">${ICONS.undo}</span>
                 <span>${escapeHtml(actionLabel)}</span>
               </button>`
            : ''
        }
      </div>
    `;

    container.classList.add('is-visible');

    if (actionLabel && typeof onAction === 'function') {
      container.querySelector('.toast__action')?.addEventListener('click', async () => {
        hide();
        await onAction();
      });
    }

    activeTimer = setTimeout(hide, effectiveDuration);
  }

  return { show, hide };
}
