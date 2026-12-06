const form = document.querySelector('#feedback-form');
const feedback = document.querySelector('#feedback');
const message = document.querySelector('#message');
const button = document.querySelector('#submit-button');
const topicSelect = document.querySelector('#topic');
let submitting = false;
let topicsAvailable = false;
let topicsLoaded = false;
const topicKeys = {
  'academic process': 'student.topics.academicProcess',
  library: 'student.topics.library',
  cafeteria: 'student.topics.cafeteria',
  'it services': 'student.topics.itServices',
  other: 'student.topics.other',
  course: 'student.topics.course',
  teacher: 'student.topics.teacher'
};
const englishTopicNames = {
  'student.topics.academicProcess': 'Academic Process',
  'student.topics.library': 'Library',
  'student.topics.cafeteria': 'Cafeteria',
  'student.topics.itServices': 'IT Services',
  'student.topics.other': 'Other',
  'student.topics.course': 'Course',
  'student.topics.teacher': 'Teacher'
};
function studentText(key) {
  return window.i18next?.isInitialized ? window.i18next.t(key) : englishTopicNames[key] || key;
}
function displayTopicName(name) {
  const key = topicKeys[name.trim().toLocaleLowerCase('en')];
  return key ? studentText(key) : name;
}
function updateTopicLabels() {
  if (!topicSelect.options.length) return;
  const placeholder = topicSelect.options[0];
  placeholder.textContent = studentText(!topicsLoaded ? 'student.loadingTopics' : topicsAvailable ? 'student.chooseTopic' : 'student.noTopics');
  for (const option of [...topicSelect.options].slice(1)) option.textContent = displayTopicName(option.value);
}
function updateSubmitButton() {
  button.replaceChildren(document.createTextNode(studentText(submitting ? 'student.submitting' : 'student.submit')));
  if (!submitting) {
    const arrow = document.createElement('span'); arrow.setAttribute('aria-hidden', 'true'); arrow.textContent = '→'; button.append(arrow);
  }
}
function feedbackLocale() {
  const language = window.i18next?.resolvedLanguage || document.documentElement.lang || 'en';
  return language === 'kk' ? 'kk-KZ' : language === 'ru' ? 'ru-RU' : 'en-US';
}
function updateCounter() {
  document.querySelector('#counter').textContent = `${new Intl.NumberFormat(feedbackLocale()).format(feedback.value.length)} / ${new Intl.NumberFormat(feedbackLocale()).format(5000)}`;
}
window.addEventListener('app:languageChanged', () => { updateCounter(); updateTopicLabels(); updateSubmitButton(); });
async function loadTopics() {
  try {
    const response = await fetch('/api/topics');
    if (!response.ok) throw new Error('Could not load topics. Reload the page to try again.');
    const topics = await response.json();
    topicsLoaded = true;
    const selected = topicSelect.value;
    topicsAvailable = topics.length > 0;
    topicSelect.replaceChildren(new Option(studentText(topicsAvailable ? 'student.chooseTopic' : 'student.noTopics'), ''));
    topicSelect.options[0].disabled = true;
    for (const topic of topics) topicSelect.add(new Option(displayTopicName(topic.name), topic.name));
    topicSelect.value = topics.some(topic => topic.name === selected) ? selected : '';
    topicSelect.disabled = topics.length === 0;
    button.disabled = submitting || topics.length === 0;
  } catch (error) {
    button.disabled = true;
    message.hidden = false; message.className = 'alert alert-danger'; message.textContent = error.message;
  }
}
button.disabled = true;
loadTopics();
window.addEventListener('focus', loadTopics);

feedback.addEventListener('input', () => { updateCounter(); feedback.setCustomValidity(''); });
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (!feedback.value.trim()) { feedback.setCustomValidity('Please enter your feedback.'); feedback.reportValidity(); return; }
  submitting = true; button.disabled = true; updateSubmitButton(); message.hidden = true;
  try {
    const response = await fetch('/api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ topic: form.topic.value, text: feedback.value }) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    message.className = 'alert alert-success'; message.textContent = data.message;
    form.reset(); updateCounter();
  } catch(error) { message.className = 'alert alert-danger'; message.textContent = error.message || 'Unable to submit. Please try again.'; }
  finally { message.hidden = false; message.focus(); submitting = false; button.disabled = false; updateSubmitButton(); }
});
