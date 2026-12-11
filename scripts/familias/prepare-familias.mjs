#!/usr/bin/env node
/* ============================================================================
   prepare-familias.mjs — Procesa y (opcionalmente) sube el material de una
   edición de la Zona de familias a Cloudflare R2.

   Uso:
     node prepare-familias.mjs --edition 2026 --src "/Users/.../BQS-Descargas"
   Opciones:
     --work <dir>     Carpeta de trabajo (default: ./build/<edition>)
     --bucket <name>  Bucket R2 (default: bqs-familias)
     --no-upload      Solo procesa local, no sube a R2
   Variables de entorno para subir (solo con subida):
     R2_ACCOUNT_ID, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY

   Re-ejecutable: salta lo ya procesado y usa `aws s3 sync` (no re-sube iguales).
   ============================================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  parseArgs, run, capture, has, probe, humanSize, mmss, slug, cleanFileName,
  ensureDir, exists, IMAGE_EXT, VIDEO_EXT,
} from './lib/common.mjs';

const require = createRequire(import.meta.url);
let sharp, archiver;
try { sharp = require('sharp'); archiver = require('archiver'); }
catch { console.error('Faltan dependencias. Corre:  cd scripts/familias && npm install'); process.exit(1); }

const args = parseArgs(process.argv.slice(2));
const EDITION = args.edition;
const SRC = args.src;
const BUCKET = args.bucket || 'bqs-familias';
const UPLOAD = !args['no-upload'];
if (!EDITION || !SRC) { console.error('Faltan --edition y --src'); process.exit(1); }
if (!exists(SRC)) { console.error('No existe --src: ' + SRC); process.exit(1); }

const WORK = path.resolve(args.work || path.join(path.dirname(new URL(import.meta.url).pathname), 'build', EDITION));
ensureDir(WORK);

// Títulos confirmados para Animakids 2026 (id de 3 dígitos del nombre de archivo).
// Para otras ediciones: pon un titles.json en --src para sobre-escribir/añadir.
const DEFAULT_TITLES = {
  '001': 'Pajarístico', '002': 'Taller de stop motion', '003': 'Proyecto Muuu',
  '004': 'Juguetes ópticos', '005': 'Animakids Kids', '006': 'Proyectos',
};
let TITLES = { ...DEFAULT_TITLES };
if (exists(path.join(SRC, 'titles.json'))) {
  try { TITLES = { ...TITLES, ...JSON.parse(fs.readFileSync(path.join(SRC, 'titles.json'), 'utf8')) }; } catch {}
}

const HAS_EXIFTOOL = has('exiftool');
if (!HAS_EXIFTOOL) {
  console.warn('[aviso] exiftool no está instalado: los originales de fotos se limpiarán de GPS\n' +
    '        recomprimiendo con sharp (calidad 92). Para conservar el original intacto sin GPS:\n' +
    '        brew install exiftool  y vuelve a correr.');
}

const titleFromFile = (file) => {
  const m = file.match(/-(\d{3})-/);
  if (m && TITLES[m[1]]) return { id: m[1], title: TITLES[m[1]] };
  const base = path.basename(file, path.extname(file)).replace(/^Animakids-\d{4}-\d{3}-/, '');
  const words = base.replace(/[-_]+/g, ' ').trim();
  return { id: m ? m[1] : slug(base), title: words.charAt(0).toUpperCase() + words.slice(1) };
};

// ---------------------------------------------------------------- VIDEOS ----
function listVideos() {
  return fs.readdirSync(SRC)
    .filter((f) => VIDEO_EXT.has(path.extname(f).toLowerCase()))
    .sort();
}

async function processVideo(file) {
  const abs = path.join(SRC, file);
  const { id, title } = titleFromFile(file);
  const meta = probe(abs);
  const size = fs.statSync(abs).size;
  const webOut = path.join(WORK, 'videos/web', `${id}.mp4`);
  const posterOut = path.join(WORK, 'videos/posters', `${id}.webp`);
  ensureDir(path.dirname(webOut)); ensureDir(path.dirname(posterOut));

  // Web: si es grande (>720p) lo bajamos a 720p; si ya es <=720p, solo +faststart.
  if (!exists(webOut)) {
    if (meta.height > 720) {
      console.log(`  · web 720p  ${file}`);
      run('ffmpeg', ['-y', '-i', abs, '-vf', 'scale=-2:720', '-c:v', 'libx264', '-crf', '23',
        '-preset', 'veryfast', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', webOut], { quiet: true });
    } else {
      console.log(`  · web copy  ${file} (ya es baja resolución, solo +faststart)`);
      run('ffmpeg', ['-y', '-i', abs, '-c', 'copy', '-movflags', '+faststart', webOut], { quiet: true });
    }
  } else { console.log(`  · web OK    ${id} (ya existía)`); }

  // Poster ~segundo 3 (o la mitad si dura poco). Este ffmpeg no trae libwebp,
  // así que extraemos un frame PNG y lo convertimos a WebP con sharp.
  if (!exists(posterOut)) {
    const ss = Math.min(3, Math.max(0, Math.floor(meta.duration / 2)));
    const tmpPng = posterOut.replace(/\.webp$/, '.tmp.png');
    run('ffmpeg', ['-y', '-ss', String(ss), '-i', abs, '-frames:v', '1', '-vf', 'scale=640:-2', tmpPng], { quiet: true });
    await sharp(tmpPng).webp({ quality: 80 }).toFile(posterOut);
    try { fs.unlinkSync(tmpPng); } catch {}
  }

  return {
    id, title, type: 'video',
    durationSec: meta.duration, duration: mmss(meta.duration),
    width: meta.width, height: meta.height,
    poster: `videos/posters/${id}.webp`,
    web: `videos/web/${id}.mp4`,
    original: `videos/original/${file}`,
    originalName: file,
    originalSize: size, originalSizeLabel: humanSize(size),
    _srcOriginal: abs,
  };
}

// ---------------------------------------------------------------- FOTOS -----
function listAlbums() {
  const fotosDir = path.join(SRC, 'fotos');
  if (!exists(fotosDir)) return [];
  const entries = fs.readdirSync(fotosDir, { withFileTypes: true });
  const subdirs = entries.filter((e) => e.isDirectory());
  const albums = [];
  if (subdirs.length) {
    for (const d of subdirs) {
      const dir = path.join(fotosDir, d.name);
      const files = imgFiles(dir);
      if (files.length) albums.push({ title: d.name, slug: slug(d.name), dir, files });
    }
  } else {
    const files = imgFiles(fotosDir);
    if (files.length) albums.push({ title: 'Fotos del taller 2026', slug: 'fotos-del-taller-2026', dir: fotosDir, files });
  }
  return albums;
}
function imgFiles(dir) {
  return fs.readdirSync(dir)
    .filter((f) => IMAGE_EXT.has(path.extname(f).toLowerCase()) && !f.startsWith('.'))
    .sort();
}

async function stripGpsOriginal(srcFile, destFile) {
  if (HAS_EXIFTOOL) {
    fs.copyFileSync(srcFile, destFile);
    // Quita toda la info GPS (EXIF y XMP) sin recomprimir la imagen.
    run('exiftool', ['-overwrite_original', '-gps:all=', '-xmp:gps:all=', destFile], { quiet: true, allowFail: true });
  } else {
    // Fallback: re-encode con sharp (hornea orientación, elimina TODO el metadato incl. GPS).
    const ext = path.extname(destFile).toLowerCase();
    let img = sharp(srcFile).rotate();
    if (ext === '.png') img = img.png();
    else img = img.jpeg({ quality: 92, mozjpeg: true });
    await img.toFile(destFile);
  }
}

async function processAlbum(album) {
  const base = path.join(WORK, 'fotos', album.slug);
  ensureDir(path.join(base, 'thumb'));
  ensureDir(path.join(base, 'view'));
  ensureDir(path.join(base, 'full'));
  const photos = [];
  for (const file of album.files) {
    const srcFile = path.join(album.dir, file);
    const name = cleanFileName(file);            // nombre seguro para URL/descarga
    const nameNoExt = path.basename(name, path.extname(name));
    const thumb = path.join(base, 'thumb', `${nameNoExt}.webp`);
    const view = path.join(base, 'view', `${nameNoExt}.webp`);
    const full = path.join(base, 'full', name);

    if (!exists(thumb)) await sharp(srcFile).rotate().resize(400, 400, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 72 }).toFile(thumb);
    if (!exists(view)) await sharp(srcFile).rotate().resize(1600, 1600, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toFile(view);
    if (!exists(full)) await stripGpsOriginal(srcFile, full);

    let w = 0, h = 0;
    try { const m = await sharp(view).metadata(); w = m.width; h = m.height; } catch {}
    photos.push({
      name,
      full: `fotos/${album.slug}/full/${name}`,
      thumb: `fotos/${album.slug}/thumb/${nameNoExt}.webp`,
      view: `fotos/${album.slug}/view/${nameNoExt}.webp`,
      w, h,
    });
    process.stdout.write('.');
  }
  process.stdout.write('\n');
  return {
    id: album.slug, title: album.title, type: 'album',
    count: photos.length,
    cover: photos.length ? photos[0].thumb : null,
    photos,
    _fullDir: path.join(base, 'full'),
  };
}

function makeZip(files, outPath) {
  return new Promise((resolve, reject) => {
    ensureDir(path.dirname(outPath));
    const output = fs.createWriteStream(outPath);
    const zip = archiver('zip', { zlib: { level: 6 } });
    output.on('close', () => resolve(fs.statSync(outPath).size));
    zip.on('error', reject);
    zip.pipe(output);
    for (const f of files) zip.file(f.abs, { name: f.name });
    zip.finalize();
  });
}

// --------------------------------------------------------------- UPLOAD -----
function r2Env() {
  const acct = process.env.R2_ACCOUNT_ID;
  if (!acct) throw new Error('Falta R2_ACCOUNT_ID en el entorno (ver README). Usa --no-upload para solo procesar.');
  if (!process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
    throw new Error('Faltan AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY (credenciales S3 de R2).');
  }
  return {
    endpoint: `https://${acct}.r2.cloudflarestorage.com`,
    env: {
      AWS_REGION: 'auto',
      AWS_REQUEST_CHECKSUM_CALCULATION: 'WHEN_REQUIRED',
      AWS_RESPONSE_CHECKSUM_VALIDATION: 'WHEN_REQUIRED',
    },
  };
}
function uploadAll(videos) {
  const { endpoint, env } = r2Env();
  const base = ['--endpoint-url', endpoint];
  console.log('\n→ Subiendo derivados (sync) a R2…');
  run('aws', ['s3', 'sync', WORK + '/', `s3://${BUCKET}/${EDITION}/`, '--size-only',
    '--exclude', '*.DS_Store', ...base], { env });
  console.log('→ Subiendo originales de video (multipart, salta los que ya están)…');
  for (const v of videos) {
    const key = `${EDITION}/videos/original/${v.originalName}`;
    const head = run('aws', ['s3api', 'head-object', '--bucket', BUCKET, '--key', key, ...base],
      { env, quiet: true, allowFail: true });
    if (head.status === 0) { console.log(`  · original OK ${v.originalName} (ya estaba)`); continue; }
    console.log(`  · subiendo ${v.originalName} (${v.originalSizeLabel})`);
    run('aws', ['s3', 'cp', v._srcOriginal, `s3://${BUCKET}/${key}`, '--content-type', 'video/mp4', ...base], { env });
  }
}

// ----------------------------------------------------------------- MAIN -----
(async () => {
  console.log(`\n=== Edición: ${EDITION} ===`);
  console.log(`Origen: ${SRC}`);
  console.log(`Trabajo: ${WORK}\n`);

  console.log('VIDEOS:');
  const videoFiles = listVideos();
  const videos = [];
  for (const vf of videoFiles) videos.push(await processVideo(vf));

  console.log('\nFOTOS:');
  const rawAlbums = listAlbums();
  const albums = [];
  for (const a of rawAlbums) {
    console.log(`  álbum "${a.title}" (${a.files.length} fotos)`);
    albums.push(await processAlbum(a));
  }

  // ZIPs
  console.log('\nZIPs:');
  const allFull = [];
  for (const al of albums) {
    const files = al.photos.map((p) => ({ abs: path.join(WORK, p.full), name: p.name }));
    allFull.push(...files);
    if (albums.length > 1) {
      const zipPath = path.join(WORK, 'zips', `${al.id}.zip`);
      const size = await makeZip(files, zipPath);
      al.zip = `zips/${al.id}.zip`; al.zipSize = size; al.zipSizeLabel = humanSize(size);
      console.log(`  · ${al.id}.zip (${al.zipSizeLabel})`);
    }
  }
  let allPhotosZip = null;
  if (allFull.length) {
    const zipPath = path.join(WORK, 'zips', 'todas-las-fotos.zip');
    const size = await makeZip(allFull, zipPath);
    allPhotosZip = { path: 'zips/todas-las-fotos.zip', size, sizeLabel: humanSize(size) };
    console.log(`  · todas-las-fotos.zip (${allPhotosZip.sizeLabel})`);
    if (albums.length === 1) {
      albums[0].zip = allPhotosZip.path; albums[0].zipSize = size; albums[0].zipSizeLabel = allPhotosZip.sizeLabel;
    }
  }

  // Manifest (rutas relativas al prefijo de la edición; el cliente antepone /media/<id>/)
  const manifest = {
    edition: EDITION,
    generatedAt: new Date().toISOString(),
    videos: videos.map(({ _srcOriginal, ...v }) => v),
    albums: albums.map(({ _fullDir, ...a }) => a),
    allPhotosZip: allPhotosZip ? { path: allPhotosZip.path, size: allPhotosZip.size, sizeLabel: allPhotosZip.sizeLabel } : null,
  };
  fs.writeFileSync(path.join(WORK, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`\nmanifest.json escrito (${videos.length} videos, ${albums.length} álbum/es).`);

  if (UPLOAD) uploadAll(videos);
  else console.log('\n(--no-upload) No se subió nada. Revisa ' + WORK);

  console.log('\n✓ Listo.');
})().catch((e) => { console.error('\n✗ Error:', e.message); process.exit(1); });
