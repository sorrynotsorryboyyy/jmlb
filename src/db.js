// Base de stats SQLite (module intégré node:sqlite, aucune dépendance native).
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const TZ = 'Europe/Paris';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short',
});
const WEEKDAYS = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

/** Jour (YYYY-MM-DD), heure (0-23) et jour de semaine (0 = lundi) en heure de Paris. */
function paris(ms = Date.now()) {
  const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), weekday: WEEKDAYS[p.weekday] };
}
const dayMinus = (n) => paris(Date.now() - n * DAY).day;
const weekdayOf = (day) => (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;

/** Périodes : premier jour inclus. */
const PERIODS = {
  jour: { label: "aujourd'hui", since: () => dayMinus(0) },
  semaine: { label: '7 derniers jours', since: () => dayMinus(6) },
  mois: { label: '30 derniers jours', since: () => dayMinus(29) },
  total: { label: 'depuis le début', since: () => '0000-00-00' },
};

const dataDir = process.env.DATA_DIR || path.join(__dirname, '..');
fs.mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(path.join(dataDir, 'stats.db'));

db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS messages (
    day TEXT NOT NULL, hour INTEGER NOT NULL, user_id TEXT NOT NULL, channel_id TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, hour, user_id, channel_id));
  CREATE TABLE IF NOT EXISTS voice (
    day TEXT NOT NULL, hour INTEGER NOT NULL, user_id TEXT NOT NULL, channel_id TEXT NOT NULL,
    seconds INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, hour, user_id, channel_id));
  CREATE TABLE IF NOT EXISTS members (
    ts INTEGER NOT NULL, day TEXT NOT NULL, user_id TEXT NOT NULL, event TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS messages_user ON messages(user_id, day);
  CREATE INDEX IF NOT EXISTS voice_user ON voice(user_id, day);
  CREATE INDEX IF NOT EXISTS members_day ON members(day);
`);

const q = {
  addMessage: db.prepare(`INSERT INTO messages VALUES (?, ?, ?, ?, 1)
    ON CONFLICT DO UPDATE SET count = count + 1`),
  addVoice: db.prepare(`INSERT INTO voice VALUES (?, ?, ?, ?, ?)
    ON CONFLICT DO UPDATE SET seconds = seconds + excluded.seconds`),
  addMember: db.prepare('INSERT INTO members VALUES (?, ?, ?, ?)'),
};

function addMessage(userId, channelId, ms = Date.now()) {
  const { day, hour } = paris(ms);
  q.addMessage.run(day, hour, userId, channelId);
}

/** Enregistre une présence vocale de start à end, découpée heure par heure. */
function addVoice(userId, channelId, start, end) {
  let t = start;
  while (t < end) {
    const next = Math.min(end, Math.floor(t / HOUR) * HOUR + HOUR);
    const seconds = Math.round((next - t) / 1000);
    if (seconds > 0) {
      const { day, hour } = paris(t);
      q.addVoice.run(day, hour, userId, channelId, seconds);
    }
    t = next;
  }
}

function addMemberEvent(userId, event, ms = Date.now()) {
  q.addMember.run(ms, paris(ms).day, userId, event);
}

// ───────────── Requêtes ─────────────

const all = (sql, ...args) => db.prepare(sql).all(...args);
const get = (sql, ...args) => db.prepare(sql).get(...args);
const UNTIL = '9999-99-99';

function top(kind, since, until = UNTIL, limit = 10) {
  const [table, col] = kind === 'vocal' ? ['voice', 'seconds'] : ['messages', 'count'];
  return all(`SELECT user_id, SUM(${col}) AS n FROM ${table}
    WHERE day >= ? AND day < ? GROUP BY user_id ORDER BY n DESC LIMIT ?`, since, until, limit);
}

/** Score d'activité : 1 point par message + 1 point par 5 min de vocal. */
function topScore(since, until = UNTIL, limit = 10) {
  return all(`SELECT user_id, SUM(n) AS n FROM (
      SELECT user_id, SUM(count) AS n FROM messages WHERE day >= ? AND day < ? GROUP BY user_id
      UNION ALL
      SELECT user_id, SUM(seconds) / 300 AS n FROM voice WHERE day >= ? AND day < ? GROUP BY user_id)
    GROUP BY user_id ORDER BY n DESC LIMIT ?`, since, until, since, until, limit);
}

/** Membres dont le score atteint `min` points depuis `since`. */
function scoresAtLeast(since, min) {
  return all(`SELECT user_id, SUM(n) AS n FROM (
      SELECT user_id, SUM(count) AS n FROM messages WHERE day >= ? GROUP BY user_id
      UNION ALL
      SELECT user_id, SUM(seconds) / 300 AS n FROM voice WHERE day >= ? GROUP BY user_id)
    GROUP BY user_id HAVING SUM(n) >= ?`, since, since, min);
}

function userScore(userId, since) {
  return get(`SELECT COALESCE((SELECT SUM(count) FROM messages WHERE user_id = ? AND day >= ?), 0)
    + COALESCE((SELECT SUM(seconds) FROM voice WHERE user_id = ? AND day >= ?), 0) / 300 AS n`,
  userId, since, userId, since).n;
}

function totals(since, until = UNTIL) {
  return {
    messages: get('SELECT COALESCE(SUM(count), 0) AS n FROM messages WHERE day >= ? AND day < ?', since, until).n,
    voice: get('SELECT COALESCE(SUM(seconds), 0) AS n FROM voice WHERE day >= ? AND day < ?', since, until).n,
    activeUsers: get(`SELECT COUNT(DISTINCT user_id) AS n FROM (
      SELECT user_id FROM messages WHERE day >= ? AND day < ? UNION SELECT user_id FROM voice WHERE day >= ? AND day < ?)`,
    since, until, since, until).n,
  };
}

function rankOf(kind, userId, since) {
  const [table, col] = kind === 'vocal' ? ['voice', 'seconds'] : ['messages', 'count'];
  const row = get(`WITH t AS (SELECT user_id, SUM(${col}) AS n FROM ${table} WHERE day >= ? GROUP BY user_id)
    SELECT (SELECT COUNT(*) FROM t WHERE n > me.n) + 1 AS rank, (SELECT COUNT(*) FROM t) AS total
    FROM t AS me WHERE user_id = ?`, since, userId);
  return row || null;
}

function userStats(userId) {
  const sum = (table, col, since) => get(
    `SELECT COALESCE(SUM(${col}), 0) AS n FROM ${table} WHERE user_id = ? AND day >= ?`, userId, since).n;
  const week = dayMinus(6);
  const zero = PERIODS.total.since();
  return {
    messages: sum('messages', 'count', zero),
    messagesWeek: sum('messages', 'count', week),
    voice: sum('voice', 'seconds', zero),
    voiceWeek: sum('voice', 'seconds', week),
    rankMessages: rankOf('messages', userId, zero),
    rankVoice: rankOf('vocal', userId, zero),
    favText: get(`SELECT channel_id, SUM(count) AS n FROM messages WHERE user_id = ?
      GROUP BY channel_id ORDER BY n DESC LIMIT 1`, userId),
    favVoice: get(`SELECT channel_id, SUM(seconds) AS n FROM voice WHERE user_id = ?
      GROUP BY channel_id ORDER BY n DESC LIMIT 1`, userId),
    lastDay: get(`SELECT MAX(day) AS d FROM (SELECT day FROM messages WHERE user_id = ?
      UNION SELECT day FROM voice WHERE user_id = ?)`, userId, userId).d,
  };
}

function channels(since, limit = 10) {
  return {
    text: all(`SELECT channel_id, SUM(count) AS n FROM messages WHERE day >= ?
      GROUP BY channel_id ORDER BY n DESC LIMIT ?`, since, limit),
    voice: all(`SELECT channel_id, SUM(seconds) AS n FROM voice WHERE day >= ?
      GROUP BY channel_id ORDER BY n DESC LIMIT ?`, since, limit),
  };
}

/** Activité (messages + minutes de vocal) par heure et par jour de la semaine. */
function peaks(since) {
  const hours = Array(24).fill(0);
  const weekdays = Array(7).fill(0);
  const rows = all(`SELECT day, hour, SUM(n) AS n FROM (
      SELECT day, hour, SUM(count) AS n FROM messages WHERE day >= ? GROUP BY day, hour
      UNION ALL
      SELECT day, hour, SUM(seconds) / 60 AS n FROM voice WHERE day >= ? GROUP BY day, hour)
    GROUP BY day, hour`, since, since);
  for (const r of rows) {
    hours[r.hour] += r.n;
    weekdays[weekdayOf(r.day)] += r.n;
  }
  return { hours, weekdays };
}

function memberFlow(since) {
  const joins = all("SELECT user_id, ts, day FROM members WHERE event = 'join' AND day >= ?", since);
  const leaves = get("SELECT COUNT(*) AS n FROM members WHERE event = 'leave' AND day >= ?", since).n;
  // Rétention : parmi les arrivés il y a plus de 7 jours, combien ne sont pas repartis dans les 7 jours
  const old = joins.filter((j) => j.ts <= Date.now() - 7 * DAY);
  const stayed = old.filter((j) => !get(`SELECT 1 AS x FROM members WHERE user_id = ? AND event = 'leave'
    AND ts >= ? AND ts <= ?`, j.user_id, j.ts, j.ts + 7 * DAY)).length;
  const byDay = all(`SELECT day, SUM(event = 'join') AS joins, SUM(event = 'leave') AS leaves
    FROM members WHERE day >= ? GROUP BY day ORDER BY day`, since);
  return { joins: joins.length, leaves, retention: old.length ? stayed / old.length : null, retentionBase: old.length, byDay };
}

/** Séries jour par jour sur `days` jours, se terminant `endOffset` jours avant aujourd'hui (pour le graphique). */
function dailySeries(days = 30, endOffset = 0) {
  const since = dayMinus(endOffset + days - 1);
  const msg = new Map(all('SELECT day, SUM(count) AS n FROM messages WHERE day >= ? GROUP BY day', since).map((r) => [r.day, r.n]));
  const voc = new Map(all('SELECT day, SUM(seconds) AS n FROM voice WHERE day >= ? GROUP BY day', since).map((r) => [r.day, r.n]));
  const out = [];
  for (let i = endOffset + days - 1; i >= endOffset; i--) {
    const day = dayMinus(i);
    out.push({ day, messages: msg.get(day) ?? 0, voiceHours: (voc.get(day) ?? 0) / 3600 });
  }
  return out;
}

module.exports = {
  paris, dayMinus, PERIODS,
  addMessage, addVoice, addMemberEvent,
  top, topScore, scoresAtLeast, userScore, totals, userStats, channels, peaks, memberFlow, dailySeries,
};
