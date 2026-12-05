const authPanel = document.querySelector('#auth-panel');
const historyPanel = document.querySelector('#history-panel');
const form = document.querySelector('#student-form');
const message = document.querySelector('#message');
const nameField = document.querySelector('#name-field');
let registering = false;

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
  document.querySelector('#submit-button').textContent = register ? 'Create account' : 'Log in';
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
async function loadHistory(student) {
  authPanel.hidden = true;
  historyPanel.hidden = false;
  const name = student.name.trim();
  document.querySelector('#welcome').textContent = `Hello, ${name}`;
  document.querySelector('#new-name').value = name;
  const words = name.split(/\s+/u).filter(Boolean);
  const initials = words.length > 1
    ? `${Array.from(words[0])[0]}${Array.from(words.at(-1))[0]}`
    : Array.from(words[0] || '?').slice(0, 2).join('');
  document.querySelector('#profile-avatar').textContent = initials.toLocaleUpperCase();
  const status = document.querySelector('#history-message');
  const list = document.querySelector('#history-list');
  try {
    const items = await api('/api/student/feedback');
    list.replaceChildren();
    if (!items.length) { status.textContent = 'You have not submitted any feedback yet.'; return; }
    status.textContent = `${items.length} submission${items.length === 1 ? '' : 's'}`;
    for (const item of items) {
      const card = document.createElement('article');
      card.className = 'card feedback-history-card';
      const heading = document.createElement('div');
      heading.className = 'd-flex justify-content-between gap-3 flex-wrap mb-2';
      const topic = document.createElement('h2'); topic.className = 'h5 mb-0'; topic.textContent = item.topic;
      const date = document.createElement('time'); date.className = 'small text-secondary'; date.dateTime = item.submitted_at; date.textContent = new Date(item.submitted_at).toLocaleString();
      const text = document.createElement('p'); text.className = 'mb-2'; text.style.whiteSpace = 'pre-wrap'; text.textContent = item.text;
      const sentiment = document.createElement('span');
      const tone = { Positive: 'positive', Negative: 'negative', Neutral: 'neutral' }[item.sentiment];
      sentiment.className = `sentiment-badge ${tone ? `sentiment-${tone}` : 'sentiment-pending'}`;
      sentiment.textContent = item.sentiment || 'Analysis pending';
      sentiment.setAttribute('aria-label', `Sentiment: ${sentiment.textContent}`);
      heading.append(topic, date); card.append(heading, text, sentiment); list.append(card);
    }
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
  if (name && name !== document.querySelector('#welcome').textContent.replace(/^Hello,\s*/u, '')) payload.name = name;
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
    status.hidden = false; status.className = 'profile-message is-success'; status.textContent = result.message;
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
