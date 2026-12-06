require('dotenv').config();
const express = require('express');
const { createServer } = require('node:http');
const { Server } = require('socket.io');
const session = require('express-session');
const cookie = require('cookie');
const signature = require('cookie-signature');
const bcrypt = require('bcryptjs');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const { randomBytes } = require('node:crypto');
const path = require('node:path');
const PDFDocument = require('pdfkit');
const ExcelJS = require('exceljs');
const { openDatabase } = require('./database');
const { createAnalyzer, createKeyIssueAnalyzer, createOverviewAnalyzer, saveFeedback, validateAnalysis, describeAnalysisError } = require('./analysis');
const { listTopics, addTopic, deleteTopic, listFeedback, topicStatistics, weeklyReport } = require('./topics');
const { sendAlertEmail } = require('./alert-email');
class PostgresSessionStore extends session.Store {
  constructor(db) { super(); this.db = db; }
  get(sid, cb) {
    this.db.query('SELECT data FROM sessions WHERE sid = $1 AND expires > $2', [sid, Date.now()])
      .then(result => cb(null, result.rows[0]?.data || null)).catch(cb);
  }
  set(sid, value, cb) {
    const expires = value.cookie?.expires ? new Date(value.cookie.expires).getTime() : Date.now() + (value.cookie?.maxAge || 8 * 60 * 60 * 1000);
    this.db.query('INSERT INTO sessions (sid, data, expires) VALUES ($1, $2::jsonb, $3) ON CONFLICT (sid) DO UPDATE SET data = EXCLUDED.data, expires = EXCLUDED.expires', [sid, JSON.stringify(value), expires])
      .then(() => cb?.(null)).catch(error => cb?.(error));
  }
  destroy(sid, cb) {
    this.db.query('DELETE FROM sessions WHERE sid = $1', [sid]).then(() => cb?.(null)).catch(error => cb?.(error));
  }
  touch(sid, value, cb) { this.set(sid, value, cb); }
}
function isValidDateParam(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function getUiLanguage(req) {
  const header = String(req.get('accept-language') || 'en').toLowerCase();
  const first = header.split(',')[0].split(';')[0].trim().split(/[-_]/)[0];
  return first === 'kk' || first === 'kz' ? 'kk' : first === 'ru' ? 'ru' : 'en';
}
async function createApp({ databaseUrl = process.env.DATABASE_URL, db: suppliedDb, analyze = createAnalyzer(), analyzeKeyIssues = createKeyIssueAnalyzer(), analyzeOverview = createOverviewAnalyzer() } = {}) {
  const production = process.env.NODE_ENV === 'production';
  if (production && !process.env.SESSION_SECRET) throw new Error('SESSION_SECRET is required in production');
  const db = suppliedDb || await openDatabase(databaseUrl);
  const ownsDb = !suppliedDb;
  let secret = process.env.SESSION_SECRET;
  if (!secret) {
    secret = (await db.query("SELECT value FROM settings WHERE key = 'session_secret'")).rows[0]?.value;
    if (!secret) {
      secret = randomBytes(48).toString('hex');
      await db.query("INSERT INTO settings (key, value) VALUES ('session_secret', $1) ON CONFLICT (key) DO NOTHING", [secret]);
      secret = (await db.query("SELECT value FROM settings WHERE key = 'session_secret'")).rows[0].value;
    }
  }
  const store = new PostgresSessionStore(db);
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: { directives: {
    scriptSrc: ["'self'", 'https://cdn.jsdelivr.net'],
    styleSrc: ["'self'", 'https://cdn.jsdelivr.net'],
    connectSrc: ["'self'", 'https://cdn.jsdelivr.net', 'ws:', 'wss:']
  } } }));
  app.use(express.json({ limit: '32kb' }));
  const sessionMiddleware = session({ store, secret, name: 'feedback.sid', resave: false, saveUninitialized: false, cookie: { httpOnly: true, sameSite: 'strict', secure: production, maxAge: 8 * 60 * 60 * 1000 } });
  app.use(sessionMiddleware);
  const httpServer = createServer(app);
  const io = new Server(httpServer);
  io.use((socket, next) => {
    const signedId = cookie.parseCookie(socket.request.headers.cookie || '')['feedback.sid'];
    const sid = signedId?.startsWith('s:') ? signature.unsign(signedId.slice(2), secret) : false;
    if (!sid) return next(new Error('Unauthorized'));
    store.get(sid, (error, data) => {
      if (error) return next(error);
      if (!data?.adminId) return next(new Error('Unauthorized'));
      next();
    });
  });
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (['POST', 'PUT', 'DELETE'].includes(req.method) && req.get('sec-fetch-site') === 'cross-site') return res.status(403).json({ error: 'Cross-site requests are not allowed.' });
    if (['POST', 'PUT'].includes(req.method) && !req.is('application/json')) return res.status(415).json({ error: 'Send JSON data.' });
    next();
  });
  const requireAdmin = (req, res, next) => req.session.adminId ? next() : res.status(401).json({ error: 'Please log in.' });
  const requireStudent = (req, res, next) => req.session.studentId ? next() : res.status(401).json({ error: 'Please log in.' });
  app.get('/api/topics', async (req, res) => res.json(await listTopics(db)));
  const studentDummyHash = bcrypt.hashSync(randomBytes(24).toString('hex'), 12);
  app.post('/api/student/register', rateLimit({ windowMs: 15 * 60000, limit: 10, legacyHeaders: false }), async (req, res, next) => {
    try {
      const { name, email, password } = req.body || {};
      if (typeof name !== 'string' || !name.trim() || name.trim().length > 100 || typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof password !== 'string' || password.length < 8 || password.length > 256) return res.status(400).json({ error: 'Enter a name, valid email, and password of 8 to 256 characters.' });
      const passwordHash = await bcrypt.hash(password, 12);
      let student;
      try { student = (await db.query('INSERT INTO students (name, email, password_hash) VALUES ($1, LOWER($2), $3) RETURNING id, name, email', [name.trim(), email.trim(), passwordHash])).rows[0]; }
      catch (error) { if (error.code === '23505') return res.status(409).json({ error: 'An account with this email already exists.' }); throw error; }
      req.session.regenerate(error => {
        if (error) return next(error);
        req.session.studentId = student.id;
        req.session.save(error => error ? next(error) : res.status(201).json({ student }));
      });
    } catch (error) { next(error); }
  });
  app.post('/api/student/login', rateLimit({ windowMs: 15 * 60000, limit: 10, legacyHeaders: false, message: { error: 'Too many login attempts. Try again in 15 minutes.' } }), async (req, res, next) => {
    try {
      const { email, password } = req.body || {};
      if (typeof email !== 'string' || email.length > 254 || typeof password !== 'string' || password.length > 256) return res.status(400).json({ error: 'Enter a valid email and password.' });
      const student = (await db.query('SELECT id, name, email, password_hash FROM students WHERE email = LOWER($1)', [email.trim()])).rows[0];
      const valid = await bcrypt.compare(password, student?.password_hash || studentDummyHash);
      if (!student || !valid) return res.status(401).json({ error: 'Invalid email or password.' });
      req.session.regenerate(error => {
        if (error) return next(error);
        req.session.studentId = student.id;
        req.session.save(error => error ? next(error) : res.json({ student: { id: student.id, name: student.name, email: student.email } }));
      });
    } catch (error) { next(error); }
  });
  app.get('/api/student/me', requireStudent, async (req, res) => {
    const student = (await db.query('SELECT id, name, email FROM students WHERE id = $1', [req.session.studentId])).rows[0];
    if (!student) return res.status(401).json({ error: 'Please log in.' });
    res.json({ student });
  });
  app.put('/api/student/profile', requireStudent, async (req, res, next) => {
    try {
      const { name, password } = req.body || {};
      if (name === undefined && password === undefined) return res.status(400).json({ error: 'Enter a new name or password.' });
      if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.trim().length > 100)) return res.status(400).json({ error: 'Name must be between 1 and 100 characters.' });
      if (password !== undefined && password !== '' && (typeof password !== 'string' || password.length < 8 || password.length > 256)) return res.status(400).json({ error: 'New password must be between 8 and 256 characters.' });
      const passwordHash = typeof password === 'string' && password.length ? await bcrypt.hash(password, 12) : null;
      const result = await db.query(`UPDATE students SET
        name = COALESCE($1, name),
        password_hash = COALESCE($2, password_hash)
        WHERE id = $3 RETURNING id, name, email`, [name === undefined ? null : name.trim(), passwordHash, req.session.studentId]);
      if (!result.rowCount) return res.status(401).json({ error: 'Please log in.' });
      res.json({ student: result.rows[0], message: 'Your profile has been updated.' });
    } catch (error) { next(error); }
  });
  app.get('/api/student/feedback', requireStudent, async (req, res) => {
    const result = await db.query('SELECT topic, text, sentiment, submitted_at FROM feedback WHERE student_id = $1 ORDER BY submitted_at DESC', [req.session.studentId]);
    res.json(result.rows);
  });
  app.post('/api/student/logout', requireStudent, (req, res, next) => req.session.destroy(error => {
    if (error) return next(error);
    res.clearCookie('feedback.sid', { path: '/' }); res.json({ success: true });
  }));
  app.post('/api/topics', requireAdmin, async (req, res) => {
    try { res.status(201).json(await addTopic(db, req.body?.name)); }
    catch (error) { if (!error.status) throw error; res.status(error.status).json({ error: error.message }); }
  });
  app.delete('/api/topics/:id', requireAdmin, async (req, res) => {
    try { await deleteTopic(db, Number(req.params.id)); res.json({ success: true }); }
    catch (error) { if (!error.status) throw error; res.status(error.status).json({ error: error.message }); }
  });
  app.get('/api/statistics/topics', requireAdmin, async (req, res) => res.json(await topicStatistics(db)));
  app.get('/api/admin/monthly-comparison', requireAdmin, async (req, res, next) => {
    try {
      const result = await db.query(`WITH bounds AS (
          SELECT date_trunc('month', NOW() AT TIME ZONE 'UTC') AS current_start
        ), periods AS (
          SELECT 'currentMonth' AS period, current_start AS start_at, current_start + INTERVAL '1 month' AS end_at FROM bounds
          UNION ALL
          SELECT 'previousMonth', current_start - INTERVAL '1 month', current_start FROM bounds
        ), counts AS (
          SELECT periods.period, COUNT(feedback.id)::int AS total,
            COUNT(feedback.id) FILTER (WHERE feedback.sentiment = 'Positive')::int AS positive,
            COUNT(feedback.id) FILTER (WHERE feedback.sentiment = 'Negative')::int AS negative,
            COUNT(feedback.id) FILTER (WHERE feedback.sentiment = 'Neutral')::int AS neutral
          FROM periods LEFT JOIN feedback ON feedback.submitted_at >= (periods.start_at AT TIME ZONE 'UTC')
            AND feedback.submitted_at < (periods.end_at AT TIME ZONE 'UTC')
          GROUP BY periods.period
        )
        SELECT period, total, positive, negative, neutral FROM counts`);
      const data = Object.fromEntries(result.rows.map(row => [row.period, {
        total: row.total, positive: row.positive, negative: row.negative, neutral: row.neutral
      }]));
      res.json(data);
    } catch (error) { next(error); }
  });
  app.get('/api/admin/trends', requireAdmin, async (req, res, next) => {
    try {
      const days = req.query.days === undefined ? 7 : Number(req.query.days);
      if (![7, 30, 90].includes(days)) return res.status(400).json({ error: 'Choose a timeframe of 7, 30, or 90 days.' });
      const { startDate, endDate } = req.query;
      if ((startDate !== undefined && !isValidDateParam(startDate)) || (endDate !== undefined && !isValidDateParam(endDate))) return res.status(400).json({ error: 'Dates must use YYYY-MM-DD format.' });
      if (startDate && endDate && startDate > endDate) return res.status(400).json({ error: 'From Date must be on or before To Date.' });
      if (req.query.topic !== undefined && (typeof req.query.topic !== 'string' || req.query.topic.length > 80)) return res.status(400).json({ error: 'Invalid topic filter.' });
      const result = await db.query(`WITH bounds AS (
          SELECT COALESCE($2::date, (NOW() AT TIME ZONE 'UTC')::date - ($1::int - 1)) AS start_date,
            COALESCE($3::date, (NOW() AT TIME ZONE 'UTC')::date) AS end_date
        ), dates AS (
          SELECT series.day::date AS date FROM bounds,
            generate_series(bounds.start_date::timestamp, bounds.end_date::timestamp, INTERVAL '1 day') AS series(day)
        ), counts AS (
          SELECT (feedback.submitted_at AT TIME ZONE 'UTC')::date AS date,
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE sentiment = 'Positive')::int AS positive,
            COUNT(*) FILTER (WHERE sentiment = 'Negative')::int AS negative,
            COUNT(*) FILTER (WHERE sentiment = 'Neutral')::int AS neutral
          FROM feedback CROSS JOIN bounds
          WHERE feedback.submitted_at >= (bounds.start_date::timestamp AT TIME ZONE 'UTC')
            AND feedback.submitted_at < ((bounds.end_date + 1)::timestamp AT TIME ZONE 'UTC')
            AND ($4::text IS NULL OR feedback.topic = $4)
          GROUP BY (feedback.submitted_at AT TIME ZONE 'UTC')::date
        )
        SELECT to_char(dates.date, 'YYYY-MM-DD') AS date, COALESCE(counts.total, 0)::int AS total,
          COALESCE(counts.positive, 0)::int AS positive,
          COALESCE(counts.negative, 0)::int AS negative,
          COALESCE(counts.neutral, 0)::int AS neutral
        FROM dates LEFT JOIN counts USING (date) ORDER BY dates.date`, [days, startDate || null, endDate || null, req.query.topic || null]);
      const data = result.rows.map(row => ({ date: row.date, total: row.total, positive: row.positive, negative: row.negative, neutral: row.neutral }));
      res.json({ days, period: { start: data[0]?.date, end: data.at(-1)?.date }, data });
    } catch (error) { next(error); }
  });
  app.get('/api/admin/notifications', requireAdmin, async (req, res, next) => {
    try {
      const result = await db.query('SELECT id, message, type, is_read, created_at FROM notifications ORDER BY created_at DESC, id DESC');
      res.json(result.rows);
    } catch (error) { next(error); }
  });
  app.get('/api/admin/preferences', requireAdmin, async (req, res, next) => {
    try {
      const result = await db.query('SELECT notification_preference FROM admins WHERE id = $1', [req.session.adminId]);
      if (!result.rowCount) return res.status(401).json({ error: 'Please log in.' });
      res.json({ notification_preference: result.rows[0].notification_preference });
    } catch (error) { next(error); }
  });
  app.put('/api/admin/preferences', requireAdmin, async (req, res, next) => {
    try {
      const preference = req.body?.notification_preference;
      if (!['email', 'in_app', 'both'].includes(preference)) return res.status(400).json({ error: 'Choose email, in_app, or both.' });
      const result = await db.query('UPDATE admins SET notification_preference = $1 WHERE id = $2 RETURNING notification_preference', [preference, req.session.adminId]);
      if (!result.rowCount) return res.status(401).json({ error: 'Please log in.' });
      res.json(result.rows[0]);
    } catch (error) { next(error); }
  });
  app.post('/api/admin/notifications/:id/read', requireAdmin, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid notification id.' });
      const result = await db.query('UPDATE notifications SET is_read = TRUE WHERE id = $1 RETURNING id, message, type, is_read, created_at', [id]);
      if (!result.rowCount) return res.status(404).json({ error: 'Notification not found.' });
      res.json(result.rows[0]);
    } catch (error) { next(error); }
  });
  app.get('/api/admin/alerts', requireAdmin, async (req, res, next) => {
    try {
      const language = getUiLanguage(req);
      const result = await db.query(`WITH bounds AS (
          SELECT (NOW() AT TIME ZONE 'UTC')::date AS today
        ), period_counts AS (
          SELECT
            COUNT(*) FILTER (WHERE feedback.sentiment = 'Negative'
              AND feedback.submitted_at >= ((bounds.today - 2)::timestamp AT TIME ZONE 'UTC'))::int AS recent_negative,
            COUNT(*) FILTER (WHERE feedback.sentiment = 'Negative'
              AND feedback.submitted_at < ((bounds.today - 2)::timestamp AT TIME ZONE 'UTC'))::int AS previous_negative
          FROM feedback CROSS JOIN bounds
          WHERE feedback.submitted_at >= ((bounds.today - 9)::timestamp AT TIME ZONE 'UTC')
            AND feedback.submitted_at < ((bounds.today + 1)::timestamp AT TIME ZONE 'UTC')
        ), topic_daily AS (
          SELECT feedback.topic, (feedback.submitted_at AT TIME ZONE 'UTC')::date AS date, COUNT(*)::int AS count
          FROM feedback CROSS JOIN bounds
          WHERE feedback.sentiment = 'Negative'
            AND feedback.submitted_at >= ((bounds.today - 2)::timestamp AT TIME ZONE 'UTC')
            AND feedback.submitted_at < ((bounds.today + 1)::timestamp AT TIME ZONE 'UTC')
          GROUP BY feedback.topic, (feedback.submitted_at AT TIME ZONE 'UTC')::date
          HAVING COUNT(*) >= 3
        )
        SELECT period_counts.recent_negative, period_counts.previous_negative,
          COALESCE((SELECT json_agg(json_build_object(
            'topic', topic_daily.topic,
            'date', to_char(topic_daily.date, 'YYYY-MM-DD'),
            'count', topic_daily.count
          ) ORDER BY topic_daily.date DESC, topic_daily.topic) FROM topic_daily), '[]'::json) AS topic_alerts
        FROM period_counts`, []);
      const row = result.rows[0];
      const number = value => new Intl.NumberFormat(language === 'kk' ? 'kk-KZ' : language === 'ru' ? 'ru-RU' : 'en-US').format(value);
      const date = value => new Intl.DateTimeFormat(language === 'kk' ? 'kk-KZ' : language === 'ru' ? 'ru-RU' : 'en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));
      const alertDay = new Date().toISOString().slice(0, 10);
      const recentNegative = row.recent_negative;
      const previousNegative = row.previous_negative;
      const recentDailyRate = recentNegative / 3;
      const previousDailyRate = previousNegative / 7;
      const alerts = [];
      if (recentNegative > 0 && (previousDailyRate === 0 || recentDailyRate >= previousDailyRate * 1.2)) {
        const increase = previousDailyRate === 0 ? null : Math.round((recentDailyRate / previousDailyRate - 1) * 100);
        const messages = {
          en: increase == null
            ? `Warning: Negative feedback has appeared in the last 3 days after none in the previous 7 days (${number(recentNegative)} recent submissions).`
            : `Warning: Negative feedback is increasing rapidly, up ${number(increase)}% by daily average over the previous 7 days.`,
          kk: increase == null
            ? `Ескерту: алдыңғы 7 күнде теріс пікір болмаған, соңғы 3 күнде ${number(recentNegative)} теріс пікір түсті.`
            : `Ескерту: соңғы 3 күндегі теріс пікірлердің орташа саны алдыңғы 7 күнмен салыстырғанда ${number(increase)}%-ға өсті.`,
          ru: increase == null
            ? `Предупреждение: за последние 3 дня поступило ${number(recentNegative)} отрицательных отзывов, хотя за предыдущие 7 дней их не было.`
            : `Предупреждение: среднее число отрицательных отзывов за последние 3 дня выросло на ${number(increase)}% по сравнению с предыдущими 7 днями.`
        };
        const alert = {
          type: 'negative-trend',
          message: messages[language]
        };
        Object.defineProperties(alert, {
          alertKey: { value: `negative-trend:${alertDay}` },
          legacyMessage: { value: increase == null
            ? `Warning: Negative feedback has appeared in the last 3 days after none in the previous 7 days (${recentNegative} recent submissions).`
            : `Warning: Negative feedback is increasing rapidly, up ${increase}% by daily average over the previous 7 days.` }
        });
        alerts.push(alert);
      }
      for (const item of row.topic_alerts) {
        const messages = {
          en: `Warning: ${number(item.count)} negative feedback submissions about '${item.topic}' were received on ${date(item.date)}.`,
          kk: `Ескерту: ${date(item.date)} күні '${item.topic}' тақырыбы бойынша ${number(item.count)} теріс пікір түсті.`,
          ru: `Предупреждение: ${date(item.date)} поступило ${number(item.count)} отрицательных отзывов по теме «${item.topic}».`
        };
        const alert = {
          type: 'topic-negative-spike',
          topic: item.topic,
          date: item.date,
          count: item.count,
          message: messages[language]
        };
        Object.defineProperties(alert, {
          alertKey: { value: `topic-negative-spike:${item.date}:${item.topic}` },
          legacyMessage: { value: `Warning: ${item.count} negative feedback submissions about '${item.topic}' were received on ${item.date}.` }
        });
        alerts.push(alert);
      }
      for (const alert of alerts) {
        const adminResult = await db.query('SELECT notification_preference FROM admins WHERE id = $1', [req.session.adminId]);
        const preference = adminResult.rows[0]?.notification_preference || 'both';
        const previous = await db.query('SELECT id FROM notifications WHERE alert_key = $1 OR (type = $2 AND message = $3) LIMIT 1', [alert.alertKey, alert.type, alert.legacyMessage]);
        let isNew = false;
        if (previous.rowCount) {
          await db.query('UPDATE notifications SET alert_key = COALESCE(alert_key, $1), message = $2, is_read = is_read OR $3 WHERE id = $4', [alert.alertKey, alert.message, preference === 'email', previous.rows[0].id]);
        } else {
          const saved = await db.query('INSERT INTO notifications (message, type, is_read, alert_key) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING id', [alert.message, alert.type, preference === 'email', alert.alertKey]);
          isNew = saved.rowCount > 0;
        }
        if (isNew && preference !== 'in_app') {
          try { await sendAlertEmail(alert); }
          catch (error) { console.error('Could not send administrator alert email:', error); }
        }
      }
      res.json(alerts);
    } catch (error) { next(error); }
  });
  app.get('/api/admin/key-issues', requireAdmin, async (req, res, next) => {
    try {
      const end = new Date();
      const start = new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);
      const result = await db.query('SELECT text FROM feedback WHERE submitted_at >= $1 AND submitted_at <= $2 ORDER BY submitted_at DESC LIMIT 100', [start, end]);
      const feedbacks = result.rows.map((item, index) => ({ id: index + 1, text: item.text.slice(0, 1000) }));
      let issues = [];
      if (feedbacks.length) {
        try { issues = await analyzeKeyIssues(feedbacks, getUiLanguage(req)); }
        catch (error) { return res.status(503).json({ error: describeAnalysisError(error) }); }
      }
      res.json({ period: { start: start.toISOString(), end: end.toISOString() }, feedbackCount: feedbacks.length, issues });
    } catch (error) { next(error); }
  });
  app.get('/api/admin/ai-overview', requireAdmin, async (req, res, next) => {
    try {
      const result = await db.query("SELECT sentiment, topic, COALESCE(summary, text) AS summary FROM feedback WHERE sentiment IN ('Positive', 'Negative', 'Neutral') ORDER BY submitted_at DESC LIMIT 100");
      const feedback = result.rows.map(item => ({ sentiment: item.sentiment, topic: item.topic, summary: item.summary.slice(0, 300) }));
      const language = getUiLanguage(req);
      if (!feedback.length) return res.json({ summary: ({ en: 'No analyzed feedback is available yet.', kk: 'Әзірге талданған пікірлер жоқ.', ru: 'Пока нет проанализированных отзывов.' })[language], feedbackCount: 0 });
      let summary;
      try { summary = await analyzeOverview(feedback, language); }
      catch (error) { return res.status(503).json({ error: describeAnalysisError(error) }); }
      res.json({ summary, feedbackCount: feedback.length });
    } catch (error) { next(error); }
  });
  app.get('/api/admin/weekly-report', requireAdmin, async (req, res) => res.json(await weeklyReport(db)));
  app.get('/api/admin/weekly-report/pdf', requireAdmin, async (req, res, next) => {
    try {
      const report = await weeklyReport(db);
      const doc = new PDFDocument({ size: 'A4', margin: 52, info: { Title: 'Weekly Feedback Report', Author: 'Campus Voice' } });
      res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="weekly-feedback-report.pdf"' });
      doc.on('error', next);
      doc.pipe(res);
      doc.rect(0, 0, doc.page.width, 145).fill('#173c37');
      doc.circle(80, 67, 28).fill('#dff2e8');
      doc.fillColor('#173c37').font('Helvetica-Bold').fontSize(17).text('CV', 64, 59, { width: 32, align: 'center' });
      doc.fillColor('#ffffff').fontSize(10).font('Helvetica-Bold').text('CAMPUS VOICE  /  ADMINISTRATOR REPORT', 125, 44);
      doc.fontSize(25).text('Weekly Feedback Report', 125, 65);
      doc.fillColor('#d4e5dc').fontSize(11).font('Helvetica').text(`${report.period.start.slice(0, 10)} – ${report.period.end.slice(0, 10)} (UTC)`, 125, 103);
      doc.moveDown(4).fillColor('#173c37').font('Helvetica-Bold').fontSize(15).text('Weekly statistics');
      const stats = [
        ['Total submissions', String(report.totalSubmissions)],
        ['Positive feedback', String(report.positive)],
        ['Negative feedback', String(report.negative)],
        ['Average intensity', report.averageIntensity == null ? 'N/A' : `${report.averageIntensity} / 10`]
      ];
      let y = doc.y + 14;
      stats.forEach(([label, value], index) => {
        const x = 52 + (index % 2) * 252;
        const rowY = y + Math.floor(index / 2) * 66;
        doc.roundedRect(x, rowY, 236, 52, 8).fill(index % 2 ? '#f1f6f2' : '#e8f2eb');
        doc.fillColor('#60736c').font('Helvetica').fontSize(9).text(label.toUpperCase(), x + 14, rowY + 10);
        doc.fillColor('#173c37').font('Helvetica-Bold').fontSize(17).text(value, x + 14, rowY + 25);
      });
      y += 154;
      doc.fillColor('#173c37').font('Helvetica-Bold').fontSize(15).text('Top topics', 52, y);
      y = doc.y + 14;
      if (!report.topTopics.length) doc.fillColor('#60736c').font('Helvetica').fontSize(11).text('No submissions in this period.', 52, y);
      report.topTopics.forEach((item, index) => {
        const rowY = y + index * 34;
        doc.roundedRect(52, rowY, 488, 27, 5).fill(index % 2 ? '#f6f8f5' : '#edf3ee');
        doc.fillColor('#173c37').font('Helvetica').fontSize(11).text(item.topic, 64, rowY + 8, { width: 380 });
        doc.fillColor('#276b56').font('Helvetica-Bold').text(String(item.count), 462, rowY + 8, { width: 64, align: 'right' });
      });
      doc.end();
    } catch (error) { next(error); }
  });
  app.get('/api/admin/weekly-report/excel', requireAdmin, async (req, res, next) => {
    try {
      const report = await weeklyReport(db);
      const workbook = new ExcelJS.Workbook();
      workbook.creator = 'Campus Voice';
      workbook.created = new Date();
      const sheet = workbook.addWorksheet('Weekly Report', { views: [{ state: 'frozen', ySplit: 1 }] });
      sheet.columns = [{ header: 'Metric', key: 'metric', width: 30 }, { header: 'Value', key: 'value', width: 38 }];
      sheet.addRows([
        { metric: 'Report period (UTC)', value: `${report.period.start.slice(0, 10)} to ${report.period.end.slice(0, 10)}` },
        { metric: 'Total submissions', value: report.totalSubmissions },
        { metric: 'Positive feedback', value: report.positive },
        { metric: 'Negative feedback', value: report.negative },
        { metric: 'Average intensity', value: report.averageIntensity == null ? 'N/A' : `${report.averageIntensity} / 10` },
        { metric: '', value: '' },
        { metric: 'Top topics', value: 'Submissions' },
        ...report.topTopics.map(item => ({ metric: item.topic, value: item.count }))
      ]);
      sheet.getRow(1).height = 24;
      sheet.getRow(1).eachCell(cell => { cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }; cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF173C37' } }; });
      sheet.getRow(8).eachCell(cell => { cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }; cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF276B56' } }; });
      sheet.eachRow((row, number) => { if (number > 1 && number !== 8 && number % 2 === 0) row.eachCell(cell => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F6F2' } }; }); });
      res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="weekly-feedback-report.xlsx"' });
      res.send(await workbook.xlsx.writeBuffer());
    } catch (error) { next(error); }
  });
  app.post('/api/feedback', rateLimit({ windowMs: 60000, limit: 20, legacyHeaders: false, message: { error: 'Too many submissions. Please try again in a minute.' } }), async (req, res) => {
    const { topic, text } = req.body || {};
    if (!(await listTopics(db)).some(item => item.name === topic) || typeof text !== 'string' || !text.trim() || text.trim().length > 5000) return res.status(400).json({ error: 'Choose a valid topic and enter feedback between 1 and 5,000 characters.' });
    const result = await saveFeedback(db, { topic, text, studentId: req.session.studentId || null }, analyze, feedback => {
      io.emit('feedback:created', feedback);
      io.emit('new_feedback_received', { ...feedback, timestamp: new Date().toISOString() });
    });
    io.emit('feedback:updated', { id: result.id, analyzed: result.analyzed });
    res.status(201).json({ ...result, message: result.analyzed
      ? 'Your feedback has been submitted successfully!'
      : 'Your feedback has been submitted successfully! AI analysis is currently unavailable; your feedback has been saved.' });
  });
  const dummyHash = bcrypt.hashSync(randomBytes(24).toString('hex'), 12);
  app.post('/api/login', rateLimit({ windowMs: 15 * 60000, limit: 10, legacyHeaders: false, message: { error: 'Too many login attempts. Try again in 15 minutes.' } }), async (req, res, next) => {
    try {
      const { username, password } = req.body || {};
      if (typeof username !== 'string' || typeof password !== 'string' || password.length > 256 || username.length > 100) return res.status(400).json({ error: 'Enter a valid username and password.' });
      const admin = (await db.query('SELECT * FROM admins WHERE username = $1', [username])).rows[0];
      const valid = await bcrypt.compare(password, admin?.password_hash || dummyHash);
      if (!admin || !valid) return res.status(401).json({ error: 'Invalid username or password.' });
      req.session.regenerate(error => {
        if (error) return next(error);
        req.session.adminId = admin.id;
        req.session.save(error => error ? next(error) : res.json({ success: true }));
      });
    } catch(e) { next(e); }
  });
  app.get('/api/feedback', requireAdmin, async (req, res) => {
    if (req.query.topic !== undefined && (typeof req.query.topic !== 'string' || req.query.topic.length > 80)) return res.status(400).json({ error: 'Invalid topic filter.' });
    const { startDate, endDate } = req.query;
    if ((startDate !== undefined && !isValidDateParam(startDate)) || (endDate !== undefined && !isValidDateParam(endDate))) return res.status(400).json({ error: 'Dates must use YYYY-MM-DD format.' });
    if (startDate && endDate && startDate > endDate) return res.status(400).json({ error: 'From Date must be on or before To Date.' });
    res.json(await listFeedback(db, { topic: req.query.topic, startDate, endDate }));
  });
  app.post('/api/admin/feedback/:id/reanalyze', requireAdmin, async (req, res, next) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid feedback ID.' });
    try {
      const feedback = (await db.query('SELECT id, text FROM feedback WHERE id = $1', [id])).rows[0];
      if (!feedback) return res.status(404).json({ error: 'Feedback not found.' });
      const allowedTopics = (await listTopics(db)).map(topic => topic.name);
      let analysis;
      try { analysis = validateAnalysis(await analyze(feedback.text, allowedTopics), allowedTopics); }
      catch (error) {
        const message = describeAnalysisError(error);
        await db.query('UPDATE feedback SET analysis_error = $1 WHERE id = $2', [message, id]);
        return res.status(503).json({ error: message });
      }
      await db.query(`UPDATE feedback SET sentiment = $1, language = $2, intensity = $3,
        ai_detected_topic = $4, summary = $5, analysis_error = NULL WHERE id = $6`,
      [analysis.sentiment, analysis.language, analysis.intensity, analysis.ai_detected_topic, analysis.summary || feedback.text, id]);
      res.json({ id, ...analysis, analyzed: true });
    } catch (error) { next(error); }
  });
  app.post('/api/logout', requireAdmin, (req, res, next) => req.session.destroy(error => {
    if (error) return next(error);
    res.clearCookie('feedback.sid', { path: '/' }); res.json({ success: true });
  }));
  app.get(['/admin', '/admin/dashboard'], (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!req.session.adminId) return res.redirect('/login.html');
    res.sendFile(path.join(__dirname, 'private/dashboard.html'));
  });
  app.get('/profile', (req, res) => { res.set('Cache-Control', 'no-store'); res.sendFile(path.join(__dirname, 'public/profile.html')); });
  app.use('/vendor/bootstrap', express.static(path.join(__dirname, 'node_modules/bootstrap/dist/css')));
  app.use('/vendor/i18next', express.static(path.join(__dirname, 'node_modules/i18next/dist/umd')));
  app.use('/vendor/i18next-browser-languagedetector', express.static(path.join(__dirname, 'node_modules/i18next-browser-languagedetector/dist/umd')));
  app.use('/vendor/socket.io', express.static(path.join(__dirname, 'node_modules/socket.io/client-dist')));
  app.use(express.static(path.join(__dirname, 'public')));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Endpoint not found.' }));
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON.' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request is too large.' });
    console.error(err.message);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  });
  return { app, httpServer, io, close() { return new Promise(resolve => io.close(async () => { if (ownsDb) await db.end(); resolve(); })); } };
}
if (require.main === module) {
  createApp().then(({ httpServer, close }) => {
    const server = httpServer.listen(process.env.PORT || 3100, () => console.log(`Student feedback app: http://localhost:${process.env.PORT || 3100}`));
    server.on('error', error => { console.error(`Cannot start server: ${error.message}`); close(); process.exitCode = 1; });
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => close().finally(() => process.exit(0))));
  }).catch(error => { console.error(`Cannot start server: ${error.message}`); process.exitCode = 1; });
}
module.exports = { createApp };
