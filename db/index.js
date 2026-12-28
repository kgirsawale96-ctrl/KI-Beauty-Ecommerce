const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const { sha256 } = require('../lib/auth');
const { seedCategories, seedProducts, seedBlogs } = require('./seed-data');

const DB_PATH = process.env.DB_PATH
  ? path.resolve(process.env.DB_PATH)
  : path.join(__dirname, '..', 'data', 'ki-beauty.sqlite');

let db = null;

function persist() {
  if (!db) return;
  const dir = path.dirname(DB_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const binary = db.export();
  const buffer = Buffer.from(binary);
  const tmpPath = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmpPath, buffer);
  fs.renameSync(tmpPath, DB_PATH);
}

function queryAll(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}

function queryOne(sql, params = []) {
  const rows = queryAll(sql, params);
  return rows.length > 0 ? rows[0] : null;
}

function runSql(sql, params = [], shouldPersist = true) {
  db.run(sql, params);
  const lastIdRow = queryOne('SELECT last_insert_rowid() AS id');
  const changesRow = queryOne('SELECT changes() AS changes');
  if (shouldPersist) persist();
  return {
    lastInsertRowid: lastIdRow ? Number(lastIdRow.id) : 0,
    changes: changesRow ? Number(changesRow.changes) : 0,
  };
}

function createSchema() {
  db.run('PRAGMA foreign_keys = ON;');

  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      contact TEXT NOT NULL,
      address TEXT NOT NULL,
      password TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      description TEXT DEFAULT '',
      image_url TEXT DEFAULT '',
      sort_order INTEGER DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      category_id INTEGER,
      price REAL NOT NULL,
      compare_price REAL,
      stock INTEGER NOT NULL DEFAULT 25,
      volume TEXT DEFAULT '30 ml',
      short_description TEXT DEFAULT '',
      description TEXT DEFAULT '',
      ingredients TEXT DEFAULT '',
      how_to_use TEXT DEFAULT '',
      badge TEXT DEFAULT '',
      image_url TEXT DEFAULT '',
      rating REAL DEFAULT 4.8,
      review_count INTEGER DEFAULT 24,
      is_featured INTEGER DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS blogs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      category TEXT DEFAULT 'Formulation Science',
      author TEXT DEFAULT 'Dr. Meera Nair, Cosmetic Chemist',
      excerpt TEXT NOT NULL,
      content TEXT NOT NULL,
      image_url TEXT NOT NULL,
      read_time TEXT DEFAULT '7 min read',
      meta_title TEXT,
      meta_description TEXT,
      meta_keywords TEXT,
      published_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_number TEXT UNIQUE NOT NULL,
      user_id INTEGER,
      customer_name TEXT NOT NULL,
      customer_email TEXT NOT NULL,
      customer_contact TEXT NOT NULL,
      shipping_address TEXT NOT NULL,
      payment_method TEXT DEFAULT 'COD',
      subtotal REAL NOT NULL,
      shipping REAL NOT NULL,
      total REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'Confirmed',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      product_id INTEGER,
      product_name TEXT NOT NULL,
      price REAL NOT NULL,
      quantity INTEGER NOT NULL,
      image_url TEXT DEFAULT '',
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS newsletter_subscribers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);
}

function seedIfNeeded() {
  // Always ensure admin account exists with exact requested credentials (SHA-256)
  const adminEmail = 'admin@gamil.com';
  const adminHash = sha256('Admin@123');
  const existingAdmin = queryOne('SELECT id FROM users WHERE LOWER(email) = ?', [adminEmail]);
  if (!existingAdmin) {
    runSql(
      `INSERT INTO users (name, email, contact, address, password, role)
       VALUES (?, ?, ?, ?, ?, 'admin')`,
      ['KI Store Admin', adminEmail, '9876543210', 'KI Beauty HQ, Indiranagar, Bengaluru', adminHash],
      false
    );
  }

  // Seed categories if empty
  const catCount = queryOne('SELECT COUNT(*) AS cnt FROM categories');
  if (!catCount || Number(catCount.cnt) === 0) {
    for (const c of seedCategories) {
      runSql(
        `INSERT OR IGNORE INTO categories (name, slug, description, image_url, sort_order)
         VALUES (?, ?, ?, ?, ?)`,
        [c.name, c.slug, c.description, c.image_url, c.sort_order],
        false
      );
    }
  }

  // Seed products if empty
  const prodCount = queryOne('SELECT COUNT(*) AS cnt FROM products');
  if (!prodCount || Number(prodCount.cnt) === 0) {
    const allCats = queryAll('SELECT id, slug FROM categories');
    const catMap = Object.fromEntries(allCats.map((c) => [c.slug, c.id]));
    for (const p of seedProducts) {
      runSql(
        `INSERT OR IGNORE INTO products
          (name, slug, category_id, price, compare_price, stock, volume, short_description,
           description, ingredients, how_to_use, badge, image_url, rating, review_count, is_featured)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          p.name,
          p.slug,
          catMap[p.category_slug] || null,
          p.price,
          p.compare_price,
          p.stock,
          p.volume,
          p.short_description,
          p.description,
          p.ingredients,
          p.how_to_use,
          p.badge,
          p.image_url,
          p.rating,
          p.review_count,
          p.is_featured,
        ],
        false
      );
    }
  }

  // Seed technical blogs if empty
  const blogCount = queryOne('SELECT COUNT(*) AS cnt FROM blogs');
  if (!blogCount || Number(blogCount.cnt) === 0) {
    for (const b of seedBlogs) {
      runSql(
        `INSERT OR IGNORE INTO blogs
          (title, slug, category, author, excerpt, content, image_url, read_time,
           meta_title, meta_description, meta_keywords, published_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          b.title,
          b.slug,
          b.category,
          b.author,
          b.excerpt,
          b.content,
          b.image_url,
          b.read_time,
          b.meta_title,
          b.meta_description,
          b.meta_keywords,
          b.published_at,
        ],
        false
      );
    }
  }

  persist();
}

async function initDatabase() {
  const SQL = await initSqlJs();
  const dir = path.dirname(DB_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  if (fs.existsSync(DB_PATH)) {
    const fileBuffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
  }
  createSchema();
  seedIfNeeded();
  return { DB_PATH };
}

module.exports = {
  initDatabase,
  queryAll,
  queryOne,
  runSql,
  persist,
  DB_PATH,
};
