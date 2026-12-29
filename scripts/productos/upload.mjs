#!/usr/bin/env node
/* Sube el archivo de un producto digital al bucket R2 privado `bqs-productos`.

   Uso:
     node scripts/productos/upload.mjs <archivo-local> <clave-en-r2>

   Ejemplo:
     node scripts/productos/upload.mjs ./plantillas.zip BQ-010/plantillas.zip

   Luego copia esa MISMA clave en el campo "Clave del archivo en R2" del producto
   en el Studio de Sanity (y marca "Es producto digital").

   OJO (gotcha del repo): wrangler opera sobre almacenamiento LOCAL sin `--remote`.
   Este script SIEMPRE usa `--remote` para que el archivo llegue al bucket real
   que leen las Functions desplegadas. */

import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';

const [, , file, key] = process.argv;

if (!file || !key) {
  console.error('Uso: node scripts/productos/upload.mjs <archivo-local> <clave-en-r2>');
  console.error('Ej:  node scripts/productos/upload.mjs ./plantillas.zip BQ-010/plantillas.zip');
  process.exit(1);
}
if (!existsSync(file)) {
  console.error('No existe el archivo local: ' + file);
  process.exit(1);
}
if (key.includes('..') || key.startsWith('/')) {
  console.error('Clave R2 inválida (no uses ".." ni la inicies con "/").');
  process.exit(1);
}

const BUCKET = process.env.PRODUCTS_BUCKET_NAME || 'bqs-productos';
const sizeMB = (statSync(file).size / (1024 * 1024)).toFixed(1);

console.log('Subiendo ' + file + ' (' + sizeMB + ' MB) → ' + BUCKET + '/' + key + '  [--remote]');
try {
  execFileSync('npx', ['wrangler', 'r2', 'object', 'put', BUCKET + '/' + key, '--file=' + file, '--remote'], { stdio: 'inherit' });
} catch (e) {
  console.error('\nFalló la subida. ¿Está creado el bucket "' + BUCKET + '" y tienes sesión de wrangler?');
  process.exit(1);
}
console.log('\n✔ Listo. En Sanity, campo "Clave del archivo en R2":  ' + key);
