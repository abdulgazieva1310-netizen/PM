const message = document.querySelector('#message');
const refresh = document.querySelector('#refresh');
const topicFilter = document.querySelector('#topic-filter');
const feedbackStartDate = document.querySelector('#feedback-start-date');
const feedbackEndDate = document.querySelector('#feedback-end-date');
const applyDateFilter = document.querySelector('#apply-date-filter');
const clearDateRange = document.querySelector('#clear-date-range');
const topicMessage = document.querySelector('#topic-message');
const keyIssuesList = document.querySelector('#key-issues-list');
const keyIssuesPeriod = document.querySelector('#key-issues-period');
const keyIssuesRefresh = document.querySelector('#key-issues-refresh');
const weeklyReportButton = document.querySelector('#weekly-report');
const weeklyReportDialog = document.querySelector('#weekly-report-dialog');
const weeklyReportStatus = document.querySelector('#weekly-report-status');
const weeklyReportMetrics = document.querySelector('#weekly-report-metrics');
const weeklyReportSentiment = document.querySelector('#weekly-report-sentiment');
const weeklyReportTopics = document.querySelector('#weekly-report-topics');
const weeklyReportDownloads = [...document.querySelectorAll('#weekly-report-pdf, #weekly-report-excel, #weekly-report-csv')];
const trendTimeframe = document.querySelector('#trend-timeframe');
const trendChartType = document.querySelector('#trend-chart-type');
const liveActivityCount = document.querySelector('#live-activity-count');
const liveActivityLast = document.querySelector('#live-activity-last');
const trendStatus = document.querySelector('#trend-status');
const clearDateFilter = document.querySelector('#clear-date-filter');
const adminAlertBanner = document.querySelector('#admin-alert-banner');
const adminAlertList = document.querySelector('#admin-alert-list');
const notificationToggle = document.querySelector('#notification-toggle');
const notificationPanel = document.querySelector('#notification-panel');
const notificationCount = document.querySelector('#notification-count');
const notificationList = document.querySelector('#notification-list');
let trendsChart = null;
const trendsCache = new Map();
let currentWeeklyReport = null;
let sentimentFilter = '';
let selectedTrendDate = '';
let appliedStartDate = '';
let appliedEndDate = '';
let trendDates = [];
let overviewTimer = null;
const fixedDatePickerOptions = { locale: 'en', dateFormat: 'm/d/Y', ariaDateFormat: 'F j, Y', disableMobile: true, allowInput: false };
const startDatePicker = flatpickr(feedbackStartDate, fixedDatePickerOptions);
const endDatePicker = flatpickr(feedbackEndDate, fixedDatePickerOptions);
function setTrendDate(date) {
  selectedTrendDate = date;
  sentimentFilter = '';
  document.querySelectorAll('.stat-filter').forEach(card => {
    const active = card.dataset.sentiment === '';
    card.classList.toggle('is-active', active);
    card.setAttribute('aria-pressed', String(active));
  });
  clearDateFilter.hidden = !date;
  clearDateFilter.textContent = date ? `Clear ${date} filter` : 'Clear date filter';
  loadFeedback();
}
async function api(url, options) {
  let response;
  try { response = await fetch(url, { ...options, credentials: 'same-origin' }); }
  catch (error) {
    if (error instanceof TypeError) throw new Error(`Could not reach the dashboard server at ${window.location.origin}. Check that the app is running at this address.`);
    throw error;
  }
  if (response.status === 401) { window.location.replace('/login.html'); throw new Error('Please log in.'); }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Request failed.');
  return data;
}
function showTopicMessage(text, error = false) {
  topicMessage.hidden = false; topicMessage.className = `alert alert-${error ? 'danger' : 'success'}`; topicMessage.textContent = text;
}
async function loadTopicsAndStatistics() {
  const [topics, statistics] = await Promise.all([api('/api/topics'), api('/api/statistics/topics')]);
  const selected = topicFilter.value;
  const names = new Set([...topics.map(topic => topic.name), ...statistics.map(item => item.topic)]);
  topicFilter.replaceChildren(new Option('All topics', ''));
  for (const name of names) topicFilter.add(new Option(name, name));
  topicFilter.value = names.has(selected) ? selected : '';
  const list = document.querySelector('#topic-list'); list.replaceChildren();
  for (const topic of topics) {
    const item = document.createElement('li'); item.className = 'list-group-item d-flex justify-content-between align-items-center gap-2';
    const name = document.createElement('span'); name.textContent = topic.name;
    const button = document.createElement('button'); button.type = 'button'; button.className = 'btn btn-outline-danger btn-sm'; button.textContent = 'Delete'; button.setAttribute('aria-label', `Delete topic ${topic.name}`);
    button.addEventListener('click', async () => {
      button.disabled = true;
      try { await api(`/api/topics/${topic.id}`, { method: 'DELETE' }); showTopicMessage(`Deleted “${topic.name}”. Existing feedback was preserved.`); await loadFeedback(); }
      catch (error) { showTopicMessage(error.message, true); button.disabled = false; }
    });
    item.append(name, button); list.append(item);
  }
  const chart = document.querySelector('#topic-statistics'); chart.replaceChildren();
  const maximum = Math.max(1, ...statistics.map(item => item.count));
  for (const item of statistics) {
    const row = document.createElement('li');
    const label = document.createElement('div'); label.textContent = `${item.topic} (${item.count})`;
    const bar = document.createElement('meter'); bar.min = 0; bar.max = maximum; bar.value = item.count; bar.setAttribute('aria-label', `${item.topic}: ${item.count} submissions`);
    row.append(label, bar); chart.append(row);
  }
  if (!statistics.length) { const empty = document.createElement('li'); empty.textContent = 'No feedback yet.'; chart.append(empty); }
  return topics;
}

async function loadFeedback() {
  refresh.disabled = true; topicFilter.disabled = true; applyDateFilter.disabled = true; message.hidden = false; message.className = 'm-3 text-secondary'; message.textContent = 'Loading feedback…';
  try {
    await loadTopicsAndStatistics();
    const params = new URLSearchParams();
    if (topicFilter.value) params.set('topic', topicFilter.value);
    if (appliedStartDate) params.set('startDate', appliedStartDate);
    if (appliedEndDate) params.set('endDate', appliedEndDate);
    const query = params.toString();
    const data = await api(`/api/feedback${query ? `?${query}` : ''}`);
    let visibleData = data;
    if (selectedTrendDate) visibleData = visibleData.filter(item => {
      const submittedAt = new Date(item.submitted_at);
      return !Number.isNaN(submittedAt.getTime()) && submittedAt.toISOString().slice(0, 10) === selectedTrendDate;
    });
    if (sentimentFilter) visibleData = visibleData.filter(item => item.sentiment === sentimentFilter);
    document.querySelector('#row-count').textContent = `${visibleData.length} matching submissions${appliedStartDate || appliedEndDate ? ` · ${appliedStartDate || '…'} to ${appliedEndDate || '…'} UTC` : ''}${selectedTrendDate ? ` · ${selectedTrendDate} UTC` : ''}`;
    const rows = document.querySelector('#feedback-rows'); rows.replaceChildren();
    document.querySelector('#total').textContent = data.length.toLocaleString();
    for (const sentiment of ['Positive', 'Negative', 'Neutral']) {
      document.querySelector(`#${sentiment.toLowerCase()}`).textContent = data.filter(item => item.sentiment === sentiment).length.toLocaleString();
    }
    const unanalyzed = data.filter(item => item.sentiment == null).length;
    document.querySelector('#analysis-note').textContent = `${unanalyzed} submission(s) not analyzed. Existing or unavailable analyses are excluded from sentiment counts. AI estimates may be imperfect. Intensity: 1 (mild) to 10 (strong).`;
    for (const item of visibleData) {
      const row = document.createElement('tr');
      const values = [item.topic, item.ai_detected_topic || 'Not analyzed', item.summary || item.text, item.text, item.sentiment || 'Not analyzed', item.language || '—', item.intensity == null ? '—' : `${item.intensity} / 10`, new Date(item.submitted_at).toLocaleString()];
      values.forEach((value, index) => {
        const cell = document.createElement('td');
        if (index === 2) {
          const summary = document.createElement('small');
          summary.className = 'text-secondary fst-italic';
          summary.textContent = value;
          cell.append(summary);
        } else if (index === 4 && ['Positive', 'Negative', 'Neutral'].includes(item.sentiment)) {
          const badge = document.createElement('span');
          badge.className = `sentiment-badge sentiment-${item.sentiment.toLowerCase()}`;
          badge.textContent = value; cell.append(badge);
        } else if (index === 4 && !item.sentiment) {
          cell.textContent = value;
          if (item.analysis_error) {
            const reason = document.createElement('small');
            reason.className = 'd-block text-danger mt-2';
            reason.textContent = item.analysis_error;
            cell.append(reason);
          }
          const retry = document.createElement('button');
          retry.type = 'button'; retry.className = 'btn btn-outline-primary btn-sm mt-2'; retry.textContent = 'Re-analyze';
          retry.setAttribute('aria-label', `Re-analyze feedback ${item.id}`);
          retry.addEventListener('click', async () => {
            retry.disabled = true; retry.textContent = 'Analyzing…';
            try {
              await api(`/api/admin/feedback/${item.id}/reanalyze`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
              await loadFeedback();
            } catch (error) {
              const failure = document.createElement('small');
              failure.className = 'd-block text-danger mt-2';
              failure.textContent = error.message || 'Could not re-analyze this feedback.';
              cell.append(failure);
              retry.disabled = false; retry.textContent = 'Retry analysis';
            }
          });
          cell.append(retry);
        } else { cell.textContent = value; }
        if (index === 1 && item.ai_detected_topic && item.ai_detected_topic !== item.topic) {
          const flag = document.createElement('small'); flag.className = 'd-block text-warning-emphasis mt-2'; flag.textContent = 'Differs from student selection'; cell.append(flag);
        }
        row.append(cell);
      });
      rows.append(row);
    }
    message.textContent = 'No feedback matches this filter.'; message.hidden = visibleData.length > 0;
  } catch(error) { message.className = 'm-3 alert alert-danger'; message.textContent = error.message || 'Could not load feedback. Please refresh.'; }
  finally { refresh.disabled = false; topicFilter.disabled = false; applyDateFilter.disabled = false; }
}
refresh.addEventListener('click', loadFeedback);
topicFilter.addEventListener('change', () => { loadFeedback(); loadTrends(); });
applyDateFilter.addEventListener('click', () => {
  const start = startDatePicker.selectedDates[0] ? startDatePicker.formatDate(startDatePicker.selectedDates[0], 'Y-m-d') : '';
  const end = endDatePicker.selectedDates[0] ? endDatePicker.formatDate(endDatePicker.selectedDates[0], 'Y-m-d') : '';
  if (start && end && start > end) {
    message.hidden = false; message.className = 'm-3 alert alert-danger'; message.textContent = 'From Date must be on or before To Date.';
    return;
  }
  appliedStartDate = start;
  appliedEndDate = end;
  selectedTrendDate = '';
  clearDateFilter.hidden = true;
  loadFeedback();
  loadTrends();
});
clearDateRange.addEventListener('click', () => {
  startDatePicker.clear();
  endDatePicker.clear();
  appliedStartDate = '';
  appliedEndDate = '';
  selectedTrendDate = '';
  clearDateFilter.hidden = true;
  loadFeedback();
  loadTrends();
});
document.querySelectorAll('.stat-filter').forEach(card => card.addEventListener('click', () => {
  sentimentFilter = card.dataset.sentiment;
  document.querySelectorAll('.stat-filter').forEach(item => {
    const active = item.dataset.sentiment === sentimentFilter;
    item.classList.toggle('is-active', active);
    item.setAttribute('aria-pressed', String(active));
  });
  loadFeedback();
  document.querySelector('.table-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
}));
document.querySelector('#topic-form').addEventListener('submit', async event => {
  event.preventDefault();
  const input = document.querySelector('#topic-name'); const button = document.querySelector('#add-topic'); button.disabled = true;
  try {
    await api('/api/topics', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: input.value }) });
    input.value = ''; showTopicMessage('Topic added. It is now available on the student form.'); await loadFeedback();
  } catch (error) { showTopicMessage(error.message, true); }
  finally { button.disabled = false; }
});
document.querySelector('#logout').addEventListener('click', async () => {
  try {
    const response = await fetch('/api/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (!response.ok && response.status !== 401) throw new Error('Could not sign out. Please try again.');
    window.location.replace('/login.html');
  } catch(error) { message.hidden = false; message.className = 'm-3 alert alert-danger'; message.textContent = error.message; }
});
loadFeedback();
async function loadTrends() {
  const days = Number(trendTimeframe.value);
  const cacheKey = `${days}|${appliedStartDate}|${appliedEndDate}|${topicFilter.value}`;
  const params = new URLSearchParams({ days: String(days) });
  if (appliedStartDate) params.set('startDate', appliedStartDate);
  if (appliedEndDate) params.set('endDate', appliedEndDate);
  if (topicFilter.value) params.set('topic', topicFilter.value);
  trendTimeframe.disabled = true;
  trendStatus.textContent = trendsCache.has(cacheKey) ? 'Updating chart…' : 'Loading trends…';
  try {
    let result = trendsCache.get(cacheKey);
    if (!result) {
      result = await api(`/api/admin/trends?${params}`);
      trendsCache.set(cacheKey, result);
    }
    if (!window.Chart) throw new Error('The chart library could not be loaded. Refresh the page to try again.');
    const dateLabel = new Intl.DateTimeFormat('en-US', { month: 'short', day: '2-digit', timeZone: 'UTC' });
    const labels = result.data.map(item => {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(item.date).slice(0, 10));
      if (!match) return '—';
      const [, year, month, day] = match;
      return dateLabel.format(new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))));
    });
    trendDates = result.data.map(item => String(item.date).slice(0, 10));
    const type = trendChartType.value;
    const sentiments = [
      { label: 'Positive', key: 'positive', color: '#266b56' },
      { label: 'Negative', key: 'negative', color: '#ae4848' },
      { label: 'Neutral', key: 'neutral', color: '#697784' }
    ];
    const datasets = type === 'pie'
      ? [{ label: 'Feedback distribution', data: sentiments.map(sentiment => result.data.reduce((sum, item) => sum + Number(item[sentiment.key] ?? 0), 0)), backgroundColor: sentiments.map(sentiment => sentiment.color), borderColor: '#fff', borderWidth: 2 }]
      : sentiments.map(sentiment => ({ label: sentiment.label, data: result.data.map(item => Number(item[sentiment.key] ?? 0)), borderColor: sentiment.color, backgroundColor: type === 'bar' ? sentiment.color : sentiment.color, pointHitRadius: 10, tension: 0.3 }));
    const configuration = {
      type,
      data: { labels: type === 'pie' ? sentiments.map(sentiment => sentiment.label) : labels, datasets },
      options: { responsive: true, maintainAspectRatio: false, interaction: { intersect: false, mode: type === 'pie' ? 'nearest' : 'index' },
        ...(type !== 'pie' ? { onClick: (event, _elements, chart) => {
          const hit = chart.getElementsAtEventForMode(event, 'nearest', { intersect: true }, true);
          setTrendDate(hit.length ? trendDates[hit[0].index] || '' : '');
          document.querySelector('.table-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, scales: { x: { type: 'category', stacked: false, ticks: { autoSkip: true, maxTicksLimit: result.days === 7 ? 7 : result.days === 30 ? 15 : 12 } }, y: { beginAtZero: true, ticks: { precision: 0 } } } } : {}),
        plugins: { legend: { position: 'bottom' } } }
    };
    if (trendsChart && trendsChart.config.type !== configuration.type) { trendsChart.destroy(); trendsChart = null; }
    if (trendsChart) { trendsChart.data = configuration.data; trendsChart.options = configuration.options; trendsChart.update(); }
    else trendsChart = new Chart(document.querySelector('#feedback-trends-chart'), configuration);
    trendStatus.textContent = `${result.period.start} – ${result.period.end} UTC · ${result.data.reduce((sum, item) => sum + item.total, 0).toLocaleString()} total submissions`;
  } catch (error) { trendStatus.textContent = error.message || 'Could not load feedback trends.'; }
  finally { trendTimeframe.disabled = false; }
}
async function loadAiOverview() {
  const target = document.querySelector('#ai-overview-summary');
  target.textContent = 'Updating sentiment summary…';
  try {
    const result = await api('/api/admin/ai-overview');
    target.textContent = result.summary;
  } catch (error) { target.textContent = error.message || 'AI overview is temporarily unavailable.'; }
}
function connectLiveUpdates() {
  if (!window.io) { document.querySelector('#live-status').textContent = 'Live updates unavailable'; return; }
  const socketUrl = window.location.origin;
  const socket = window.io(socketUrl, { path: '/socket.io', withCredentials: true });
  const status = document.querySelector('#live-status');
  socket.on('connect', () => { status.textContent = '● Live'; status.classList.add('connected'); console.info(`[Socket.IO] Connected to ${socketUrl}${socket.io.opts.path}`); });
  socket.on('disconnect', reason => { status.textContent = '○ Reconnecting…'; status.classList.remove('connected'); console.warn(`[Socket.IO] Disconnected: ${reason}`); });
  socket.on('connect_error', error => { status.textContent = '○ Live updates unavailable'; console.error(`[Socket.IO] Connection to ${socketUrl}${socket.io.opts.path} failed:`, error.message, error); if (error.message === 'Unauthorized') window.location.replace('/login.html'); });
  const refreshLiveDashboard = () => {
    loadFeedback();
    trendsCache.clear();
    loadTrends();
    clearTimeout(overviewTimer);
    overviewTimer = setTimeout(loadAiOverview, 1200);
  };
  socket.on('feedback:updated', refreshLiveDashboard);
  socket.on('new_feedback_received', payload => {
    liveActivityCount.textContent = String(Number(liveActivityCount.textContent) + 1);
    liveActivityCount.classList.remove('is-updating');
    void liveActivityCount.offsetWidth;
    liveActivityCount.classList.add('is-updating');
    const timestamp = new Date(payload?.timestamp);
    liveActivityLast.textContent = Number.isNaN(timestamp.getTime())
      ? 'New feedback just received'
      : `Last feedback: ${timestamp.toLocaleTimeString()}`;
    refreshLiveDashboard();
  });
}
trendTimeframe.addEventListener('change', loadTrends);
trendChartType.addEventListener('change', loadTrends);
clearDateFilter.addEventListener('click', () => setTrendDate(''));
loadTrends();
loadAiOverview();
connectLiveUpdates();
const monthlyComparisonStatus = document.querySelector('#monthly-comparison-status');
const monthlyComparisonContent = document.querySelector('#monthly-comparison-content');
async function loadMonthlyComparison() {
  try {
    const result = await api('/api/admin/monthly-comparison');
    const now = new Date();
    const currentLabel = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(now);
    const previousLabel = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)));
    monthlyComparisonContent.replaceChildren();
    for (const [key, label] of [['previousMonth', previousLabel], ['currentMonth', currentLabel]]) {
      const stats = result[key];
      const card = document.createElement('article'); card.className = 'monthly-comparison-period';
      const heading = document.createElement('h3'); heading.textContent = label;
      const list = document.createElement('dl');
      for (const metric of ['total', 'positive', 'negative', 'neutral']) {
        const row = document.createElement('div'); row.className = 'monthly-comparison-metric';
        const name = document.createElement('dt'); name.textContent = metric[0].toUpperCase() + metric.slice(1);
        const value = document.createElement('dd'); value.textContent = Number(stats[metric]).toLocaleString();
        row.append(name, value); list.append(row);
      }
      card.append(heading, list); monthlyComparisonContent.append(card);
    }
    const current = result.currentMonth, previous = result.previousMonth;
    const change = document.createElement('p'); change.className = 'monthly-comparison-change';
    const positiveDelta = current.positive - previous.positive;
    const negativeDelta = current.negative - previous.negative;
    change.classList.add(positiveDelta > 0 ? 'change-good' : positiveDelta < 0 ? 'change-bad' : 'change-neutral');
    change.textContent = `${positiveDelta > 0 ? '↑' : positiveDelta < 0 ? '↓' : '→'} Positive feedback ${positiveDelta > 0 ? 'increased' : positiveDelta < 0 ? 'decreased' : 'unchanged'} by ${Math.abs(positiveDelta).toLocaleString()} · Negative feedback ${negativeDelta > 0 ? '↑ increased' : negativeDelta < 0 ? '↓ decreased' : '→ unchanged'} by ${Math.abs(negativeDelta).toLocaleString()}`;
    monthlyComparisonContent.append(change);
    monthlyComparisonStatus.textContent = 'Counts compare the full previous month with the current month to date (UTC).';
  } catch (error) { monthlyComparisonStatus.textContent = error.message || 'Could not load monthly comparison.'; }
}
loadMonthlyComparison();
async function loadAdminAlerts() {
  try {
    const alerts = await api('/api/admin/alerts');
    adminAlertList.replaceChildren();
    if (!alerts.length) { adminAlertBanner.hidden = true; return; }
    for (const alert of alerts) {
      const item = document.createElement('li');
      item.textContent = alert.message;
      adminAlertList.append(item);
    }
    adminAlertBanner.hidden = false;
  } catch (error) {
    adminAlertBanner.hidden = true;
    console.error('Could not load administrator alerts:', error);
  }
}
document.querySelector('#admin-alert-dismiss').addEventListener('click', () => { adminAlertBanner.hidden = true; });
loadAdminAlerts().then(loadNotifications);
async function loadNotifications() {
  try {
    const notifications = await api('/api/admin/notifications');
    notificationList.replaceChildren();
    const unreadCount = notifications.filter(notification => !notification.is_read).length;
    notificationCount.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
    notificationCount.hidden = unreadCount === 0;
    if (!notifications.length) {
      const empty = document.createElement('li'); empty.className = 'notification-empty'; empty.textContent = 'No alerts yet.';
      notificationList.append(empty); return;
    }
    for (const notification of notifications) {
      const item = document.createElement('li'); item.className = `notification-item${notification.is_read ? ' is-read' : ''}`;
      const date = document.createElement('time'); date.className = 'notification-date';
      date.dateTime = notification.created_at; date.textContent = new Date(notification.created_at).toLocaleString();
      const message = document.createElement('p'); message.textContent = notification.message;
      item.append(date, message);
      if (!notification.is_read) {
        const markRead = document.createElement('button'); markRead.type = 'button'; markRead.className = 'btn btn-sm btn-outline-secondary'; markRead.textContent = 'Mark as Read';
        markRead.addEventListener('click', async () => {
          markRead.disabled = true;
          try { await api(`/api/admin/notifications/${notification.id}/read`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); await loadNotifications(); }
          catch (error) { markRead.disabled = false; console.error('Could not mark notification as read:', error); }
        });
        item.append(markRead);
      }
      notificationList.append(item);
    }
  } catch (error) {
    notificationList.replaceChildren();
    const failed = document.createElement('li'); failed.className = 'notification-empty'; failed.textContent = error.message || 'Could not load notifications.';
    notificationList.append(failed); console.error('Could not load notifications:', error);
  }
}
notificationToggle.addEventListener('click', () => {
  notificationPanel.hidden = !notificationPanel.hidden;
  notificationToggle.setAttribute('aria-expanded', String(!notificationPanel.hidden));
  if (!notificationPanel.hidden) loadNotifications();
});
document.addEventListener('click', event => {
  if (!event.target.closest('.notification-center')) { notificationPanel.hidden = true; notificationToggle.setAttribute('aria-expanded', 'false'); }
});
loadNotifications();
function closeWeeklyReport() { weeklyReportDialog.close(); }
function addMetricCard(container, label, value, icon, tone) {
  const card = document.createElement('article'); card.className = `weekly-metric-card ${tone}`;
  const iconBox = document.createElement('span'); iconBox.className = 'weekly-metric-icon'; iconBox.setAttribute('aria-hidden', 'true'); iconBox.innerHTML = icon;
  const name = document.createElement('span'); name.className = 'weekly-metric-label'; name.textContent = label;
  const number = document.createElement('strong'); number.className = 'weekly-metric-value'; number.textContent = value;
  card.append(iconBox, name, number); container.append(card);
}
function addChartBar(container, label, value, maximum, tone) {
  const row = document.createElement('li'); row.className = 'weekly-chart-row';
  const heading = document.createElement('div'); heading.className = 'weekly-chart-label';
  const name = document.createElement('span'); name.textContent = label;
  const count = document.createElement('strong'); count.textContent = value.toLocaleString();
  heading.append(name, count);
  const track = document.createElement('div'); track.className = 'weekly-chart-track'; track.setAttribute('role', 'img'); track.setAttribute('aria-label', `${label}: ${value} submissions`);
  const bar = document.createElement('span'); bar.className = `weekly-chart-bar ${tone}`;
  bar.style.width = `${maximum ? Math.max(value ? 3 : 0, value / maximum * 100) : 0}%`;
  track.append(bar); row.append(heading, track); container.append(row);
}
function renderWeeklyReport(report) {
  weeklyReportStatus.textContent = `${new Date(report.period.start).toLocaleDateString()} – ${new Date(report.period.end).toLocaleDateString()} · Last 7 days`;
  weeklyReportMetrics.replaceChildren();
  addMetricCard(weeklyReportMetrics, 'Submissions', report.totalSubmissions.toLocaleString(), '<svg viewBox="0 0 24 24"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>', 'tone-green');
  addMetricCard(weeklyReportMetrics, 'Positive', report.positive.toLocaleString(), '<svg viewBox="0 0 24 24"><path d="m5 12 4 4L19 6"/></svg>', 'tone-positive');
  addMetricCard(weeklyReportMetrics, 'Negative', report.negative.toLocaleString(), '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>', 'tone-negative');
  addMetricCard(weeklyReportMetrics, 'Avg. intensity', report.averageIntensity == null ? '—' : `${report.averageIntensity} / 10`, '<svg viewBox="0 0 24 24"><path d="M4 19V5m0 14h17M8 15l4-5 3 3 5-7"/></svg>', 'tone-purple');
  weeklyReportSentiment.replaceChildren();
  const sentimentMax = Math.max(report.positive, report.negative);
  addChartBar(weeklyReportSentiment, 'Positive', report.positive, sentimentMax, 'bar-positive');
  addChartBar(weeklyReportSentiment, 'Negative', report.negative, sentimentMax, 'bar-negative');
  weeklyReportTopics.replaceChildren();
  const topicMax = Math.max(0, ...report.topTopics.map(item => item.count));
  if (!report.topTopics.length) {
    const empty = document.createElement('li'); empty.className = 'weekly-chart-empty'; empty.textContent = 'No submissions in this period.'; weeklyReportTopics.append(empty);
  } else report.topTopics.forEach(item => addChartBar(weeklyReportTopics, item.topic, item.count, topicMax, 'bar-topic'));
}
document.querySelector('#weekly-report-close').addEventListener('click', closeWeeklyReport);
document.querySelector('#weekly-report-done').addEventListener('click', closeWeeklyReport);
weeklyReportButton.addEventListener('click', async () => {
  currentWeeklyReport = null;
  weeklyReportDownloads.forEach(button => { button.disabled = true; });
  weeklyReportStatus.textContent = 'Loading report…';
  weeklyReportMetrics.replaceChildren(); weeklyReportSentiment.replaceChildren(); weeklyReportTopics.replaceChildren();
  weeklyReportDialog.showModal();
  weeklyReportButton.disabled = true;
  try {
    currentWeeklyReport = await api('/api/admin/weekly-report');
    renderWeeklyReport(currentWeeklyReport);
    weeklyReportDownloads.forEach(button => { button.disabled = false; });
  } catch (error) {
    weeklyReportStatus.textContent = error.message || 'Could not generate the weekly report.';
  } finally { weeklyReportButton.disabled = false; }
});
document.querySelector('#weekly-report-csv').addEventListener('click', () => {
  if (!currentWeeklyReport) return;
  const rows = [
    ['Metric', 'Value'],
    ['Report start (UTC)', currentWeeklyReport.period.start],
    ['Report end (UTC)', currentWeeklyReport.period.end],
    ['Total submissions', currentWeeklyReport.totalSubmissions],
    ['Positive', currentWeeklyReport.positive],
    ['Negative', currentWeeklyReport.negative],
    ['Average intensity', currentWeeklyReport.averageIntensity ?? 'N/A'],
    ...currentWeeklyReport.topTopics.map((item, index) => [`Top topic ${index + 1}`, `${item.topic} (${item.count})`])
  ];
  const csv = rows.map(row => row.map(value => `"${String(value).replaceAll('"', '""')}"`).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url; link.download = 'weekly-feedback-report.csv'; link.click();
  URL.revokeObjectURL(url);
});
async function downloadWeeklyReport(format) {
  try {
    const response = await fetch(`/api/admin/weekly-report/${format}`);
    if (response.status === 401) { window.location.replace('/login.html'); throw new Error('Please log in.'); }
    if (!response.ok) throw new Error('Could not download the report.');
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = `weekly-feedback-report.${format === 'excel' ? 'xlsx' : 'pdf'}`;
    link.click();
    URL.revokeObjectURL(url);
  } catch (error) {
    weeklyReportStatus.textContent = error.message || 'Could not download the report.';
  }
}
document.querySelector('#weekly-report-pdf').addEventListener('click', () => downloadWeeklyReport('pdf'));
document.querySelector('#weekly-report-excel').addEventListener('click', () => downloadWeeklyReport('excel'));
async function loadKeyIssues() {
  keyIssuesRefresh.disabled = true;
  keyIssuesPeriod.textContent = 'Analyzing feedback from the last 30 days…';
  keyIssuesList.replaceChildren();
  const loading = document.createElement('li'); loading.className = 'key-issues-empty'; loading.textContent = 'Finding recurring issues…'; keyIssuesList.append(loading);
  try {
    const result = await api('/api/admin/key-issues');
    keyIssuesPeriod.textContent = `${result.feedbackCount} recent submissions analyzed`;
    keyIssuesList.replaceChildren();
    if (!result.issues.length) {
      const empty = document.createElement('li'); empty.className = 'key-issues-empty'; empty.textContent = result.feedbackCount ? 'No recurring issues were identified.' : 'No feedback submitted in the last 30 days.'; keyIssuesList.append(empty);
      return;
    }
    for (const item of result.issues) {
      const row = document.createElement('li'); row.className = 'key-issue-row';
      const issue = document.createElement('span'); issue.textContent = item.issue;
      const frequency = document.createElement('span'); frequency.className = 'key-issue-frequency'; frequency.textContent = `${item.mentions} ${item.mentions === 1 ? 'mention' : 'mentions'}`;
      row.append(issue, frequency); keyIssuesList.append(row);
    }
  } catch (error) {
    keyIssuesPeriod.textContent = 'Could not analyze recent feedback';
    keyIssuesList.replaceChildren();
    const failure = document.createElement('li'); failure.className = 'key-issues-empty'; failure.textContent = error.message || 'Could not load key issues.'; keyIssuesList.append(failure);
  } finally { keyIssuesRefresh.disabled = false; }
}
keyIssuesRefresh.addEventListener('click', loadKeyIssues);
loadKeyIssues();
