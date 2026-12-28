require('dotenv').config();
const fs = require('fs');
const path = require('path');
const express = require('express');
const compression = require('compression');
const helmet = require('helmet');
const multer = require('multer');
const { initDatabase, queryAll, queryOne, runSql } = require('./db');
const {
  sha256,
  timingSafeHexEqual,
  setSessionCookie,
  clearSessionCookie,
  getSessionUser,
  requireAuth,
  requireAdmin,
} = require('./lib/auth');
const { escapeHtml, getBaseUrl, slugify, buildMetaTags, injectSeo } = require('./lib/seo');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const VIEWS_DIR = path.join(__dirname, 'views');
const PUBLIC_DIR = path.join(__dirname, 'public');
const UPLOAD_DIR = path.join(PUBLIC_DIR, 'uploads');

if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

// Trust Render's reverse proxy for accurate HTTPS/host headers
app.set('trust proxy', 1);

app.use(compression());
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'https:', 'http:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// File upload configuration for Admin product/category images
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '.jpg').toLowerCase();
    const safeExt = ['.jpg', '.jpeg', '.png', '.webp', '.svg', '.gif'].includes(ext) ? ext : '.jpg';
    const unique = `ki-${Date.now()}-${Math.round(Math.random() * 1e6)}${safeExt}`;
    cb(null, unique);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype && file.mimetype.startsWith('image/')) {
      return cb(null, true);
    }
    return cb(new Error('Only image files are allowed.'));
  },
});

// Static assets with smart caching
app.use(
  express.static(PUBLIC_DIR, {
    maxAge: process.env.NODE_ENV === 'production' ? '7d' : 0,
    etag: true,
    index: false,
  })
);

function readView(filename) {
  return fs.readFileSync(path.join(VIEWS_DIR, filename), 'utf8');
}

function safeImageUrl(url, fallback = '/images/cat-skincare.jpg') {
  if (!url || typeof url !== 'string') return fallback;
  const trimmed = url.trim();
  if (trimmed.startsWith('/') || trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return trimmed;
  }
  return fallback;
}

function validateContact(contact) {
  const digits = String(contact || '').replace(/\D/g, '');
  if (!digits || digits.length < 7 || digits.length > 10) {
    return { ok: false, error: 'Contact number must contain digits only (maximum 10 digits).' };
  }
  return { ok: true, value: digits };
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

// =========================================================================
// HEALTH CHECK (Render zero-downtime deployment probe)
// =========================================================================
app.get('/api/health', (_req, res) => {
  const productCount = queryOne('SELECT COUNT(*) AS cnt FROM products');
  const categoryCount = queryOne('SELECT COUNT(*) AS cnt FROM categories');
  res.json({
    status: 'ok',
    service: 'KI Beauty & Personal Care',
    timestamp: new Date().toISOString(),
    products: productCount ? productCount.cnt : 0,
    categories: categoryCount ? categoryCount.cnt : 0,
  });
});

// =========================================================================
// AUTHENTICATION API (User + Admin with SHA-256)
// =========================================================================
app.get('/api/auth/me', (req, res) => {
  const session = getSessionUser(req);
  if (!session) return res.json({ user: null });
  const user = queryOne(
    'SELECT id, name, email, contact, address, role, created_at FROM users WHERE id = ?',
    [session.uid]
  );
  if (!user) {
    clearSessionCookie(res);
    return res.json({ user: null });
  }
  return res.json({ user });
});

app.post('/api/auth/register', (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const address = String(req.body.address || '').trim();
    const password = String(req.body.password || '');
    const contactCheck = validateContact(req.body.contact);

    if (name.length < 2) return res.status(400).json({ error: 'Please enter your full name.' });
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
    if (!contactCheck.ok) return res.status(400).json({ error: contactCheck.error });
    if (address.length < 5) return res.status(400).json({ error: 'Please enter a complete delivery address.' });
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }

    const exists = queryOne('SELECT id FROM users WHERE LOWER(email) = ?', [email]);
    if (exists) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const passwordHash = sha256(password);
    const result = runSql(
      `INSERT INTO users (name, email, contact, address, password, role)
       VALUES (?, ?, ?, ?, ?, 'user')`,
      [name, email, contactCheck.value, address, passwordHash]
    );

    const newUser = queryOne(
      'SELECT id, name, email, contact, address, role, created_at FROM users WHERE id = ?',
      [result.lastInsertRowid]
    );
    setSessionCookie(res, newUser);
    return res.status(201).json({ user: newUser, message: 'Welcome to KI Beauty! Account created.' });
  } catch (err) {
    console.error('Register error:', err);
    return res.status(500).json({ error: 'Unable to create account right now.' });
  }
});

app.post('/api/auth/login', (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const userRow = queryOne(
      'SELECT id, name, email, contact, address, password, role, created_at FROM users WHERE LOWER(email) = ?',
      [email]
    );
    if (!userRow) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const incomingHash = sha256(password);
    if (!timingSafeHexEqual(userRow.password, incomingHash)) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const user = {
      id: userRow.id,
      name: userRow.name,
      email: userRow.email,
      contact: userRow.contact,
      address: userRow.address,
      role: userRow.role,
      created_at: userRow.created_at,
    };
    setSessionCookie(res, user);
    return res.json({ user, message: `Welcome back, ${user.name}!` });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ error: 'Unable to sign in right now.' });
  }
});

app.post('/api/auth/logout', (_req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true, message: 'Signed out successfully.' });
});

app.put('/api/auth/profile', requireAuth, (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const address = String(req.body.address || '').trim();
    const contactCheck = validateContact(req.body.contact);

    if (name.length < 2) return res.status(400).json({ error: 'Name must be at least 2 characters.' });
    if (!contactCheck.ok) return res.status(400).json({ error: contactCheck.error });
    if (address.length < 5) return res.status(400).json({ error: 'Address must be at least 5 characters.' });

    runSql('UPDATE users SET name = ?, contact = ?, address = ? WHERE id = ?', [
      name,
      contactCheck.value,
      address,
      req.user.uid,
    ]);

    const updated = queryOne(
      'SELECT id, name, email, contact, address, role, created_at FROM users WHERE id = ?',
      [req.user.uid]
    );
    setSessionCookie(res, updated);
    return res.json({ user: updated, message: 'Profile updated successfully.' });
  } catch (err) {
    console.error('Profile update error:', err);
    return res.status(500).json({ error: 'Could not update profile.' });
  }
});

// =========================================================================
// PUBLIC CATALOG API
// =========================================================================
app.get('/api/categories', (_req, res) => {
  const categories = queryAll(`
    SELECT c.*, COUNT(p.id) AS product_count
    FROM categories c
    LEFT JOIN products p ON p.category_id = c.id
    GROUP BY c.id
    ORDER BY c.sort_order ASC, c.name ASC
  `);
  res.json({ categories });
});

app.get('/api/products', (req, res) => {
  const { category, search, featured, sort } = req.query;
  const conditions = [];
  const params = [];

  if (category && category !== 'all') {
    if (/^\d+$/.test(String(category))) {
      conditions.push('p.category_id = ?');
      params.push(Number(category));
    } else {
      conditions.push('c.slug = ?');
      params.push(String(category).trim().toLowerCase());
    }
  }

  if (featured === '1' || featured === 'true') {
    conditions.push('p.is_featured = 1');
  }

  if (search && String(search).trim()) {
    const q = `%${String(search).trim().toLowerCase()}%`;
    conditions.push(
      '(LOWER(p.name) LIKE ? OR LOWER(p.short_description) LIKE ? OR LOWER(p.ingredients) LIKE ? OR LOWER(COALESCE(c.name, \'\')) LIKE ?)'
    );
    params.push(q, q, q, q);
  }

  let orderBy = 'p.is_featured DESC, p.created_at DESC, p.id DESC';
  if (sort === 'price_asc') orderBy = 'p.price ASC';
  else if (sort === 'price_desc') orderBy = 'p.price DESC';
  else if (sort === 'newest') orderBy = 'p.id DESC';
  else if (sort === 'rating') orderBy = 'p.rating DESC, p.review_count DESC';

  const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const products = queryAll(
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     ${whereClause}
     ORDER BY ${orderBy}`,
    params
  );

  res.json({ products });
});

app.get('/api/products/:slugOrId', (req, res) => {
  const key = String(req.params.slugOrId).trim();
  const isNum = /^\d+$/.test(key);
  const product = queryOne(
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     WHERE ${isNum ? 'p.id = ?' : 'p.slug = ?'}`,
    [isNum ? Number(key) : key]
  );
  if (!product) return res.status(404).json({ error: 'Product not found.' });

  const related = queryAll(
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     WHERE p.id != ? AND (p.category_id = ? OR ? IS NULL)
     ORDER BY p.is_featured DESC, p.rating DESC
     LIMIT 4`,
    [product.id, product.category_id, product.category_id]
  );
  return res.json({ product, related });
});

// =========================================================================
// PUBLIC BLOGS API
// =========================================================================
app.get('/api/blogs', (_req, res) => {
  const blogs = queryAll(
    `SELECT id, title, slug, category, author, excerpt, image_url, read_time,
            meta_title, meta_description, meta_keywords, published_at
     FROM blogs
     ORDER BY published_at DESC, id DESC`
  );
  res.json({ blogs });
});

app.get('/api/blogs/:slug', (req, res) => {
  const blog = queryOne('SELECT * FROM blogs WHERE slug = ?', [req.params.slug]);
  if (!blog) return res.status(404).json({ error: 'Article not found.' });
  const related = queryAll(
    `SELECT id, title, slug, category, excerpt, image_url, read_time, published_at
     FROM blogs WHERE slug != ? ORDER BY published_at DESC LIMIT 2`,
    [blog.slug]
  );
  return res.json({ blog, related });
});

// =========================================================================
// NEWSLETTER & ORDERS API
// =========================================================================
app.post('/api/newsletter', (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  if (!isValidEmail(email)) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }
  const existing = queryOne('SELECT id FROM newsletter_subscribers WHERE email = ?', [email]);
  if (existing) {
    return res.json({ message: 'You are already subscribed to KI Lab Notes.' });
  }
  runSql('INSERT INTO newsletter_subscribers (email) VALUES (?)', [email]);
  return res.status(201).json({ message: 'Welcome to KI Lab Notes — enjoy 10% off your first ritual.' });
});

app.post('/api/orders', (req, res) => {
  try {
    const session = getSessionUser(req);
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    const customerName = String(req.body.customer_name || '').trim();
    const customerEmail = String(req.body.customer_email || '').trim().toLowerCase();
    const shippingAddress = String(req.body.shipping_address || '').trim();
    const paymentMethod = ['COD', 'UPI', 'Card'].includes(req.body.payment_method)
      ? req.body.payment_method
      : 'COD';
    const contactCheck = validateContact(req.body.customer_contact);

    if (!items.length) return res.status(400).json({ error: 'Your shopping bag is empty.' });
    if (customerName.length < 2) return res.status(400).json({ error: 'Please provide your full name.' });
    if (!isValidEmail(customerEmail)) return res.status(400).json({ error: 'Please provide a valid email.' });
    if (!contactCheck.ok) return res.status(400).json({ error: contactCheck.error });
    if (shippingAddress.length < 5) {
      return res.status(400).json({ error: 'Please enter your complete shipping address.' });
    }

    // Recompute prices server-side from SQLite (never trust client prices)
    let subtotal = 0;
    const verifiedItems = [];
    for (const item of items) {
      const qty = Math.max(1, Math.min(50, Math.floor(Number(item.quantity) || 1)));
      const product = queryOne('SELECT id, name, price, image_url FROM products WHERE id = ?', [
        Number(item.id),
      ]);
      if (!product) continue;
      subtotal += Number(product.price) * qty;
      verifiedItems.push({
        product_id: product.id,
        product_name: product.name,
        price: Number(product.price),
        quantity: qty,
        image_url: product.image_url || '',
      });
    }

    if (!verifiedItems.length) {
      return res.status(400).json({ error: 'No valid products found in your bag.' });
    }

    const shipping = subtotal >= 999 ? 0 : 99;
    const total = subtotal + shipping;
    const orderNumber = `KI-${Date.now().toString(36).toUpperCase().slice(-6)}-${Math.floor(
      100 + Math.random() * 900
    )}`;

    const orderResult = runSql(
      `INSERT INTO orders
        (order_number, user_id, customer_name, customer_email, customer_contact,
         shipping_address, payment_method, subtotal, shipping, total, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Confirmed')`,
      [
        orderNumber,
        session ? session.uid : null,
        customerName,
        customerEmail,
        contactCheck.value,
        shippingAddress,
        paymentMethod,
        subtotal,
        shipping,
        total,
      ]
    );

    const orderId = orderResult.lastInsertRowid;
    for (const vi of verifiedItems) {
      runSql(
        `INSERT INTO order_items (order_id, product_id, product_name, price, quantity, image_url)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [orderId, vi.product_id, vi.product_name, vi.price, vi.quantity, vi.image_url]
      );
    }

    return res.status(201).json({
      message: 'Order placed successfully!',
      order: {
        id: orderId,
        order_number: orderNumber,
        subtotal,
        shipping,
        total,
        status: 'Confirmed',
        items: verifiedItems,
      },
    });
  } catch (err) {
    console.error('Order create error:', err);
    return res.status(500).json({ error: 'Unable to place order right now.' });
  }
});

app.get('/api/orders/mine', requireAuth, (req, res) => {
  const orders = queryAll(
    'SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC, id DESC',
    [req.user.uid]
  );
  const enriched = orders.map((order) => ({
    ...order,
    items: queryAll('SELECT * FROM order_items WHERE order_id = ?', [order.id]),
  }));
  res.json({ orders: enriched });
});

// =========================================================================
// ADMIN API (Protected — email: admin@gamil.com, role: admin)
// =========================================================================
app.get('/api/admin/overview', requireAdmin, (_req, res) => {
  const stats = {
    categories: queryOne('SELECT COUNT(*) AS cnt FROM categories').cnt,
    products: queryOne('SELECT COUNT(*) AS cnt FROM products').cnt,
    users: queryOne("SELECT COUNT(*) AS cnt FROM users WHERE role = 'user'").cnt,
    orders: queryOne('SELECT COUNT(*) AS cnt FROM orders').cnt,
    blogs: queryOne('SELECT COUNT(*) AS cnt FROM blogs').cnt,
    revenue: queryOne('SELECT COALESCE(SUM(total), 0) AS sum FROM orders').sum,
  };
  res.json({ stats });
});

// Upload image endpoint for Admin
app.post('/api/admin/upload', requireAdmin, upload.single('image'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Please select an image file.' });
  return res.status(201).json({ url: `/uploads/${req.file.filename}` });
});

// 1. ADD CATEGORY
app.post('/api/admin/categories', requireAdmin, (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const description = String(req.body.description || '').trim();
    const imageUrl = safeImageUrl(req.body.image_url, '/images/cat-skincare.jpg');
    const sortOrder = Number.isFinite(Number(req.body.sort_order))
      ? Number(req.body.sort_order)
      : 0;

    if (name.length < 2) return res.status(400).json({ error: 'Category name is required.' });
    const slug = slugify(req.body.slug || name);
    const dup = queryOne('SELECT id FROM categories WHERE LOWER(name) = LOWER(?) OR slug = ?', [
      name,
      slug,
    ]);
    if (dup) return res.status(409).json({ error: 'A category with that name already exists.' });

    const result = runSql(
      `INSERT INTO categories (name, slug, description, image_url, sort_order)
       VALUES (?, ?, ?, ?, ?)`,
      [name, slug, description, imageUrl, sortOrder]
    );
    const category = queryOne('SELECT * FROM categories WHERE id = ?', [result.lastInsertRowid]);
    return res.status(201).json({ category, message: `Category "${name}" added.` });
  } catch (err) {
    console.error('Add category error:', err);
    return res.status(500).json({ error: 'Could not add category.' });
  }
});

// 2. UPDATE CATEGORY
app.put('/api/admin/categories/:id', requireAdmin, (req, res) => {
  try {
    const id = Number(req.params.id);
    const existing = queryOne('SELECT * FROM categories WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ error: 'Category not found.' });

    const name = String(req.body.name ?? existing.name).trim();
    const description = String(req.body.description ?? existing.description).trim();
    const imageUrl = safeImageUrl(req.body.image_url ?? existing.image_url, existing.image_url);
    const sortOrder =
      req.body.sort_order !== undefined && req.body.sort_order !== ''
        ? Number(req.body.sort_order)
        : existing.sort_order;
    const slug = slugify(req.body.slug || name);

    if (name.length < 2) return res.status(400).json({ error: 'Category name is required.' });
    const dup = queryOne(
      'SELECT id FROM categories WHERE id != ? AND (LOWER(name) = LOWER(?) OR slug = ?)',
      [id, name, slug]
    );
    if (dup) return res.status(409).json({ error: 'Another category already uses that name.' });

    runSql(
      `UPDATE categories SET name = ?, slug = ?, description = ?, image_url = ?, sort_order = ?
       WHERE id = ?`,
      [name, slug, description, imageUrl, Number.isFinite(sortOrder) ? sortOrder : 0, id]
    );
    const updated = queryOne('SELECT * FROM categories WHERE id = ?', [id]);
    return res.json({ category: updated, message: `Category "${name}" updated.` });
  } catch (err) {
    console.error('Update category error:', err);
    return res.status(500).json({ error: 'Could not update category.' });
  }
});

// 3. DELETE CATEGORY (optional reassignTo category id)
app.delete('/api/admin/categories/:id', requireAdmin, (req, res) => {
  try {
    const id = Number(req.params.id);
    const existing = queryOne('SELECT * FROM categories WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ error: 'Category not found.' });

    const reassignTo = req.query.reassignTo ? Number(req.query.reassignTo) : null;
    if (reassignTo && reassignTo !== id) {
      const target = queryOne('SELECT id FROM categories WHERE id = ?', [reassignTo]);
      if (target) {
        runSql('UPDATE products SET category_id = ? WHERE category_id = ?', [reassignTo, id]);
      } else {
        runSql('UPDATE products SET category_id = NULL WHERE category_id = ?', [id]);
      }
    } else {
      runSql('UPDATE products SET category_id = NULL WHERE category_id = ?', [id]);
    }

    runSql('DELETE FROM categories WHERE id = ?', [id]);
    return res.json({ ok: true, message: `Category "${existing.name}" deleted.` });
  } catch (err) {
    console.error('Delete category error:', err);
    return res.status(500).json({ error: 'Could not delete category.' });
  }
});

// 4. CHANGE / REASSIGN PRODUCT CATEGORY (Single or Bulk)
app.patch('/api/admin/products/:id/category', requireAdmin, (req, res) => {
  try {
    const productId = Number(req.params.id);
    const rawCat = req.body.category_id;
    const categoryId = rawCat === null || rawCat === '' ? null : Number(rawCat);

    const product = queryOne('SELECT id, name FROM products WHERE id = ?', [productId]);
    if (!product) return res.status(404).json({ error: 'Product not found.' });

    if (categoryId !== null) {
      const cat = queryOne('SELECT id, name FROM categories WHERE id = ?', [categoryId]);
      if (!cat) return res.status(400).json({ error: 'Selected category does not exist.' });
    }

    runSql('UPDATE products SET category_id = ? WHERE id = ?', [categoryId, productId]);
    const updated = queryOne(
      `SELECT p.*, c.name AS category_name, c.slug AS category_slug
       FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = ?`,
      [productId]
    );
    return res.json({
      product: updated,
      message: `Moved "${product.name}" to ${updated.category_name || 'Uncategorized'}.`,
    });
  } catch (err) {
    console.error('Change category error:', err);
    return res.status(500).json({ error: 'Could not change product category.' });
  }
});

app.post('/api/admin/categories/reassign-bulk', requireAdmin, (req, res) => {
  try {
    const fromId = Number(req.body.from_category_id);
    const toRaw = req.body.to_category_id;
    const toId = toRaw === null || toRaw === '' ? null : Number(toRaw);

    if (!Number.isFinite(fromId)) {
      return res.status(400).json({ error: 'Please select a source category.' });
    }
    if (toId !== null && !queryOne('SELECT id FROM categories WHERE id = ?', [toId])) {
      return res.status(400).json({ error: 'Target category does not exist.' });
    }

    const result = runSql('UPDATE products SET category_id = ? WHERE category_id = ?', [
      toId,
      fromId,
    ]);
    return res.json({
      ok: true,
      moved: result.changes,
      message: `Moved ${result.changes} item(s) to the new category.`,
    });
  } catch (err) {
    console.error('Bulk reassign error:', err);
    return res.status(500).json({ error: 'Could not reassign items.' });
  }
});

// 5. ADD PRODUCT / ITEM & PRICE
app.post('/api/admin/products', requireAdmin, (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const price = Number(req.body.price);
    const comparePrice =
      req.body.compare_price !== '' && req.body.compare_price !== undefined && req.body.compare_price !== null
        ? Number(req.body.compare_price)
        : null;
    const stock = Number.isFinite(Number(req.body.stock)) ? Math.max(0, Math.floor(Number(req.body.stock))) : 25;
    const categoryId =
      req.body.category_id === '' || req.body.category_id === null || req.body.category_id === undefined
        ? null
        : Number(req.body.category_id);
    const volume = String(req.body.volume || '30 ml').trim();
    const shortDescription = String(req.body.short_description || '').trim();
    const description = String(req.body.description || shortDescription).trim();
    const ingredients = String(req.body.ingredients || '').trim();
    const howToUse = String(req.body.how_to_use || '').trim();
    const badge = String(req.body.badge || '').trim();
    const imageUrl = safeImageUrl(req.body.image_url, '/images/prod-serum.jpg');
    const isFeatured = req.body.is_featured ? 1 : 0;

    if (name.length < 2) return res.status(400).json({ error: 'Product name is required.' });
    if (!Number.isFinite(price) || price <= 0) {
      return res.status(400).json({ error: 'Please enter a valid price greater than 0.' });
    }

    let slug = slugify(name);
    if (queryOne('SELECT id FROM products WHERE slug = ?', [slug])) {
      slug = `${slug}-${Date.now().toString(36).slice(-4)}`;
    }

    const result = runSql(
      `INSERT INTO products
        (name, slug, category_id, price, compare_price, stock, volume, short_description,
         description, ingredients, how_to_use, badge, image_url, is_featured)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        name,
        slug,
        categoryId,
        price,
        comparePrice && comparePrice > 0 ? comparePrice : null,
        stock,
        volume,
        shortDescription,
        description,
        ingredients,
        howToUse,
        badge,
        imageUrl,
        isFeatured,
      ]
    );

    const product = queryOne(
      `SELECT p.*, c.name AS category_name, c.slug AS category_slug
       FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = ?`,
      [result.lastInsertRowid]
    );
    return res.status(201).json({ product, message: `Product "${name}" added.` });
  } catch (err) {
    console.error('Add product error:', err);
    return res.status(500).json({ error: 'Could not add product.' });
  }
});

// UPDATE PRODUCT (including price, stock, category)
app.put('/api/admin/products/:id', requireAdmin, (req, res) => {
  try {
    const id = Number(req.params.id);
    const existing = queryOne('SELECT * FROM products WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ error: 'Product not found.' });

    const name = String(req.body.name ?? existing.name).trim();
    const price = req.body.price !== undefined ? Number(req.body.price) : Number(existing.price);
    const comparePrice =
      req.body.compare_price !== undefined
        ? req.body.compare_price === '' || req.body.compare_price === null
          ? null
          : Number(req.body.compare_price)
        : existing.compare_price;
    const stock =
      req.body.stock !== undefined
        ? Math.max(0, Math.floor(Number(req.body.stock)))
        : existing.stock;
    const categoryId =
      req.body.category_id !== undefined
        ? req.body.category_id === '' || req.body.category_id === null
          ? null
          : Number(req.body.category_id)
        : existing.category_id;
    const volume = String(req.body.volume ?? existing.volume).trim();
    const shortDescription = String(req.body.short_description ?? existing.short_description).trim();
    const description = String(req.body.description ?? existing.description).trim();
    const ingredients = String(req.body.ingredients ?? existing.ingredients).trim();
    const howToUse = String(req.body.how_to_use ?? existing.how_to_use).trim();
    const badge = String(req.body.badge ?? existing.badge).trim();
    const imageUrl = safeImageUrl(req.body.image_url ?? existing.image_url, existing.image_url);
    const isFeatured =
      req.body.is_featured !== undefined ? (req.body.is_featured ? 1 : 0) : existing.is_featured;

    if (name.length < 2) return res.status(400).json({ error: 'Product name is required.' });
    if (!Number.isFinite(price) || price <= 0) {
      return res.status(400).json({ error: 'Please enter a valid price greater than 0.' });
    }

    runSql(
      `UPDATE products
       SET name = ?, category_id = ?, price = ?, compare_price = ?, stock = ?, volume = ?,
           short_description = ?, description = ?, ingredients = ?, how_to_use = ?,
           badge = ?, image_url = ?, is_featured = ?
       WHERE id = ?`,
      [
        name,
        categoryId,
        price,
        comparePrice && comparePrice > 0 ? comparePrice : null,
        stock,
        volume,
        shortDescription,
        description,
        ingredients,
        howToUse,
        badge,
        imageUrl,
        isFeatured,
        id,
      ]
    );

    const updated = queryOne(
      `SELECT p.*, c.name AS category_name, c.slug AS category_slug
       FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = ?`,
      [id]
    );
    return res.json({ product: updated, message: `Updated "${name}".` });
  } catch (err) {
    console.error('Update product error:', err);
    return res.status(500).json({ error: 'Could not update product.' });
  }
});

// DELETE PRODUCT
app.delete('/api/admin/products/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const existing = queryOne('SELECT name FROM products WHERE id = ?', [id]);
  if (!existing) return res.status(404).json({ error: 'Product not found.' });
  runSql('DELETE FROM products WHERE id = ?', [id]);
  return res.json({ ok: true, message: `Deleted "${existing.name}".` });
});

// ADMIN ORDERS & USERS VIEW
app.get('/api/admin/orders', requireAdmin, (_req, res) => {
  const orders = queryAll('SELECT * FROM orders ORDER BY created_at DESC, id DESC LIMIT 100');
  const enriched = orders.map((order) => ({
    ...order,
    items: queryAll('SELECT * FROM order_items WHERE order_id = ?', [order.id]),
  }));
  res.json({ orders: enriched });
});

app.patch('/api/admin/orders/:id/status', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const allowed = ['Confirmed', 'Packed', 'Shipped', 'Delivered', 'Cancelled'];
  const status = String(req.body.status || '');
  if (!allowed.includes(status)) return res.status(400).json({ error: 'Invalid order status.' });
  runSql('UPDATE orders SET status = ? WHERE id = ?', [status, id]);
  return res.json({ ok: true, message: `Order status updated to ${status}.` });
});

app.get('/api/admin/users', requireAdmin, (_req, res) => {
  const users = queryAll(
    'SELECT id, name, email, contact, address, role, created_at FROM users ORDER BY created_at DESC'
  );
  res.json({ users });
});

// ADMIN BLOG CREATE (bonus smooth management)
app.post('/api/admin/blogs', requireAdmin, (req, res) => {
  try {
    const title = String(req.body.title || '').trim();
    const category = String(req.body.category || 'Formulation Science').trim();
    const author = String(req.body.author || 'KI Formulation Lab').trim();
    const excerpt = String(req.body.excerpt || '').trim();
    const content = String(req.body.content || '').trim();
    const imageUrl = safeImageUrl(req.body.image_url, '/images/blog-ph-chemistry.jpg');
    const readTime = String(req.body.read_time || '6 min read').trim();

    if (title.length < 4 || !excerpt || !content) {
      return res.status(400).json({ error: 'Title, excerpt, and article content are required.' });
    }
    let slug = slugify(title);
    if (queryOne('SELECT id FROM blogs WHERE slug = ?', [slug])) {
      slug = `${slug}-${Date.now().toString(36).slice(-4)}`;
    }
    const result = runSql(
      `INSERT INTO blogs (title, slug, category, author, excerpt, content, image_url, read_time,
        meta_title, meta_description, meta_keywords)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        title,
        slug,
        category,
        author,
        excerpt,
        content,
        imageUrl,
        readTime,
        `${title} | KI Beauty Journal`,
        excerpt.slice(0, 158),
        `${category.toLowerCase()}, skincare science, KI beauty blog`,
      ]
    );
    const blog = queryOne('SELECT * FROM blogs WHERE id = ?', [result.lastInsertRowid]);
    return res.status(201).json({ blog, message: 'Blog article published.' });
  } catch (err) {
    console.error('Create blog error:', err);
    return res.status(500).json({ error: 'Could not publish blog.' });
  }
});

// =========================================================================
// SEO: DYNAMIC SITEMAP.XML, ROBOTS.TXT, BINGSITEAUTH.XML
// =========================================================================
app.get('/robots.txt', (req, res) => {
  const baseUrl = getBaseUrl(req);
  res.type('text/plain').send(
    [
      'User-agent: *',
      'Allow: /',
      'Disallow: /admin',
      'Disallow: /api/',
      'Disallow: /account',
      '',
      `Sitemap: ${baseUrl}/sitemap.xml`,
    ].join('\n')
  );
});

app.get('/sitemap.xml', (req, res) => {
  const baseUrl = getBaseUrl(req);
  const categories = queryAll('SELECT slug, created_at FROM categories');
  const products = queryAll('SELECT slug, created_at FROM products');
  const blogs = queryAll('SELECT slug, published_at FROM blogs');
  const today = new Date().toISOString().split('T')[0];

  const urls = [
    { loc: `${baseUrl}/`, changefreq: 'daily', priority: '1.0', lastmod: today },
    { loc: `${baseUrl}/shop`, changefreq: 'daily', priority: '0.9', lastmod: today },
    { loc: `${baseUrl}/blog`, changefreq: 'weekly', priority: '0.9', lastmod: today },
    ...categories.map((c) => ({
      loc: `${baseUrl}/shop?category=${encodeURIComponent(c.slug)}`,
      changefreq: 'weekly',
      priority: '0.8',
      lastmod: (c.created_at || today).slice(0, 10),
    })),
    ...products.map((p) => ({
      loc: `${baseUrl}/product/${encodeURIComponent(p.slug)}`,
      changefreq: 'weekly',
      priority: '0.85',
      lastmod: (p.created_at || today).slice(0, 10),
    })),
    ...blogs.map((b) => ({
      loc: `${baseUrl}/blog/${encodeURIComponent(b.slug)}`,
      changefreq: 'monthly',
      priority: '0.8',
      lastmod: (b.published_at || today).slice(0, 10),
    })),
  ];

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map(
    (u) => `  <url>
    <loc>${escapeHtml(u.loc)}</loc>
    <lastmod>${escapeHtml(u.lastmod)}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`
  )
  .join('\n')}
</urlset>`;

  res.type('application/xml').send(xml);
});

app.get('/BingSiteAuth.xml', (_req, res) => {
  const code = process.env.BING_SITE_VERIFICATION || 'REPLACE_WITH_YOUR_BING_VERIFICATION_CODE';
  res.type('application/xml').send(
    `<?xml version="1.0"?>\n<users>\n  <user>${escapeHtml(code)}</user>\n</users>`
  );
});

// =========================================================================
// CLEAN, SEO-FRIENDLY HTML ROUTES (Server-Injected Meta Tags + JSON-LD)
// =========================================================================
app.get('/', (req, res) => {
  const baseUrl = getBaseUrl(req);
  const template = readView('index.html');
  const metaHtml = buildMetaTags({
    title: 'KI Beauty & Personal Care | Clean Science-Backed Skincare & Haircare',
    description:
      'Discover KI Beauty & Personal Care — dermatologist-tested liposomal serums, pH 5.2 amino acid cleansers, ceramide creams, haircare, and botanical fragrances.',
    keywords:
      'KI Beauty, beauty and personal care, clean skincare India, liposomal vitamin C serum, ceramide moisturizer, pH balanced cleanser, sulfate-free haircare, botanical fragrance',
    canonicalUrl: `${baseUrl}/`,
    imageUrl: `${baseUrl}/images/hero-editorial.jpg`,
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'Organization',
        name: 'KI Beauty & Personal Care',
        url: baseUrl,
        logo: `${baseUrl}/favicon.svg`,
        description:
          'Science-backed luxury skincare, haircare, body care, and botanical fragrances engineered for healthy skin barriers.',
      },
      {
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name: 'KI Beauty & Personal Care',
        url: baseUrl,
        potentialAction: {
          '@type': 'SearchAction',
          target: `${baseUrl}/shop?search={search_term_string}`,
          'query-input': 'required name=search_term_string',
        },
      },
      {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: [
          {
            '@type': 'Question',
            name: 'Are KI Beauty formulas suitable for sensitive skin?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'Yes. All KI cleansers and serums are buffered around the physiological acid mantle pH of 4.5–5.5 and exclude harsh SLS sulfates and drying alcohols.',
            },
          },
          {
            '@type': 'Question',
            name: 'Do you offer free shipping?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'Yes! Orders of ₹999 or more qualify for complimentary doorstep shipping across India.',
            },
          },
          {
            '@type': 'Question',
            name: 'What makes KI Radiance C+ different from ordinary Vitamin C serums?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'It uses stabilized 3-O-ethyl ascorbic acid encapsulated in phospholipid liposomes with ferulic acid and Vitamin E for gentle, oxidation-resistant delivery.',
            },
          },
        ],
      },
    ],
  });
  res.send(injectSeo(template, metaHtml));
});

app.get('/shop', (req, res) => {
  const baseUrl = getBaseUrl(req);
  const categorySlug = String(req.query.category || '').trim().toLowerCase();
  const cat = categorySlug
    ? queryOne('SELECT name, description, image_url FROM categories WHERE slug = ?', [categorySlug])
    : null;
  const title = cat
    ? `${cat.name} | Shop KI Beauty & Personal Care`
    : 'Shop All Skincare, Haircare & Body Care | KI Beauty';
  const description = cat
    ? cat.description || `Explore ${cat.name} essentials from KI Beauty & Personal Care.`
    : 'Browse clean, pH-balanced skincare, restorative haircare, cold-pressed body care, and botanical fragrances at KI Beauty & Personal Care.';
  const canonicalUrl = cat
    ? `${baseUrl}/shop?category=${encodeURIComponent(categorySlug)}`
    : `${baseUrl}/shop`;

  const template = readView('shop.html');
  const metaHtml = buildMetaTags({
    title,
    description,
    keywords: cat
      ? `${cat.name.toLowerCase()}, buy ${cat.name.toLowerCase()} online, KI Beauty ${cat.name.toLowerCase()}, clean personal care`
      : 'shop skincare online, buy liposomal serum, ceramide cream, amino acid cleanser, haircare, body butter, botanical perfume, KI Beauty',
    canonicalUrl,
    imageUrl: `${baseUrl}${cat?.image_url || '/images/cat-skincare.jpg'}`,
  });
  res.send(injectSeo(template, metaHtml));
});

app.get('/product/:slug', (req, res) => {
  const baseUrl = getBaseUrl(req);
  const product = queryOne(
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug
     FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.slug = ?`,
    [req.params.slug]
  );
  if (!product) {
    return res.status(404).redirect('/shop');
  }

  const template = readView('product.html');
  const imgAbsolute = product.image_url.startsWith('http')
    ? product.image_url
    : `${baseUrl}${product.image_url}`;
  const metaHtml = buildMetaTags({
    title: `${product.name} | KI Beauty & Personal Care`,
    description: (product.short_description || product.description || '').slice(0, 158),
    keywords: `${product.name}, ${product.category_name || 'skincare'}, KI Beauty, clean beauty, buy online`,
    canonicalUrl: `${baseUrl}/product/${encodeURIComponent(product.slug)}`,
    imageUrl: imgAbsolute,
    ogType: 'product',
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: product.name,
        image: [imgAbsolute],
        description: product.short_description || product.description,
        brand: { '@type': 'Brand', name: 'KI Beauty & Personal Care' },
        category: product.category_name || 'Beauty & Personal Care',
        offers: {
          '@type': 'Offer',
          url: `${baseUrl}/product/${encodeURIComponent(product.slug)}`,
          priceCurrency: 'INR',
          price: String(product.price),
          availability:
            Number(product.stock) > 0
              ? 'https://schema.org/InStock'
              : 'https://schema.org/OutOfStock',
        },
        aggregateRating: {
          '@type': 'AggregateRating',
          ratingValue: String(product.rating || 4.8),
          reviewCount: String(product.review_count || 24),
        },
      },
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${baseUrl}/` },
          { '@type': 'ListItem', position: 2, name: 'Shop', item: `${baseUrl}/shop` },
          {
            '@type': 'ListItem',
            position: 3,
            name: product.name,
            item: `${baseUrl}/product/${encodeURIComponent(product.slug)}`,
          },
        ],
      },
    ],
  });
  return res.send(injectSeo(template, metaHtml));
});

app.get('/blog', (req, res) => {
  const baseUrl = getBaseUrl(req);
  const template = readView('blog.html');
  const metaHtml = buildMetaTags({
    title: 'KI Lab Journal | Technical Skincare Chemistry & Formulation Blogs',
    description:
      'Read in-depth cosmetic chemistry articles on acid mantle pH balance, surfactant science, liposomal encapsulation, cold-press extraction, and emulsion thermodynamics.',
    keywords:
      'skincare science blog, cosmetic chemistry articles, liposomal serum science, pH balance acid mantle, emulsion thermodynamics, KI Beauty journal',
    canonicalUrl: `${baseUrl}/blog`,
    imageUrl: `${baseUrl}/images/blog-ph-chemistry.jpg`,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'Blog',
      name: 'KI Lab Journal',
      description: 'Technical beauty & cosmetic formulation science blog by KI Beauty.',
      url: `${baseUrl}/blog`,
    },
  });
  res.send(injectSeo(template, metaHtml));
});

app.get('/blog/:slug', (req, res) => {
  const baseUrl = getBaseUrl(req);
  const blog = queryOne('SELECT * FROM blogs WHERE slug = ?', [req.params.slug]);
  if (!blog) {
    return res.status(404).redirect('/blog');
  }
  const template = readView('blog-post.html');
  const imgAbsolute = blog.image_url.startsWith('http')
    ? blog.image_url
    : `${baseUrl}${blog.image_url}`;
  const metaHtml = buildMetaTags({
    title: blog.meta_title || `${blog.title} | KI Lab Journal`,
    description: blog.meta_description || blog.excerpt,
    keywords: blog.meta_keywords || `${blog.category}, skincare chemistry, KI Beauty`,
    canonicalUrl: `${baseUrl}/blog/${encodeURIComponent(blog.slug)}`,
    imageUrl: imgAbsolute,
    ogType: 'article',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline: blog.title,
      description: blog.excerpt,
      image: [imgAbsolute],
      author: { '@type': 'Person', name: blog.author },
      publisher: {
        '@type': 'Organization',
        name: 'KI Beauty & Personal Care',
        logo: { '@type': 'ImageObject', url: `${baseUrl}/favicon.svg` },
      },
      datePublished: blog.published_at,
      mainEntityOfPage: `${baseUrl}/blog/${encodeURIComponent(blog.slug)}`,
    },
  });
  return res.send(injectSeo(template, metaHtml));
});

app.get('/account', (req, res) => {
  const baseUrl = getBaseUrl(req);
  const template = readView('account.html');
  const metaHtml = buildMetaTags({
    title: 'My Account & Orders | KI Beauty & Personal Care',
    description: 'Sign in or create your KI Beauty account to track orders and manage saved delivery details.',
    keywords: 'KI Beauty login, register account, order tracking',
    canonicalUrl: `${baseUrl}/account`,
    imageUrl: `${baseUrl}/images/hero-editorial.jpg`,
    robots: 'noindex, follow',
  });
  res.send(injectSeo(template, metaHtml));
});

app.get('/checkout', (req, res) => {
  const baseUrl = getBaseUrl(req);
  const template = readView('checkout.html');
  const metaHtml = buildMetaTags({
    title: 'Checkout | KI Beauty & Personal Care',
    description: 'Complete your KI Beauty & Personal Care order securely with fast doorstep delivery.',
    keywords: 'KI Beauty checkout, place order',
    canonicalUrl: `${baseUrl}/checkout`,
    imageUrl: `${baseUrl}/images/hero-editorial.jpg`,
    robots: 'noindex, nofollow',
  });
  res.send(injectSeo(template, metaHtml));
});

app.get('/admin', (req, res) => {
  const baseUrl = getBaseUrl(req);
  const template = readView('admin.html');
  const metaHtml = buildMetaTags({
    title: 'Admin Console | KI Beauty & Personal Care',
    description: 'Manage KI Beauty categories, products, prices, orders, and journal articles.',
    keywords: 'KI Beauty admin',
    canonicalUrl: `${baseUrl}/admin`,
    imageUrl: `${baseUrl}/favicon.svg`,
    robots: 'noindex, nofollow',
  });
  res.send(injectSeo(template, metaHtml));
});

// Fallback error handler
app.use((err, _req, res, _next) => {
  console.error('Unhandled error:', err.message);
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ error: 'Image must be smaller than 5 MB.' });
  }
  return res.status(500).json({ error: err.message || 'Server error.' });
});

app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'API endpoint not found.' });
  }
  return res.redirect('/');
});

initDatabase()
  .then(({ DB_PATH }) => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`✨ KI Beauty & Personal Care server running at http://localhost:${PORT}`);
      console.log(`🗄️  SQLite database ready at ${DB_PATH}`);
      console.log(`🔐 Admin seeded: admin@gamil.com`);
    });
  })
  .catch((err) => {
    console.error('Failed to initialize database:', err);
    process.exit(1);
  });
