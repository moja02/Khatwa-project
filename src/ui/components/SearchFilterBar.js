import { CATEGORIES, VIEWS } from '../../config/constants.js';
import { i18n } from '../../i18n/index.js';
import { getCategoryIcon, ICONS } from '../icons.js';

export function createSearchFilterBar(container, handlers) {
  const chipsHtml = [
    `<button type="button" class="filter-chip is-active" data-category="all">${i18n.t('categories.all')}</button>`,
    ...CATEGORIES.map(
      (cat) => `
        <button type="button" class="filter-chip" data-category="${cat.id}">
          <span class="filter-chip__icon">${getCategoryIcon(cat.id)}</span>
          <span>${i18n.t(`categories.${cat.id}`)}</span>
        </button>
      `
    ),
  ].join('');

  container.innerHTML = `
    <div class="search-filter">
      <div class="search-box">
        <span class="search-box__icon">${ICONS.search}</span>
        <input
          type="search"
          class="search-box__input"
          id="global-search-input"
          placeholder="${i18n.t('search.placeholder')}"
          aria-label="${i18n.t('search.placeholder')}"
          autocomplete="off"
        />
        <button
          type="button"
          class="search-box__clear"
          id="global-search-clear"
          aria-label="${i18n.t('search.clear')}"
          hidden
        >${ICONS.close}</button>
      </div>
      <div class="filter-chips" role="tablist" aria-label="${i18n.t('sheet.categoryLabel')}">
        ${chipsHtml}
      </div>
    </div>
  `;

  const inputEl = container.querySelector('#global-search-input');
  const clearBtn = container.querySelector('#global-search-clear');
  const chipButtons = Array.from(container.querySelectorAll('.filter-chip'));

  inputEl.addEventListener('input', (e) => {
    const val = e.target.value;
    clearBtn.hidden = !val;
    handlers.onSearchChange(val);
  });

  clearBtn.addEventListener('click', () => {
    inputEl.value = '';
    clearBtn.hidden = true;
    handlers.onSearchChange('');
    inputEl.focus();
  });

  chipButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      handlers.onCategoryChange(btn.dataset.category);
    });
  });

  return {
    update(state) {
      const hidden = state.activeView === VIEWS.SETTINGS;
      container.hidden = hidden;
      if (hidden) return;

      if (inputEl.value !== state.search) {
        inputEl.value = state.search;
      }
      clearBtn.hidden = !state.search;

      chipButtons.forEach((btn) => {
        const isActive = btn.dataset.category === state.categoryFilter;
        btn.classList.toggle('is-active', isActive);
        btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      });
    },
  };
}
