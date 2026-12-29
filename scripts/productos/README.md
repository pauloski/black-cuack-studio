# Productos digitales (descarga que se libera al pagar)

Vende un archivo que se entrega **solo tras el pago confirmado por Flow**. El
archivo vive privado en un bucket R2; el link de descarga se revela en la web
pidiendo **email + nº de orden** (sin email saliente). Caducidad **72 h**, tope
**5 descargas** por archivo.

## Cómo funciona (flujo)

1. En el Studio, el producto tiene **Es producto digital = ✓** y una **Clave del
   archivo en R2** (ej. `BQ-010/plantillas.zip`). No usa stock ni envío.
2. El comprador paga. `functions/api/flow/confirm.js` (webhook, fuente de verdad)
   crea la *titularidad* (entitlement) en KV al acreditarse el pago.
3. En `/gracias` y en `seguimiento.html`, el comprador ingresa su email →
   `POST /api/download/grant` verifica email + orden pagada y entrega un link
   firmado (HMAC, vida corta) a `GET /api/download/file`, que transmite desde R2.

## Setup por única vez (acciones en Cloudflare)

1. **Crear el bucket** (una vez):
   ```
   npx wrangler r2 bucket create bqs-productos
   ```
2. **Binding en Pages** (proyecto `black-cuack-studio`): en el dashboard de
   Cloudflare → Pages → Settings → Functions → R2 bindings, agregar en
   **Production y Preview**:
   - Variable name: `PRODUCTS_BUCKET`  → Bucket: `bqs-productos`
   (Los bindings "take effect on the next deployment".)
3. **Secret de firma** (opcional): el firmado usa `DOWNLOAD_SECRET` y, si no
   existe, cae a `COOKIE_SECRET` (que ya está en este proyecto por la zona
   familias). O sea funciona sin tocar nada; si quieres uno dedicado, agrega el
   secret `DOWNLOAD_SECRET` en Production y Preview.

## Publicar un producto digital

1. Subir el archivo al bucket:
   ```
   node scripts/productos/upload.mjs ./mi-archivo.zip BQ-010/mi-archivo.zip
   ```
2. En el Studio: crear/editar el producto, marcar **Es producto digital**, pegar
   la **Clave del archivo en R2** (`BQ-010/mi-archivo.zip`), opcional el **Nombre
   de archivo al descargar**, y poner **precio ≥ $350** (mínimo de Flow).
3. Publicar. El catálogo (`/api/catalog`) refresca en ~5 min (caché de edge).

## Notas

- La clave R2 **nunca** se expone al navegador: solo viaja el booleano `digital`.
- Carrito **mixto** (físico + digital): lo físico reserva stock y cobra envío; lo
  digital se libera al pagar. Un pago, dos entregas.
- Revocar por reembolso / email automático del link / watermark por comprador:
  pendientes de **fase 2**.
