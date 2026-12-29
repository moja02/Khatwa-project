import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createEvent } from '../src/domain/event.js';
import {
  buildMonthlyRecap,
  createRecapAlertCoordinator,
  getPreviousMonthCursor,
  RECAP_MAX_DURATION_MS,
  RECAP_MIN_DURATION_MS,
} from '../src/domain/monthlyRecap.js';
import { SettingsService } from '../src/services/settingsService.js';
import { MemoryStorage } from '../src/storage/storagePort.js';

describe('Monthly Story Recap builder & per-account previous-month alert', () => {
  it('returns null when the month is empty and shortens slides for sparse months', () => {
    const empty = buildMonthlyRecap({
      events: [
        createEvent({
          title: 'حدث من شهر آخر',
          dateKey: '2026-11-15',
          time: '10:00',
        }),
      ],
      year: 2026,
      monthIndex: 11, // Dec
    });
    assert.equal(empty, null);

    const sparse = buildMonthlyRecap({
      events: [
        createEvent({
          title: 'حدث وحيد',
          category: 'reading',
          isImportant: true,
          dateKey: '2026-12-10',
          time: '09:00',
        }),
      ],
      year: 2026,
      monthIndex: 11,
    });
    assert.ok(sparse);
    assert.equal(sparse.shortened, true);
    assert.equal(sparse.slides.length, 3);
    assert.deepEqual(
      sparse.slides.map((s) => s.type),
      ['count', 'highlight', 'closing']
    );
  });

  it('builds a 30s-45s story recap with all required slides and completes few starred events with photo events', () => {
    const events = [
      createEvent({
        id: 'e1',
        title: 'اجتماع الفريق',
        category: 'work',
        dateKey: '2026-12-04',
        time: '09:00',
      }),
      createEvent({
        id: 'e2',
        title: 'غداء عمل',
        category: 'work',
        isImportant: true,
        photoId: 'photo-star-1',
        dateKey: '2026-12-04',
        time: '13:00',
      }),
      createEvent({
        id: 'e3',
        title: 'تقرير مسائي',
        category: 'work',
        dateKey: '2026-12-04',
        time: '17:00',
      }),
      createEvent({
        id: 'e4',
        title: 'مشتريات',
        category: 'expense',
        amount: 120,
        photoId: 'photo-nonstar-1',
        dateKey: '2026-12-09',
        time: '18:00',
      }),
      createEvent({
        id: 'e5',
        title: 'نزهة مسائية',
        category: 'entertainment',
        photoId: 'photo-nonstar-2',
        dateKey: '2026-12-12',
        time: '20:00',
      }),
      createEvent({
        id: 'e6',
        title: 'جلسة قراءة',
        category: 'reading',
        dateKey: '2026-12-15',
        time: '21:00',
      }),
    ];

    const recap = buildMonthlyRecap({
      events,
      year: 2026,
      monthIndex: 11,
    });

    assert.ok(recap);
    assert.equal(recap.shortened, false);
    assert.equal(recap.totalCount, 6);
    assert.equal(recap.busiestDay.dateKey, '2026-12-04');
    assert.equal(recap.busiestDay.count, 3);
    assert.equal(recap.topCategory.id, 'work');
    assert.equal(recap.topCategory.count, 3);
    assert.equal(recap.expenseTotal, 120);

    // Duration strictly between 30s and 45s
    assert.ok(
      recap.totalDurationMs >= RECAP_MIN_DURATION_MS &&
        recap.totalDurationMs <= RECAP_MAX_DURATION_MS,
      `Expected 30s..45s, got ${recap.totalDurationMs}`
    );

    // Slide order: count -> busiest_day -> top_category -> highlights (1 starred + 2 photo fillers) -> closing
    assert.deepEqual(
      recap.slides.map((s) => s.type),
      ['count', 'busiest_day', 'top_category', 'highlight', 'highlight', 'highlight', 'closing']
    );

    const highlightSlides = recap.slides.filter((s) => s.type === 'highlight');
    assert.equal(highlightSlides[0].event.id, 'e2'); // starred first
    assert.equal(highlightSlides[0].photoId, 'photo-star-1');
    assert.ok(highlightSlides.some((h) => h.photoId === 'photo-nonstar-1'));
    assert.ok(highlightSlides.some((h) => h.photoId === 'photo-nonstar-2'));
  });

  it('triggers previous-month in-app alert once per account after session loads and uses only active account events', async () => {
    const storage = new MemoryStorage();
    const settingsService = new SettingsService(storage);
    const prev = getPreviousMonthCursor('2026-12-30');
    assert.equal(prev.monthKey, '2026-11');

    const userA = { authenticated: true, userId: 'user-a' };
    const userB = { authenticated: true, userId: 'user-b' };

    const eventsA = [
      createEvent({
        userId: 'user-a',
        title: 'حدث نوفمبر للحساب A',
        dateKey: '2026-11-12',
        time: '10:00',
      }),
    ];
    const eventsB = []; // Account B has empty November

    let state = {
      authStatus: userA,
      events: eventsA,
      settings: {},
      monthlyRecapAlert: null,
    };

    const coordinator = createRecapAlertCoordinator({
      settingsService,
      getState: () => state,
      setRecapAlert: (alert, nextSettings) => {
        state = {
          ...state,
          monthlyRecapAlert: alert,
          ...(nextSettings ? { settings: nextSettings } : {}),
        };
      },
      getToday: () => '2026-12-30',
    });

    // 1. Before session/settings finish loading -> blocked!
    assert.equal(await coordinator.evaluate('2026-12-30'), null);
    assert.equal(state.monthlyRecapAlert, null);

    // 2. Session & settings loaded for Account A -> notifies ONCE
    state.settings = await settingsService.load('user-a');
    coordinator.markScopeReady(userA);
    const alertA = await coordinator.evaluate('2026-12-30');
    assert.ok(alertA);
    assert.equal(alertA.monthKey, '2026-11');
    assert.equal(alertA.totalCount, 1);
    assert.equal(await storage.getSetting('scope::user-a::lastRecapNotifiedMonth'), '2026-11');

    // 3. Reloading / re-evaluating for Account A -> NEVER notifies again for 2026-11
    state.settings = await settingsService.load('user-a');
    assert.equal(await coordinator.evaluate('2026-12-30'), null);

    // 4. Switch to Account B (empty November) -> clears alert, notifies NOTHING!
    coordinator.markLoadingScope();
    assert.equal(state.monthlyRecapAlert, null);
    state = {
      ...state,
      authStatus: userB,
      events: eventsB,
      settings: await settingsService.load('user-b'),
    };
    coordinator.markScopeReady(userB);
    assert.equal(await coordinator.evaluate('2026-12-30'), null);

    // 5. If Account B later gets November events (e.g. via sync), Account B gets its own single alert!
    state.events = [
      createEvent({
        userId: 'user-b',
        title: 'حدث نوفمبر للحساب B',
        dateKey: '2026-11-20',
        time: '15:00',
      }),
    ];
    const alertB = await coordinator.evaluate('2026-12-30');
    assert.ok(alertB);
    assert.equal(alertB.monthKey, '2026-11');
    assert.equal(await storage.getSetting('scope::user-b::lastRecapNotifiedMonth'), '2026-11');
    assert.equal(await coordinator.evaluate('2026-12-30'), null);
  });
});
