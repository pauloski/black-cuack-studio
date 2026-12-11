# Zona de familias — guía

Zona privada de descargas para las familias de cada edición del taller Animakids.
El material (videos y fotos de menores) vive en un bucket **R2 privado** y solo se
entrega con una **cookie de sesión** que se obtiene con el **código** que envías por
WhatsApp. El código nunca se guarda en texto: solo su hash HMAC.

- **Front:** `familias/` (una sola app para acceso + galería + encuesta).
- **Backend:** `functions/familias/*`, `functions/media/*`, `functions/api/login.js`, `functions/api/survey.js`, lib en `functions/_lib/familias.js`.
- **Tooling local (no se despliega):** `scripts/familias/` (procesar media, administrar ediciones, exportar encuestas).
- **Bindings necesarios en Pages:** `BUCKET` (R2), `EDITIONS` (KV), `RATE_LIMIT` (KV). **Secreto:** `COOKIE_SECRET`.

URLs:
- `/familias/` → pantalla genérica (un campo de código, no lista ediciones).
- `/familias/<edición>/` → acceso + galería de esa edición (ej. `/familias/2026/`).
- `/media/<edición>/...` → stream privado desde R2 (401 sin cookie válida).

---

## Requisitos locales

- Node 18+ · `ffmpeg`/`ffprobe` · `aws` CLI (subida multipart a R2) · `wrangler` (autenticado).
- Opcional pero recomendado: `exiftool` (`brew install exiftool`) para quitar el GPS de las
  fotos **sin recomprimir** el original. Sin él, el script recomprime con sharp (también quita GPS).

---

## Puesta en marcha (una sola vez)

### 1. Autenticar wrangler
```bash
wrangler login
```

### 2. Crear el bucket R2 y los KV
```bash
wrangler r2 bucket create bqs-familias          # bucket PRIVADO (no habilites dominio r2.dev)
wrangler kv namespace create EDITIONS            # anota el id que imprime
wrangler kv namespace create RATE_LIMIT          # anota el id que imprime
# (si tu wrangler es antiguo, usa la forma con dos puntos: wrangler kv:namespace create EDITIONS)
```

### 3. Credenciales S3 de R2 (para subir el material)
En el panel de Cloudflare → **R2 → Manage R2 API Tokens → Create API Token**:
- Permisos: **Object Read & Write**, alcance: solo el bucket `bqs-familias`.
- Copia **Access Key ID**, **Secret Access Key** y tu **Account ID** (del endpoint S3).

Exporta en tu terminal (no guardes esto en el repo):
```bash
export R2_ACCOUNT_ID="<tu-account-id>"
export AWS_ACCESS_KEY_ID="<access-key-id>"
export AWS_SECRET_ACCESS_KEY="<secret-access-key>"
```

### 4. Generar el COOKIE_SECRET
```bash
openssl rand -hex 32
```
Guárdalo (lo usarás al crear ediciones y en Pages). **Si lo cambias, invalidas todas las
sesiones y todos los códigos ya creados.**

### 5. Configurar Cloudflare Pages (panel del proyecto)
En **Settings → Functions / Variables** del proyecto Pages, para **Production y Preview**:
- **KV namespace bindings:** `EDITIONS` → namespace EDITIONS · `RATE_LIMIT` → namespace RATE_LIMIT
- **R2 bucket bindings:** `BUCKET` → `bqs-familias`
- **Variables and Secrets:** `COOKIE_SECRET` → el valor del paso 4 (marcar como *Secret*)

### 6. Instalar dependencias del tooling y generar la imagen OG
```bash
cd scripts/familias
npm install
npm run make-og        # genera images/familias-og.png (logo + texto, sin fotos de niños)
```

---

## Abrir una nueva edición (4 pasos)

> Una "edición" = año + grupo opcional. Id = `2026` o `2027/montessori-yerpun`.

**1) Crear la edición** (guarda solo el hash del código en KV):
```bash
cd scripts/familias
export COOKIE_SECRET="<el mismo de Pages>"
export EDITIONS_NS_ID="<id del KV EDITIONS>"
node edition.mjs create 2026
# pide: título (Animakids 2026), código (el de WhatsApp), accessUntil (2027-03-31), reviewUrl
```

**2) Procesar y subir el material** (re-ejecutable; salta lo ya hecho):
```bash
# con R2_ACCOUNT_ID / AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY exportados (paso 3)
node prepare-familias.mjs --edition 2026 --src "/Users/pcorrea/Desktop/BQS-Descargas"
# para solo procesar sin subir:  ... --no-upload
```
Genera versiones web 720p de los videos, posters, miniaturas de fotos, zips y `manifest.json`,
y sube todo a `r2://bqs-familias/2026/...` (originales por multipart).

**3) Probar** en el preview (ver más abajo): entra con el código, revisa videos/fotos/encuesta,
y verifica que `/media/2026/...` sin cookie responde 401.

**4) Enviar por WhatsApp** el link + el código:
```
https://<tu-dominio-o-preview>/familias/2026/     ·     código: (el que pusiste)
```

---

## Cerrar una edición

```bash
cd scripts/familias
export EDITIONS_NS_ID="<id del KV EDITIONS>"
node edition.mjs close 2026
```
A partir de ese momento `/familias/2026/` muestra *"Este espacio ya cerró…"* y `/media/2026/...`
responde 403. El material sigue en R2 (puedes borrarlo aparte si quieres). También se cierra
solo cuando pasa `accessUntil`.

Otros comandos: `node edition.mjs list` · `node edition.mjs set-code 2026`.

---

## Desplegar al PREVIEW (no producción)

Trabajamos en la rama `familias`. Opción A (recomendada), deploy directo al preview:
```bash
wrangler pages deploy . --branch familias            # te pedirá el proyecto si hay varios
```
Opción B: hacer push de la rama `familias` y dejar que Cloudflare Pages construya el preview
automáticamente (requiere que los bindings de **Preview** estén configurados, paso 5).

El preview queda en una URL `https://familias.<proyecto>.pages.dev`.

**Checklist de prueba:** 375px y 1440px · entrar con código · reproducir y descargar un video ·
abrir álbum, lightbox y descargar foto/zip · responder encuesta · y confirmar:
```bash
curl -s -o /dev/null -w "%{http_code}\n" https://<preview>/media/2026/manifest.json   # => 401
```

---

## Exportar las respuestas de la encuesta
```bash
cd scripts/familias
# con R2_ACCOUNT_ID / AWS_* exportados
node survey-export.mjs --edition 2026
# genera export/2026/respuestas.csv y respuestas.json
```
Las respuestas son anónimas (sin nombre, email ni datos del niño/a).
