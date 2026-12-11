#!/usr/bin/env node
/* ============================================================================
   make-og.mjs — Genera la imagen Open Graph NEUTRAL (1200×630) para compartir
   /familias por WhatsApp: logo + texto, SIN fotos de niños.
   Salida: images/familias-og.png (en la raíz del sitio).

   Uso:  node make-og.mjs ["Zona de familias · Animakids 2026"]
   ============================================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let sharp; try { sharp = require('sharp'); } catch { console.error('Corre: cd scripts/familias && npm install'); process.exit(1); }

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../');
const TITLE = process.argv[2] || 'Zona de familias';
const SUB = process.argv[3] || 'Animakids 2026';
const out = path.join(ROOT, 'images', 'familias-og.png');

const duckPath = path.join(ROOT, 'images', 'blacky-animakids-light.svg');
let duckB64 = '';
try { duckB64 = fs.readFileSync(duckPath).toString('base64'); } catch {}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#FFFFFF"/>
  <rect width="1200" height="14" fill="#F39200"/>
  <rect y="616" width="1200" height="14" fill="#DEC520"/>
  ${duckB64 ? `<image href="data:image/svg+xml;base64,${duckB64}" x="90" y="150" width="330" height="330"/>` : ''}
  <text x="470" y="300" font-family="Arial, Helvetica, sans-serif" font-size="68" font-weight="800" fill="#444444">${esc(TITLE)}</text>
  <text x="470" y="372" font-family="Arial, Helvetica, sans-serif" font-size="44" font-weight="700" fill="#F39200">${esc(SUB)}</text>
  <text x="470" y="430" font-family="Arial, Helvetica, sans-serif" font-size="26" fill="#777777">blackquack.cl · acceso privado</text>
</svg>`;

await sharp(Buffer.from(svg)).png().toFile(out);
console.log('✓ OG generada:', out);
