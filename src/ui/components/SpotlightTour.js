import { VIEWS } from '../../config/constants.js';
import { i18n } from '../../i18n/index.js';
import { ICONS } from '../icons.js';

export const TOUR_STEPS = [
  {
    id: 'fab',
    view: VIEWS.DAY,
    selector: '#fab-add-btn',
    radius: 999,
    pad: 6,
    titleKey: 'tour.steps.fabTitle',
    bodyKey: 'tour.steps.fabBody',
  },
  {
    id: 'filters',
    view: VIEWS.DAY,
    selector: '#search-filter-bar .filter-chips',
    radius: 14,
    pad: 6,
    titleKey: 'tour.steps.filterTitle',
    bodyKey: 'tour.steps.filterBody',
  },
  {
    id: 'dayNav',
    view: VIEWS.DAY,
    selector: '.view-day .period-nav',
    radius: 16,
    pad: 6,
    titleKey: 'tour.steps.dayNavTitle',
    bodyKey: 'tour.steps.dayNavBody',
  },
  {
    id: 'bottomNav',
    view: VIEWS.DAY,
    selector: '#bottom-nav',
    radius: 14,
    pad: 4,
    titleKey: 'tour.steps.bottomNavTitle',
    bodyKey: 'tour.steps.bottomNavBody',
  },
  {
    id: 'backup',
    view: VIEWS.SETTINGS,
    selector: '#settings-backup-card',
    radius: 16,
    pad: 6,
    titleKey: 'tour.steps.backupTitle',
    bodyKey: 'tour.steps.backupBody',
  },
];

function clamp(val, min, max) {
  if (max < min) return min;
  return Math.max(min, Math.min(max, val));
}

export function getPaddedCutoutRect(rect, viewport, pad = 6) {
  const left = clamp(rect.left - pad, 4, viewport.width - 12);
  const top = clamp(rect.top - pad, 4, viewport.height - 12);
  const right = clamp(rect.right + pad, left + 8, viewport.width - 4);
  const bottom = clamp(rect.bottom + pad, top + 8, viewport.height - 4);
  return {
    left,
    top,
    right,
    bottom,
    width: Math.max(8, right - left),
    height: Math.max(8, bottom - top),
  };
}

/**
 * Builds an SVG path string with outer clockwise box and counter-clockwise rounded hole
 * so CSS `clip-path: path(...)` creates a crisp spotlight cutout under the nonzero fill rule.
 */
export function buildSpotlightClipPath(cutoutRect, viewport, radius = 14) {
  const vw = Math.max(1, Math.round(viewport.width));
  const vh = Math.max(1, Math.round(viewport.height));
  if (!cutoutRect || cutoutRect.width <= 0 || cutoutRect.height <= 0) {
    return `path('M0 0 H${vw} V${vh} H0 Z')`;
  }

  const x = Number(cutoutRect.left.toFixed(1));
  const y = Number(cutoutRect.top.toFixed(1));
  const w = Number(cutoutRect.width.toFixed(1));
  const h = Number(cutoutRect.height.toFixed(1));
  const r = Number(Math.max(0, Math.min(radius, w / 2, h / 2)).toFixed(1));

  const outer = `M0 0 H${vw} V${vh} H0 Z`;
  if (r <= 0.5) {
    const inner = `M${x} ${y} V${y + h} H${x + w} V${y} Z`;
    return `path('${outer} ${inner}')`;
  }

  const inner = [
    `M${(x + r).toFixed(1)} ${y}`,
    `A${r} ${r} 0 0 0 ${x} ${(y + r).toFixed(1)}`,
    `V${(y + h - r).toFixed(1)}`,
    `A${r} ${r} 0 0 0 ${(x + r).toFixed(1)} ${(y + h).toFixed(1)}`,
    `H${(x + w - r).toFixed(1)}`,
    `A${r} ${r} 0 0 0 ${(x + w).toFixed(1)} ${(y + h - r).toFixed(1)}`,
    `V${(y + r).toFixed(1)}`,
    `A${r} ${r} 0 0 0 ${(x + w - r).toFixed(1)} ${y}`,
    'Z',
  ].join(' ');

  return `path('${outer} ${inner}')`;
}

export function computeTourBubblePosition(targetRect, bubbleSize, viewport) {
  const margin = 12;
  const gap = 14;
  const bw = Math.min(bubbleSize.width, Math.max(200, viewport.width - margin * 2));
  const bh = bubbleSize.height;

  if (!targetRect) {
    return {
      left: Math.round((viewport.width - bw) / 2),
      top: Math.round((viewport.height - bh) / 2),
      placement: 'center',
      arrowLeft: Math.round(bw / 2),
    };
  }

  const spaceBelow = viewport.height - targetRect.bottom - margin;
  const spaceAbove = targetRect.top - margin;
  const preferBelow =
    spaceBelow >= bh + gap || (spaceBelow >= spaceAbove && spaceAbove < bh + gap);

  const placement = preferBelow ? 'bottom' : 'top';
  const rawTop =
    placement === 'bottom'
      ? targetRect.bottom + gap
      : targetRect.top - bh - gap;

  const top = Math.round(
    clamp(rawTop, margin, Math.max(margin, viewport.height - bh - margin))
  );

  const targetCenterX = targetRect.left + targetRect.width / 2;
  const rawLeft = targetCenterX - bw / 2;
  const left = Math.round(
    clamp(rawLeft, margin, Math.max(margin, viewport.width - bw - margin))
  );

  const arrowLeft = Math.round(clamp(targetCenterX - left, 22, bw - 22));

  return { left, top, placement, arrowLeft };
}

export function createTourLauncher({
  spotlightTour,
  settingsService,
  getState,
  setSettingsState,
  hasBlockingModalOpen,
}) {
  let sessionAndSettingsReady = false;
  let loadedOwnerKey = undefined;
  let launchInFlight = false;

  function resolveOwnerKey(authStatus) {
    return authStatus?.authenticated && authStatus?.userId ? authStatus.userId : 'guest';
  }

  return {
    markLoadingScope() {
      loadedOwnerKey = undefined;
    },
    markScopeReady(authStatus) {
      sessionAndSettingsReady = true;
      loadedOwnerKey = resolveOwnerKey(authStatus);
    },
    isReadyToAutoStart() {
      if (!sessionAndSettingsReady || launchInFlight || spotlightTour.isOpen()) return false;
      if (hasBlockingModalOpen()) return false;
      const state = getState();
      const expectedKey = resolveOwnerKey(state.authStatus);
      if (loadedOwnerKey !== expectedKey) return false;
      return state.settings?.tourCompleted === false;
    },
    async maybeStart() {
      if (!this.isReadyToAutoStart()) return false;
      launchInFlight = true;
      try {
        await spotlightTour.start({ currentView: getState().activeView });
        return true;
      } finally {
        launchInFlight = false;
      }
    },
    async replay() {
      if (spotlightTour.isOpen() || launchInFlight) return false;
      launchInFlight = true;
      try {
        await spotlightTour.start({ currentView: getState().activeView });
        return true;
      } finally {
        launchInFlight = false;
      }
    },
    async markShown() {
      await settingsService.setTourCompleted(true);
      setSettingsState(settingsService.getSettings());
    },
  };
}

export function applyTourBackgroundLock(tourContainer, doc = typeof document !== 'undefined' ? document : null) {
  if (!doc?.body || !tourContainer) return () => {};

  const savedStates = [];
  for (const child of Array.from(doc.body.children || [])) {
    if (child === tourContainer || child.contains?.(tourContainer)) continue;
    const tag = String(child.tagName || '').toUpperCase();
    if (tag === 'SCRIPT' || tag === 'STYLE') continue;
    savedStates.push({ el: child, prevInert: Boolean(child.inert) });
    child.inert = true;
  }
  doc.body.classList?.add('is-tour-active');

  return () => {
    doc.body.classList?.remove('is-tour-active');
    for (const { el, prevInert } of savedStates) {
      el.inert = prevInert;
    }
  };
}

export function createSpotlightTour(container, handlers) {
  let active = false;
  let stepIndex = 0;
  let returnView = VIEWS.DAY;
  let renderToken = 0;
  let shownNotified = false;
  let keyDownHandler = null;
  let pointerGuardHandler = null;
  let scrollBlockHandler = null;
  let focusInHandler = null;
  let releaseBackgroundLock = null;
  let repositionHandler = null;

  let scrimEl = null;
  let ringEl = null;
  let bubbleEl = null;

  function isElementVisible(el) {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function updateGeometry() {
    if (!active || !scrimEl || !ringEl || !bubbleEl) return;
    const step = TOUR_STEPS[stepIndex];
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const target = document.querySelector(step.selector);

    let cutout = null;
    if (isElementVisible(target)) {
      cutout = getPaddedCutoutRect(target.getBoundingClientRect(), viewport, step.pad);
      ringEl.hidden = false;
      ringEl.style.left = `${cutout.left}px`;
      ringEl.style.top = `${cutout.top}px`;
      ringEl.style.width = `${cutout.width}px`;
      ringEl.style.height = `${cutout.height}px`;
      ringEl.style.borderRadius = `${Math.min(step.radius, cutout.width / 2, cutout.height / 2)}px`;
    } else {
      ringEl.hidden = true;
    }

    scrimEl.style.clipPath = buildSpotlightClipPath(cutout, viewport, step.radius);
    scrimEl.style.webkitClipPath = scrimEl.style.clipPath;

    const bubbleRect = bubbleEl.getBoundingClientRect();
    const pos = computeTourBubblePosition(
      cutout,
      { width: bubbleRect.width || 300, height: bubbleRect.height || 170 },
      viewport
    );

    bubbleEl.style.left = `${pos.left}px`;
    bubbleEl.style.top = `${pos.top}px`;
    bubbleEl.dataset.placement = pos.placement;
    bubbleEl.style.setProperty('--tour-arrow-left', `${pos.arrowLeft}px`);
  }

  function renderBubble() {
    const step = TOUR_STEPS[stepIndex];
    const isFirst = stepIndex === 0;
    const isLast = stepIndex === TOUR_STEPS.length - 1;
    const stepLabel = i18n.t('tour.stepCounter', {
      current: stepIndex + 1,
      total: TOUR_STEPS.length,
    });

    container.innerHTML = `
      <div class="tour-overlay" role="dialog" aria-modal="true" aria-labelledby="tour-step-title">
        <div class="tour-scrim" aria-hidden="true"></div>
        <div class="tour-spotlight-ring" aria-hidden="true"></div>
        <div class="tour-shield" aria-hidden="true"></div>
        <div class="tour-bubble" dir="rtl">
          <span class="tour-bubble__arrow" aria-hidden="true"></span>
          <div class="tour-bubble__top">
            <span class="tour-bubble__step">${stepLabel}</span>
            <button type="button" class="tour-skip-btn" id="tour-skip-btn">${i18n.t('tour.skip')}</button>
          </div>
          <h3 class="tour-bubble__title" id="tour-step-title">${i18n.t(step.titleKey)}</h3>
          <p class="tour-bubble__body">${i18n.t(step.bodyKey)}</p>
          <div class="tour-bubble__actions">
            <button
              type="button"
              class="btn btn--ghost tour-nav-btn"
              id="tour-prev-btn"
              ${isFirst ? 'disabled' : ''}
            >
              ${ICONS.chevronRight}
              <span>${i18n.t('tour.prev')}</span>
            </button>
            <button type="button" class="btn btn--primary tour-nav-btn" id="tour-next-btn">
              <span>${isLast ? i18n.t('tour.finish') : i18n.t('tour.next')}</span>
              ${isLast ? '' : ICONS.chevronLeft}
            </button>
          </div>
        </div>
      </div>
    `;

    scrimEl = container.querySelector('.tour-scrim');
    ringEl = container.querySelector('.tour-spotlight-ring');
    bubbleEl = container.querySelector('.tour-bubble');

    container.querySelector('#tour-skip-btn')?.addEventListener('click', () => close(true));
    container.querySelector('#tour-prev-btn')?.addEventListener('click', () => {
      if (stepIndex > 0) goTo(stepIndex - 1);
    });
    container.querySelector('#tour-next-btn')?.addEventListener('click', () => {
      if (isLast) {
        close(true);
      } else {
        goTo(stepIndex + 1);
      }
    });
  }

  async function goTo(nextIndex) {
    if (!active) return;
    const token = ++renderToken;
    stepIndex = clamp(nextIndex, 0, TOUR_STEPS.length - 1);
    const step = TOUR_STEPS[stepIndex];

    if (handlers.onEnsureView) {
      await handlers.onEnsureView(step.view);
    }
    if (!active || token !== renderToken) return;

    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (!active || token !== renderToken) return;

    const target = document.querySelector(step.selector);
    if (target && typeof target.scrollIntoView === 'function') {
      const style = window.getComputedStyle(target);
      if (style.position !== 'fixed') {
        target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      }
    }

    renderBubble();
    updateGeometry();
    if (!shownNotified) {
      shownNotified = true;
      await handlers.onShow?.();
    }
    container.querySelector('#tour-next-btn')?.focus({ preventScroll: true });
  }

  async function close(markCompleted = true) {
    if (!active) return;
    active = false;
    renderToken += 1;
    container.hidden = true;
    container.innerHTML = '';
    scrimEl = null;
    ringEl = null;
    bubbleEl = null;

    if (releaseBackgroundLock) {
      releaseBackgroundLock();
      releaseBackgroundLock = null;
    }
    if (keyDownHandler) {
      document.removeEventListener('keydown', keyDownHandler, true);
      keyDownHandler = null;
    }
    if (pointerGuardHandler) {
      for (const evtName of ['pointerdown', 'mousedown', 'touchstart', 'click', 'dblclick', 'contextmenu']) {
        document.removeEventListener(evtName, pointerGuardHandler, true);
      }
      pointerGuardHandler = null;
    }
    if (scrollBlockHandler) {
      window.removeEventListener('wheel', scrollBlockHandler, true);
      window.removeEventListener('touchmove', scrollBlockHandler, true);
      scrollBlockHandler = null;
    }
    if (focusInHandler) {
      document.removeEventListener('focusin', focusInHandler, true);
      focusInHandler = null;
    }
    if (repositionHandler) {
      window.removeEventListener('resize', repositionHandler);
      window.removeEventListener('orientationchange', repositionHandler);
      window.removeEventListener('scroll', repositionHandler, true);
      repositionHandler = null;
    }

    if (handlers.onEnsureView && returnView) {
      await handlers.onEnsureView(returnView);
    }
    if (markCompleted && handlers.onComplete) {
      await handlers.onComplete();
    }
  }

  async function start({ currentView = VIEWS.DAY } = {}) {
    if (active) return;
    active = true;
    shownNotified = false;
    returnView = currentView;

    container.hidden = false;
    releaseBackgroundLock = applyTourBackgroundLock(container, document);

    repositionHandler = () => {
      if (active) requestAnimationFrame(updateGeometry);
    };

    pointerGuardHandler = (e) => {
      if (!active) return;
      if (e.target?.closest?.('#tour-skip-btn, #tour-prev-btn, #tour-next-btn')) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation?.();
    };

    scrollBlockHandler = (e) => {
      if (!active) return;
      e.preventDefault();
      e.stopPropagation();
    };

    focusInHandler = (e) => {
      if (!active) return;
      if (e.target?.closest?.('#tour-skip-btn, #tour-prev-btn, #tour-next-btn')) return;
      e.stopPropagation();
      const fallbackBtn =
        container.querySelector('#tour-next-btn') || container.querySelector('#tour-skip-btn');
      fallbackBtn?.focus({ preventScroll: true });
    };

    keyDownHandler = (e) => {
      if (!active) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close(true);
        return;
      }

      if (e.key === 'Tab') {
        const focusable = Array.from(
          container.querySelectorAll('#tour-skip-btn, #tour-prev-btn:not(:disabled), #tour-next-btn')
        );
        if (focusable.length === 0) {
          e.preventDefault();
          return;
        }
        const currentIdx = focusable.indexOf(document.activeElement);
        let nextIdx = 0;
        if (e.shiftKey) {
          nextIdx = currentIdx <= 0 ? focusable.length - 1 : currentIdx - 1;
        } else {
          nextIdx = currentIdx === -1 || currentIdx >= focusable.length - 1 ? 0 : currentIdx + 1;
        }
        e.preventDefault();
        e.stopPropagation();
        focusable[nextIdx]?.focus({ preventScroll: true });
        return;
      }

      const isTourBtn = Boolean(
        document.activeElement?.closest?.('#tour-skip-btn, #tour-prev-btn, #tour-next-btn')
      );
      if (
        !isTourBtn ||
        ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'].includes(
          e.key
        )
      ) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    window.addEventListener('resize', repositionHandler);
    window.addEventListener('orientationchange', repositionHandler);
    window.addEventListener('scroll', repositionHandler, true);
    window.addEventListener('wheel', scrollBlockHandler, { passive: false, capture: true });
    window.addEventListener('touchmove', scrollBlockHandler, { passive: false, capture: true });
    for (const evtName of ['pointerdown', 'mousedown', 'touchstart', 'click', 'dblclick', 'contextmenu']) {
      document.addEventListener(evtName, pointerGuardHandler, true);
    }
    document.addEventListener('focusin', focusInHandler, true);
    document.addEventListener('keydown', keyDownHandler, true);

    await goTo(0);
  }

  return {
    start,
    close,
    reposition: () => {
      if (active) requestAnimationFrame(updateGeometry);
    },
    isOpen: () => active,
  };
}
