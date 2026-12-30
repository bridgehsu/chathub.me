import initSqlJs from 'sql.js';
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
// require.resolve('sql.js') 指向 dist/sql-wasm.js，wasm 文件与其同目录
const SQL_WASM_DIR = path.dirname(require.resolve('sql.js'));

const DEFAULT_PLATFORMS = [
  { key: 'telegram', name: 'Telegram', color: '#229ED9', url: 'https://web.telegram.org' },
  { key: 'discord', name: 'Discord', color: '#5865F2', url: 'https://discord.com/app' },
  { key: 'whatsapp', name: 'WhatsApp', color: '#25D366', url: 'https://web.whatsapp.com' },
];

export class ChatHubDb {
  #db = null;
  #filePath = null;

  async init(filePath) {
    this.#filePath = filePath;
    const SQL = await initSqlJs({
      locateFile: (file) => path.join(SQL_WASM_DIR, file),
    });
    this.#db = new SQL.Database(fs.existsSync(filePath) ? fs.readFileSync(filePath) : undefined);
    this.#migrate();
    this.#seedPlatforms();
    this.#save();
  }

  #migrate() {
    this.#db.run(`
      CREATE TABLE IF NOT EXISTS platforms (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        key TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        color TEXT NOT NULL DEFAULT '#888',
        url TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        platform_id INTEGER NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
        label TEXT NOT NULL,
        note TEXT DEFAULT '',
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_accounts_platform ON accounts(platform_id);
      CREATE TABLE IF NOT EXISTS groups (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        platform_id INTEGER NOT NULL REFERENCES platforms(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_groups_platform ON groups(platform_id);
    `);

    // 增量迁移：旧库中的账号 group_id 为空，归入“未分组”
    const columns = new Set(this.#all('PRAGMA table_info(accounts)').map((c) => c.name));
    const additions = {
      group_id: 'INTEGER REFERENCES groups(id) ON DELETE SET NULL',
      proxy_type: "TEXT NOT NULL DEFAULT ''",
      proxy_host: "TEXT NOT NULL DEFAULT ''",
      proxy_port: 'INTEGER NOT NULL DEFAULT 0',
      proxy_username: "TEXT NOT NULL DEFAULT ''",
      proxy_password: "TEXT NOT NULL DEFAULT ''",
      proxy_version: 'INTEGER NOT NULL DEFAULT 0',
    };
    for (const [name, def] of Object.entries(additions)) {
      if (!columns.has(name)) this.#db.run(`ALTER TABLE accounts ADD COLUMN ${name} ${def}`);
    }
  }

  #all(sql, params = []) {
    const stmt = this.#db.prepare(sql);
    stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    stmt.free();
    return rows;
  }

  #insert(sql, params) {
    this.#db.run(sql, params);
    const id = this.#all('SELECT last_insert_rowid() AS id')[0].id;
    this.#save();
    return id;
  }

  #seedPlatforms() {
    const stmt = this.#db.prepare('SELECT COUNT(*) AS c FROM platforms');
    stmt.step();
    const count = stmt.getAsObject().c;
    stmt.free();
    if (count > 0) return;
    DEFAULT_PLATFORMS.forEach((p, i) => {
      this.#db.run('INSERT INTO platforms (key, name, color, url, sort_order) VALUES (?, ?, ?, ?, ?)', [
        p.key, p.name, p.color, p.url, i,
      ]);
    });
  }

  #save() {
    if (!this.#filePath) return;
    const data = this.#db.export();
    fs.writeFileSync(this.#filePath, Buffer.from(data));
  }

  listPlatforms() {
    const res = this.#db.exec('SELECT * FROM platforms ORDER BY sort_order, id');
    return res.length ? res[0].values.map((row) => this.#rowToObj(res[0].columns, row)) : [];
  }

  getPlatform(id) {
    return this.#all('SELECT * FROM platforms WHERE id = ?', [id])[0] ?? null;
  }

  listGroups() {
    return this.#all('SELECT * FROM groups ORDER BY platform_id, sort_order, id');
  }

  getGroup(id) {
    return this.#all('SELECT * FROM groups WHERE id = ?', [id])[0] ?? null;
  }

  #checkGroupName(platformId, name, exceptId = 0) {
    const clean = String(name ?? '').trim();
    if (!clean) throw new Error('请输入分组名称');
    if (clean.length > 40) throw new Error('分组名称不能超过 40 个字');
    const dup = this.#all(
      'SELECT id FROM groups WHERE platform_id = ? AND name = ? COLLATE NOCASE AND id != ?',
      [platformId, clean, exceptId],
    );
    if (dup.length) throw new Error('该平台下已有同名分组');
    return clean;
  }

  addGroup(platformId, name) {
    if (!this.getPlatform(platformId)) throw new Error('平台不存在');
    const clean = this.#checkGroupName(platformId, name);
    return this.#insert('INSERT INTO groups (platform_id, name) VALUES (?, ?)', [platformId, clean]);
  }

  renameGroup(id, name) {
    const group = this.getGroup(id);
    if (!group) throw new Error('分组不存在');
    const clean = this.#checkGroupName(group.platform_id, name, id);
    this.#db.run('UPDATE groups SET name = ? WHERE id = ?', [clean, id]);
    this.#save();
  }

  // 删除分组时保留账号，移到“未分组”
  deleteGroup(id) {
    this.#db.run('UPDATE accounts SET group_id = NULL WHERE group_id = ?', [id]);
    this.#db.run('DELETE FROM groups WHERE id = ?', [id]);
    this.#save();
  }

  #accountRows(where = '', params = []) {
    return this.#all(`
      SELECT a.*, g.name AS group_name,
        p.key AS platform_key, p.name AS platform_name, p.color AS platform_color, p.url AS platform_url
      FROM accounts a
      JOIN platforms p ON p.id = a.platform_id
      LEFT JOIN groups g ON g.id = a.group_id
      ${where}
      ORDER BY p.sort_order, a.sort_order, a.id
    `, params);
  }

  // 返回给渲染层的数据不包含代理密码
  listAccounts() {
    return this.#accountRows().map((row) => {
      const { proxy_type, proxy_host, proxy_port, proxy_username, proxy_password, ...rest } = row;
      return {
        ...rest,
        proxy: proxy_type
          ? {
              type: proxy_type,
              host: proxy_host,
              port: proxy_port,
              username: proxy_username,
              hasPassword: !!proxy_password,
            }
          : null,
      };
    });
  }

  // 仅供主进程使用，proxy_password 为密文
  getAccountRaw(id) {
    return this.#accountRows('WHERE a.id = ?', [id])[0] ?? null;
  }

  listAccountsRaw() {
    return this.#accountRows();
  }

  #checkGroup(platformId, groupId) {
    if (groupId === null || groupId === undefined) return null;
    const group = this.getGroup(groupId);
    if (!group || group.platform_id !== platformId) throw new Error('所选分组不存在');
    return group.id;
  }

  #writeProxy(id, proxy) {
    this.#db.run(
      `UPDATE accounts SET proxy_type = ?, proxy_host = ?, proxy_port = ?, proxy_username = ?,
        proxy_password = ?, proxy_version = proxy_version + 1 WHERE id = ?`,
      proxy
        ? [proxy.type, proxy.host, proxy.port, proxy.username, proxy.encryptedPassword, id]
        : ['', '', 0, '', '', id],
    );
  }

  #resolveGroup(platformId, groupId, newGroupName) {
    if (newGroupName === undefined) return this.#checkGroup(platformId, groupId);
    const clean = this.#checkGroupName(platformId, newGroupName);
    this.#db.run('INSERT INTO groups (platform_id, name) VALUES (?, ?)', [platformId, clean]);
    return this.#all('SELECT last_insert_rowid() AS id')[0].id;
  }

  addAccount(platformId, label, note = '', { groupId = null, newGroupName, proxy = null } = {}) {
    if (!this.getPlatform(platformId)) throw new Error('平台不存在');
    const gid = this.#resolveGroup(platformId, groupId, newGroupName);
    this.#db.run('INSERT INTO accounts (platform_id, label, note, group_id) VALUES (?, ?, ?, ?)', [
      platformId, label, note, gid,
    ]);
    const id = this.#all('SELECT last_insert_rowid() AS id')[0].id;
    if (proxy) this.#writeProxy(id, proxy);
    this.#save();
    return id;
  }

  updateAccount(id, { label, note, sortOrder, groupId, newGroupName, proxy } = {}) {
    const account = this.getAccountRaw(id);
    if (!account) throw new Error('账号不存在');
    const gid = groupId === undefined && newGroupName === undefined
      ? undefined
      : this.#resolveGroup(account.platform_id, groupId, newGroupName);
    if (label !== undefined) this.#db.run('UPDATE accounts SET label = ? WHERE id = ?', [label, id]);
    if (note !== undefined) this.#db.run('UPDATE accounts SET note = ? WHERE id = ?', [note, id]);
    if (sortOrder !== undefined) this.#db.run('UPDATE accounts SET sort_order = ? WHERE id = ?', [sortOrder, id]);
    if (gid !== undefined) this.#db.run('UPDATE accounts SET group_id = ? WHERE id = ?', [gid, id]);
    if (proxy !== undefined) this.#writeProxy(id, proxy);
    this.#save();
  }

  deleteAccount(id) {
    this.#db.run('DELETE FROM accounts WHERE id = ?', [id]);
    this.#save();
  }

  close() {
    this.#db?.close();
    this.#db = null;
  }

  #rowToObj(columns, values) {
    return Object.fromEntries(columns.map((c, i) => [c, values[i]]));
  }
}
