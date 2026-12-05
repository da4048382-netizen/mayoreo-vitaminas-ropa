const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

let DatabaseSync = null;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch {
  DatabaseSync = null;
}

const IS_VERCEL = Boolean(process.env.VERCEL);
const HAS_TURSO = Boolean(process.env.TURSO_DATABASE_URL && process.env.TURSO_AUTH_TOKEN);
const DATA_DIR = IS_VERCEL ? '/tmp' : path.join(__dirname, 'data');
const SESSION_SECRET = process.env.SESSION_SECRET || 'vitalook-session-secret-2026-clave-segura';

const WHATSAPP_LINES = {
  salud: '3133446721',
  moda: '3136126191',
};

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password, salt, expectedHash) {
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function slugify(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// --- Stateless HMAC Session Tokens (compatible with Vercel Serverless & local Node) ---
function createSessionToken(admin) {
  const exp = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const payload = Buffer.from(
    JSON.stringify({
      id: admin.id,
      username: admin.username,
      display_name: admin.display_name,
      exp,
    }),
    'utf8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return { token: `${payload}.${sig}`, expiresAt: exp };
}

function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed || !parsed.id || !parsed.exp || parsed.exp < Date.now()) return null;
    return {
      id: parsed.id,
      username: parsed.username,
      display_name: parsed.display_name,
    };
  } catch {
    return null;
  }
}

// --- Turso HTTP Driver (zero-dependency) ---
function toTursoArg(val) {
  if (val === null || val === undefined) return { type: 'null' };
  if (typeof val === 'number') {
    if (Number.isInteger(val)) return { type: 'integer', value: String(val) };
    return { type: 'float', value: val };
  }
  if (typeof val === 'boolean') return { type: 'integer', value: val ? '1' : '0' };
  return { type: 'text', value: String(val) };
}

function parseTursoRow(cols, row) {
  const obj = {};
  cols.forEach((col, i) => {
    const cell = row[i];
    if (!cell || cell.type === 'null') {
      obj[col.name] = null;
    } else if (cell.type === 'integer') {
      obj[col.name] = Number(cell.value);
    } else if (cell.type === 'float') {
      obj[col.name] = Number(cell.value);
    } else {
      obj[col.name] = cell.value;
    }
  });
  return obj;
}

async function tursoPipeline(statements) {
  const baseUrl = process.env.TURSO_DATABASE_URL.replace(/^libsql:\/\//i, 'https://').replace(/\/+$/, '');
  const requests = statements.map((s) => ({
    type: 'execute',
    stmt: {
      sql: s.sql,
      args: (s.args || []).map(toTursoArg),
    },
  }));
  requests.push({ type: 'close' });

  const res = await fetch(`${baseUrl}/v2/pipeline`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.TURSO_AUTH_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ requests }),
  });

  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Error de base de datos remota: ${res.status} ${txt}`);
  }

  const data = await res.json();
  return data.results.slice(0, statements.length).map((r) => {
    if (r.type === 'error') {
      throw new Error(r.error?.message || 'Error SQL en Turso');
    }
    const result = r.response.result;
    const cols = result.cols || [];
    const rows = (result.rows || []).map((row) => parseTursoRow(cols, row));
    return {
      rows,
      lastInsertRowid: result.last_insert_rowid ? Number(result.last_insert_rowid) : null,
      changes: result.affected_row_count || 0,
    };
  });
}

// --- Storage Engine Abstraction (Turso -> SQLite -> JSON fallback) ---
let sqliteDb = null;
let storageMode = 'sqlite';
let initPromise = null;

function getJsonStorePath() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  return path.join(DATA_DIR, 'vitalook-store.json');
}

function readJsonStore() {
  const p = getJsonStorePath();
  if (!fs.existsSync(p)) {
    return { seq: { admins: 0, categories: 0, products: 0 }, admins: [], categories: [], products: [] };
  }
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function writeJsonStore(store) {
  fs.writeFileSync(getJsonStorePath(), JSON.stringify(store, null, 2), 'utf8');
}

async function execSql(sql, args = []) {
  if (storageMode === 'turso') {
    const [res] = await tursoPipeline([{ sql, args }]);
    return res;
  }
  const stmt = sqliteDb.prepare(sql);
  const trimmed = sql.trim().toUpperCase();
  if (trimmed.startsWith('SELECT')) {
    return { rows: stmt.all(...args), lastInsertRowid: null, changes: 0 };
  }
  const info = stmt.run(...args);
  return {
    rows: [],
    lastInsertRowid: Number(info.lastInsertRowid || 0),
    changes: Number(info.changes || 0),
  };
}

function getInitialCategoriesSeed() {
  return [
    {
      name: 'Vitaminas y Minerales',
      slug: 'vitaminas-y-minerales',
      description: 'Complejos multivitamínicos, vitamina C, D3, zinc y fórmulas para tu energía diaria.',
      section_group: 'salud',
      whatsapp_number: WHATSAPP_LINES.salud,
      sort_order: 1,
    },
    {
      name: 'Suplementos Dietarios',
      slug: 'suplementos-dietarios',
      description: 'Colágeno hidrolizado, omega 3, probióticos y bienestar metabólico natural.',
      section_group: 'salud',
      whatsapp_number: WHATSAPP_LINES.salud,
      sort_order: 2,
    },
    {
      name: 'Suplementos de Gimnasio',
      slug: 'suplementos-de-gimnasio',
      description: 'Proteínas whey, creatina monohidratada, aminoácidos y pre-entrenos de alto rendimiento.',
      section_group: 'salud',
      whatsapp_number: WHATSAPP_LINES.salud,
      sort_order: 3,
    },
    {
      name: 'Ropa Mujer',
      slug: 'ropa-mujer',
      description: 'Prendas elegantes, conjuntos casuales y deportivos pensados para realzar tu estilo.',
      section_group: 'moda',
      whatsapp_number: WHATSAPP_LINES.moda,
      sort_order: 4,
    },
    {
      name: 'Ropa Hombre',
      slug: 'ropa-hombre',
      description: 'Camisas, polos, outfits urbanos y ropa cómoda de excelente confección para adultos.',
      section_group: 'moda',
      whatsapp_number: WHATSAPP_LINES.moda,
      sort_order: 5,
    },
    {
      name: 'Ropa Niño y Juvenil',
      slug: 'ropa-nino-y-juvenil',
      description: 'Diseños suaves, frescos y duraderos para acompañar cada aventura de los más pequeños.',
      section_group: 'moda',
      whatsapp_number: WHATSAPP_LINES.moda,
      sort_order: 6,
    },
    {
      name: 'Maquillaje',
      slug: 'maquillaje',
      description: 'Labiales, bases, iluminadores y paletas con acabados luminosos y larga duración.',
      section_group: 'moda',
      whatsapp_number: WHATSAPP_LINES.moda,
      sort_order: 7,
    },
    {
      name: 'Cuidado Personal',
      slug: 'cuidado-personal',
      description: 'Sérums faciales, hidratantes, protectores y rituales botánicos para piel y cabello.',
      section_group: 'moda',
      whatsapp_number: WHATSAPP_LINES.moda,
      sort_order: 8,
    },
    {
      name: 'Accesorios',
      slug: 'accesorios',
      description: 'Bolsos, joyería delicada, relojes y detalles sofisticados para completar tu look.',
      section_group: 'moda',
      whatsapp_number: WHATSAPP_LINES.moda,
      sort_order: 9,
    },
  ];
}

function getInitialProductsSeed() {
  return [
    {
      name: 'Multivitamínico Vitalook Gold + Zinc',
      description:
        'Fórmula completa con 22 vitaminas y minerales esenciales, vitamina C, D3 y complejo B para fortalecer defensas, vitalidad y concentración diaria.',
      price: 78000,
      categorySlug: 'vitaminas-y-minerales',
      audience: 'Adulto',
      badge: 'Más vendido',
      image_url: '/assets/demo/vitamina-gold.svg',
      featured: 1,
    },
    {
      name: 'Colágeno Hidrolizado + Biotina & Vitamina E',
      description:
        'Suplemento dietario premium diseñado para nutrir piel, cabello, uñas y articulaciones desde el interior. Fácil disolución y agradable sabor natural.',
      price: 92000,
      categorySlug: 'suplementos-dietarios',
      audience: 'Dietario',
      badge: 'Recomendado',
      image_url: '/assets/demo/colageno-dietario.svg',
      featured: 1,
    },
    {
      name: 'Proteína Whey Isolate Pro 2 lb + Creatina',
      description:
        '26 g de proteína aislada de rápida absorción por porción combinada con aminoácidos esenciales para impulsar masa muscular magra y recuperación en el gimnasio.',
      price: 165000,
      categorySlug: 'suplementos-de-gimnasio',
      audience: 'Gimnasio',
      badge: 'Alto rendimiento',
      image_url: '/assets/demo/proteina-gym.svg',
      featured: 1,
    },
    {
      name: 'Creatina Monohidratada Pura Micronizada',
      description:
        'Potencia tu fuerza, resistencia y explosividad en cada entrenamiento. 100% pura, sin azúcares añadidos y de disolución instantánea.',
      price: 89000,
      categorySlug: 'suplementos-de-gimnasio',
      audience: 'Gimnasio',
      badge: 'Nuevo',
      image_url: '/assets/demo/creatina-gym.svg',
      featured: 0,
    },
    {
      name: 'Conjunto Lino Esmeralda Elegante',
      description:
        'Blusa fluida y pantalón palazzo de talle alto en tela fresca de caída suave. Ideal para lucir sofisticada y cómoda todo el día.',
      price: 145000,
      categorySlug: 'ropa-mujer',
      audience: 'Mujer',
      badge: 'Edición boutique',
      image_url: '/assets/demo/ropa-mujer.svg',
      featured: 1,
    },
    {
      name: 'Camisa Polo Executive Algodón Pima',
      description:
        'Corte moderno con cuello estructurado y tejido transpirable de algodón premium. Perfecta para oficina, salidas casuales o eventos de fin de semana.',
      price: 112000,
      categorySlug: 'ropa-hombre',
      audience: 'Hombre',
      badge: 'Clásico',
      image_url: '/assets/demo/ropa-hombre.svg',
      featured: 1,
    },
    {
      name: 'Set Aventurero Algodón Orgánico Infantil',
      description:
        'Conjunto de dos piezas ultra suave, hipoalergénico y resistente al juego diario. Diseñado para brindar máxima libertad de movimiento a niños.',
      price: 84000,
      categorySlug: 'ropa-nino-y-juvenil',
      audience: 'Niño',
      badge: 'Suave & fresco',
      image_url: '/assets/demo/ropa-nino.svg',
      featured: 0,
    },
    {
      name: 'Paleta Iluminadora & Labial Terciopelo Gold',
      description:
        'Dúo de maquillaje de alta pigmentación con tonos cálidos universales y textura sedosa hidratante para un acabado radiante y duradero.',
      price: 76000,
      categorySlug: 'maquillaje',
      audience: 'Belleza',
      badge: 'Tendencia',
      image_url: '/assets/demo/maquillaje-duo.svg',
      featured: 1,
    },
    {
      name: 'Sérum Facial Ácido Hialurónico + Vitamina C',
      description:
        'Tratamiento hidratante intensivo que ilumina, suaviza líneas de expresión y protege la barrera cutánea con activos botánicos.',
      price: 68000,
      categorySlug: 'cuidado-personal',
      audience: 'Cuidado facial',
      badge: '100% Original',
      image_url: '/assets/demo/serum-cuidado.svg',
      featured: 1,
    },
    {
      name: 'Bolso Tote Estructurado & Cadena Dorada',
      description:
        'Bolso amplio en acabado cuero vegano con herrajes dorados y compartimento organizador. El complemento perfecto entre elegancia y practicidad.',
      price: 138000,
      categorySlug: 'accesorios',
      audience: 'Accesorios',
      badge: 'Exclusivo',
      image_url: '/assets/demo/bolso-accesorio.svg',
      featured: 1,
    },
  ];
}

function getInitialAdminsSeed() {
  return [
    {
      username: 'DavidAlcaraz23',
      legacyUsernames: ['David Alcaraz'],
      displayName: 'David Alcaraz',
      password: 'Administrador123$',
    },
    {
      username: 'Mariafernandasanchez03',
      legacyUsernames: ['Maria Fernanda sanchez alcaraz', 'Maria Fernanda Sánchez Alcaraz'],
      displayName: 'Maria Fernanda Sánchez Alcaraz',
      password: 'Administrador456$',
    },
  ];
}

async function initDatabaseInternal() {
  if (HAS_TURSO) {
    storageMode = 'turso';
  } else if (DatabaseSync) {
    storageMode = 'sqlite';
    fs.mkdirSync(DATA_DIR, { recursive: true });
    sqliteDb = new DatabaseSync(path.join(DATA_DIR, 'vitalook.db'));
    sqliteDb.exec('PRAGMA foreign_keys = ON;');
    sqliteDb.exec('PRAGMA journal_mode = WAL;');
  } else {
    storageMode = 'json';
    await initJsonStore();
    return;
  }

  const schemaStatements = [
    `CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      section_group TEXT NOT NULL CHECK(section_group IN ('salud', 'moda')),
      whatsapp_number TEXT NOT NULL DEFAULT '3133446721',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      price INTEGER NOT NULL DEFAULT 0,
      category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
      audience TEXT NOT NULL DEFAULT '',
      badge TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL DEFAULT '',
      featured INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`,
  ];

  for (const sql of schemaStatements) {
    await execSql(sql);
  }

  await seedAdminsSql();
  await seedCategoriesAndProductsSql();
}

async function initJsonStore() {
  const store = readJsonStore();
  if (store.admins.length === 0) {
    for (const adm of getInitialAdminsSeed()) {
      const { salt, hash } = hashPassword(adm.password);
      store.admins.push({
        id: ++store.seq.admins,
        username: adm.username,
        display_name: adm.displayName,
        password_hash: hash,
        salt,
        created_at: new Date().toISOString(),
      });
    }
  }
  if (store.categories.length === 0) {
    const slugMap = {};
    for (const cat of getInitialCategoriesSeed()) {
      const id = ++store.seq.categories;
      slugMap[cat.slug] = id;
      store.categories.push({ id, ...cat, created_at: new Date().toISOString() });
    }
    for (const prod of getInitialProductsSeed()) {
      const id = ++store.seq.products;
      store.products.push({
        id,
        name: prod.name,
        description: prod.description,
        price: prod.price,
        category_id: slugMap[prod.categorySlug],
        audience: prod.audience,
        badge: prod.badge,
        image_url: prod.image_url,
        featured: prod.featured,
        active: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
    }
  }
  writeJsonStore(store);
}

async function seedAdminsSql() {
  for (const admin of getInitialAdminsSeed()) {
    const existing = await execSql(
      'SELECT id FROM admins WHERE lower(trim(username)) = lower(trim(?))',
      [admin.username]
    );
    if (existing.rows.length > 0) continue;

    let migrated = false;
    for (const oldName of admin.legacyUsernames) {
      const oldRes = await execSql(
        'SELECT id FROM admins WHERE lower(trim(username)) = lower(trim(?))',
        [oldName]
      );
      if (oldRes.rows.length > 0) {
        const { salt, hash } = hashPassword(admin.password);
        await execSql(
          'UPDATE admins SET username = ?, display_name = ?, password_hash = ?, salt = ? WHERE id = ?',
          [admin.username, admin.displayName, hash, salt, oldRes.rows[0].id]
        );
        migrated = true;
        break;
      }
    }

    if (!migrated) {
      const { salt, hash } = hashPassword(admin.password);
      await execSql(
        'INSERT INTO admins (username, display_name, password_hash, salt) VALUES (?, ?, ?, ?)',
        [admin.username, admin.displayName, hash, salt]
      );
    }
  }
}

async function seedCategoriesAndProductsSql() {
  const countRes = await execSql('SELECT COUNT(*) AS count FROM categories');
  if (countRes.rows[0].count > 0) return;

  const catIdBySlug = {};
  for (const cat of getInitialCategoriesSeed()) {
    const res = await execSql(
      'INSERT INTO categories (name, slug, description, section_group, whatsapp_number, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
      [cat.name, cat.slug, cat.description, cat.section_group, cat.whatsapp_number, cat.sort_order]
    );
    catIdBySlug[cat.slug] = res.lastInsertRowid;
  }

  for (const prod of getInitialProductsSeed()) {
    await execSql(
      'INSERT INTO products (name, description, price, category_id, audience, badge, image_url, featured, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)',
      [
        prod.name,
        prod.description,
        prod.price,
        catIdBySlug[prod.categorySlug],
        prod.audience,
        prod.badge,
        prod.image_url,
        prod.featured,
      ]
    );
  }
}

async function ensureReady() {
  if (!initPromise) {
    initPromise = initDatabaseInternal();
  }
  await initPromise;
}

function getStorageInfo() {
  return {
    mode: storageMode,
    isVercel: IS_VERCEL,
    persistentOnCloud: storageMode === 'turso' || !IS_VERCEL,
  };
}

// --- Admin Auth & Management ---
async function authenticateAdmin(username, password) {
  await ensureReady();
  const cleanUser = String(username || '').trim().toLowerCase();
  const cleanPass = String(password || '');

  if (storageMode === 'json') {
    const store = readJsonStore();
    const row = store.admins.find((a) => a.username.trim().toLowerCase() === cleanUser);
    if (!row || !verifyPassword(cleanPass, row.salt, row.password_hash)) return null;
    return { id: row.id, username: row.username, display_name: row.display_name };
  }

  const res = await execSql(
    'SELECT id, username, display_name, password_hash, salt FROM admins WHERE lower(trim(username)) = ?',
    [cleanUser]
  );
  const row = res.rows[0];
  if (!row || !verifyPassword(cleanPass, row.salt, row.password_hash)) return null;
  return { id: row.id, username: row.username, display_name: row.display_name };
}

async function listAdmins() {
  await ensureReady();
  if (storageMode === 'json') {
    const store = readJsonStore();
    return store.admins.map(({ id, username, display_name, created_at }) => ({
      id,
      username,
      display_name,
      created_at,
    }));
  }
  const res = await execSql(
    'SELECT id, username, display_name, created_at FROM admins ORDER BY id ASC'
  );
  return res.rows;
}

async function createAdmin({ username, display_name, password }) {
  await ensureReady();
  const cleanUser = String(username || '').trim();
  const cleanDisplay = String(display_name || cleanUser).trim();
  const cleanPass = String(password || '');

  if (cleanUser.length < 3) {
    throw new Error('El nombre de usuario debe tener al menos 3 caracteres.');
  }
  if (!cleanDisplay) {
    throw new Error('El nombre completo del administrador es obligatorio.');
  }
  if (cleanPass.length < 6) {
    throw new Error('La contraseña debe tener al menos 6 caracteres.');
  }

  const { salt, hash } = hashPassword(cleanPass);

  if (storageMode === 'json') {
    const store = readJsonStore();
    if (store.admins.some((a) => a.username.trim().toLowerCase() === cleanUser.toLowerCase())) {
      throw new Error('Ya existe un administrador con ese nombre de usuario.');
    }
    const admin = {
      id: ++store.seq.admins,
      username: cleanUser,
      display_name: cleanDisplay,
      password_hash: hash,
      salt,
      created_at: new Date().toISOString(),
    };
    store.admins.push(admin);
    writeJsonStore(store);
    return {
      id: admin.id,
      username: admin.username,
      display_name: admin.display_name,
      created_at: admin.created_at,
    };
  }

  const existing = await execSql(
    'SELECT id FROM admins WHERE lower(trim(username)) = lower(trim(?))',
    [cleanUser]
  );
  if (existing.rows.length > 0) {
    throw new Error('Ya existe un administrador con ese nombre de usuario.');
  }

  const res = await execSql(
    'INSERT INTO admins (username, display_name, password_hash, salt) VALUES (?, ?, ?, ?)',
    [cleanUser, cleanDisplay, hash, salt]
  );
  const created = await execSql(
    'SELECT id, username, display_name, created_at FROM admins WHERE id = ?',
    [res.lastInsertRowid]
  );
  return created.rows[0];
}

async function deleteAdmin(id, currentAdminId) {
  await ensureReady();
  if (Number(id) === Number(currentAdminId)) {
    return { deleted: false, message: 'No puedes eliminar tu propio usuario mientras estás conectado.' };
  }

  if (storageMode === 'json') {
    const store = readJsonStore();
    if (store.admins.length <= 1) {
      return { deleted: false, message: 'Debe quedar al menos un administrador en el sistema.' };
    }
    const idx = store.admins.findIndex((a) => a.id === Number(id));
    if (idx === -1) return { deleted: false, reason: 'not_found' };
    store.admins.splice(idx, 1);
    writeJsonStore(store);
    return { deleted: true };
  }

  const countRes = await execSql('SELECT COUNT(*) AS count FROM admins');
  if (countRes.rows[0].count <= 1) {
    return { deleted: false, message: 'Debe quedar al menos un administrador en el sistema.' };
  }
  const target = await execSql('SELECT id FROM admins WHERE id = ?', [id]);
  if (target.rows.length === 0) return { deleted: false, reason: 'not_found' };

  await execSql('DELETE FROM admins WHERE id = ?', [id]);
  return { deleted: true };
}

// --- Categories ---
async function listCategories() {
  await ensureReady();
  if (storageMode === 'json') {
    const store = readJsonStore();
    return store.categories
      .slice()
      .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)
      .map((c) => ({
        ...c,
        product_count: store.products.filter((p) => p.category_id === c.id && p.active === 1).length,
      }));
  }

  const res = await execSql(`
    SELECT c.*, COUNT(p.id) AS product_count
    FROM categories c
    LEFT JOIN products p ON p.category_id = c.id AND p.active = 1
    GROUP BY c.id
    ORDER BY c.sort_order ASC, c.id ASC
  `);
  return res.rows;
}

async function getCategoryById(id) {
  await ensureReady();
  if (storageMode === 'json') {
    const store = readJsonStore();
    return store.categories.find((c) => c.id === Number(id)) || null;
  }
  const res = await execSql('SELECT * FROM categories WHERE id = ?', [id]);
  return res.rows[0] || null;
}

async function createCategory({ name, description = '', section_group = 'salud' }) {
  await ensureReady();
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('El nombre de la categoría es obligatorio.');

  const group = section_group === 'moda' ? 'moda' : 'salud';
  const whatsapp = WHATSAPP_LINES[group];
  const baseSlug = slugify(cleanName) || 'categoria';

  if (storageMode === 'json') {
    const store = readJsonStore();
    if (store.categories.some((c) => c.name.toLowerCase() === cleanName.toLowerCase())) {
      throw new Error('Ya existe una categoría con ese nombre.');
    }
    let slug = baseSlug;
    let suffix = 2;
    while (store.categories.some((c) => c.slug === slug)) {
      slug = `${baseSlug}-${suffix++}`;
    }
    const maxOrder = store.categories.reduce((m, c) => Math.max(m, c.sort_order || 0), 0);
    const cat = {
      id: ++store.seq.categories,
      name: cleanName,
      slug,
      description: String(description || '').trim(),
      section_group: group,
      whatsapp_number: whatsapp,
      sort_order: maxOrder + 1,
      created_at: new Date().toISOString(),
    };
    store.categories.push(cat);
    writeJsonStore(store);
    return cat;
  }

  let slug = baseSlug;
  let suffix = 2;
  while ((await execSql('SELECT id FROM categories WHERE slug = ?', [slug])).rows.length > 0) {
    slug = `${baseSlug}-${suffix++}`;
  }

  const maxRes = await execSql('SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories');
  const maxOrder = maxRes.rows[0].m || 0;
  const res = await execSql(
    'INSERT INTO categories (name, slug, description, section_group, whatsapp_number, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
    [cleanName, slug, String(description || '').trim(), group, whatsapp, maxOrder + 1]
  );
  return getCategoryById(res.lastInsertRowid);
}

async function updateCategory(id, { name, description, section_group }) {
  await ensureReady();
  const existing = await getCategoryById(id);
  if (!existing) return null;

  const cleanName = name !== undefined ? String(name).trim() : existing.name;
  if (!cleanName) throw new Error('El nombre de la categoría es obligatorio.');

  const group =
    section_group !== undefined ? (section_group === 'moda' ? 'moda' : 'salud') : existing.section_group;
  const whatsapp = WHATSAPP_LINES[group];
  const cleanDesc = description !== undefined ? String(description).trim() : existing.description;

  if (storageMode === 'json') {
    const store = readJsonStore();
    const cat = store.categories.find((c) => c.id === Number(id));
    cat.name = cleanName;
    cat.description = cleanDesc;
    cat.section_group = group;
    cat.whatsapp_number = whatsapp;
    writeJsonStore(store);
    return cat;
  }

  await execSql(
    'UPDATE categories SET name = ?, description = ?, section_group = ?, whatsapp_number = ? WHERE id = ?',
    [cleanName, cleanDesc, group, whatsapp, id]
  );
  return getCategoryById(id);
}

async function deleteCategory(id) {
  await ensureReady();
  const existing = await getCategoryById(id);
  if (!existing) return { deleted: false, reason: 'not_found' };

  if (storageMode === 'json') {
    const store = readJsonStore();
    const used = store.products.filter((p) => p.category_id === Number(id)).length;
    if (used > 0) {
      return {
        deleted: false,
        reason: 'has_products',
        message: `No se puede eliminar "${existing.name}" porque tiene ${used} producto(s) asociado(s).`,
      };
    }
    store.categories = store.categories.filter((c) => c.id !== Number(id));
    writeJsonStore(store);
    return { deleted: true };
  }

  const usedRes = await execSql('SELECT COUNT(*) AS count FROM products WHERE category_id = ?', [id]);
  const used = usedRes.rows[0].count;
  if (used > 0) {
    return {
      deleted: false,
      reason: 'has_products',
      message: `No se puede eliminar "${existing.name}" porque tiene ${used} producto(s) asociado(s). Reasigna o elimina esos productos primero.`,
    };
  }

  await execSql('DELETE FROM categories WHERE id = ?', [id]);
  return { deleted: true };
}

// --- Products ---
async function listProducts({ includeInactive = false, categorySlug = '', group = '', query = '' } = {}) {
  await ensureReady();

  if (storageMode === 'json') {
    const store = readJsonStore();
    const catMap = Object.fromEntries(store.categories.map((c) => [c.id, c]));
    const q = (query || '').trim().toLowerCase();
    return store.products
      .map((p) => {
        const c = catMap[p.category_id] || {};
        return {
          ...p,
          category_name: c.name || '',
          category_slug: c.slug || '',
          section_group: c.section_group || 'salud',
          whatsapp_number: c.whatsapp_number || WHATSAPP_LINES.salud,
        };
      })
      .filter((p) => {
        if (!includeInactive && p.active !== 1) return false;
        if (categorySlug && categorySlug !== 'todas' && p.category_slug !== categorySlug) return false;
        if (group && (group === 'salud' || group === 'moda') && p.section_group !== group) return false;
        if (q) {
          const hay = `${p.name} ${p.description} ${p.audience} ${p.category_name}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => (b.featured - a.featured) || (b.id - a.id));
  }

  const conditions = [];
  const params = [];

  if (!includeInactive) conditions.push('p.active = 1');
  if (categorySlug && categorySlug !== 'todas') {
    conditions.push('c.slug = ?');
    params.push(categorySlug);
  }
  if (group && (group === 'salud' || group === 'moda')) {
    conditions.push('c.section_group = ?');
    params.push(group);
  }
  if (query && query.trim()) {
    const like = `%${query.trim().toLowerCase()}%`;
    conditions.push(
      '(lower(p.name) LIKE ? OR lower(p.description) LIKE ? OR lower(p.audience) LIKE ? OR lower(c.name) LIKE ?)'
    );
    params.push(like, like, like, like);
  }

  const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const res = await execSql(
    `SELECT p.*,
            c.name AS category_name,
            c.slug AS category_slug,
            c.section_group AS section_group,
            c.whatsapp_number AS whatsapp_number
     FROM products p
     JOIN categories c ON c.id = p.category_id
     ${whereClause}
     ORDER BY p.featured DESC, p.id DESC`,
    params
  );
  return res.rows;
}

async function getProductById(id) {
  await ensureReady();
  if (storageMode === 'json') {
    const all = await listProducts({ includeInactive: true });
    return all.find((p) => p.id === Number(id)) || null;
  }

  const res = await execSql(
    `SELECT p.*,
            c.name AS category_name,
            c.slug AS category_slug,
            c.section_group AS section_group,
            c.whatsapp_number AS whatsapp_number
     FROM products p
     JOIN categories c ON c.id = p.category_id
     WHERE p.id = ?`,
    [id]
  );
  return res.rows[0] || null;
}

async function createProduct(payload) {
  await ensureReady();
  const name = String(payload.name || '').trim();
  if (!name) throw new Error('El nombre del producto es obligatorio.');

  const categoryId = Number(payload.category_id);
  const category = await getCategoryById(categoryId);
  if (!category) throw new Error('Selecciona una categoría válida.');

  const price = Math.max(0, Math.round(Number(payload.price) || 0));
  const description = String(payload.description || '').trim();
  const audience = String(payload.audience || '').trim();
  const badge = String(payload.badge || '').trim();
  const imageUrl = String(payload.image_url || '').trim() || '/assets/logo.jpg';
  const featured = payload.featured ? 1 : 0;
  const active = payload.active === false || payload.active === 0 ? 0 : 1;

  if (storageMode === 'json') {
    const store = readJsonStore();
    const id = ++store.seq.products;
    store.products.push({
      id,
      name,
      description,
      price,
      category_id: categoryId,
      audience,
      badge,
      image_url: imageUrl,
      featured,
      active,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    writeJsonStore(store);
    return getProductById(id);
  }

  const res = await execSql(
    `INSERT INTO products (name, description, price, category_id, audience, badge, image_url, featured, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [name, description, price, categoryId, audience, badge, imageUrl, featured, active]
  );
  return getProductById(res.lastInsertRowid);
}

async function updateProduct(id, payload) {
  await ensureReady();
  const existing = await getProductById(id);
  if (!existing) return null;

  const name = payload.name !== undefined ? String(payload.name).trim() : existing.name;
  if (!name) throw new Error('El nombre del producto es obligatorio.');

  const categoryId = payload.category_id !== undefined ? Number(payload.category_id) : existing.category_id;
  const category = await getCategoryById(categoryId);
  if (!category) throw new Error('Selecciona una categoría válida.');

  const price =
    payload.price !== undefined ? Math.max(0, Math.round(Number(payload.price) || 0)) : existing.price;
  const description =
    payload.description !== undefined ? String(payload.description).trim() : existing.description;
  const audience = payload.audience !== undefined ? String(payload.audience).trim() : existing.audience;
  const badge = payload.badge !== undefined ? String(payload.badge).trim() : existing.badge;
  const imageUrl =
    payload.image_url !== undefined ? String(payload.image_url).trim() || '/assets/logo.jpg' : existing.image_url;
  const featured = payload.featured !== undefined ? (payload.featured ? 1 : 0) : existing.featured;
  const active = payload.active !== undefined ? (payload.active ? 1 : 0) : existing.active;

  if (storageMode === 'json') {
    const store = readJsonStore();
    const p = store.products.find((item) => item.id === Number(id));
    Object.assign(p, {
      name,
      description,
      price,
      category_id: categoryId,
      audience,
      badge,
      image_url: imageUrl,
      featured,
      active,
      updated_at: new Date().toISOString(),
    });
    writeJsonStore(store);
    return getProductById(id);
  }

  await execSql(
    `UPDATE products
     SET name = ?, description = ?, price = ?, category_id = ?, audience = ?, badge = ?,
         image_url = ?, featured = ?, active = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [name, description, price, categoryId, audience, badge, imageUrl, featured, active, id]
  );
  return getProductById(id);
}

async function deleteProduct(id) {
  await ensureReady();
  const existing = await getProductById(id);
  if (!existing) return null;

  if (storageMode === 'json') {
    const store = readJsonStore();
    store.products = store.products.filter((p) => p.id !== Number(id));
    writeJsonStore(store);
    return existing;
  }

  await execSql('DELETE FROM products WHERE id = ?', [id]);
  return existing;
}

module.exports = {
  WHATSAPP_LINES,
  IS_VERCEL,
  ensureReady,
  getStorageInfo,
  createSessionToken,
  verifySessionToken,
  authenticateAdmin,
  listAdmins,
  createAdmin,
  deleteAdmin,
  listCategories,
  getCategoryById,
  createCategory,
  updateCategory,
  deleteCategory,
  listProducts,
  getProductById,
  createProduct,
  updateProduct,
  deleteProduct,
};
