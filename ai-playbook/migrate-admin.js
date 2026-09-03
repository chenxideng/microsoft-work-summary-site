const crypto = require('crypto');
const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const SUPERADMIN_EMAIL = process.env.SUPERADMIN_EMAIL || 'superadmin@ai-playbook.local';
const SUPERADMIN_PASSWORD = process.env.SUPERADMIN_PASSWORD;

if (!SUPERADMIN_PASSWORD) {
  console.error('SUPERADMIN_PASSWORD is required');
  process.exit(1);
}

function scrypt(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => err ? reject(err) : resolve(key.toString('hex')));
  });
}

(async () => {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    multipleStatements: true,
    charset: 'utf8mb4'
  });

  const columnExists = async columnName => {
    const [rows] = await conn.execute(
      `SELECT COUNT(*) AS count FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'users' AND column_name = ?`,
      [columnName]
    );
    return rows[0].count > 0;
  };

  await conn.query(`ALTER TABLE users MODIFY COLUMN status ENUM('pending','active','disabled') NOT NULL DEFAULT 'pending'`);
  if (!(await columnExists('role'))) await conn.query(`ALTER TABLE users ADD COLUMN role ENUM('user','superadmin') NOT NULL DEFAULT 'user' AFTER status`);
  if (!(await columnExists('approved_by'))) await conn.query(`ALTER TABLE users ADD COLUMN approved_by BIGINT UNSIGNED NULL AFTER role`);
  if (!(await columnExists('approved_at'))) await conn.query(`ALTER TABLE users ADD COLUMN approved_at TIMESTAMP NULL AFTER approved_by`);

  await conn.query(`
    CREATE TABLE IF NOT EXISTS site_content_configs (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      config_key VARCHAR(80) NOT NULL,
      config_json JSON NOT NULL,
      updated_by BIGINT UNSIGNED NULL,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_site_content_configs_key (config_key),
      KEY idx_site_content_configs_updated_by (updated_by)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = await scrypt(SUPERADMIN_PASSWORD, salt);
  await conn.execute(
    `INSERT INTO users (email, password_hash, password_salt, display_name, company, title, partner_type, status, role, approved_at)
     VALUES (?, ?, ?, 'Super Admin', 'AI Playbook', 'Administrator', 'Admin', 'active', 'superadmin', UTC_TIMESTAMP())
     ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), password_salt = VALUES(password_salt), display_name = VALUES(display_name), company = VALUES(company), title = VALUES(title), partner_type = VALUES(partner_type), status = 'active', role = 'superadmin', approved_at = UTC_TIMESTAMP()`,
    [SUPERADMIN_EMAIL, passwordHash, salt]
  );

  const [rows] = await conn.execute('SELECT id, email, status, role FROM users WHERE email = ?', [SUPERADMIN_EMAIL]);
  console.log(JSON.stringify({ ok: true, superadmin: rows[0] }));
  await conn.end();
})().catch(err => {
  console.error(err);
  process.exit(1);
});
