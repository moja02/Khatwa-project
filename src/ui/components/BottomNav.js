import { VIEWS } from '../../config/constants.js';
import { i18n } from '../../i18n/index.js';
import { ICONS } from '../icons.js';

const NAV_ITEMS = [
  { id: VIEWS.DAY, icon: ICONS.navDay, labelKey: 'nav.day' },
  { id: VIEWS.WEEK, icon: ICONS.navWeek, labelKey: 'nav.week' },
  { id: VIEWS.MONTH, icon: ICONS.navMonth, labelKey: 'nav.month' },
  { id: VIEWS.SETTINGS, icon: ICONS.navSettings, labelKey: 'nav.settings' },
];

export function renderBottomNav(container, activeView, onSelectView) {
  container.innerHTML = NAV_ITEMS.map((item) => {
    const isActive = item.id === activeView;
    return `
      <button
        type="button"
        class="bottom-nav__item ${isActive ? 'is-active' : ''}"
        data-view="${item.id}"
        aria-current="${isActive ? 'page' : 'false'}"
      >
        <span class="bottom-nav__icon">${item.icon}</span>
        <span class="bottom-nav__label">${i18n.t(item.labelKey)}</span>
      </button>
    `;
  }).join('');

  container.querySelectorAll('.bottom-nav__item').forEach((btn) => {
    btn.addEventListener('click', () => {
      onSelectView(btn.dataset.view);
    });
  });
}
