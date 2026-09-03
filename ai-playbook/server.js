const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const mysql = require('mysql2/promise');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const app = express();
const PORT = Number(process.env.PORT || 8091);
const SESSION_COOKIE = 'ai_playbook_session';
const SESSION_DAYS = Number(process.env.SESSION_DAYS || 7);
const isProduction = process.env.NODE_ENV === 'production';

const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  namedPlaceholders: true,
  charset: 'utf8mb4'
});

app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));
app.use(express.urlencoded({ extended: false, limit: '64kb' }));

function parseCookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').map(part => {
    const idx = part.indexOf('=');
    if (idx < 0) return null;
    return [part.slice(0, idx).trim(), decodeURIComponent(part.slice(idx + 1).trim())];
  }).filter(Boolean));
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

function clientIp(req) {
  return (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').toString().split(',')[0].trim().slice(0, 45);
}

function scrypt(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => err ? reject(err) : resolve(key.toString('hex')));
  });
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = await scrypt(password, salt);
  return { salt, passwordHash };
}

async function verifyPassword(password, salt, expectedHash) {
  const actualHash = await scrypt(password, salt);
  const actual = Buffer.from(actualHash, 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function setSessionCookie(res, token, expiresAt) {
  const maxAge = Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
  const secure = isProduction ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`);
}

function clearSessionCookie(res) {
  const secure = isProduction ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
}

async function createSession(res, req, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await pool.execute(
    'INSERT INTO auth_sessions (user_id, session_hash, ip_address, user_agent, expires_at) VALUES (?, ?, ?, ?, ?)',
    [userId, tokenHash, clientIp(req), (req.headers['user-agent'] || '').slice(0, 512), expiresAt]
  );
  setSessionCookie(res, token, expiresAt);
}

async function logEvent(req, { userId = null, email = null, eventType, success, failureReason = null }) {
  await pool.execute(
    'INSERT INTO auth_events (user_id, email, event_type, success, failure_reason, ip_address, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [userId, email, eventType, success ? 1 : 0, failureReason, clientIp(req), (req.headers['user-agent'] || '').slice(0, 512)]
  );
}

async function getCurrentUser(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token) return null;
  const [rows] = await pool.execute(
    `SELECT u.id, u.email, u.display_name, u.company, u.title, u.phone, u.partner_type, u.status, u.role
     FROM auth_sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.session_hash = ? AND s.revoked_at IS NULL AND s.expires_at > UTC_TIMESTAMP() AND u.status = 'active'
     LIMIT 1`,
    [hashToken(token)]
  );
  return rows[0] || null;
}

async function requireAuth(req, res, next) {
  try {
    const user = await getCurrentUser(req);
    if (!user) return res.redirect('/login');
    req.user = user;
    return next();
  } catch (err) {
    next(err);
  }
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'superadmin') return res.status(403).json({ error: 'Admin access required.' });
  next();
}

function publicPage(fileName) {
  return fs.readFileSync(path.join(__dirname, fileName), 'utf8');
}

app.get('/healthz', async (_req, res, next) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.get('/login', async (req, res, next) => {
  try {
    const user = await getCurrentUser(req);
    if (user) return res.redirect('/#home');
    res.type('html').send(publicPage('login.html'));
  } catch (err) {
    next(err);
  }
});
app.get('/login.html', (_req, res) => res.redirect('/login'));

app.post('/api/register', async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const displayName = String(req.body.displayName || '').trim();
    const company = String(req.body.company || '').trim();
    const title = String(req.body.title || '').trim();
    const phone = String(req.body.phone || '').trim();
    const partnerType = String(req.body.partnerType || '').trim();

    if (!/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
    if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    if (!displayName || !company) return res.status(400).json({ error: 'Name and company are required.' });

    const { salt, passwordHash } = await hashPassword(password);
    const [result] = await pool.execute(
      `INSERT INTO users (email, password_hash, password_salt, display_name, company, title, phone, partner_type, status, role)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'user')`,
      [email, passwordHash, salt, displayName, company, title, phone, partnerType]
    );
    await logEvent(req, { userId: result.insertId, email, eventType: 'register', success: true });
    res.json({ ok: true, pendingApproval: true });
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') {
      const email = String(req.body.email || '').trim().toLowerCase();
      const [existingRows] = await pool.execute('SELECT status FROM users WHERE email = ? LIMIT 1', [email]);
      const status = existingRows[0] ? existingRows[0].status : null;
      await logEvent(req, { email, eventType: 'register', success: false, failureReason: `duplicate_email_${status || 'unknown'}` });
      if (status === 'pending') return res.status(409).json({ error: 'Your registration is still under admin review. Please wait for approval.' });
      if (status === 'disabled') return res.status(409).json({ error: 'Approval was not granted. Please register again with your company email.' });
      return res.status(409).json({ error: 'This email is already registered. Please sign in.' });
    }
    next(err);
  }
});

app.post('/api/login', async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const [rows] = await pool.execute('SELECT * FROM users WHERE email = ? LIMIT 1', [email]);
    const user = rows[0];
    if (!user || !(await verifyPassword(password, user.password_salt, user.password_hash))) {
      if (!user || user.role !== 'superadmin') await logEvent(req, { userId: user ? user.id : null, email, eventType: 'login', success: false, failureReason: 'invalid_credentials' });
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    if (user.status !== 'active') {
      if (user.role !== 'superadmin') await logEvent(req, { userId: user.id, email, eventType: 'login', success: false, failureReason: user.status });
      return res.status(403).json({ error: user.status === 'pending' ? 'Your registration is still under admin review. Please wait for approval.' : 'Approval was not granted. Please register again with your company email.' });
    }
    await pool.execute('UPDATE users SET last_login_at = UTC_TIMESTAMP(), last_login_ip = ? WHERE id = ?', [clientIp(req), user.id]);
    if (user.role !== 'superadmin') await logEvent(req, { userId: user.id, email, eventType: 'login', success: true });
    await createSession(res, req, user.id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.post('/api/logout', async (req, res, next) => {
  try {
    const token = parseCookies(req)[SESSION_COOKIE];
    if (token) {
      await pool.execute('UPDATE auth_sessions SET revoked_at = UTC_TIMESTAMP() WHERE session_hash = ?', [hashToken(token)]);
    }
    clearSessionCookie(res);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.get('/api/me', async (req, res, next) => {
  try {
    const user = await getCurrentUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated.' });
    res.json({ user });
  } catch (err) {
    next(err);
  }
});

app.get('/api/content-config', requireAuth, async (_req, res, next) => {
  try {
    const [rows] = await pool.execute('SELECT config_json FROM site_content_configs WHERE config_key = ? LIMIT 1', ['siteContent']);
    res.json({ config: rows[0] ? JSON.parse(rows[0].config_json) : {} });
  } catch (err) {
    next(err);
  }
});

app.get('/api/admin/users', requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    const [users] = await pool.execute(
      `SELECT id, email, display_name, company, title, phone, partner_type, status, role, created_at, last_login_at, last_login_ip
       FROM users ORDER BY FIELD(status,'pending','active','disabled'), created_at DESC`
    );
    res.json({ users });
  } catch (err) { next(err); }
});

app.patch('/api/admin/users/:id', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const userId = Number(req.params.id);
    const status = String(req.body.status || '');
    const role = String(req.body.role || '');
    if (!['pending','active','disabled'].includes(status)) return res.status(400).json({ error: 'Invalid status.' });
    if (role && !['user','superadmin'].includes(role)) return res.status(400).json({ error: 'Invalid role.' });
    if (role) await pool.execute('UPDATE users SET status = ?, role = ?, approved_by = ?, approved_at = IF(? = \'active\', UTC_TIMESTAMP(), approved_at) WHERE id = ?', [status, role, req.user.id, status, userId]);
    else await pool.execute('UPDATE users SET status = ?, approved_by = ?, approved_at = IF(? = \'active\', UTC_TIMESTAMP(), approved_at) WHERE id = ?', [status, req.user.id, status, userId]);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.get('/api/admin/events', requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    const [events] = await pool.execute(
      `SELECT e.id, e.user_id, e.email, e.event_type, e.success, e.failure_reason, e.ip_address, e.user_agent, e.created_at, u.display_name
       FROM auth_events e LEFT JOIN users u ON u.id = e.user_id
       ORDER BY e.created_at DESC LIMIT 200`
    );
    res.json({ events });
  } catch (err) { next(err); }
});

app.get('/api/admin/content-config', requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    const [rows] = await pool.execute('SELECT config_json, updated_at FROM site_content_configs WHERE config_key = ? LIMIT 1', ['siteContent']);
    res.json({ config: rows[0] ? JSON.parse(rows[0].config_json) : {}, updatedAt: rows[0] ? rows[0].updated_at : null });
  } catch (err) { next(err); }
});

app.put('/api/admin/content-config', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const config = req.body && typeof req.body.config === 'object' && req.body.config !== null ? req.body.config : null;
    if (!config) return res.status(400).json({ error: 'Config must be a JSON object.' });
    const text = JSON.stringify(config);
    await pool.execute(
      `INSERT INTO site_content_configs (config_key, config_json, updated_by)
       VALUES ('siteContent', ?, ?)
       ON DUPLICATE KEY UPDATE config_json = VALUES(config_json), updated_by = VALUES(updated_by), updated_at = UTC_TIMESTAMP()`,
      [text, req.user.id]
    );
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.use('/logos', requireAuth, express.static(path.join(__dirname, 'logos'), { index: false, maxAge: '1h' }));
app.use('/styles.css', requireAuth, express.static(path.join(__dirname, 'styles.css'), { maxAge: '1h' }));

app.get(['/', '/index.html'], requireAuth, (_req, res) => {
  res.type('html').send(publicPage('index.html'));
});

app.use((req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Not found.' });
  res.redirect('/');
});

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: 'Server error.' });
});

setInterval(() => {
  pool.execute('DELETE FROM auth_sessions WHERE expires_at < UTC_TIMESTAMP() - INTERVAL 7 DAY OR revoked_at < UTC_TIMESTAMP() - INTERVAL 7 DAY').catch(err => console.error(err));
}, 6 * 60 * 60 * 1000).unref();

app.listen(PORT, '127.0.0.1', () => {
  console.log(`AI Playbook auth server listening on 127.0.0.1:${PORT}`);
});
