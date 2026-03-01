require('dotenv').config();
const express    = require('express');
const Database   = require('better-sqlite3');
const bcrypt     = require('bcryptjs');
const jwt        = require('jsonwebtoken');
const cors       = require('cors');
const path       = require('path');
const fs         = require('fs');

const app  = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'changeme-use-env';

// ── Datenbank setup ───────────────────────────────────────────────────────────
const dbDir = path.dirname(process.env.DB_PATH || './data/badges.db');
fs.mkdirSync(dbDir, { recursive: true });

const db = new Database(process.env.DB_PATH || './data/badges.db');
db.pragma('journal_mode = WAL');

// Tabellen anlegen
db.exec(`
  CREATE TABLE IF NOT EXISTS badges (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT    NOT NULL UNIQUE,
    display     TEXT    NOT NULL,
    color       TEXT    NOT NULL DEFAULT '#AAAAAA',
    description TEXT    NOT NULL DEFAULT '',
    icon        TEXT    NOT NULL DEFAULT '✦',
    priority    INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS players (
    uuid        TEXT    PRIMARY KEY,
    username    TEXT    NOT NULL,
    badge_id    INTEGER REFERENCES badges(id) ON DELETE SET NULL,
    added_by    TEXT    NOT NULL DEFAULT 'system',
    added_at    TEXT    NOT NULL DEFAULT (datetime('now')),
    note        TEXT    NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS admins (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    username    TEXT    NOT NULL UNIQUE,
    password    TEXT    NOT NULL,
    created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS audit_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    admin       TEXT    NOT NULL,
    action      TEXT    NOT NULL,
    target      TEXT,
    detail      TEXT,
    at          TEXT    NOT NULL DEFAULT (datetime('now'))
  );
`);

// Standard-Badges anlegen falls noch keine vorhanden
const badgeCount = db.prepare('SELECT COUNT(*) as c FROM badges').get();
if (badgeCount.c === 0) {
  db.prepare(`INSERT INTO badges (name, display, color, description, icon, priority) VALUES
    ('creator',    'Creator',    '#CC2200', 'VoxelClient Creator Team',  '✦', 100),
    ('developer',  'Developer',  '#FF6600', 'Aktiver Entwickler',        '⚙', 90),
    ('moderator',  'Moderator',  '#2255CC', 'Community Moderator',       '🛡', 80),
    ('supporter',  'Supporter',  '#22AA55', 'Supporter des Projekts',    '♥', 50),
    ('beta',       'Beta',       '#AA44CC', 'Beta-Tester',               '🧪', 40),
    ('player',     'Player',     '#888888', 'Normaler Spieler',          '✦', 0)
  `).run();
}

// Standard-Admin anlegen falls noch keiner vorhanden
const adminCount = db.prepare('SELECT COUNT(*) as c FROM admins').get();
if (adminCount.c === 0) {
  const pw = bcrypt.hashSync(process.env.ADMIN_PASSWORD || 'admin123', 10);
  db.prepare('INSERT INTO admins (username, password) VALUES (?, ?)')
    .run('admin', pw);
  console.log('[Badge API] Standard-Admin erstellt: admin / admin123');
  console.log('[Badge API] Bitte Passwort sofort ändern!');
}

// ── Middleware ─────────────────────────────────────────────────────────────────
app.use(cors({ origin: process.env.CORS_ORIGIN || '*' }));
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ── Auth Middleware ────────────────────────────────────────────────────────────
function requireAuth(req, res, next) {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Nicht autorisiert' });
  }
  try {
    req.admin = jwt.verify(auth.slice(7), JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Token ungültig oder abgelaufen' });
  }
}

function audit(admin, action, target, detail) {
  db.prepare('INSERT INTO audit_log (admin, action, target, detail) VALUES (?,?,?,?)')
    .run(admin, action, target || null, detail || null);
}

// ══════════════════════════════════════════════════════════════════════════════
// PUBLIC API – wird vom Minecraft-Client abgefragt
// ══════════════════════════════════════════════════════════════════════════════

/**
 * GET /api/players/:uuid
 * Gibt Badge-Info für einen Spieler zurück.
 * Wird vom Mod jedes Mal abgefragt wenn ein Spieler gesehen wird.
 */
app.get('/api/players/:uuid', (req, res) => {
  const player = db.prepare(`
    SELECT p.uuid, p.username, b.name as badge_name, b.display, b.color, b.icon, b.priority
    FROM players p
    LEFT JOIN badges b ON p.badge_id = b.id
    WHERE p.uuid = ?
  `).get(req.params.uuid);

  if (!player) {
    // Unbekannter Spieler → Standard "player" Badge
    const defaultBadge = db.prepare("SELECT * FROM badges WHERE name = 'player'").get();
    return res.json({
      uuid: req.params.uuid,
      badge: defaultBadge || null,
      registered: false
    });
  }

  res.json({ ...player, registered: true });
});

/**
 * GET /api/badges/public
 * Liste aller Badges (für den Client zum Cachen).
 */
app.get('/api/badges/public', (req, res) => {
  const badges = db.prepare('SELECT id, name, display, color, icon, priority FROM badges ORDER BY priority DESC').all();
  res.json(badges);
});

// ══════════════════════════════════════════════════════════════════════════════
// AUTH
// ══════════════════════════════════════════════════════════════════════════════

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password)
    return res.status(400).json({ error: 'Fehlende Felder' });

  const admin = db.prepare('SELECT * FROM admins WHERE username = ?').get(username);
  if (!admin || !bcrypt.compareSync(password, admin.password))
    return res.status(401).json({ error: 'Ungültige Anmeldedaten' });

  const token = jwt.sign({ id: admin.id, username: admin.username }, JWT_SECRET, { expiresIn: '12h' });
  audit(username, 'LOGIN', null, 'Erfolgreich angemeldet');
  res.json({ token, username: admin.username });
});

app.post('/api/auth/change-password', requireAuth, (req, res) => {
  const { oldPassword, newPassword } = req.body;
  if (!oldPassword || !newPassword || newPassword.length < 8)
    return res.status(400).json({ error: 'Neues Passwort muss mindestens 8 Zeichen haben' });

  const admin = db.prepare('SELECT * FROM admins WHERE id = ?').get(req.admin.id);
  if (!bcrypt.compareSync(oldPassword, admin.password))
    return res.status(401).json({ error: 'Altes Passwort falsch' });

  db.prepare('UPDATE admins SET password = ? WHERE id = ?')
    .run(bcrypt.hashSync(newPassword, 10), req.admin.id);
  audit(req.admin.username, 'CHANGE_PASSWORD', null, null);
  res.json({ ok: true });
});

// ══════════════════════════════════════════════════════════════════════════════
// BADGE VERWALTUNG (Admin)
// ══════════════════════════════════════════════════════════════════════════════

app.get('/api/badges', requireAuth, (req, res) => {
  const badges = db.prepare('SELECT * FROM badges ORDER BY priority DESC').all();
  // Anzahl Spieler pro Badge
  const withCount = badges.map(b => ({
    ...b,
    playerCount: db.prepare('SELECT COUNT(*) as c FROM players WHERE badge_id = ?').get(b.id).c
  }));
  res.json(withCount);
});

app.post('/api/badges', requireAuth, (req, res) => {
  const { name, display, color, description, icon, priority } = req.body;
  if (!name || !display)
    return res.status(400).json({ error: 'name und display erforderlich' });

  try {
    const result = db.prepare(
      'INSERT INTO badges (name, display, color, description, icon, priority) VALUES (?,?,?,?,?,?)'
    ).run(name, display, color || '#888888', description || '', icon || '✦', priority || 0);

    audit(req.admin.username, 'CREATE_BADGE', name, `display=${display}`);
    res.status(201).json({ id: result.lastInsertRowid, ...req.body });
  } catch (e) {
    res.status(409).json({ error: 'Badge-Name existiert bereits' });
  }
});

app.put('/api/badges/:id', requireAuth, (req, res) => {
  const { display, color, description, icon, priority } = req.body;
  db.prepare(
    'UPDATE badges SET display=?, color=?, description=?, icon=?, priority=? WHERE id=?'
  ).run(display, color, description, icon, priority, req.params.id);
  audit(req.admin.username, 'UPDATE_BADGE', req.params.id, JSON.stringify(req.body));
  res.json({ ok: true });
});

app.delete('/api/badges/:id', requireAuth, (req, res) => {
  const badge = db.prepare('SELECT * FROM badges WHERE id = ?').get(req.params.id);
  if (!badge) return res.status(404).json({ error: 'Nicht gefunden' });
  if (badge.name === 'player') return res.status(400).json({ error: 'Standard-Badge kann nicht gelöscht werden' });

  // Spieler auf null setzen
  db.prepare('UPDATE players SET badge_id = NULL WHERE badge_id = ?').run(req.params.id);
  db.prepare('DELETE FROM badges WHERE id = ?').run(req.params.id);
  audit(req.admin.username, 'DELETE_BADGE', badge.name, null);
  res.json({ ok: true });
});

// ══════════════════════════════════════════════════════════════════════════════
// SPIELER VERWALTUNG (Admin)
// ══════════════════════════════════════════════════════════════════════════════

app.get('/api/players', requireAuth, (req, res) => {
  const search = req.query.search || '';
  const players = db.prepare(`
    SELECT p.uuid, p.username, p.note, p.added_by, p.added_at,
           b.id as badge_id, b.name as badge_name, b.display, b.color, b.icon
    FROM players p
    LEFT JOIN badges b ON p.badge_id = b.id
    WHERE p.username LIKE ? OR p.uuid LIKE ?
    ORDER BY p.added_at DESC
  `).all(`%${search}%`, `%${search}%`);
  res.json(players);
});

app.post('/api/players', requireAuth, (req, res) => {
  const { uuid, username, badge_id, note } = req.body;
  if (!uuid || !username)
    return res.status(400).json({ error: 'uuid und username erforderlich' });

  // UUID-Format validieren
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRegex.test(uuid))
    return res.status(400).json({ error: 'Ungültiges UUID-Format' });

  try {
    db.prepare(
      'INSERT INTO players (uuid, username, badge_id, added_by, note) VALUES (?,?,?,?,?)'
    ).run(uuid, username, badge_id || null, req.admin.username, note || '');

    audit(req.admin.username, 'ADD_PLAYER', uuid, `username=${username}, badge=${badge_id}`);
    res.status(201).json({ ok: true });
  } catch (e) {
    res.status(409).json({ error: 'Spieler bereits vorhanden' });
  }
});

app.put('/api/players/:uuid', requireAuth, (req, res) => {
  const { badge_id, note, username } = req.body;
  db.prepare('UPDATE players SET badge_id=?, note=?, username=? WHERE uuid=?')
    .run(badge_id || null, note || '', username, req.params.uuid);
  audit(req.admin.username, 'UPDATE_PLAYER', req.params.uuid,
    `badge=${badge_id}, username=${username}`);
  res.json({ ok: true });
});

app.delete('/api/players/:uuid', requireAuth, (req, res) => {
  const player = db.prepare('SELECT * FROM players WHERE uuid = ?').get(req.params.uuid);
  if (!player) return res.status(404).json({ error: 'Nicht gefunden' });
  db.prepare('DELETE FROM players WHERE uuid = ?').run(req.params.uuid);
  audit(req.admin.username, 'REMOVE_PLAYER', req.params.uuid, player.username);
  res.json({ ok: true });
});

// ── Audit Log ──────────────────────────────────────────────────────────────
app.get('/api/audit', requireAuth, (req, res) => {
  const log = db.prepare(
    'SELECT * FROM audit_log ORDER BY at DESC LIMIT 200'
  ).all();
  res.json(log);
});

// ── Stats ──────────────────────────────────────────────────────────────────
app.get('/api/stats', requireAuth, (req, res) => {
  res.json({
    players:  db.prepare('SELECT COUNT(*) as c FROM players').get().c,
    badges:   db.prepare('SELECT COUNT(*) as c FROM badges').get().c,
    admins:   db.prepare('SELECT COUNT(*) as c FROM admins').get().c,
    lastLog:  db.prepare('SELECT * FROM audit_log ORDER BY at DESC LIMIT 1').get()
  });
});

// ── SPA fallback ──────────────────────────────────────────────────────────
app.get('*', (_, res) =>
  res.sendFile(path.join(__dirname, 'public', 'index.html')));

// ── Start ──────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`[Badge API] ✔ Läuft auf http://localhost:${PORT}`);
});
