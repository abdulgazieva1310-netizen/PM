const authPanel = document.querySelector('#auth-panel');
const historyPanel = document.querySelector('#history-panel');
const form = document.querySelector('#student-form');
const message = document.querySelector('#message');
const nameField = document.querySelector('#name-field');
let registering = false;
let activeStudent = null;
let historyItems = [];
let historyLoaded = false;

function profileText(key, options) {
  return window.i18next?.isInitialized ? window.i18next.t(key, options) : key;
}
function profileLocale() {
  const language = window.i18next?.resolvedLanguage || document.documentElement.lang || 'en';
  return language === 'kk' ? 'kk-KZ' : language === 'ru' ? 'ru-RU' : 'en-US';
}
function formatProfileDate(value) { return new Intl.DateTimeFormat(profileLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)); }
function formatProfileNumber(value) { return new Intl.NumberFormat(profileLocale()).format(value); }
function updateProfileDynamicText() {
  if (activeStudent) document.querySelector('#welcome').textContent = profileText('studentProfile.hello', { name: activeStudent.name.trim() });
  document.querySelector('#submit-button').textContent = profileText(registering ? 'studentProfile.createAccount' : 'studentProfile.login');
  if (historyLoaded) renderHistory();
}
window.addEventListener('app:languageChanged', updateProfileDynamicText);

function showMessage(text, error = false) {
  message.hidden = false;
  message.className = error ? 'alert alert-danger' : 'alert alert-success';
  message.textContent = text;
}
function setMode(register) {
  registering = register;
  nameField.hidden = !register;
  form.elements.namedItem('name').required = register;
  form.password.autocomplete = register ? 'new-password' : 'current-password';
  document.querySelector('#submit-button').textContent = profileText(register ? 'studentProfile.createAccount' : 'studentProfile.login');
  document.querySelector('#show-login').setAttribute('aria-selected', String(!register));
  document.querySelector('#show-register').setAttribute('aria-selected', String(register));
  message.hidden = true;
}
async function api(url, options = {}) {
  const response = await fetch(url, { ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}
function renderHistory() {
  const status = document.querySelector('#history-message');
  const list = document.querySelector('#history-list');
  list.replaceChildren();
  if (!historyItems.length) { status.textContent = profileText('studentProfile.noFeedback'); return; }
  status.textContent = profileText('studentProfile.submissionCount', { count: formatProfileNumber(historyItems.length) });
  const sentimentKeys = { Positive: 'dashboard.positive', Negative: 'dashboard.negative', Neutral: 'dashboard.neutral' };
  for (const item of historyItems) {
    const card = document.createElement('article');
    card.className = 'card feedback-history-card';
    const heading = document.createElement('div');
    heading.className = 'd-flex justify-content-between gap-3 flex-wrap mb-2';
    const topic = document.createElement('h2'); topic.className = 'h5 mb-0'; topic.textContent = window.translateTopicName(item.topic);
    const date = document.createElement('time'); date.className = 'small text-secondary'; date.dateTime = item.submitted_at; date.textContent = formatProfileDate(item.submitted_at);
    const text = document.createElement('p'); text.className = 'mb-2'; text.style.whiteSpace = 'pre-wrap'; text.textContent = item.text;
    const sentiment = document.createElement('span');
    const tone = { Positive: 'positive', Negative: 'negative', Neutral: 'neutral' }[item.sentiment];
    sentiment.className = `sentiment-badge ${tone ? `sentiment-${tone}` : 'sentiment-pending'}`;
    sentiment.textContent = sentimentKeys[item.sentiment] ? profileText(sentimentKeys[item.sentiment]) : profileText('studentProfile.analysisPending');
    sentiment.setAttribute('aria-label', profileText('studentProfile.sentimentAria', { sentiment: sentiment.textContent }));
    heading.append(topic, date); card.append(heading, text, sentiment); list.append(card);
  }
}

async function loadHistory(student) {
  activeStudent = student;
  authPanel.hidden = true;
  historyPanel.hidden = false;
  const name = student.name.trim();
  document.querySelector('#welcome').textContent = profileText('studentProfile.hello', { name });
  document.querySelector('#new-name').value = name;
  const words = name.split(/\s+/u).filter(Boolean);
  const initials = words.length > 1
    ? `${Array.from(words[0])[0]}${Array.from(words.at(-1))[0]}`
    : Array.from(words[0] || '?').slice(0, 2).join('');
  document.querySelector('#profile-avatar').textContent = initials.toLocaleUpperCase();
  const status = document.querySelector('#history-message');
  status.textContent = profileText('studentProfile.loadingFeedback');
  try {
    historyItems = await api('/api/student/feedback');
    historyLoaded = true;
    renderHistory();
  } catch (error) { status.textContent = error.message; }
}

const editForm = document.querySelector('#edit-profile-form');
const editButton = document.querySelector('#edit-profile');
editButton.addEventListener('click', () => {
  editForm.hidden = !editForm.hidden;
  editButton.setAttribute('aria-expanded', String(!editForm.hidden));
  document.querySelector('#profile-message').hidden = true;
});
document.querySelector('#cancel-profile-edit').addEventListener('click', () => {
  editForm.hidden = true;
  editButton.setAttribute('aria-expanded', 'false');
});
editForm.addEventListener('submit', async event => {
  event.preventDefault();
  const name = editForm.elements.namedItem('name').value.trim();
  const password = editForm.elements.namedItem('password').value;
  const payload = {};
  if (name && name !== activeStudent?.name.trim()) payload.name = name;
  if (password) payload.password = password;
  const status = document.querySelector('#profile-message');
  if (!Object.keys(payload).length) {
    status.hidden = false; status.className = 'profile-message is-error'; status.textContent = 'Enter a new name or password before saving.'; return;
  }
  const saveButton = document.querySelector('#save-profile'); saveButton.disabled = true;
  try {
    const result = await api('/api/student/profile', { method: 'PUT', body: JSON.stringify(payload) });
    await loadHistory(result.student);
    editForm.elements.namedItem('password').value = '';
    editForm.hidden = true; editButton.setAttribute('aria-expanded', 'false');
    status.hidden = false; status.className = 'profile-message is-success'; status.textContent = profileText('studentProfile.profileUpdated');
  } catch (error) {
    status.hidden = false; status.className = 'profile-message is-error'; status.textContent = error.message;
  } finally { saveButton.disabled = false; }
});

document.querySelector('#show-login').addEventListener('click', () => setMode(false));
document.querySelector('#show-register').addEventListener('click', () => setMode(true));
form.addEventListener('submit', async event => {
  event.preventDefault();
  const button = document.querySelector('#submit-button'); button.disabled = true;
  try {
    const endpoint = registering ? '/api/student/register' : '/api/student/login';
    const payload = { email: form.email.value, password: form.password.value };
    if (registering) payload.name = form.elements.namedItem('name').value;
    const result = await api(endpoint, { method: 'POST', body: JSON.stringify(payload) });
    await loadHistory(result.student);
  } catch (error) { showMessage(error.message, true); }
  finally { button.disabled = false; }
});
document.querySelector('#logout').addEventListener('click', async () => {
  try { await api('/api/student/logout', { method: 'POST', body: '{}' }); window.location.reload(); }
  catch (error) { document.querySelector('#history-message').textContent = error.message; }
});
api('/api/student/me').then(({ student }) => loadHistory(student)).catch(() => {});
