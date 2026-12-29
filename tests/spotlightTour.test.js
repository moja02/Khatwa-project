import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { VIEWS } from '../src/config/constants.js';
import { i18n } from '../src/i18n/index.js';
import { SettingsService } from '../src/services/settingsService.js';
import { MemoryStorage } from '../src/storage/storagePort.js';
import {
  buildSpotlightClipPath,
  computeTourBubblePosition,
  getPaddedCutoutRect,
  TOUR_STEPS,
} from '../src/ui/components/SpotlightTour.js';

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
});
