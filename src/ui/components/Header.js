import { i18n } from '../../i18n/index.js';
import { extractFirstName } from '../../services/supabaseSyncService.js';
import { getTodayKey } from '../../utils/dateUtils.js';
import { escapeHtml, ICONS } from '../icons.js';

export function renderHeader(container, state, handlers) {
  const todayKey = getTodayKey();
  const greeting = i18n.getGreeting(new Date());
  const firstName = state.authStatus?.authenticated
    ? extractFirstName(state.profileName)
    : '';
  const greetingText = firstName
    ? `${greeting}، ${escapeHtml(firstName)}`
    : greeting;
  const formattedToday = i18n.formatFullDate(todayKey);

  const isAuth = Boolean(state.authStatus?.authenticated);
  const isSyncing = state.syncState === 'syncing';
  const cloudLabel = isSyncing
    ? i18n.t('auth.cloudBadgeSyncing')
    : isAuth
      ? i18n.t('auth.cloudBadgeSignedIn')
      : i18n.t('auth.cloudBadgeOffline');

  const cloudClass = isSyncing
    ? 'cloud-pill is-syncing'
    : isAuth
      ? 'cloud-pill is-connected'
      : 'cloud-pill';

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

  const recapAlert = state.monthlyRecapAlert;
  const recapAlertHtml = recapAlert
    ? `
      <div class="backup-reminder recap-alert" role="status">
        <div class="backup-reminder__text">
          <strong>${i18n.t('recap.alertTitle', {
            month: i18n.formatMonthYear(recapAlert.year, recapAlert.monthIndex),
          })}</strong>
          <span>${i18n.t('recap.alertMessage', { count: recapAlert.totalCount })}</span>
        </div>
        <div class="backup-reminder__actions">
          <button type="button" class="btn btn--sm btn--accent" data-action="recap-open">
            ${i18n.t('recap.alertAction')}
          </button>
          <button type="button" class="btn btn--sm btn--ghost" data-action="recap-dismiss">
            ${i18n.t('recap.alertDismiss')}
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
            <span class="app-header__greeting">· ${greetingText}</span>
          </div>
          <p class="app-header__date">${formattedToday}</p>
        </div>
      </div>

      <button type="button" class="${cloudClass}" data-action="cloud-action">
        <span class="cloud-pill__icon">${isAuth ? ICONS.cloud : ICONS.user}</span>
        <span>${cloudLabel}</span>
      </button>
    </div>
    ${recapAlertHtml}
    ${reminderHtml}
  `;

  container.querySelector('[data-action="cloud-action"]')?.addEventListener('click', handlers.onCloudAction);

  if (recapAlert) {
    container
      .querySelector('[data-action="recap-open"]')
      ?.addEventListener('click', () => handlers.onOpenMonthlyRecapAlert?.(recapAlert));
    container
      .querySelector('[data-action="recap-dismiss"]')
      ?.addEventListener('click', () => handlers.onDismissMonthlyRecapAlert?.());
  }

  if (state.showBackupReminder) {
    container.querySelector('[data-action="reminder-export"]')?.addEventListener('click', handlers.onExportBackup);
    container.querySelector('[data-action="reminder-dismiss"]')?.addEventListener('click', handlers.onDismissBackupReminder);
  }
}
