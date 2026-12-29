import { i18n } from '../../i18n/index.js';
import { escapeHtml, ICONS } from '../icons.js';

export function createAuthModal(container, syncService, handlers) {
  let isOpen = false;
  let activeMode = 'signin'; // 'signin' | 'signup' | 'magic'
  let onKeyDownHandler = null;

  function mapAuthError(err) {
    const msg = String(err?.message || '').toLowerCase();
    if (msg.includes('network_or_sdk_unavailable') || msg.includes('fetch')) {
      return i18n.t('auth.errorOffline');
    }
    if (msg.includes('provider is not enabled') || msg.includes('unsupported provider')) {
      return i18n.t('auth.errorGoogleNotEnabled');
    }
    if (msg.includes('invalid login credentials')) {
      return i18n.t('auth.errorInvalidCreds');
    }
    if (msg.includes('email not confirmed')) {
      return i18n.t('auth.errorEmailNotConfirmed');
    }
    if (msg.includes('password') && msg.includes('6')) {
      return i18n.t('auth.errorShortPassword');
    }
    return err?.message || i18n.t('toast.errorGeneric');
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    container.hidden = true;
    container.innerHTML = '';
    if (onKeyDownHandler) {
      document.removeEventListener('keydown', onKeyDownHandler);
      onKeyDownHandler = null;
    }
  }

  function renderModal(initialEmail = '') {
    const titleKey =
      activeMode === 'signup'
        ? 'auth.modalTitleSignUp'
        : activeMode === 'magic'
          ? 'auth.modalTitleMagic'
          : 'auth.modalTitleSignIn';

    const submitKey =
      activeMode === 'signup'
        ? 'auth.submitSignUp'
        : activeMode === 'magic'
          ? 'auth.submitMagic'
          : 'auth.submitSignIn';

    const showPassword = activeMode !== 'magic';

    container.innerHTML = `
      <div class="modal-backdrop" data-close="true">
        <div class="auth-dialog" role="dialog" aria-modal="true" aria-labelledby="auth-dialog-title">
          <div class="sheet__header">
            <div class="auth-dialog__brand">
              <img src="./icons/logo.svg?v=2" alt="" class="auth-dialog__logo" aria-hidden="true" />
              <h2 id="auth-dialog-title" class="sheet__title">${i18n.t(titleKey)}</h2>
            </div>
            <button type="button" class="icon-btn" id="auth-close-btn" aria-label="${i18n.t('sheet.close')}">
              ${ICONS.close}
            </button>
          </div>

          <button type="button" id="auth-google-btn" class="btn btn--google btn--full">
            <span class="btn-google__icon">${ICONS.google}</span>
            <span>${i18n.t('auth.continueWithGoogle')}</span>
          </button>

          <div class="auth-divider"><span>${i18n.t('auth.orDivider')}</span></div>

          <div class="auth-tabs" role="tablist">
            <button type="button" class="auth-tab ${activeMode === 'signin' ? 'is-active' : ''}" data-mode="signin">
              ${i18n.t('auth.tabSignIn')}
            </button>
            <button type="button" class="auth-tab ${activeMode === 'signup' ? 'is-active' : ''}" data-mode="signup">
              ${i18n.t('auth.tabSignUp')}
            </button>
            <button type="button" class="auth-tab ${activeMode === 'magic' ? 'is-active' : ''}" data-mode="magic">
              ${i18n.t('auth.tabMagic')}
            </button>
          </div>

          <form id="auth-form" class="sheet__form" novalidate>
            <div class="sheet__field">
              <label class="sheet__label" for="auth-email-input">${i18n.t('auth.emailLabel')}</label>
              <input
                type="email"
                id="auth-email-input"
                class="sheet__field-input"
                dir="ltr"
                placeholder="${i18n.t('auth.emailPlaceholder')}"
                value="${escapeHtml(initialEmail)}"
                autocomplete="email"
                required
              />
            </div>

            ${
              showPassword
                ? `<div class="sheet__field">
                     <label class="sheet__label" for="auth-password-input">${i18n.t('auth.passwordLabel')}</label>
                     <input
                       type="password"
                       id="auth-password-input"
                       class="sheet__field-input"
                       dir="ltr"
                       placeholder="${i18n.t('auth.passwordPlaceholder')}"
                       autocomplete="${activeMode === 'signup' ? 'new-password' : 'current-password'}"
                       minlength="6"
                       required
                     />
                   </div>`
                : ''
            }

            <p id="auth-error-msg" class="sheet__error" hidden></p>
            <p class="auth-hint">${i18n.t('auth.hintProtected')}</p>

            <button type="submit" id="auth-submit-btn" class="btn btn--primary btn--full">
              ${i18n.t(submitKey)}
            </button>
          </form>
        </div>
      </div>
    `;

    const backdrop = container.querySelector('.modal-backdrop');
    const closeBtn = container.querySelector('#auth-close-btn');
    const googleBtn = container.querySelector('#auth-google-btn');
    const form = container.querySelector('#auth-form');
    const emailInput = container.querySelector('#auth-email-input');
    const passwordInput = container.querySelector('#auth-password-input');
    const errorEl = container.querySelector('#auth-error-msg');
    const submitBtn = container.querySelector('#auth-submit-btn');

    container.querySelectorAll('.auth-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        const preservedEmail = emailInput.value;
        activeMode = tab.dataset.mode;
        renderModal(preservedEmail);
      });
    });

    closeBtn.addEventListener('click', close);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });

    const showError = (msg) => {
      errorEl.textContent = msg;
      errorEl.hidden = false;
    };

    googleBtn.addEventListener('click', async () => {
      errorEl.hidden = true;
      googleBtn.disabled = true;
      const redirectTo = `${window.location.origin}${window.location.pathname}`;
      try {
        await syncService.signInWithGoogle(redirectTo);
      } catch (err) {
        showError(mapAuthError(err));
        googleBtn.disabled = false;
      }
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errorEl.hidden = true;

      const email = emailInput.value.trim();
      if (!email || !email.includes('@')) {
        showError(i18n.t('auth.errorInvalidEmail'));
        emailInput.focus();
        return;
      }

      const password = passwordInput ? passwordInput.value : '';
      if (showPassword && password.length < 6) {
        showError(i18n.t('auth.errorShortPassword'));
        passwordInput.focus();
        return;
      }

      submitBtn.disabled = true;
      submitBtn.textContent = i18n.t('auth.loading');
      const redirectTo = `${window.location.origin}${window.location.pathname}`;

      try {
        if (activeMode === 'signin') {
          await syncService.signInWithPassword(email, password);
          close();
          await handlers.onSignedIn();
        } else if (activeMode === 'signup') {
          const res = await syncService.signUp(email, password, redirectTo);
          close();
          if (res.needsEmailConfirmation) {
            handlers.onMessage(i18n.t('toast.signedUpConfirm'), 'info');
          } else {
            await handlers.onSignedIn();
          }
        } else {
          await syncService.signInWithMagicLink(email, redirectTo);
          close();
          handlers.onMessage(i18n.t('toast.magicLinkSent'), 'info');
        }
      } catch (err) {
        showError(mapAuthError(err));
        submitBtn.disabled = false;
        submitBtn.textContent = i18n.t(submitKey);
      }
    });
  }

  function open(mode = 'signin') {
    activeMode = mode;
    isOpen = true;
    container.hidden = false;
    renderModal('');

    onKeyDownHandler = (e) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKeyDownHandler);
  }

  return { open, close };
}
