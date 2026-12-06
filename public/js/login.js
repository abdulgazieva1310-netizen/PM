const form = document.querySelector('#login-form');
const loginButton = document.querySelector('#login-button');
let signingIn = false;
function loginText(key) {
  if (window.i18next?.isInitialized) return window.i18next.t(key);
  return key === 'adminLoginPage.signingIn' ? 'Signing in…' : 'Sign in';
}
function updateLoginButton() {
  loginButton.replaceChildren(document.createTextNode(loginText(signingIn ? 'adminLoginPage.signingIn' : 'adminLoginPage.signIn')));
  if (!signingIn) { const arrow = document.createElement('span'); arrow.setAttribute('aria-hidden', 'true'); arrow.textContent = '→'; loginButton.append(arrow); }
}
window.addEventListener('app:languageChanged', updateLoginButton);
form.addEventListener('submit', async event => {
  event.preventDefault();
  const button = loginButton;
  const message = document.querySelector('#message');
  signingIn = true; button.disabled = true; updateLoginButton(); message.hidden = true;
  try {
    const response = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: form.username.value, password: form.password.value }) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    window.location.assign('/admin');
  } catch(error) { message.className = 'alert alert-danger'; message.textContent = error.message || 'Unable to sign in. Please try again.'; message.hidden = false; }
  finally { signingIn = false; button.disabled = false; updateLoginButton(); }
});
