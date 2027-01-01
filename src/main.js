import { THEME_MODES, VIEWS } from './config/constants.js';
import { generateEventId } from './domain/event.js';
import {
  buildMonthlyRecap,
  createRecapAlertCoordinator,
  getPreviousMonthCursor,
} from './domain/monthlyRecap.js';
import { i18n } from './i18n/index.js';
import { EventService } from './services/eventService.js';
import { getPushEnvironment, PushService } from './services/pushService.js';
import { SettingsService } from './services/settingsService.js';
import { SupabaseSyncService } from './services/supabaseSyncService.js';
import {
  createZipBackupBytes,
  mergeBackupIntoStorage,
  parseAndValidateBackup,
  parseAndValidateZipBackup,
} from './storage/backupService.js';
import {
  getStorageStatus,
  IndexedDbStorage,
  requestPersistentStorage,
} from './storage/indexedDbStorage.js';
import { createAuthModal } from './ui/components/AuthModal.js';
import { renderBottomNav } from './ui/components/BottomNav.js';
import { createCameraCaptureModal } from './ui/components/CameraCaptureModal.js';
import { createConfirmDialog } from './ui/components/ConfirmDialog.js';
import { createEventSheet } from './ui/components/EventSheet.js';
import { renderHeader } from './ui/components/Header.js';
import { createMonthlyRecapModal } from './ui/components/MonthlyRecapModal.js';
import { createNamePromptModal } from './ui/components/NamePromptModal.js';
import { createPhotoLightbox } from './ui/components/PhotoLightbox.js';
import { createSearchFilterBar } from './ui/components/SearchFilterBar.js';
import { createSpotlightTour, createTourLauncher } from './ui/components/SpotlightTour.js';
import { createToastManager } from './ui/components/Toast.js';
import { ICONS } from './ui/icons.js';
import { createAppStore } from './ui/state.js';
import { createPhotoUrlStore } from './ui/utils/photoUrls.js';
import { renderDayView } from './ui/views/DayView.js';
import { renderMonthView } from './ui/views/MonthView.js';
import { renderSettingsView } from './ui/views/SettingsView.js';
import { renderWeekView } from './ui/views/WeekView.js';
import {
  addDays,
  addMonths,
  getTodayKey,
  getWeekStartKey,
  parseLocalDateKey,
} from './utils/dateUtils.js';

function applyThemeToDocument(theme) {
  const isDark = theme === THEME_MODES.DARK;
  document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', isDark ? '#0F172A' : '#14B8A6');
  }
}

function downloadBlobFile(filename, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register('./sw.js');
    } catch {
      // SW registration may fail on insecure origins during local testing; app still works.
    }
  }
}

let deferredInstallPrompt = null;
let onInstallPromptUpdated = null;

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  onInstallPromptUpdated?.(e);
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  onInstallPromptUpdated?.(null);
});

async function bootstrap() {
  const storage = new IndexedDbStorage();
  await storage.init();

  const settingsService = new SettingsService(storage);
  const syncService = new SupabaseSyncService(storage);
  const eventService = new EventService(storage, syncService);
  const pushService = new PushService(storage);
  const photoUrlStore = createPhotoUrlStore(storage);
  const store = createAppStore();

  onInstallPromptUpdated = (promptEvt) => {
    store.setState({ installPromptEvent: promptEvt });
  };
  if (deferredInstallPrompt) {
    store.setState({ installPromptEvent: deferredInstallPrompt });
  }

  const headerEl = document.getElementById('app-header');
  const searchBarEl = document.getElementById('search-filter-bar');
  const mainEl = document.getElementById('app-main');
  const bottomNavEl = document.getElementById('bottom-nav');
  const fabBtn = document.getElementById('fab-add-btn');
  const sheetRoot = document.getElementById('sheet-root');
  const authRoot = document.getElementById('auth-root');
  const nameRoot = document.getElementById('name-root');
  const cameraRoot = document.getElementById('camera-root');
  const lightboxRoot = document.getElementById('lightbox-root');
  const confirmRoot = document.getElementById('confirm-root');
  const tourRoot = document.getElementById('tour-root');
  const recapRoot = document.getElementById('recap-root');
  const toastRoot = document.getElementById('toast-root');

  fabBtn.innerHTML = ICONS.plus;
  fabBtn.setAttribute('aria-label', i18n.t('fab.addEvent'));

  const toast = createToastManager(toastRoot);
  const confirmDialog = createConfirmDialog(confirmRoot);
  const cameraModal = createCameraCaptureModal(cameraRoot);
  const lightbox = createPhotoLightbox(lightboxRoot, photoUrlStore, storage);
  const recapModal = createMonthlyRecapModal(recapRoot, photoUrlStore);
  const markTourSeen = async () => {
    await settingsService.setTourCompleted(true);
    store.setState({ settings: settingsService.getSettings() });
  };

  const spotlightTour = createSpotlightTour(tourRoot, {
    onEnsureView: async (view) => {
      if (store.getState().activeView !== view) {
        store.setState({ activeView: view });
      }
    },
    onShow: markTourSeen,
    onComplete: async () => {
      await markTourSeen();
      await maybeEvaluateRecapAlert();
      await maybePromptEnablePush();
    },
  });

  const nameModal = createNamePromptModal(nameRoot, {
    onSaveName: async (fullName) => {
      const saved = await syncService.saveProfileName(fullName);
      store.setState({ profileName: saved });
      setTimeout(async () => {
        await maybePromptLinkGuestData(store.getState().authStatus).catch(() => {});
        await maybeStartSpotlightTour();
      }, 0);
    },
    onDismiss: () => {
      setTimeout(async () => {
        await maybePromptLinkGuestData(store.getState().authStatus).catch(() => {});
        await maybeStartSpotlightTour();
      }, 0);
    },
  });

  function maybePromptForName(authStatus, profileName) {
    if (!authStatus?.authenticated || profileName || nameModal.isOpen()) return;
    const suggested = syncService.getSuggestedNameFromAuth(authStatus);
    nameModal.open({ initialName: suggested, allowDismiss: true });
  }

  let activeOwnerId = null;
  let guestPromptInFlight = false;
  let pushPromptInFlight = false;

  function hasBlockingModalOpen() {
    return (
      guestPromptInFlight ||
      pushPromptInFlight ||
      reconcileConfirmPending ||
      nameModal.isOpen() ||
      recapModal.isOpen() ||
      !authRoot.hidden ||
      !sheetRoot.hidden ||
      !confirmRoot.hidden ||
      !cameraRoot.hidden ||
      !lightboxRoot.hidden ||
      !recapRoot.hidden
    );
  }

  async function handleEnablePush() {
    const auth = store.getState().authStatus;
    const ownerId = auth?.authenticated && auth.userId ? auth.userId : null;
    if (!ownerId) return false;

    const res = await pushService.enableAllReminders(ownerId);
    const pushEnv = getPushEnvironment();
    const pushPrefs = res.prefs || (await pushService.getCachedPrefs(ownerId));
    store.setState({ pushEnv, pushPrefs });

    if (res.status === 'enabled') {
      toast.show({ message: i18n.t('push.toastEnabled'), type: 'success' });
      return true;
    }
    if (res.status === 'ios_install_required') {
      toast.show({ message: i18n.t('push.iosInstallHint'), type: 'info', durationMs: 6500 });
    } else if (res.status === 'denied') {
      toast.show({ message: i18n.t('push.deniedHint'), type: 'info', durationMs: 6500 });
    } else if (res.status === 'offline') {
      toast.show({ message: i18n.t('push.toastOffline'), type: 'error' });
    } else if (res.status === 'vapid_missing') {
      toast.show({ message: i18n.t('push.toastVapidMissing'), type: 'error' });
    } else if (res.status === 'error') {
      toast.show({ message: i18n.t('toast.errorGeneric'), type: 'error' });
    }
    return false;
  }

  async function maybePromptEnablePush() {
    const state = store.getState();
    const auth = state.authStatus;
    if (!auth?.authenticated || !auth.userId) return;
    if (!state.settings?.tourCompleted) return;
    if (pushPromptInFlight || spotlightTour.isOpen() || hasBlockingModalOpen()) return;
    if (state.pushPrefs?.enabled) return;

    const alreadyAnswered = await pushService.hasAnsweredPrompt(auth.userId);
    if (alreadyAnswered) return;

    pushPromptInFlight = true;
    let wantsEnable = false;
    try {
      wantsEnable = await confirmDialog.ask({
        title: i18n.t('push.promptTitle'),
        message: i18n.t('push.promptMessage'),
        confirmText: i18n.t('push.promptEnable'),
        cancelText: i18n.t('push.promptLater'),
        danger: false,
      });
      await pushService.markPromptAnswered(auth.userId);
    } finally {
      pushPromptInFlight = false;
    }

    if (wantsEnable) {
      await handleEnablePush();
    }
  }

  const tourLauncher = createTourLauncher({
    spotlightTour,
    settingsService,
    getState: () => store.getState(),
    setSettingsState: (settings) => store.setState({ settings }),
    hasBlockingModalOpen,
  });

  const recapAlertCoordinator = createRecapAlertCoordinator({
    settingsService,
    getState: () => store.getState(),
    setRecapAlert: (alert, nextSettings) => {
      const patch = { monthlyRecapAlert: alert };
      if (nextSettings) patch.settings = nextSettings;
      store.setState(patch);
    },
    isBlocked: () => spotlightTour.isOpen() || hasBlockingModalOpen(),
    getToday: getTodayKey,
  });

  function openMonthlyRecap(year, monthIndex) {
    const state = store.getState();
    const recap = buildMonthlyRecap({
      events: state.events,
      year,
      monthIndex,
    });
    if (!recap) {
      toast.show({ message: i18n.t('recap.emptyBtnHint'), type: 'info' });
      return false;
    }
    return recapModal.open(recap);
  }

  async function maybeEvaluateRecapAlert() {
    await recapAlertCoordinator.evaluate(getTodayKey()).catch(() => null);
  }

  async function maybeStartSpotlightTour() {
    const started = await tourLauncher.maybeStart().catch(() => false);
    if (!started) {
      await maybeEvaluateRecapAlert();
      await maybePromptEnablePush();
    }
  }

  async function syncScope(authStatus) {
    const prevOwnerId = activeOwnerId;
    const nextOwnerId =
      authStatus?.authenticated && authStatus.userId ? authStatus.userId : null;
    const ownerChanged = nextOwnerId !== prevOwnerId;
    if (ownerChanged) {
      if (prevOwnerId && !nextOwnerId) {
        await pushService.handleSignOut(prevOwnerId).catch(() => {});
      }
      photoUrlStore.revokeAll();
      recapModal.close();
      activeOwnerId = nextOwnerId;
      tourLauncher.markLoadingScope();
      recapAlertCoordinator.markLoadingScope();
    }
    eventService.setActiveUserId(nextOwnerId);
    if (ownerChanged) {
      const scopedSettings = await settingsService.load(nextOwnerId);
      applyThemeToDocument(scopedSettings.theme);
      store.setState({ settings: scopedSettings });
      tourLauncher.markScopeReady(authStatus);
      recapAlertCoordinator.markScopeReady(authStatus);
    }
    return nextOwnerId;
  }

  async function refreshAllState() {
    const authStatus = await syncService.getAuthStatus();
    const ownerId = await syncScope(authStatus);
    const [events, storageStatus, photosStats, profileName, pushPrefs] = await Promise.all([
      eventService.getAllEvents(ownerId),
      getStorageStatus(),
      storage.getPhotosStats(ownerId),
      syncService.getProfileName(),
      pushService.loadAndSyncPreferences(ownerId),
    ]);
    const showBackupReminder = settingsService.shouldShowBackupReminder(events.length);
    store.setState({
      events,
      storageStatus,
      photosStats,
      authStatus,
      profileName,
      pushPrefs,
      pushEnv: getPushEnvironment(),
      showBackupReminder,
    });
    return { authStatus, profileName, ownerId };
  }

  async function maybePromptLinkGuestData(authStatus) {
    if (!authStatus?.authenticated || !authStatus.userId) return;
    if (guestPromptInFlight || reconcileConfirmPending || nameModal.isOpen()) return;

    const guestEvents = await eventService.getUnlinkedGuestEvents();
    if (guestEvents.length === 0) return;

    const skipKey = `guest_prompt_skipped_${authStatus.userId}`;
    const skippedCount = await storage.getSetting(skipKey);
    if (skippedCount === guestEvents.length) return;

    guestPromptInFlight = true;
    try {
      const linked = await confirmDialog.ask({
        title: i18n.t('auth.guestLinkTitle'),
        message: i18n.t('auth.guestLinkMessage', {
          count: guestEvents.length,
          email: authStatus.email || '',
        }),
        confirmText: i18n.t('auth.guestLinkConfirm'),
        cancelText: i18n.t('auth.guestLinkKeepSeparate'),
        danger: false,
      });

      if (linked) {
        const movedCount = await eventService.linkGuestDataToUser(authStatus.userId);
        await storage.setSetting(skipKey, null);
        await refreshAllState();
        toast.show({
          message: i18n.t('auth.guestLinkedSuccess', { count: movedCount }),
          type: 'success',
        });
        syncService.scheduleSync(200);
      } else {
        await storage.setSetting(skipKey, guestEvents.length);
      }
    } finally {
      guestPromptInFlight = false;
      setTimeout(maybeStartSpotlightTour, 50);
    }
  }

  let reconcileConfirmPending = false;

  async function promptReconcileConfirmation({ pendingDeleteCount, cloudEmpty }) {
    if (reconcileConfirmPending) return;
    reconcileConfirmPending = true;
    try {
      const confirmed = await confirmDialog.ask({
        title: i18n.t('auth.reconcileConfirmTitle'),
        message: cloudEmpty
          ? i18n.t('auth.reconcileConfirmCloudEmpty', { count: pendingDeleteCount })
          : i18n.t('auth.reconcileConfirmBulk', { count: pendingDeleteCount }),
        confirmText: i18n.t('auth.reconcileConfirmOk'),
        cancelText: i18n.t('confirm.cancel'),
        danger: true,
      });
      if (!confirmed) return;

      const res = await syncService.sync({ allowBulkPrune: true });
      res.removedPhotoIds?.forEach((pid) => photoUrlStore.revoke(pid));
      await refreshAllState();
      toast.show({ message: i18n.t('toast.syncComplete'), type: 'success' });
    } catch {
      toast.show({ message: i18n.t('toast.syncError'), type: 'error' });
    } finally {
      reconcileConfirmPending = false;
    }
  }

  async function runProtectedSync({ showToastOnSuccess = false } = {}) {
    try {
      await syncService.requireAuthenticated();
      const res = await syncService.sync();
      res.removedPhotoIds?.forEach((pid) => photoUrlStore.revoke(pid));
      await refreshAllState();
      if (res.status === 'synced' && showToastOnSuccess) {
        toast.show({ message: i18n.t('toast.syncComplete'), type: 'success' });
      }
    } catch (err) {
      if (err?.message === 'AUTH_REQUIRED') {
        toast.show({ message: i18n.t('toast.syncAuthRequired'), type: 'info' });
        authModal.open('signin');
        return;
      }
      if (showToastOnSuccess) {
        toast.show({ message: i18n.t('toast.syncError'), type: 'error' });
      }
    }
  }

  const authModal = createAuthModal(authRoot, syncService, {
    onSignedIn: async () => {
      const { authStatus, profileName } = await refreshAllState();
      toast.show({ message: i18n.t('toast.signedIn'), type: 'success' });
      maybePromptForName(authStatus, profileName);
      await maybePromptLinkGuestData(authStatus);
      setTimeout(maybeStartSpotlightTour, 50);
      await runProtectedSync({ showToastOnSuccess: false });
    },
    onMessage: (message, type) => {
      toast.show({ message, type, durationMs: 5000 });
    },
  });

  syncService.onChange(async (evt) => {
    if (evt.type === 'sync') {
      store.setState({ syncState: evt.state === 'syncing' ? 'syncing' : 'idle' });
      if (evt.state === 'idle') {
        evt.result?.removedPhotoIds?.forEach((pid) => photoUrlStore.revoke(pid));
        await refreshAllState();
        await maybeEvaluateRecapAlert();
      }
    } else if (evt.type === 'reconcile-confirmation-needed') {
      await promptReconcileConfirmation(evt);
    } else if (evt.type === 'auth') {
      const { authStatus, profileName } = await refreshAllState();
      if (evt.event === 'SIGNED_IN') {
        maybePromptForName(authStatus, profileName);
        await maybePromptLinkGuestData(authStatus);
      }
      setTimeout(maybeStartSpotlightTour, 50);
    }
  });

  async function handleExportBackup() {
    try {
      const ownerId = activeOwnerId ?? null;
      const [events, allPhotos] = await Promise.all([
        eventService.getAllEvents(ownerId),
        storage.getAllPhotos(),
      ]);
      const photos = allPhotos.filter((p) => (p.userId ?? null) === ownerId);
      const zipBytes = await createZipBackupBytes(events, photos, settingsService.getSettings());
      const filename = `khatwa-backup-${getTodayKey()}.zip`;
      downloadBlobFile(filename, new Blob([zipBytes], { type: 'application/zip' }));

      await settingsService.recordBackupExported();
      const exportedAtIso = new Date().toISOString();
      if (ownerId) {
        await pushService.recordBackupExported(ownerId, exportedAtIso);
      }
      store.setState({
        settings: settingsService.getSettings(),
        pushPrefs: ownerId ? await pushService.getCachedPrefs(ownerId) : store.getState().pushPrefs,
        showBackupReminder: false,
      });
      toast.show({ message: i18n.t('toast.exported'), type: 'success' });
    } catch {
      toast.show({ message: i18n.t('toast.errorGeneric'), type: 'error' });
    }
  }

  async function handleImportBackup(file) {
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const isZip =
        file.name.toLowerCase().endsWith('.zip') ||
        (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b);

      const validated = isZip
        ? await parseAndValidateZipBackup(bytes)
        : parseAndValidateBackup(new TextDecoder().decode(bytes));

      const result = await mergeBackupIntoStorage(storage, validated, {
        ownerId: activeOwnerId ?? null,
      });
      await refreshAllState();
      toast.show({
        message: i18n.t('toast.imported', {
          added: result.addedCount,
          photos: result.addedPhotosCount || 0,
          skipped: result.skippedCount,
        }),
        type: 'success',
        durationMs: 5500,
      });
      if (store.getState().authStatus?.authenticated) {
        syncService.scheduleSync(300);
      }
    } catch {
      toast.show({ message: i18n.t('toast.importInvalid'), type: 'error', durationMs: 5000 });
    }
  }

  async function handleRequestDelete(eventId) {
    const target = store.getState().events.find((e) => e.id === eventId);
    if (!target) return false;

    const confirmed = await confirmDialog.ask({
      title: i18n.t('confirm.deleteTitle'),
      message: i18n.t('confirm.deleteMessage', {
        title: target.title || i18n.t('dayView.photoOnlyTitle'),
      }),
      confirmText: i18n.t('confirm.confirmDelete'),
      cancelText: i18n.t('confirm.cancel'),
      danger: true,
    });

    if (!confirmed) return false;

    const deletedSnapshot = await eventService.deleteEvent(eventId);
    await refreshAllState();

    if (deletedSnapshot) {
      toast.show({
        message: i18n.t('toast.deleted'),
        type: 'info',
        actionLabel: i18n.t('toast.undo'),
        onAction: async () => {
          await eventService.restoreEvent(deletedSnapshot);
          await refreshAllState();
          toast.show({ message: i18n.t('toast.restored'), type: 'success' });
        },
      });
    }
    return true;
  }

  const eventSheet = createEventSheet(sheetRoot, photoUrlStore, {
    onOpenCamera: (onUsePhoto) => cameraModal.open(onUsePhoto),
    onGetPhotoBlob: async (photoId) => {
      const record = await storage.getPhoto(photoId);
      return record?.blob || null;
    },
    onSubmit: async ({ mode, id, payload, newCompressedPhoto, keepExistingPhotoId }) => {
      try {
        let finalPhotoId = keepExistingPhotoId || null;

        if (newCompressedPhoto) {
          finalPhotoId = generateEventId();
          await storage.putPhoto({
            id: finalPhotoId,
            blob: newCompressedPhoto.blob,
            mimeType: newCompressedPhoto.mimeType,
            width: newCompressedPhoto.width,
            height: newCompressedPhoto.height,
            sizeBytes: newCompressedPhoto.sizeBytes,
            userId: activeOwnerId ?? null,
            createdAt: new Date().toISOString(),
          });
          photoUrlStore.setUrlFromBlob(finalPhotoId, newCompressedPhoto.blob);
        }

        const nextPayload = { ...payload, photoId: finalPhotoId };

        if (mode === 'edit' && id) {
          await eventService.updateEvent(id, nextPayload);
          await eventService.cleanupOrphanedPhotos();
          await refreshAllState();
          toast.show({ message: i18n.t('toast.updated'), type: 'success' });
        } else {
          await eventService.addEvent(nextPayload);
          await refreshAllState();
          toast.show({ message: i18n.t('toast.saved'), type: 'success' });
        }
      } catch {
        toast.show({ message: i18n.t('toast.errorGeneric'), type: 'error' });
      }
    },
    onRequestDelete: handleRequestDelete,
  });

  function openAddSheet(explicitDateKey = null) {
    const state = store.getState();
    const defaultDateKey =
      explicitDateKey ||
      (state.activeView === VIEWS.DAY ? state.selectedDateKey : getTodayKey());
    const frequentTitles = eventService.getFrequentTitles(state.events);
    eventSheet.open({
      mode: 'add',
      defaultDateKey,
      frequentTitles,
    });
  }

  function openEditSheet(eventId) {
    const target = store.getState().events.find((e) => e.id === eventId);
    if (!target) return;
    eventSheet.open({ mode: 'edit', event: target });
  }

  function openDayDetails(dateKey) {
    const parsed = parseLocalDateKey(dateKey);
    store.setState({
      activeView: VIEWS.DAY,
      selectedDateKey: dateKey,
      weekStartKey: getWeekStartKey(dateKey),
      monthCursor: { year: parsed.getFullYear(), monthIndex: parsed.getMonth() },
    });
  }

  const searchBar = createSearchFilterBar(searchBarEl, {
    onSearchChange: (search) => store.setState({ search }),
    onCategoryChange: (categoryFilter) => store.setState({ categoryFilter }),
  });

  function renderApp(state) {
    renderHeader(headerEl, state, {
      onCloudAction: () => {
        if (state.authStatus?.authenticated) {
          runProtectedSync({ showToastOnSuccess: true });
        } else {
          authModal.open('signin');
        }
      },
      onExportBackup: handleExportBackup,
      onOpenMonthlyRecapAlert: (alert) => {
        store.setState({ monthlyRecapAlert: null });
        if (alert) {
          openMonthlyRecap(alert.year, alert.monthIndex);
        }
      },
      onDismissMonthlyRecapAlert: () => {
        store.setState({ monthlyRecapAlert: null });
      },
      onDismissBackupReminder: async () => {
        await settingsService.snoozeBackupReminder();
        store.setState({
          settings: settingsService.getSettings(),
          showBackupReminder: false,
        });
      },
    });

    searchBar.update(state);

    fabBtn.hidden = state.activeView === VIEWS.SETTINGS;

    switch (state.activeView) {
      case VIEWS.DAY:
        renderDayView(mainEl, state, eventService, photoUrlStore, {
          onShiftDay: (delta) =>
            store.setState({ selectedDateKey: addDays(state.selectedDateKey, delta) }),
          onSelectDay: (dateKey) => store.setState({ selectedDateKey: dateKey }),
          onOpenAdd: (dateKey) => openAddSheet(dateKey),
          onOpenEdit: openEditSheet,
          onOpenPhoto: (eventId, photoId) => {
            const evt = state.events.find((e) => e.id === eventId);
            lightbox.open(photoId, evt?.title || '');
          },
          onToggleStar: async (id) => {
            await eventService.toggleImportant(id);
            await refreshAllState();
          },
          onRequestDelete: handleRequestDelete,
        });
        break;

      case VIEWS.WEEK:
        renderWeekView(mainEl, state, eventService, photoUrlStore, {
          onShiftWeek: (deltaWeeks) =>
            store.setState({ weekStartKey: addDays(state.weekStartKey, deltaWeeks * 7) }),
          onResetWeek: () =>
            store.setState({ weekStartKey: getWeekStartKey(getTodayKey()) }),
          onOpenDay: openDayDetails,
          onOpenMonthRecap: (year, monthIndex) => openMonthlyRecap(year, monthIndex),
        });
        break;

      case VIEWS.MONTH:
        renderMonthView(mainEl, state, eventService, photoUrlStore, {
          onShiftMonth: (deltaMonths) =>
            store.setState({
              monthCursor: addMonths(
                state.monthCursor.year,
                state.monthCursor.monthIndex,
                deltaMonths
              ),
            }),
          onResetMonth: () => {
            const d = parseLocalDateKey(getTodayKey());
            store.setState({
              monthCursor: { year: d.getFullYear(), monthIndex: d.getMonth() },
            });
          },
          onOpenDay: openDayDetails,
          onOpenMonthRecap: (year, monthIndex) => openMonthlyRecap(year, monthIndex),
        });
        break;

      case VIEWS.SETTINGS:
        renderSettingsView(mainEl, state, {
          onEditName: () => {
            nameModal.open({
              initialName: state.profileName || syncService.getSuggestedNameFromAuth(state.authStatus),
              allowDismiss: true,
            });
          },
          onGoogleSignIn: async () => {
            try {
              const redirectTo = `${window.location.origin}${window.location.pathname}`;
              await syncService.signInWithGoogle(redirectTo);
            } catch (err) {
              const msg = String(err?.message || '').toLowerCase();
              if (msg.includes('provider is not enabled')) {
                toast.show({ message: i18n.t('auth.errorGoogleNotEnabled'), type: 'error', durationMs: 5500 });
              } else {
                toast.show({ message: i18n.t('auth.errorOffline'), type: 'error' });
              }
            }
          },
          onOpenAuth: () => authModal.open('signin'),
          onSyncNow: () => runProtectedSync({ showToastOnSuccess: true }),
          onSignOut: async () => {
            const prevId = state.authStatus?.authenticated ? state.authStatus.userId : null;
            await pushService.handleSignOut(prevId);
            await syncService.signOut();
            await refreshAllState();
            toast.show({ message: i18n.t('toast.signedOut'), type: 'info' });
          },
          onDeleteAccount: async () => {
            const isCloud = Boolean(state.authStatus?.authenticated);
            const confirmed = await confirmDialog.ask({
              title: i18n.t('auth.deleteAccountConfirmTitle'),
              message: isCloud
                ? i18n.t('auth.deleteAccountConfirmCloud')
                : i18n.t('auth.deleteAccountConfirmLocal'),
              confirmText: i18n.t('auth.deleteAccountConfirmOk'),
              cancelText: i18n.t('confirm.cancel'),
              danger: true,
            });
            if (!confirmed) return;

            try {
              const photoIds = state.events.map((e) => e.photoId).filter(Boolean);
              await syncService.deleteAccountAndLocalData();
              photoIds.forEach((pid) => photoUrlStore.revoke(pid));
              await refreshAllState();
              toast.show({ message: i18n.t('toast.accountDeleted'), type: 'success' });
            } catch {
              toast.show({
                message: i18n.t('toast.accountDeleteError'),
                type: 'error',
                durationMs: 5500,
              });
            }
          },
          onToggleTheme: async () => {
            const nextTheme = await settingsService.toggleTheme();
            applyThemeToDocument(nextTheme);
            store.setState({ settings: settingsService.getSettings() });
          },
          onTogglePushMaster: async () => {
            const ownerId = state.authStatus?.authenticated ? state.authStatus.userId : null;
            if (!ownerId) return;
            if (state.pushPrefs?.enabled) {
              const nextPrefs = await pushService.disableAllReminders(ownerId);
              store.setState({ pushPrefs: nextPrefs, pushEnv: getPushEnvironment() });
              toast.show({ message: i18n.t('push.toastDisabled'), type: 'info' });
            } else {
              await handleEnablePush();
            }
          },
          onTogglePushItem: async (fieldKey) => {
            const ownerId = state.authStatus?.authenticated ? state.authStatus.userId : null;
            if (!ownerId || !state.pushPrefs?.enabled) return;
            const nextVal = !Boolean(state.pushPrefs[fieldKey]);
            const nextPrefs = await pushService.updatePreferencePatch(ownerId, { [fieldKey]: nextVal });
            store.setState({ pushPrefs: nextPrefs });
          },
          onChangePushTime: async (timeKey, hhmm) => {
            const ownerId = state.authStatus?.authenticated ? state.authStatus.userId : null;
            if (!ownerId || !hhmm) return;
            const nextPrefs = await pushService.updatePreferencePatch(ownerId, { [timeKey]: hhmm });
            store.setState({ pushPrefs: nextPrefs });
          },
          onSendTestPush: async () => {
            const ownerId = state.authStatus?.authenticated ? state.authStatus.userId : null;
            if (!ownerId) return;
            try {
              const res = await pushService.sendTestPush(ownerId);
              if (res?.sent > 0) {
                toast.show({ message: i18n.t('push.toastTestSent'), type: 'success' });
              } else {
                toast.show({ message: i18n.t('push.toastTestError'), type: 'error' });
              }
            } catch {
              toast.show({ message: i18n.t('push.toastTestError'), type: 'error' });
            }
          },
          onExportBackup: handleExportBackup,
          onImportBackup: handleImportBackup,
          onRequestPersist: async () => {
            const res = await requestPersistentStorage();
            const storageStatus = await getStorageStatus();
            store.setState({ storageStatus });
            toast.show({
              message: res.persisted ? i18n.t('toast.persistGranted') : i18n.t('toast.persistDenied'),
              type: res.persisted ? 'success' : 'info',
              durationMs: 4500,
            });
          },
          onInstallPwa: async () => {
            const promptEvt = store.getState().installPromptEvent;
            if (!promptEvt) return;
            try {
              await promptEvt.prompt();
              await promptEvt.userChoice;
            } finally {
              deferredInstallPrompt = null;
              store.setState({ installPromptEvent: null });
            }
          },
          onReplayTour: () => {
            tourLauncher.replay().catch(() => {});
          },
        });
        break;
    }

    renderBottomNav(bottomNavEl, state.activeView, (view) => {
      store.setState({ activeView: view });
    });
    spotlightTour.reposition();
  }

  store.subscribe(renderApp);

  fabBtn.addEventListener('click', () => openAddSheet());

  window.addEventListener('online', () => {
    syncService.initAuthListener().then(() => syncService.scheduleSync(300));
    if (activeOwnerId) {
      pushService
        .loadAndSyncPreferences(activeOwnerId)
        .then((pushPrefs) => store.setState({ pushPrefs, pushEnv: getPushEnvironment() }))
        .catch(() => {});
    }
  });

  function handlePushAction(action, monthKey = null) {
    if (!action) return;
    if (action === 'open_add') {
      openAddSheet();
    } else if (action === 'open_settings') {
      store.setState({ activeView: VIEWS.SETTINGS });
    } else if (action === 'open_recap') {
      let targetYear;
      let targetMonthIndex;
      if (typeof monthKey === 'string' && /^\d{4}-\d{2}$/.test(monthKey)) {
        const [y, m] = monthKey.split('-').map(Number);
        targetYear = y;
        targetMonthIndex = m - 1;
      } else {
        const prev = getPreviousMonthCursor(getTodayKey());
        targetYear = prev.year;
        targetMonthIndex = prev.monthIndex;
      }
      store.setState({
        activeView: VIEWS.MONTH,
        monthCursor: { year: targetYear, monthIndex: targetMonthIndex },
      });
      openMonthlyRecap(targetYear, targetMonthIndex);
    }
  }

  navigator.serviceWorker?.addEventListener('message', (event) => {
    if (event.data?.type === 'khatwa-push-action') {
      handlePushAction(event.data.action, event.data.monthKey);
    }
  });

  // Migrate legacy photo ownership safely, request persistent storage, and load session + scoped settings FIRST
  await storage.migrateLegacyOwnership();
  await requestPersistentStorage();
  await eventService.cleanupOrphanedPhotos();

  const initialAuth = await syncService.getAuthStatus();
  const initialOwnerId =
    initialAuth.authenticated && initialAuth.userId ? initialAuth.userId : null;
  activeOwnerId = initialOwnerId;
  eventService.setActiveUserId(initialOwnerId);

  const loadedSettings = await settingsService.load(initialOwnerId);
  i18n.setLocale(loadedSettings.locale);
  document.documentElement.lang = i18n.getLocale();
  document.documentElement.dir = i18n.getDirection();
  applyThemeToDocument(loadedSettings.theme);

  const [events, storageStatus, photosStats, profileName, initialPushPrefs] = await Promise.all([
    eventService.getAllEvents(initialOwnerId),
    getStorageStatus(),
    storage.getPhotosStats(initialOwnerId),
    syncService.getProfileName(),
    pushService.loadAndSyncPreferences(initialOwnerId),
  ]);

  store.setState({
    settings: loadedSettings,
    events,
    storageStatus,
    photosStats,
    authStatus: initialAuth,
    profileName,
    pushPrefs: initialPushPrefs,
    pushEnv: getPushEnvironment(),
    showBackupReminder: settingsService.shouldShowBackupReminder(events.length),
  });

  // Mark session and settings ready BEFORE subscribing to live auth events so INITIAL_SESSION cannot race
  tourLauncher.markScopeReady(initialAuth);
  recapAlertCoordinator.markScopeReady(initialAuth);
  await syncService.initAuthListener();

  if (initialAuth.authenticated) {
    maybePromptForName(initialAuth, profileName);
    await maybePromptLinkGuestData(initialAuth);
    syncService.scheduleSync(200);
  }

  await maybeStartSpotlightTour();

  const urlParams = new URLSearchParams(window.location.search);
  const pushActionParam = urlParams.get('push_action');
  if (pushActionParam) {
    const pushMonthParam = urlParams.get('month');
    urlParams.delete('push_action');
    urlParams.delete('month');
    const cleanSearch = urlParams.toString();
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ''}${window.location.hash}`
    );
    handlePushAction(pushActionParam, pushMonthParam);
  }

  registerServiceWorker();
}

bootstrap().catch((err) => {
  console.error('Failed to bootstrap Khatwa:', err);
});
