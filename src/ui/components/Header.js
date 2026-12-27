import { i18n } from '../../i18n/index.js';
import { getTodayKey } from '../../utils/dateUtils.js';
import { ICONS } from '../icons.js';

export function renderHeader(container, state, handlers) {
  const todayKey = getTodayKey();
  const greeting = i18n.getGreeting(new Date());
  const formattedToday = i18n.formatFullDate(todayKey);

  const reminderHtml = state.showBackupReminder
    ? `
      <div class="backup-reminder" role="status">
        <div class="backup-reminder__text">
          <strong>${i18n.t('backupReminder.title')}</strong>
          <span>${i18n.t('backupReminder.message')}</span>
        </div>
        <div class="backup-reminder__actions">
          <button type="button" class="btn btn--sm btn--primary" data-action="reminder-export">
            ${i18n.t('backupReminder.action')}
          </button>
          <button type="button" class="btn btn--sm btn--ghost" data-action="reminder-dismiss">
            ${i18n.t('backupReminder.dismiss')}
          </button>
        </div>
      </div>
    `
    : '';

  container.innerHTML = `
    <div class="app-header__inner">
      <div class="app-header__brand">
        <div class="app-header__logo" aria-hidden="true">
          <span class="logo-dot logo-dot--teal"></span>
          <span class="logo-dot logo-dot--orange"></span>
        </div>
        <div class="app-header__titles">
          <div class="app-header__greeting-row">
            <h1 class="app-header__title">${i18n.t('app.name')}</h1>
            <span class="app-header__greeting">· ${greeting}</span>
          </div>
          <p class="app-header__date">${formattedToday}</p>
        </div>
      </div>
    </div>
    ${reminderHtml}
  `;

  if (state.showBackupReminder) {
    container.querySelector('[data-action="reminder-export"]')?.addEventListener('click', handlers.onExportBackup);
    container.querySelector('[data-action="reminder-dismiss"]')?.addEventListener('click', handlers.onDismissBackupReminder);
  }
}
