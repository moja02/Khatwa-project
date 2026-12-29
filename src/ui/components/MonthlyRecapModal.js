import { EXPENSE_CATEGORY } from '../../config/constants.js';
import { i18n } from '../../i18n/index.js';
import { escapeHtml, getCategoryIcon, ICONS } from '../icons.js';

function renderSlideBody(slide, monthLabel) {
  switch (slide.type) {
    case 'count': {
      const compactMeta =
        slide.shortened && slide.topCategory
          ? `<div class="recap-chips">
               <span class="recap-chip">
                 <span class="recap-chip__icon">${getCategoryIcon(slide.topCategory.id)}</span>
                 <span>${i18n.t(`categories.${slide.topCategory.id}`)}</span>
               </span>
               ${
                 slide.busiestDay
                   ? `<span class="recap-chip">${i18n.formatShortDate(slide.busiestDay.dateKey)}</span>`
                   : ''
               }
             </div>`
          : '';

      return `
        <div class="recap-slide recap-slide--count">
          <span class="recap-eyebrow">${i18n.t('recap.countEyebrow')}</span>
          <div class="recap-hero-num">${slide.totalCount}</div>
          <h3 class="recap-title">${i18n.formatEventCount(slide.totalCount)}</h3>
          <p class="recap-subtitle">${i18n.t('recap.countSubtitle', { days: slide.activeDaysCount })}</p>
          <div class="recap-stats-row">
            <div class="recap-stat-box">
              <strong>${slide.importantCount}</strong>
              <span>${i18n.t('recap.statImportant')}</span>
            </div>
            <div class="recap-stat-box">
              <strong>${slide.photosCount}</strong>
              <span>${i18n.t('recap.statPhotos')}</span>
            </div>
          </div>
          ${compactMeta}
        </div>
      `;
    }

    case 'busiest_day': {
      const d = slide.busiestDay;
      const photoHtml = slide.photoId
        ? `<div class="recap-photo-frame">
             <img class="recap-photo-img" data-photo-id="${escapeHtml(slide.photoId)}" alt="" />
           </div>`
        : '';

      return `
        <div class="recap-slide recap-slide--busiest">
          <span class="recap-eyebrow">${i18n.t('recap.busiestEyebrow')}</span>
          <h3 class="recap-title">${i18n.formatFullDate(d.dateKey)}</h3>
          <div class="recap-badge-big">${i18n.formatEventCount(d.count)}</div>
          <p class="recap-subtitle">${i18n.t('recap.busiestCountLabel')}</p>
          ${
            d.sampleTitle
              ? `<p class="recap-quote">"${escapeHtml(d.sampleTitle)}"</p>`
              : ''
          }
          ${photoHtml}
        </div>
      `;
    }

    case 'top_category': {
      const cat = slide.topCategory;
      const catId = cat?.id || 'other';
      const catName = i18n.t(`categories.${catId}`);
      const hasExpenses = slide.expenseTotal > 0;

      return `
        <div class="recap-slide recap-slide--category" data-cat="${escapeHtml(catId)}">
          <span class="recap-eyebrow">${i18n.t('recap.topCategoryEyebrow')}</span>
          <div class="recap-cat-orb recap-cat-orb--${escapeHtml(catId)}">
            ${getCategoryIcon(catId)}
          </div>
          <h3 class="recap-title">${escapeHtml(catName)}</h3>
          <div class="recap-badge-big">${i18n.formatEventCount(cat?.count || 0)}</div>
          <p class="recap-subtitle">${i18n.t('recap.topCategoryShare', { pct: cat?.percentage || 0 })}</p>
          ${
            hasExpenses
              ? `<div class="recap-expense-note">
                   <span class="recap-expense-note__icon">${getCategoryIcon(EXPENSE_CATEGORY)}</span>
                   <span>${i18n.t('recap.topCategoryExpenses', { amount: i18n.formatAmount(slide.expenseTotal) })}</span>
                 </div>`
              : ''
          }
        </div>
      `;
    }

    case 'highlight': {
      const evt = slide.event;
      const isImportant = evt.isImportant;
      const eyebrow = isImportant
        ? i18n.t('recap.highlightImportantEyebrow')
        : i18n.t('recap.highlightPhotoEyebrow');
      const titleText = evt.title
        ? escapeHtml(evt.title)
        : i18n.t('recap.highlightPhotoOnly');

      const photoHtml = evt.photoId
        ? `<div class="recap-photo-frame recap-photo-frame--tall">
             <img class="recap-photo-img" data-photo-id="${escapeHtml(evt.photoId)}" alt="" />
           </div>`
        : '';

      return `
        <div class="recap-slide recap-slide--highlight ${isImportant ? 'is-important' : ''}">
          <span class="recap-eyebrow">${eyebrow}</span>
          ${photoHtml}
          <h3 class="recap-title recap-title--compact">${titleText}</h3>
          <div class="recap-meta-row">
            <span>${i18n.formatShortDate(evt.dateKey)}</span>
            <span>·</span>
            <span>${i18n.formatTime(evt.time)}</span>
            <span>·</span>
            <span>${i18n.t(`categories.${evt.category}`)}</span>
          </div>
        </div>
      `;
    }

    case 'closing':
    default:
      return `
        <div class="recap-slide recap-slide--closing">
          <div class="recap-closing-icon">${ICONS.sparkles}</div>
          <span class="recap-eyebrow">${i18n.t('recap.closingEyebrow')} · ${escapeHtml(monthLabel)}</span>
          <h3 class="recap-title">${i18n.t('recap.closingTitle')}</h3>
          <p class="recap-subtitle">
            ${i18n.t(slide.shortened ? 'recap.closingShortBody' : 'recap.closingBody', {
              count: slide.totalCount,
            })}
          </p>
          <div class="recap-stats-row">
            <div class="recap-stat-box">
              <strong>${slide.totalCount}</strong>
              <span>${i18n.t('settingsView.eventsCountLabel').replace(':', '')}</span>
            </div>
            <div class="recap-stat-box">
              <strong>${slide.importantCount}</strong>
              <span>${i18n.t('recap.statImportant')}</span>
            </div>
          </div>
        </div>
      `;
  }
}

export function createMonthlyRecapModal(container, photoUrlStore) {
  let isOpen = false;
  let recap = null;
  let currentIndex = 0;
  let isPaused = false;
  let elapsedInSlideMs = 0;
  let lastFrameMs = 0;
  let rafId = null;
  let keyDownHandler = null;
  let progressFills = [];

  function stopTicker() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function updateProgressBars() {
    if (!recap) return;
    const currentSlide = recap.slides[currentIndex];
    const ratio = currentSlide?.durationMs
      ? Math.min(1, Math.max(0, elapsedInSlideMs / currentSlide.durationMs))
      : 0;

    progressFills.forEach((el, idx) => {
      if (idx < currentIndex) {
        el.style.width = '100%';
      } else if (idx === currentIndex) {
        el.style.width = `${(ratio * 100).toFixed(2)}%`;
      } else {
        el.style.width = '0%';
      }
    });
  }

  function tick(nowMs) {
    if (!isOpen || !recap) return;
    if (!lastFrameMs) lastFrameMs = nowMs;
    const delta = Math.max(0, nowMs - lastFrameMs);
    lastFrameMs = nowMs;

    if (!isPaused) {
      elapsedInSlideMs += delta;
      const slide = recap.slides[currentIndex];
      if (slide && elapsedInSlideMs >= slide.durationMs) {
        if (currentIndex < recap.slides.length - 1) {
          goToSlide(currentIndex + 1);
          return;
        }
        close();
        return;
      }
      updateProgressBars();
    }

    rafId = requestAnimationFrame(tick);
  }

  function startTicker() {
    stopTicker();
    lastFrameMs = 0;
    rafId = requestAnimationFrame(tick);
  }

  function renderCurrentSlide() {
    if (!recap) return;
    const slide = recap.slides[currentIndex];
    const monthLabel = i18n.formatMonthYear(recap.year, recap.monthIndex);
    const stageEl = container.querySelector('#recap-stage');
    const counterEl = container.querySelector('#recap-counter');
    const prevBtn = container.querySelector('#recap-prev-btn');
    const nextBtn = container.querySelector('#recap-next-btn');

    if (stageEl) {
      stageEl.innerHTML = renderSlideBody(slide, monthLabel);
      photoUrlStore?.hydrateImages(stageEl);
    }
    if (counterEl) {
      counterEl.textContent = `${currentIndex + 1} / ${recap.slides.length}`;
    }
    if (prevBtn) {
      prevBtn.disabled = currentIndex === 0;
    }
    if (nextBtn) {
      nextBtn.setAttribute(
        'aria-label',
        currentIndex === recap.slides.length - 1
          ? i18n.t('recap.closeLabel')
          : i18n.t('recap.nextLabel')
      );
    }
  }

  function updatePauseButton() {
    const pauseBtn = container.querySelector('#recap-pause-btn');
    if (!pauseBtn) return;
    pauseBtn.innerHTML = isPaused ? ICONS.play : ICONS.pause;
    pauseBtn.setAttribute(
      'aria-label',
      isPaused ? i18n.t('recap.resumeLabel') : i18n.t('recap.pauseLabel')
    );
    pauseBtn.setAttribute('aria-pressed', isPaused ? 'true' : 'false');
  }

  function goToSlide(nextIndex) {
    if (!recap || !isOpen) return;
    if (nextIndex < 0) {
      currentIndex = 0;
      elapsedInSlideMs = 0;
      updateProgressBars();
      renderCurrentSlide();
      startTicker();
      return;
    }
    if (nextIndex >= recap.slides.length) {
      close();
      return;
    }
    currentIndex = nextIndex;
    elapsedInSlideMs = 0;
    renderCurrentSlide();
    updateProgressBars();
    startTicker();
  }

  function togglePause() {
    if (!isOpen) return;
    isPaused = !isPaused;
    lastFrameMs = 0;
    updatePauseButton();
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    stopTicker();
    recap = null;
    progressFills = [];
    container.hidden = true;
    container.innerHTML = '';
    if (keyDownHandler) {
      document.removeEventListener('keydown', keyDownHandler);
      keyDownHandler = null;
    }
  }

  function open(recapData) {
    if (!recapData || !Array.isArray(recapData.slides) || recapData.slides.length === 0) {
      return false;
    }

    stopTicker();
    recap = recapData;
    currentIndex = 0;
    isPaused = false;
    elapsedInSlideMs = 0;
    isOpen = true;
    container.hidden = false;

    const monthLabel = i18n.formatMonthYear(recap.year, recap.monthIndex);
    const segmentsHtml = recap.slides
      .map(
        () => `
          <div class="recap-progress__track">
            <div class="recap-progress__fill" style="width: 0%;"></div>
          </div>
        `
      )
      .join('');

    container.innerHTML = `
      <div class="recap-backdrop" role="dialog" aria-modal="true" aria-label="${i18n.t('recap.storyHeaderPrefix')} ${escapeHtml(monthLabel)}">
        <div class="recap-card" dir="rtl">
          <div class="recap-progress">${segmentsHtml}</div>

          <div class="recap-header">
            <div class="recap-header__title">
              <span class="recap-header__icon">${ICONS.sparkles}</span>
              <span>${i18n.t('recap.storyHeaderPrefix')} ${escapeHtml(monthLabel)}</span>
            </div>
            <div class="recap-header__controls">
              <button
                type="button"
                class="recap-icon-btn"
                id="recap-pause-btn"
                aria-label="${i18n.t('recap.pauseLabel')}"
                aria-pressed="false"
              >
                ${ICONS.pause}
              </button>
              <button
                type="button"
                class="recap-icon-btn"
                id="recap-close-btn"
                aria-label="${i18n.t('recap.closeLabel')}"
              >
                ${ICONS.close}
              </button>
            </div>
          </div>

          <div class="recap-stage" id="recap-stage"></div>

          <div class="recap-footer">
            <button type="button" class="recap-nav-btn" id="recap-prev-btn" aria-label="${i18n.t('recap.prevLabel')}">
              ${ICONS.chevronRight}
              <span>${i18n.t('recap.prevLabel')}</span>
            </button>
            <span class="recap-counter" id="recap-counter">1 / ${recap.slides.length}</span>
            <button type="button" class="recap-nav-btn" id="recap-next-btn" aria-label="${i18n.t('recap.nextLabel')}">
              <span>${i18n.t('recap.nextLabel')}</span>
              ${ICONS.chevronLeft}
            </button>
          </div>
        </div>
      </div>
    `;

    progressFills = Array.from(container.querySelectorAll('.recap-progress__fill'));
    updatePauseButton();
    renderCurrentSlide();
    updateProgressBars();
    startTicker();

    container.querySelector('#recap-pause-btn')?.addEventListener('click', togglePause);
    container.querySelector('#recap-close-btn')?.addEventListener('click', close);
    container.querySelector('#recap-prev-btn')?.addEventListener('click', () => goToSlide(currentIndex - 1));
    container.querySelector('#recap-next-btn')?.addEventListener('click', () => goToSlide(currentIndex + 1));

    // Allow tapping right/left edges of story stage (RTL: right = prev, left = next)
    container.querySelector('#recap-stage')?.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
      if (relX < 0.35) {
        goToSlide(currentIndex + 1);
      } else if (relX > 0.65) {
        goToSlide(currentIndex - 1);
      } else {
        togglePause();
      }
    });

    keyDownHandler = (e) => {
      if (!isOpen) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      } else if (e.key === ' ') {
        e.preventDefault();
        togglePause();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goToSlide(currentIndex + 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goToSlide(currentIndex - 1);
      }
    };
    document.addEventListener('keydown', keyDownHandler);

    return true;
  }

  return {
    open,
    close,
    isOpen: () => isOpen,
  };
}
