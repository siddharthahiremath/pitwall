import { api, resolveApi } from '../../js/net.js';
import { S, local } from '../../js/store.js';
import { authConfig, googleButton } from '../../js/ui/google.js';

const $ = (s) => document.querySelector(s);

export const localPreview = ['localhost', '127.0.0.1'].includes(location.hostname);

export const sprintKey = (user) => 'studio-sprint-v1:' + (user || '');

export async function account(sheet, notify) {
  S.api = localPreview ? '' : await resolveApi();
  if (S.auth.token) {
    try {
      const me = await api('/api/me');
      S.auth.user = me.user;
      if (!me.user) local.set('pw_token', (S.auth.token = null));
    } catch {
      notify('Could not verify your session. You can still watch the race.');
    }
  }
  function sync() {
    $('[data-account]').hidden = !S.auth.user;
    $('#username').textContent = S.auth.user || '';
    $('#signin').hidden = !!S.auth.user;
  }
  async function done(result, create, onSave) {
    if (!result.token || !result.user) throw Error('Account server unavailable');
    S.auth.user = result.user;
    local.set('pw_token', (S.auth.token = result.token));
    if (onSave) {
      try {
        await onSave(result.user, create);
      } catch (e) {
        // Authentication succeeded. Keep the draft and offer entry again after reload.
        local.set('studio-entry-error:' + result.user, e.message);
      }
    }
    const destination = onSave ? '#sprint' : localPreview ? location.pathname + location.search : '#race';
    history.replaceState(null, '', destination);
    location.reload();
  }
  function signUp(create, onSave) {
    const saving = create && onSave;
    sheet(
      saving ? 'Save your driver' : create ? 'Start a team' : 'Log in',
      `
      <form id="auth">
        ${saving ? '<p>Create a local team to enter this driver. Come back to Sprint to see its laps and best time.</p>' : ''}
        <p>${localPreview ? 'This preview uses separate local accounts. Use a test password.' : create ? 'Your username will be your team name.' : 'Welcome back to Pitwall.'}</p>
        <label>Username<input name="user" required autocomplete="username" pattern="[A-Za-z][A-Za-z0-9_]{2,15}" title="3–16 letters, numbers or underscores, starting with a letter" maxlength="16" autocapitalize="off" spellcheck="false">${saving ? '<small>3–16 letters, numbers or underscores. Start with a letter.</small>' : ''}</label>
        <div id="google"></div>
        <div id="password">
          <label>Password${saving ? ' (at least 8 characters)' : ''}<input name="password" type="password" maxlength="128" required ${create ? 'minlength="8"' : ''} autocomplete="${create ? 'new' : 'current'}-password"></label>
          ${create ? '<label>Confirm password<input name="confirm" type="password" maxlength="128" required autocomplete="new-password"></label>' : ''}
          <button class="primary">${saving ? 'Create account & race' : create ? 'Create team' : 'Log in'}</button>
        </div>
        <p role="alert"></p>
        <button class="swap" type="button">${create ? 'Already racing? Log in' : 'New to Pitwall? Start a team'}</button>
      </form>`,
    );
    const form = $('#auth'),
      error = form.querySelector('[role=alert]');
    const showError = (e) => (error.textContent = e.message);
    form.elements.user.focus();
    form.querySelector('.swap').onclick = () => signUp(!create, onSave);
    async function submit(credentials) {
      if (form.inert) return;
      form.inert = true;
      error.textContent = '';
      const action = form.querySelector('.primary');
      if (saving && action) action.textContent = 'Saving your driver…';
      try {
        const path = create ? '/api/signup' : '/api/login';
        const result = await api(path + (credentials.credential ? '/google' : ''), credentials);
        if (form.isConnected && $('dialog').open) await done(result, create, onSave);
      } catch (e) {
        showError(e);
      } finally {
        form.inert = false;
        if (saving && action) action.textContent = 'Create account & race';
      }
    }
    form.onsubmit = (e) => {
      e.preventDefault();
      const { user, password, confirm } = form.elements;
      if (create && password.value !== confirm.value) return showError(Error('Passwords do not match.'));
      submit({ user: user.value.trim(), password: password.value });
    };
    authConfig()
      .then((config) => {
        if (!form.isConnected || !config.google_client_id) return;
        if (create && config.google_signup_only) {
          form.querySelector('#password').remove();
          form.onsubmit = (e) => e.preventDefault();
        }
        return googleButton(form.querySelector('#google'), (credential) => {
          if (!form.isConnected || (create && !form.elements.user.reportValidity())) return;
          submit({ user: form.elements.user.value, credential });
        });
      })
      .catch(showError);
  }
  $('#signin').onclick = () => signUp(false);
  $('#join').onclick = () => {
    if (localPreview) location.hash = 'sprint';
    else signUp(true);
  };
  $('[data-account]').addEventListener('wa-select', async (e) => {
    if (e.detail.item.value === 'garage') return $('[data-action=garage]').click();
    try {
      await api('/api/logout', {});
    } catch {
      notify('Signed out on this browser.');
    }
    local.set('pw_token', null);
    history.replaceState(null, '', location.pathname + location.search);
    location.reload();
  });
  sync();
  return signUp;
}
