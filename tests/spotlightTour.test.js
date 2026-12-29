import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { VIEWS } from '../src/config/constants.js';
import { i18n } from '../src/i18n/index.js';
import { SettingsService } from '../src/services/settingsService.js';
import { MemoryStorage } from '../src/storage/storagePort.js';
import {
  applyTourBackgroundLock,
  buildSpotlightClipPath,
  computeTourBubblePosition,
  createTourLauncher,
  getPaddedCutoutRect,
  TOUR_STEPS,
} from '../src/ui/components/SpotlightTour.js';

function createTourHarness({ storage, initialAuth = { authenticated: false, userId: null } }) {
  const settingsService = new SettingsService(storage);
  let state = {
    activeView: VIEWS.DAY,
    authStatus: initialAuth,
    settings: {}, // Deliberately starts empty (unloaded), matching createAppStore()
  };
  let tourOpen = false;
  let shownCount = 0;
  let blockingModal = false;

  const spotlightTour = {
    isOpen: () => tourOpen,
    async start() {
      tourOpen = true;
      shownCount += 1;
      // Mirrors onShow firing immediately when Step 1 is displayed (even before Skip/Finish!)
      await settingsService.setTourCompleted(true);
      state = { ...state, settings: settingsService.getSettings() };
    },
    closeWithoutClickingFinish() {
      // Simulates closing app or refreshing page mid-tour
      tourOpen = false;
    },
  };

  const launcher = createTourLauncher({
    spotlightTour,
    settingsService,
    getState: () => state,
    setSettingsState: (settings) => {
      state = { ...state, settings };
    },
    hasBlockingModalOpen: () => blockingModal,
  });

  return {
    settingsService,
    launcher,
    spotlightTour,
    getShownCount: () => shownCount,
    setBlockingModal: (v) => {
      blockingModal = v;
    },
    async finishBootstrapLoad(authStatus = initialAuth) {
      const ownerId = authStatus.authenticated ? authStatus.userId : null;
      const loaded = await settingsService.load(ownerId);
      state = { ...state, authStatus, settings: loaded };
      launcher.markScopeReady(authStatus);
    },
    async switchAccount(nextAuthStatus) {
      launcher.markLoadingScope();
      const ownerId = nextAuthStatus.authenticated ? nextAuthStatus.userId : null;
      const loaded = await settingsService.load(ownerId);
      state = { ...state, authStatus: nextAuthStatus, settings: loaded };
      launcher.markScopeReady(nextAuthStatus);
    },
  };
}

describe('SpotlightTour geometry, steps & per-user auto-start state', () => {
  it('defines the 5 required steps with valid selectors, views, and concise Arabic copy', () => {
    assert.equal(TOUR_STEPS.length, 5);
    assert.deepEqual(
      TOUR_STEPS.map((s) => s.id),
      ['fab', 'filters', 'dayNav', 'bottomNav', 'backup']
    );
    assert.equal(TOUR_STEPS[0].view, VIEWS.DAY);
    assert.equal(TOUR_STEPS[1].view, VIEWS.DAY);
    assert.equal(TOUR_STEPS[2].view, VIEWS.DAY);
    assert.equal(TOUR_STEPS[3].view, VIEWS.DAY);
    assert.equal(TOUR_STEPS[4].view, VIEWS.SETTINGS);

    for (const step of TOUR_STEPS) {
      assert.ok(step.selector);
      const title = i18n.t(step.titleKey);
      const body = i18n.t(step.bodyKey);
      assert.ok(title && !title.includes(step.titleKey));
      assert.ok(body && !body.includes(step.bodyKey));
      assert.equal(body.includes('اضغط هنا'), false);
      assert.ok(body.length <= 120);
    }

    assert.equal(i18n.t('tour.prev'), 'السابق');
    assert.equal(i18n.t('tour.next'), 'التالي');
    assert.equal(i18n.t('tour.skip'), 'تخطّي');
    assert.equal(i18n.t('tour.stepCounter', { current: 2, total: 5 }), 'الخطوة 2 من 5');
  });

  it('builds valid spotlight clip-path and keeps bubble inside small/large viewports', () => {
    const viewports = [
      { width: 320, height: 568 },
      { width: 390, height: 844 },
      { width: 1280, height: 800 },
    ];

    for (const vp of viewports) {
      // Bottom element (FAB on RTL bottom-left) -> places bubble above
      const fabCutout = getPaddedCutoutRect(
        { left: 16, top: vp.height - 140, right: 74, bottom: vp.height - 82 },
        vp,
        6
      );
      const clip = buildSpotlightClipPath(fabCutout, vp, 999);
      assert.ok(clip.startsWith('path(') && !clip.includes('NaN'));

      const posAbove = computeTourBubblePosition(fabCutout, { width: 300, height: 170 }, vp);
      assert.equal(posAbove.placement, 'top');
      assert.ok(posAbove.left >= 12);
      assert.ok(posAbove.left + Math.min(300, vp.width - 24) <= vp.width - 12);
      assert.ok(posAbove.top >= 12);

      // Top element (Filter chips) -> places bubble below
      const topCutout = getPaddedCutoutRect({ left: 20, top: 90, right: vp.width - 20, bottom: 132 }, vp, 6);
      const posBelow = computeTourBubblePosition(topCutout, { width: 300, height: 170 }, vp);
      assert.equal(posBelow.placement, 'bottom');
      assert.ok(posBelow.top + 170 <= vp.height - 12);
    }
  });

  it('persists first-time tour completion independently per user scope', async () => {
    const storage = new MemoryStorage();
    const settingsService = new SettingsService(storage);

    const guestInitial = await settingsService.load(null);
    assert.equal(guestInitial.tourCompleted, false);

    await settingsService.setTourCompleted(true);
    assert.equal((await settingsService.load(null)).tourCompleted, true);

    // Account A has not seen the tour yet
    const userASettings = await settingsService.load('user-a-uuid');
    assert.equal(userASettings.tourCompleted, false);

    await settingsService.setTourCompleted(true);
    assert.equal((await settingsService.load('user-a-uuid')).tourCompleted, true);

    // Account B still sees it on their first login
    const userBSettings = await settingsService.load('user-b-uuid');
    assert.equal(userBSettings.tourCompleted, false);
  });

  it('never starts before session & settings load, persists immediately on show across refreshes/reopens/offline, and isolates across two accounts', async () => {
    const sharedStorage = new MemoryStorage();
    const userA = { authenticated: true, userId: 'user-a-111', email: 'a@khatwa.app' };
    const userB = { authenticated: true, userId: 'user-b-222', email: 'b@khatwa.app' };

    // --- Cycle 1: First open (Account A) ---
    const app1 = createTourHarness({ storage: sharedStorage, initialAuth: userA });

    // Even if auth listener fires BEFORE session & settings finish loading -> blocked!
    assert.equal(await app1.launcher.maybeStart(), false);
    assert.equal(app1.getShownCount(), 0);

    // Complete bootstrap session + settings load -> shows once and saves immediately on show
    await app1.finishBootstrapLoad(userA);
    assert.equal(await app1.launcher.maybeStart(), true);
    assert.equal(app1.getShownCount(), 1);
    assert.equal(await sharedStorage.getSetting('scope::user-a-111::tourCompleted'), true);

    // Simulate closing/refreshing mid-tour WITHOUT clicking Skip or Finish
    app1.spotlightTour.closeWithoutClickingFinish();

    // --- Cycle 2: Multiple page reloads (same Account A) ---
    for (let reload = 1; reload <= 3; reload++) {
      const reloadedApp = createTourHarness({ storage: sharedStorage, initialAuth: userA });
      await reloadedApp.finishBootstrapLoad(userA);
      assert.equal(await reloadedApp.launcher.maybeStart(), false);
      assert.equal(reloadedApp.getShownCount(), 0);
    }

    // --- Cycle 3: Close app and reopen completely OFFLINE ---
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: false },
      configurable: true,
    });
    try {
      const offlineApp = createTourHarness({ storage: sharedStorage, initialAuth: userA });
      assert.equal(await offlineApp.launcher.maybeStart(), false); // Still blocked before load
      await offlineApp.finishBootstrapLoad(userA);
      assert.equal(await offlineApp.launcher.maybeStart(), false); // Never re-appears offline!
      assert.equal(offlineApp.getShownCount(), 0);

      // Replay in Settings still works offline
      assert.equal(await offlineApp.launcher.replay(), true);
      assert.equal(offlineApp.getShownCount(), 1);
      offlineApp.spotlightTour.closeWithoutClickingFinish();

      // --- Cycle 4: Switch from Account A -> Account B -> reload B -> back to Account A ---
      // Account B sees tour once on first sign-in
      await offlineApp.switchAccount(userB);
      assert.equal(await offlineApp.launcher.maybeStart(), true);
      assert.equal(offlineApp.getShownCount(), 2);
      assert.equal(await sharedStorage.getSetting('scope::user-b-222::tourCompleted'), true);
      offlineApp.spotlightTour.closeWithoutClickingFinish();

      // Reload as B -> does NOT show again
      const reloadedB = createTourHarness({ storage: sharedStorage, initialAuth: userB });
      await reloadedB.finishBootstrapLoad(userB);
      assert.equal(await reloadedB.launcher.maybeStart(), false);
      assert.equal(reloadedB.getShownCount(), 0);

      // Switch back to Account A -> does NOT show again
      await reloadedB.switchAccount(userA);
      assert.equal(await reloadedB.launcher.maybeStart(), false);
      assert.equal(reloadedB.getShownCount(), 0);
    } finally {
      delete globalThis.navigator;
    }
  });

  it('locks all background app elements with inert while tour is active and restores them on close', () => {
    const classSet = new Set();
    const appShell = { tagName: 'DIV', id: 'app-shell', inert: false, contains: () => false };
    const fabBtn = { tagName: 'BUTTON', id: 'fab-add-btn', inert: false, contains: () => false };
    const bottomNav = { tagName: 'NAV', id: 'bottom-nav', inert: false, contains: () => false };
    const tourRoot = { tagName: 'DIV', id: 'tour-root', inert: false, contains: (n) => n === tourRoot };
    const mainScript = { tagName: 'SCRIPT', inert: false, contains: () => false };

    const mockDoc = {
      body: {
        children: [appShell, fabBtn, bottomNav, tourRoot, mainScript],
        classList: {
          add: (c) => classSet.add(c),
          remove: (c) => classSet.delete(c),
        },
      },
    };

    const release = applyTourBackgroundLock(tourRoot, mockDoc);
    assert.equal(appShell.inert, true);
    assert.equal(fabBtn.inert, true);
    assert.equal(bottomNav.inert, true);
    assert.equal(tourRoot.inert, false);
    assert.equal(mainScript.inert, false);
    assert.ok(classSet.has('is-tour-active'));

    // Closing tour restores everything immediately
    release();
    assert.equal(appShell.inert, false);
    assert.equal(fabBtn.inert, false);
    assert.equal(bottomNav.inert, false);
    assert.equal(classSet.has('is-tour-active'), false);
  });
});
