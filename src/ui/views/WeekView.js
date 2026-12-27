import { EXPENSE_CATEGORY } from '../../config/constants.js';
import { i18n } from '../../i18n/index.js';
import { getTodayKey, getWeekStartKey } from '../../utils/dateUtils.js';
import { escapeHtml, getCategoryIcon, ICONS } from '../icons.js';

export function renderWeekView(container, state, eventService, photoUrlStore, handlers) {
  const todayKey = getTodayKey();
  const currentWeekStart = getWeekStartKey(todayKey);
  const isCurrentWeek = state.weekStartKey === currentWeekStart;

  const summary = eventService.buildWeekSummary(state.events, state.weekStartKey, {
    search: state.search,
    category: state.categoryFilter,
  });

  const rangeTitle = `${i18n.formatShortDate(summary.weekStartKey)} — ${i18n.formatShortDate(summary.weekEndKey)}`;

  const cardsHtml = summary.days
    .map((day) => {
      const isToday = day.dateKey === todayKey;
      const dayName = i18n.formatWeekdayName(day.dateKey);
      const shortDate = i18n.formatShortDate(day.dateKey);
      const countText = i18n.formatEventCount(day.count);

      let topEventHtml = `<span class="week-card__empty">${i18n.t('weekView.noEvents')}</span>`;
      if (day.topEvent) {
        const topLabel = day.topEvent.title
          ? escapeHtml(day.topEvent.title)
          : i18n.t('dayView.photoOnlyTitle');
        topEventHtml = `
          <div class="week-card__top-event">
            ${day.topEvent.isImportant ? `<span class="week-card__star">${ICONS.starFilled}</span>` : ''}
            <span class="week-card__top-label">${i18n.t('weekView.topEventLabel')}</span>
            <span class="week-card__top-title">${topLabel}</span>
          </div>
        `;
      }

      const photoHtml = day.featuredPhotoId
        ? `<img class="week-card__photo" data-photo-id="${escapeHtml(day.featuredPhotoId)}" alt="" loading="lazy" />`
        : '';

      return `
        <button
          type="button"
          class="week-card ${isToday ? 'is-today' : ''} ${day.count > 0 ? 'has-events' : ''}"
          data-date-key="${day.dateKey}"
        >
          <div class="week-card__content">
            <div class="week-card__header">
              <div class="week-card__day-info">
                <span class="week-card__day-name">${dayName}</span>
                <span class="week-card__date">${shortDate}</span>
                ${isToday ? `<span class="today-pill">${i18n.t('dayView.todayBadge')}</span>` : ''}
              </div>
              <div class="week-card__badges">
                ${
                  day.expenseTotal > 0
                    ? `<span class="expense-pill">${i18n.formatAmount(day.expenseTotal)}</span>`
                    : ''
                }
                <span class="count-pill ${day.count > 0 ? 'is-filled' : ''}">${countText}</span>
              </div>
            </div>
            <div class="week-card__body">
              ${topEventHtml}
            </div>
          </div>
          ${photoHtml}
        </button>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="view-week">
      <div class="period-nav">
        <button type="button" class="icon-btn" data-action="prev-week" aria-label="${i18n.t('weekView.prevWeek')}">
          ${ICONS.chevronRight}
        </button>
        <div class="period-nav__center">
          <span class="period-nav__title">${rangeTitle}</span>
          ${
            !isCurrentWeek
              ? `<div class="period-nav__sub-actions">
                   <button type="button" class="link-pill" data-action="this-week">${i18n.t('weekView.thisWeek')}</button>
                 </div>`
              : ''
          }
        </div>
        <button type="button" class="icon-btn" data-action="next-week" aria-label="${i18n.t('weekView.nextWeek')}">
          ${ICONS.chevronLeft}
        </button>
      </div>

      <div class="summary-strip summary-strip--expense">
        <span class="summary-strip__icon">${getCategoryIcon(EXPENSE_CATEGORY)}</span>
        <span class="summary-strip__label">${i18n.t('weekView.expensesTotal')}:</span>
        <strong class="summary-strip__value">${i18n.formatAmount(summary.expenseTotal)}</strong>
      </div>

      <div class="week-grid">
        ${cardsHtml}
      </div>
    </div>
  `;

  photoUrlStore?.hydrateImages(container);

  container.querySelector('[data-action="prev-week"]')?.addEventListener('click', () => handlers.onShiftWeek(-1));
  container.querySelector('[data-action="next-week"]')?.addEventListener('click', () => handlers.onShiftWeek(1));
  container.querySelector('[data-action="this-week"]')?.addEventListener('click', () => handlers.onResetWeek());

  container.querySelectorAll('.week-card').forEach((card) => {
    card.addEventListener('click', () => {
      handlers.onOpenDay(card.dataset.dateKey);
    });
  });
}
