import { EXPENSE_CATEGORY } from '../../config/constants.js';
import { i18n } from '../../i18n/index.js';
import { getTodayKey, parseLocalDateKey } from '../../utils/dateUtils.js';
import { escapeHtml, getCategoryIcon, ICONS } from '../icons.js';

export function renderMonthView(container, state, eventService, photoUrlStore, handlers) {
  const todayKey = getTodayKey();
  const todayDate = parseLocalDateKey(todayKey);
  const { year, monthIndex } = state.monthCursor;
  const isCurrentMonth =
    year === todayDate.getFullYear() && monthIndex === todayDate.getMonth();

  const summary = eventService.buildMonthSummary(state.events, year, monthIndex, {
    search: state.search,
    category: state.categoryFilter,
  });

  const weekdayHeaders = i18n.t('weekdays.saturdayOrderShort');
  const headersHtml = weekdayHeaders
    .map((label) => `<div class="heatmap__weekday">${label}</div>`)
    .join('');

  const cellsHtml = summary.weeks
    .flatMap((week) =>
      week.days.map((cell) => {
        const isToday = cell.dateKey === todayKey;
        const classes = [
          'heatmap__cell',
          `heatmap__cell--lvl${cell.level}`,
          cell.inCurrentMonth ? '' : 'is-outside',
          isToday ? 'is-today' : '',
          cell.featuredPhotoId ? 'has-photo' : '',
        ]
          .filter(Boolean)
          .join(' ');

        const photoThumbHtml = cell.featuredPhotoId
          ? `<img class="heatmap__photo" data-photo-id="${escapeHtml(cell.featuredPhotoId)}" alt="" loading="lazy" />`
          : '';

        return `
          <button
            type="button"
            class="${classes}"
            data-date-key="${cell.dateKey}"
            aria-label="${i18n.formatFullDate(cell.dateKey)} — ${i18n.formatEventCount(cell.count)}"
          >
            <span class="heatmap__day-num">${cell.dayNumber}</span>
            ${photoThumbHtml}
            <span class="heatmap__indicators">
              ${cell.count > 0 ? `<span class="heatmap__count">${cell.count}</span>` : ''}
              ${cell.hasImportant ? `<span class="heatmap__star" aria-hidden="true">★</span>` : ''}
            </span>
          </button>
        `;
      })
    )
    .join('');

  const weeklySummariesHtml = summary.weeks
    .map((week) => {
      const rangeLabel = `${i18n.formatShortDate(week.startKey)} – ${i18n.formatShortDate(week.endKey)}`;
      const topCatHtml = week.topCategory
        ? `<span class="week-summary__cat">
             ${getCategoryIcon(week.topCategory)}
             <span>${i18n.t(`categories.${week.topCategory}`)}</span>
           </span>`
        : `<span class="week-summary__muted">${i18n.t('monthView.noActivity')}</span>`;

      return `
        <div class="week-summary-card">
          <div class="week-summary__left">
            <span class="week-summary__title">${i18n.t('monthView.weekPrefix')} ${week.weekNumber}</span>
            <span class="week-summary__range">${rangeLabel}</span>
          </div>
          <div class="week-summary__right">
            <span class="count-pill ${week.totalCount > 0 ? 'is-filled' : ''}">
              ${i18n.formatEventCount(week.totalCount)}
            </span>
            ${
              week.importantCount > 0
                ? `<span class="star-pill">⭐ ${week.importantCount}</span>`
                : ''
            }
            ${
              week.expenseTotal > 0
                ? `<span class="expense-pill">${i18n.formatAmount(week.expenseTotal)}</span>`
                : ''
            }
            ${topCatHtml}
          </div>
        </div>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="view-month">
      <div class="period-nav">
        <button type="button" class="icon-btn" data-action="prev-month" aria-label="${i18n.t('monthView.prevMonth')}">
          ${ICONS.chevronRight}
        </button>
        <div class="period-nav__center">
          <span class="period-nav__title">${i18n.formatMonthYear(year, monthIndex)}</span>
          ${
            !isCurrentMonth
              ? `<div class="period-nav__sub-actions">
                   <button type="button" class="link-pill" data-action="this-month">${i18n.t('monthView.thisMonth')}</button>
                 </div>`
              : ''
          }
        </div>
        <button type="button" class="icon-btn" data-action="next-month" aria-label="${i18n.t('monthView.nextMonth')}">
          ${ICONS.chevronLeft}
        </button>
      </div>

      <div class="summary-strip summary-strip--expense">
        <span class="summary-strip__icon">${getCategoryIcon(EXPENSE_CATEGORY)}</span>
        <span class="summary-strip__label">${i18n.t('monthView.expensesTotal')}:</span>
        <strong class="summary-strip__value">${i18n.formatAmount(summary.expenseTotal)}</strong>
      </div>

      <section class="heatmap-card">
        <div class="heatmap__weekdays">${headersHtml}</div>
        <div class="heatmap__grid">${cellsHtml}</div>
        <div class="heatmap__legend">
          <span>${i18n.t('monthView.heatmapLess')}</span>
          <span class="legend-box heatmap__cell--lvl0"></span>
          <span class="legend-box heatmap__cell--lvl1"></span>
          <span class="legend-box heatmap__cell--lvl2"></span>
          <span class="legend-box heatmap__cell--lvl3"></span>
          <span>${i18n.t('monthView.heatmapMore')}</span>
        </div>
      </section>

      <section class="month-weeks-section">
        <div class="section-heading">
          <h2>${i18n.t('monthView.weeklySummaryTitle')}</h2>
          <span class="section-heading__count">${i18n.formatEventCount(summary.totalCount)}</span>
        </div>
        <div class="week-summaries-list">
          ${weeklySummariesHtml}
        </div>
      </section>
    </div>
  `;

  photoUrlStore?.hydrateImages(container);

  container.querySelector('[data-action="prev-month"]')?.addEventListener('click', () => handlers.onShiftMonth(-1));
  container.querySelector('[data-action="next-month"]')?.addEventListener('click', () => handlers.onShiftMonth(1));
  container.querySelector('[data-action="this-month"]')?.addEventListener('click', () => handlers.onResetMonth());

  container.querySelectorAll('.heatmap__cell').forEach((cell) => {
    cell.addEventListener('click', () => {
      handlers.onOpenDay(cell.dataset.dateKey);
    });
  });
}
