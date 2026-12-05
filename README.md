# Vitalook — Vive bien • Compra mejor

Plataforma web elegante y sólida para la venta de vitaminas, suplementos dietarios, suplementos de gimnasio, ropa para niño, hombre, mujer y adulto, maquillaje, cuidado personal y accesorios.

## Cómo iniciar el proyecto en local

1. **Opción rápida (Windows):** Haz doble clic en `start-vitalook.bat`.
2. **Opción por terminal:**
   ```bash
   node server.js
   ```
3. Abre en tu navegador:
   - **Tienda de clientes (inicio):** http://localhost:3000 (con el botón **Ingreso solo administradores** en la parte superior).
   - **Panel de administradores:** http://localhost:3000/admin

## Líneas de WhatsApp configuradas

- **Vitaminas, Suplementos Dietarios y Suplementos de Gimnasio:** `3133446721` (`+57 313 344 6721`)
- **Ropa (niño, hombre, mujer, adulto), Maquillaje, Cuidado Personal y Accesorios:** `3136126191` (`+57 313 612 6191`)

## Administradores iniciales

- **Usuario 1:** `DavidAlcaraz23`
- **Usuario 2:** `Mariafernandasanchez03`

*(Desde el panel `/admin` → pestaña **Administradores** puedes crear nuevos administradores o eliminar otros usuarios.)*

## Despliegue en Vercel

El proyecto ya incluye `vercel.json` y `api/index.js` listos para desplegar en Vercel:

1. Sube esta carpeta a un repositorio de GitHub (o usa `vercel` CLI).
2. Importa el proyecto en Vercel (Framework Preset: **Other**).
3. **Importante para persistencia permanente en Vercel:**
   Sin variables de entorno, Vercel usa almacenamiento temporal (`/tmp`) que se reinicia en cada despliegue o reposo del servidor. Para guardar productos, categorías, imágenes y nuevos administradores de forma permanente en la nube:
   - Crea una base de datos gratuita en **Turso** (`https://turso.tech`) y agrega en *Vercel → Settings → Environment Variables*:
     - `TURSO_DATABASE_URL` (`libsql://...`)
     - `TURSO_AUTH_TOKEN`
     - `SESSION_SECRET` (cualquier clave secreta larga)
   - *(Opcional)* Si agregas `BLOB_READ_WRITE_TOKEN` (Vercel Blob), las imágenes subidas se guardarán en Vercel Blob; si no, se optimizan y guardan directamente en la base de datos.
