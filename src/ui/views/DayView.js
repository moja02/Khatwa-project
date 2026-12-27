import { EXPENSE_CATEGORY } from '../../config/constants.js';
import { i18n } from '../../i18n/index.js';
import { getTodayKey } from '../../utils/dateUtils.js';
import { escapeHtml, getCategoryIcon, ICONS } from '../icons.js';

function renderEventCard(evt, { compact = false } = {}) {
  const catLabel = i18n.t(`categories.${evt.category}`);
  const hasAmount = evt.category === EXPENSE_CATEGORY && evt.amount !== null && evt.amount !== undefined;
  const displayTitle = evt.title
    ? escapeHtml(evt.title)
    : `<span class="event-card__photo-only">${ICONS.image} ${i18n.t('dayView.photoOnlyTitle')}</span>`;

  const thumbHtml = evt.photoId
    ? `
      <button
        type="button"
        class="event-thumb-btn"
        data-action="open-photo"
        data-photo-id="${escapeHtml(evt.photoId)}"
        aria-label="${i18n.t('dayView.openPhotoLabel')}"
      >
        <img class="event-thumb-img" data-photo-id="${escapeHtml(evt.photoId)}" alt="" loading="lazy" />
      </button>
    `
    : '';

  return `
    <article
      class="event-card ${evt.isImportant ? 'is-important' : ''} ${compact ? 'event-card--compact' : ''}"
      data-event-id="${escapeHtml(evt.id)}"
      data-category="${escapeHtml(evt.category)}"
    >
      ${thumbHtml}
      <div class="event-card__main" data-action="edit" role="button" tabindex="0">
        <div class="event-card__top">
          <span class="event-card__time">${i18n.formatTime(evt.time)}</span>
          <span class="event-badge event-badge--${escapeHtml(evt.category)}">
            <span class="event-badge__icon">${getCategoryIcon(evt.category)}</span>
            <span>${escapeHtml(catLabel)}</span>
          </span>
          ${
            hasAmount
              ? `<span class="expense-pill">${i18n.formatAmount(evt.amount)}</span>`
              : ''
          }
        </div>
        <h3 class="event-card__title">${displayTitle}</h3>
      </div>

      <div class="event-card__actions">
        <button
          type="button"
          class="icon-btn icon-btn--star ${evt.isImportant ? 'is-active' : ''}"
          data-action="toggle-star"
          aria-label="${i18n.t('sheet.importantLabel')}"
          aria-pressed="${evt.isImportant ? 'true' : 'false'}"
        >
          ${evt.isImportant ? ICONS.starFilled : ICONS.star}
        </button>
        <button
          type="button"
          class="icon-btn icon-btn--danger"
          data-action="delete"
          aria-label="${i18n.t('sheet.delete')}"
        >
          ${ICONS.trash}
        </button>
      </div>
    </article>
  `;
}

export function renderDayView(container, state, eventService, photoUrlStore, handlers) {
  const todayKey = getTodayKey();
  const dateKey = state.selectedDateKey;
  const isToday = dateKey === todayKey;
  const hasFilters = Boolean(state.search.trim() || state.categoryFilter !== 'all');

  const summary = eventService.buildDaySummary(state.events, dateKey, {
    search: state.search,
    category: state.categoryFilter,
  });

  const importantSectionHtml =
    summary.importantEvents.length > 0
      ? `
        <section class="day-important" aria-label="${i18n.t('dayView.importantSection')}">
          <div class="section-heading">
            <h2>${i18n.t('dayView.importantSection')}</h2>
            <span class="section-heading__count">${summary.importantEvents.length}</span>
          </div>
          <div class="day-important__list">
            ${summary.importantEvents.map((evt) => renderEventCard(evt, { compact: true })).join('')}
          </div>
        </section>
      `
      : '';

  const expenseBannerHtml =
    summary.expenseTotal > 0
      ? `
        <div class="summary-strip summary-strip--expense">
          <span class="summary-strip__icon">${getCategoryIcon(EXPENSE_CATEGORY)}</span>
          <span class="summary-strip__label">${i18n.t('dayView.expensesTotal')}:</span>
          <strong class="summary-strip__value">${i18n.formatAmount(summary.expenseTotal)}</strong>
        </div>
      `
      : '';

  let timelineBodyHtml = '';
  if (summary.timelineHours.length === 0) {
    timelineBodyHtml = `
      <div class="empty-state">
        <div class="empty-state__badge">${ICONS.navDay}</div>
        <h3 class="empty-state__title">${i18n.t('dayView.emptyTitle')}</h3>
        <p class="empty-state__hint">
          ${hasFilters ? i18n.t('dayView.emptyFiltered') : i18n.t('dayView.emptyHint')}
        </p>
        ${
          !isToday && !hasFilters
            ? `<button type="button" class="btn btn--primary" data-action="add-for-day">
                 ${ICONS.plus}
                 <span>${i18n.t('dayView.addForThisDay')}</span>
               </button>`
            : ''
        }
      </div>
    `;
  } else {
    timelineBodyHtml = `
      <section class="timeline-section" aria-label="${i18n.t('dayView.timelineSection')}">
        <div class="section-heading">
          <h2>${i18n.t('dayView.timelineSection')}</h2>
          <span class="section-heading__count">${i18n.formatEventCount(summary.totalCount)}</span>
        </div>
        <div class="timeline">
          ${summary.timelineHours
            .map(
              (group) => `
                <div class="timeline__group">
                  <div class="timeline__hour-col">
                    <span class="timeline__dot" aria-hidden="true"></span>
                    <span class="timeline__hour-label">${i18n.formatHourLabel(group.hour)}</span>
                  </div>
                  <div class="timeline__events">
                    ${group.events.map((evt) => renderEventCard(evt)).join('')}
                  </div>
                </div>
              `
            )
            .join('')}
        </div>
      </section>
    `;
  }

  container.innerHTML = `
    <div class="view-day">
      <div class="period-nav">
        <button type="button" class="icon-btn" data-action="prev-day" aria-label="${i18n.t('dayView.prevDay')}">
          ${ICONS.chevronRight}
        </button>
        <div class="period-nav__center">
          <div class="period-nav__title-row">
            <span class="period-nav__title">${i18n.formatFullDate(dateKey)}</span>
            ${isToday ? `<span class="today-pill">${i18n.t('dayView.todayBadge')}</span>` : ''}
          </div>
          ${
            !isToday
              ? `<div class="period-nav__sub-actions">
                   <button type="button" class="link-pill" data-action="back-today">${i18n.t('dayView.backToToday')}</button>
                   <button type="button" class="link-pill link-pill--accent" data-action="add-for-day">
                     ${i18n.t('dayView.addForThisDay')}
                   </button>
                 </div>`
              : ''
          }
        </div>
        <button type="button" class="icon-btn" data-action="next-day" aria-label="${i18n.t('dayView.nextDay')}">
          ${ICONS.chevronLeft}
        </button>
      </div>

      ${expenseBannerHtml}
      ${importantSectionHtml}
      ${timelineBodyHtml}
    </div>
  `;

  photoUrlStore?.hydrateImages(container);

  container.querySelector('[data-action="prev-day"]')?.addEventListener('click', () => handlers.onShiftDay(-1));
  container.querySelector('[data-action="next-day"]')?.addEventListener('click', () => handlers.onShiftDay(1));
  container.querySelector('[data-action="back-today"]')?.addEventListener('click', () => handlers.onSelectDay(todayKey));
  container.querySelectorAll('[data-action="add-for-day"]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onOpenAdd(dateKey));
  });

  container.querySelectorAll('.event-card').forEach((card) => {
    const id = card.dataset.eventId;
    const main = card.querySelector('[data-action="edit"]');
    main?.addEventListener('click', () => handlers.onOpenEdit(id));
    main?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handlers.onOpenEdit(id);
      }
    });
    card.querySelector('[data-action="open-photo"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const photoId = e.currentTarget.dataset.photoId;
      handlers.onOpenPhoto(id, photoId);
    });
    card.querySelector('[data-action="toggle-star"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      handlers.onToggleStar(id);
    });
    card.querySelector('[data-action="delete"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      handlers.onRequestDelete(id);
    });
  });
}
