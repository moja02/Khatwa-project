import { APP_VERSION, THEME_MODES } from '../../config/constants.js';
import { DEFAULT_PUSH_PREFS } from '../../domain/pushSchedule.js';
import { i18n } from '../../i18n/index.js';
import { escapeHtml, ICONS } from '../icons.js';

function formatBytes(bytes) {
  if (typeof bytes !== 'number' || bytes < 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function renderSettingsView(container, state, handlers) {
  const isDark = state.settings.theme === THEME_MODES.DARK;
  const lastBackupText = state.settings.lastBackupAt
    ? i18n.formatDateTimeIso(state.settings.lastBackupAt)
    : i18n.t('settingsView.neverBackedUp');

  const { supported, persisted, usageBytes } = state.storageStatus;
  let storageBadgeClass = 'status-badge--warn';
  let storageStatusText = i18n.t('settingsView.storageStandard');
  if (!supported) {
    storageBadgeClass = 'status-badge--neutral';
    storageStatusText = i18n.t('settingsView.storageUnsupported');
  } else if (persisted) {
    storageBadgeClass = 'status-badge--ok';
    storageStatusText = i18n.t('settingsView.storagePersistent');
  }

  const formattedUsage = formatBytes(usageBytes) || i18n.t('settingsView.usageUnavailable');
  const formattedPhotosSize = formatBytes(state.photosStats?.totalBytes || 0) || '0 B';
  const photosCount = state.photosStats?.count || 0;

  const isAuthenticated = Boolean(state.authStatus?.authenticated);
  const isSyncing = state.syncState === 'syncing';
  const pendingCount = state.events.filter(
    (e) => e.syncStatus === 'pending' || e.syncStatus === 'local'
  ).length;

  const accountSectionHtml = isAuthenticated
    ? `
      <div class="storage-status-box status-badge--ok">
        <span class="storage-status-box__icon">${ICONS.cloud}</span>
        <span>${i18n.t('auth.signedInAs')} <strong dir="ltr">${escapeHtml(state.authStatus.email || '')}</strong></span>
      </div>
      <div class="storage-metrics">
        <div class="storage-metric">
          <span>${i18n.t('auth.profileNameLabel')}</span>
          <div style="display:flex;align-items:center;gap:0.45rem;">
            <strong>${escapeHtml(state.profileName || '—')}</strong>
            <button type="button" class="link-pill" id="edit-profile-name-btn">${i18n.t('auth.editNameBtn')}</button>
          </div>
        </div>
        <div class="storage-metric">
          <span>${i18n.t('auth.pendingSyncCount')}</span>
          <strong>${pendingCount}</strong>
        </div>
      </div>
      <div class="settings-row-buttons">
        <button type="button" class="btn btn--primary" id="sync-now-btn" ${isSyncing ? 'disabled' : ''}>
          ${ICONS.refresh}
          <span>${isSyncing ? i18n.t('auth.cloudBadgeSyncing') : i18n.t('auth.syncNowBtn')}</span>
        </button>
        <button type="button" class="btn btn--ghost" id="sign-out-btn">
          ${ICONS.logout}
          <span>${i18n.t('auth.signOutBtn')}</span>
        </button>
      </div>
    `
    : `
      <p class="settings-meta">${i18n.t('auth.localModeDesc')}</p>
      <div class="settings-actions-stack">
        <button type="button" class="btn btn--google btn--full" id="settings-google-btn">
          <span class="btn-google__icon">${ICONS.google}</span>
          <span>${i18n.t('auth.continueWithGoogle')}</span>
        </button>
        <button type="button" class="btn btn--ghost btn--full" id="open-auth-btn">
          ${ICONS.user}
          <span>${i18n.t('auth.openAuthBtn')}</span>
        </button>
      </div>
    `;

  container.innerHTML = `
    <div class="view-settings">
      <section class="settings-card">
        <h2 class="settings-card__title">${i18n.t('auth.accountSectionTitle')}</h2>
        ${accountSectionHtml}
      </section>

      <section class="settings-card">
        <h2 class="settings-card__title">${i18n.t('settingsView.appearanceTitle')}</h2>
        <div class="settings-row">
          <div class="settings-row__info">
            <span class="settings-row__icon">${isDark ? ICONS.moon : ICONS.sun}</span>
            <div>
              <div class="settings-row__label">${i18n.t('settingsView.darkMode')}</div>
              <div class="settings-row__desc">${i18n.t('settingsView.darkModeDesc')}</div>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked="${isDark ? 'true' : 'false'}"
            aria-label="${i18n.t('settingsView.darkMode')}"
            class="switch ${isDark ? 'is-on' : ''}"
            id="theme-switch-btn"
          >
            <span class="switch__thumb"></span>
          </button>
        </div>
      </section>

      ${renderPushSettingsSection(state, isAuthenticated)}

      <section class="settings-card" id="settings-backup-card">
        <h2 class="settings-card__title">${i18n.t('settingsView.dataTitle')}</h2>
        <p class="settings-meta">
          ${i18n.t('settingsView.lastBackupLabel')} <strong>${lastBackupText}</strong>
        </p>
        <div class="settings-actions-stack">
          <button type="button" class="settings-action-btn" id="export-backup-btn">
            <span class="settings-action-btn__icon">${ICONS.download}</span>
            <span class="settings-action-btn__text">
              <strong>${i18n.t('settingsView.exportBtn')}</strong>
              <small>${i18n.t('settingsView.exportDesc')}</small>
            </span>
          </button>

          <label class="settings-action-btn" for="import-backup-input">
            <span class="settings-action-btn__icon">${ICONS.upload}</span>
            <span class="settings-action-btn__text">
              <strong>${i18n.t('settingsView.importBtn')}</strong>
              <small>${i18n.t('settingsView.importDesc')}</small>
            </span>
            <input
              type="file"
              id="import-backup-input"
              accept=".zip,.json,application/zip,application/json"
              hidden
            />
          </label>
        </div>
      </section>

      <section class="settings-card">
        <h2 class="settings-card__title">${i18n.t('settingsView.storageTitle')}</h2>
        <div class="storage-status-box ${storageBadgeClass}">
          <span class="storage-status-box__icon">${ICONS.shield}</span>
          <span>${storageStatusText}</span>
        </div>
        <div class="storage-metrics">
          <div class="storage-metric">
            <span>${i18n.t('settingsView.eventsCountLabel')}</span>
            <strong>${state.events.length}</strong>
          </div>
          <div class="storage-metric">
            <span>${i18n.t('settingsView.photosCountLabel')}</span>
            <strong>${photosCount}</strong>
          </div>
          <div class="storage-metric">
            <span>${i18n.t('settingsView.photosSizeLabel')}</span>
            <strong dir="ltr">${formattedPhotosSize}</strong>
          </div>
          <div class="storage-metric">
            <span>${i18n.t('settingsView.usageLabel')}</span>
            <strong dir="ltr">${formattedUsage}</strong>
          </div>
        </div>
        ${
          supported && !persisted
            ? `<button type="button" class="btn btn--primary btn--full" id="request-persist-btn">
                 ${i18n.t('settingsView.requestPersistBtn')}
               </button>`
            : ''
        }
      </section>

      <section class="settings-card">
        <h2 class="settings-card__title">${i18n.t('settingsView.installTitle')}</h2>
        ${
          typeof window !== 'undefined' &&
          (window.matchMedia?.('(display-mode: standalone)').matches ||
            window.navigator?.standalone === true)
            ? `<div class="storage-status-box status-badge--ok">
                 <span class="storage-status-box__icon">${ICONS.smartphone}</span>
                 <span>${i18n.t('settingsView.installAlreadyInstalled')}</span>
               </div>`
            : `
              ${
                state.installPromptEvent
                  ? `<button type="button" class="btn btn--accent btn--full" id="install-pwa-btn">
                       ${ICONS.smartphone}
                       <span>${i18n.t('settingsView.installBtn')}</span>
                     </button>`
                  : ''
              }
              <p class="settings-meta">${i18n.t('settingsView.installHint')}</p>
            `
        }
      </section>

      <section class="settings-card settings-card--danger">
        <p class="settings-meta">${i18n.t('auth.deleteAccountDesc')}</p>
        <button type="button" class="btn btn--danger-outline btn--full" id="delete-account-btn">
          ${ICONS.trash}
          <span>${i18n.t('auth.deleteAccountBtn')}</span>
        </button>
      </section>

      <section class="settings-card settings-card--subtle">
        <h2 class="settings-card__title">${i18n.t('settingsView.aboutTitle')}</h2>
        <p class="settings-meta">${i18n.t('settingsView.aboutDesc', { version: APP_VERSION })}</p>
        <button type="button" class="settings-action-btn" id="replay-tour-btn">
          <span class="settings-action-btn__icon">${ICONS.refresh}</span>
          <span class="settings-action-btn__text">
            <strong>${i18n.t('tour.replayBtn')}</strong>
            <small>${i18n.t('tour.replayDesc')}</small>
          </span>
        </button>
      </section>
    </div>
  `;

  container.querySelector('#delete-account-btn')?.addEventListener('click', handlers.onDeleteAccount);
  container.querySelector('#replay-tour-btn')?.addEventListener('click', handlers.onReplayTour);

  container.querySelector('#edit-profile-name-btn')?.addEventListener('click', handlers.onEditName);
  container.querySelector('#settings-google-btn')?.addEventListener('click', handlers.onGoogleSignIn);
  container.querySelector('#open-auth-btn')?.addEventListener('click', handlers.onOpenAuth);
  container.querySelector('#sync-now-btn')?.addEventListener('click', handlers.onSyncNow);
  container.querySelector('#sign-out-btn')?.addEventListener('click', handlers.onSignOut);
  container.querySelector('#theme-switch-btn')?.addEventListener('click', handlers.onToggleTheme);
  container.querySelector('#push-master-switch')?.addEventListener('click', handlers.onTogglePushMaster);
  container.querySelector('#send-test-push-btn')?.addEventListener('click', handlers.onSendTestPush);
  container.querySelectorAll('[data-push-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      handlers.onTogglePushItem?.(btn.dataset.pushToggle);
    });
  });
  container.querySelectorAll('[data-push-time]').forEach((input) => {
    input.addEventListener('change', (e) => {
      handlers.onChangePushTime?.(input.dataset.pushTime, e.target.value);
    });
  });
  container.querySelector('#export-backup-btn')?.addEventListener('click', handlers.onExportBackup);
  container.querySelector('#request-persist-btn')?.addEventListener('click', handlers.onRequestPersist);
  container.querySelector('#install-pwa-btn')?.addEventListener('click', handlers.onInstallPwa);

  const importInput = container.querySelector('#import-backup-input');
  importInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (file) {
      await handlers.onImportBackup(file);
      importInput.value = '';
    }
  });
}

function renderPushSettingsSection(state, isAuthenticated) {
  const pushEnv = state.pushEnv || { supported: false, needsIosHomeScreenInstall: false, permission: 'default' };
  const prefs = state.pushPrefs || DEFAULT_PUSH_PREFS;
  const masterOn = Boolean(isAuthenticated && prefs.enabled);

  const items = [
    { key: 'morning', enabledKey: 'morningEnabled', timeKey: 'morningTime', label: i18n.t('push.morningTitle') },
    { key: 'afternoon', enabledKey: 'afternoonEnabled', timeKey: 'afternoonTime', label: i18n.t('push.afternoonTitle') },
    { key: 'evening', enabledKey: 'eveningEnabled', timeKey: 'eveningTime', label: i18n.t('push.eveningTitle') },
    { key: 'night', enabledKey: 'nightEnabled', timeKey: 'nightTime', label: i18n.t('push.nightTitle') },
    { key: 'recap', enabledKey: 'recapEnabled', timeKey: 'recapTime', label: i18n.t('push.recapTitle') },
    { key: 'backup', enabledKey: 'backupEnabled', timeKey: 'backupTime', label: i18n.t('push.backupTitle') },
  ];

  let statusNoteHtml = '';
  if (!isAuthenticated) {
    statusNoteHtml = `<p class="settings-meta">${i18n.t('push.signInRequired')}</p>`;
  } else if (pushEnv.needsIosHomeScreenInstall) {
    statusNoteHtml = `<div class="storage-status-box status-badge--warn"><span>${i18n.t('push.iosInstallHint')}</span></div>`;
  } else if (!pushEnv.supported) {
    statusNoteHtml = `<div class="storage-status-box status-badge--neutral"><span>${i18n.t('push.unsupportedHint')}</span></div>`;
  } else if (pushEnv.permission === 'denied') {
    statusNoteHtml = `<div class="storage-status-box status-badge--warn"><span>${i18n.t('push.deniedHint')}</span></div>`;
  }

  const rowsHtml = isAuthenticated
    ? `
      <div class="settings-row">
        <div class="settings-row__info">
          <span class="settings-row__icon">${ICONS.bell}</span>
          <div>
            <div class="settings-row__label">${i18n.t('push.masterLabel')}</div>
            <div class="settings-row__desc">${i18n.t('push.masterDesc')}</div>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked="${masterOn ? 'true' : 'false'}"
          aria-label="${i18n.t('push.masterLabel')}"
          class="switch ${masterOn ? 'is-on' : ''}"
          id="push-master-switch"
        >
          <span class="switch__thumb"></span>
        </button>
      </div>

      ${statusNoteHtml}

      <div class="push-list">
        ${items
          .map((item) => {
            const on = Boolean(prefs[item.enabledKey]);
            const timeVal = prefs[item.timeKey] || '12:00';
            const rowDisabled = !masterOn;
            return `
              <div class="push-item ${rowDisabled ? 'is-disabled' : ''}">
                <span class="push-item__label">${escapeHtml(item.label)}</span>
                <div class="push-item__controls">
                  <input
                    type="time"
                    class="push-time-input"
                    data-push-time="${item.timeKey}"
                    value="${escapeHtml(timeVal)}"
                    aria-label="${escapeHtml(item.label)}"
                    ${rowDisabled ? 'disabled' : ''}
                  />
                  <button
                    type="button"
                    role="switch"
                    aria-checked="${on ? 'true' : 'false'}"
                    aria-label="${escapeHtml(item.label)}"
                    class="switch switch--sm ${on ? 'is-on' : ''}"
                    data-push-toggle="${item.enabledKey}"
                    ${rowDisabled ? 'disabled' : ''}
                  >
                    <span class="switch__thumb"></span>
                  </button>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>

      <p class="settings-meta">${i18n.t('push.timezoneLabel')} <strong dir="ltr">${escapeHtml(prefs.timezone || 'UTC')}</strong></p>

      ${
        masterOn
          ? `<button type="button" class="settings-action-btn" id="send-test-push-btn">
               <span class="settings-action-btn__icon">${ICONS.bell}</span>
               <span class="settings-action-btn__text">
                 <strong>${i18n.t('push.testBtn')}</strong>
                 <small>${i18n.t('push.testDesc')}</small>
               </span>
             </button>`
          : ''
      }
    `
    : statusNoteHtml;

  return `
    <section class="settings-card">
      <h2 class="settings-card__title">${i18n.t('push.sectionTitle')}</h2>
      ${rowsHtml}
    </section>
  `;
}
