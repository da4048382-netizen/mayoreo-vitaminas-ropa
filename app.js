const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');

const {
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
  createCategory,
  updateCategory,
  deleteCategory,
  listProducts,
  getProductById,
  createProduct,
  updateProduct,
  deleteProduct,
} = require('./db');

const PUBLIC_DIR = path.join(__dirname, 'public');
const UPLOADS_DIR = IS_VERCEL ? '/tmp/vitalook-uploads' : path.join(__dirname, 'uploads');
const SESSION_COOKIE = 'vitalook_session';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
};

const UPLOAD_MIME_EXT = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const cookies = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const key = part.slice(0, idx).trim();
      const val = part.slice(idx + 1).trim();
      cookies[key] = decodeURIComponent(val);
    }
  }
  return cookies;
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      return Promise.resolve(req.body ? JSON.parse(req.body) : {});
    }
    if (Buffer.isBuffer(req.body)) {
      return Promise.resolve(JSON.parse(req.body.toString('utf8') || '{}'));
    }
    return Promise.resolve(req.body || {});
  }

  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('El archivo o solicitud excede el tamaño máximo permitido.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Formato JSON inválido.'));
      }
    });
    req.on('error', reject);
  });
}

function getAuthenticatedAdmin(req) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  return { token, admin: verifySessionToken(token) };
}

function requireAdmin(req, res) {
  const { admin } = getAuthenticatedAdmin(req);
  if (!admin) {
    sendJson(res, 401, { error: 'Debes iniciar sesión como administrador.' });
    return null;
  }
  return admin;
}

function cookieFlags(maxAgeSeconds) {
  const secure = IS_VERCEL ? '; Secure' : '';
  return `HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}${secure}`;
}

function safeServeFile(res, baseDir, relativePath) {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, relativePath);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep) && resolvedTarget !== resolvedBase) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Acceso denegado');
    return;
  }

  fs.stat(resolvedTarget, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Archivo no encontrado');
      return;
    }

    const ext = path.extname(resolvedTarget).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    });
    fs.createReadStream(resolvedTarget).pipe(res);
  });
}

async function cleanupLocalUploadIfUnused(imageUrl) {
  if (IS_VERCEL || !imageUrl || !imageUrl.startsWith('/uploads/')) return;
  const filename = path.basename(imageUrl);
  const all = await listProducts({ includeInactive: true });
  if (all.some((p) => p.image_url === imageUrl)) return;

  const fullPath = path.join(UPLOADS_DIR, filename);
  if (fs.existsSync(fullPath)) {
    fs.unlink(fullPath, () => {});
  }
}

async function handleImageUpload(dataUrl) {
  const match = String(dataUrl || '').match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    throw new Error('Formato de imagen no válido. Usa JPG, PNG, WEBP o GIF.');
  }
  const mime = match[1].toLowerCase();
  const ext = UPLOAD_MIME_EXT[mime];
  if (!ext) {
    throw new Error('Tipo de imagen no soportado. Usa JPG, PNG, WEBP o GIF.');
  }
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length > 4 * 1024 * 1024) {
    throw new Error('La imagen no debe superar los 4 MB.');
  }

  const filename = `prod-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;

  if (process.env.BLOB_READ_WRITE_TOKEN) {
    const blobRes = await fetch(`https://blob.vercel-storage.com/${filename}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${process.env.BLOB_READ_WRITE_TOKEN}`,
        'x-content-type': mime,
      },
      body: buffer,
    });
    if (blobRes.ok) {
      const blobJson = await blobRes.json();
      if (blobJson.url) return blobJson.url;
    }
  }

  if (IS_VERCEL) {
    // On Vercel serverless without Vercel Blob, embed compact image data URL directly in DB
    return dataUrl;
  }

  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  fs.writeFileSync(path.join(UPLOADS_DIR, filename), buffer);
  return `/uploads/${filename}`;
}

async function handleApi(req, res, urlObj) {
  const pathname = urlObj.pathname;
  const method = req.method.toUpperCase();

  try {
    await ensureReady();

    if (pathname === '/api/health' && method === 'GET') {
      sendJson(res, 200, { ok: true, storage: getStorageInfo() });
      return;
    }

    // --- AUTH ---
    if (pathname === '/api/auth/login' && method === 'POST') {
      const body = await readJsonBody(req);
      const admin = await authenticateAdmin(body.username, body.password);
      if (!admin) {
        sendJson(res, 401, { error: 'Usuario o contraseña incorrectos.' });
        return;
      }
      const { token } = createSessionToken(admin);
      const maxAge = 7 * 24 * 60 * 60;
      sendJson(
        res,
        200,
        { admin, storage: getStorageInfo() },
        {
          'Set-Cookie': `${SESSION_COOKIE}=${encodeURIComponent(token)}; ${cookieFlags(maxAge)}`,
        }
      );
      return;
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      sendJson(
        res,
        200,
        { ok: true },
        {
          'Set-Cookie': `${SESSION_COOKIE}=; ${cookieFlags(0)}`,
        }
      );
      return;
    }

    if (pathname === '/api/auth/me' && method === 'GET') {
      const { admin } = getAuthenticatedAdmin(req);
      if (!admin) {
        sendJson(res, 401, { error: 'No autenticado' });
        return;
      }
      sendJson(res, 200, { admin, storage: getStorageInfo() });
      return;
    }

    // --- ADMINS MANAGEMENT ---
    if (pathname === '/api/admins' && method === 'GET') {
      if (!requireAdmin(req, res)) return;
      const admins = await listAdmins();
      sendJson(res, 200, { admins });
      return;
    }

    if (pathname === '/api/admins' && method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const body = await readJsonBody(req);
      const admin = await createAdmin(body);
      sendJson(res, 201, { admin });
      return;
    }

    const adminMatch = pathname.match(/^\/api\/admins\/(\d+)$/);
    if (adminMatch && method === 'DELETE') {
      const currentAdmin = requireAdmin(req, res);
      if (!currentAdmin) return;
      const result = await deleteAdmin(Number(adminMatch[1]), currentAdmin.id);
      if (!result.deleted) {
        sendJson(res, result.reason === 'not_found' ? 404 : 400, {
          error: result.message || 'Administrador no encontrado.',
        });
        return;
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    // --- CATEGORIES ---
    if (pathname === '/api/categories' && method === 'GET') {
      const categories = await listCategories();
      sendJson(res, 200, { categories });
      return;
    }

    if (pathname === '/api/categories' && method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const body = await readJsonBody(req);
      const category = await createCategory(body);
      sendJson(res, 201, { category });
      return;
    }

    const catMatch = pathname.match(/^\/api\/categories\/(\d+)$/);
    if (catMatch) {
      const id = Number(catMatch[1]);
      if (method === 'PUT') {
        if (!requireAdmin(req, res)) return;
        const body = await readJsonBody(req);
        const category = await updateCategory(id, body);
        if (!category) {
          sendJson(res, 404, { error: 'Categoría no encontrada.' });
          return;
        }
        sendJson(res, 200, { category });
        return;
      }
      if (method === 'DELETE') {
        if (!requireAdmin(req, res)) return;
        const result = await deleteCategory(id);
        if (!result.deleted) {
          sendJson(res, result.reason === 'not_found' ? 404 : 400, {
            error: result.message || 'Categoría no encontrada.',
          });
          return;
        }
        sendJson(res, 200, { ok: true });
        return;
      }
    }

    // --- IMAGE UPLOAD ---
    if (pathname === '/api/upload' && method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const body = await readJsonBody(req, 4.5 * 1024 * 1024);
      const url = await handleImageUpload(body.dataUrl);
      sendJson(res, 201, { url });
      return;
    }

    // --- PRODUCTS ---
    if (pathname === '/api/products' && method === 'GET') {
      const { admin } = getAuthenticatedAdmin(req);
      const includeInactive = urlObj.searchParams.get('all') === '1' && Boolean(admin);
      const categorySlug = urlObj.searchParams.get('category') || '';
      const group = urlObj.searchParams.get('group') || '';
      const query = urlObj.searchParams.get('q') || '';
      const products = await listProducts({ includeInactive, categorySlug, group, query });
      sendJson(res, 200, { products });
      return;
    }

    if (pathname === '/api/products' && method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const body = await readJsonBody(req);
      const product = await createProduct(body);
      sendJson(res, 201, { product });
      return;
    }

    const prodMatch = pathname.match(/^\/api\/products\/(\d+)$/);
    if (prodMatch) {
      const id = Number(prodMatch[1]);
      if (method === 'GET') {
        const product = await getProductById(id);
        if (!product) {
          sendJson(res, 404, { error: 'Producto no encontrado.' });
          return;
        }
        sendJson(res, 200, { product });
        return;
      }
      if (method === 'PUT') {
        if (!requireAdmin(req, res)) return;
        const previous = await getProductById(id);
        if (!previous) {
          sendJson(res, 404, { error: 'Producto no encontrado.' });
          return;
        }
        const body = await readJsonBody(req);
        const product = await updateProduct(id, body);
        if (previous.image_url !== product.image_url) {
          await cleanupLocalUploadIfUnused(previous.image_url);
        }
        sendJson(res, 200, { product });
        return;
      }
      if (method === 'DELETE') {
        if (!requireAdmin(req, res)) return;
        const deleted = await deleteProduct(id);
        if (!deleted) {
          sendJson(res, 404, { error: 'Producto no encontrado.' });
          return;
        }
        await cleanupLocalUploadIfUnused(deleted.image_url);
        sendJson(res, 200, { ok: true });
        return;
      }
    }

    sendJson(res, 404, { error: 'Ruta de API no encontrada.' });
  } catch (err) {
    const message = err && err.message ? err.message : 'Error interno del servidor.';
    const status = message.includes('UNIQUE constraint') ? 409 : 400;
    sendJson(res, status, {
      error: message.includes('UNIQUE constraint') ? 'Ya existe un registro con ese nombre.' : message,
    });
  }
}

async function handleRequest(req, res) {
  const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(urlObj.pathname);

  if (pathname.startsWith('/api/')) {
    await handleApi(req, res, urlObj);
    return;
  }

  if (pathname.startsWith('/uploads/')) {
    const rel = pathname.slice('/uploads/'.length);
    safeServeFile(res, UPLOADS_DIR, rel);
    return;
  }

  if (pathname === '/' || pathname === '/index.html') {
    safeServeFile(res, PUBLIC_DIR, 'index.html');
    return;
  }

  if (pathname === '/admin' || pathname === '/admin/') {
    safeServeFile(res, PUBLIC_DIR, 'admin.html');
    return;
  }

  const relPublic = pathname.replace(/^\/+/, '');
  safeServeFile(res, PUBLIC_DIR, relPublic);
}

module.exports = { handleRequest };
