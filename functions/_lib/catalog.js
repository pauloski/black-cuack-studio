/* Catálogo leído desde Sanity del lado servidor.

   Razón de existir: el precio que se cobra NUNCA puede venir del navegador. El
   browser manda {id, size, color, design, qty}; el precio y la variante se
   resuelven acá contra Sanity. El stock lo valida D1 (reserva atómica), no este
   módulo. El shape del Map es idéntico al que antes producía Contentful, así que
   checkout, feed, sitemap, stock y shipping no cambian. */

import { variantKey } from './stock.js';
import { fetchCatalog } from './sanity.js';

// Número válido (> vacío/no numérico → null). Para campos opcionales.
function numOrNull(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export async function getCatalog(env, opts = {}) {
  const products = await fetchCatalog(env, opts); // array normalizado desde Sanity (GROQ)

  const map = new Map();
  for (const p of products || []) {
    if (!p.id) continue;
    const price = Math.round(Number(p.price) || 0);

    const variants = (p.variants || []).map((v) => {
      const attrs = { size: v.size || '', color: v.color || '', design: v.design || '' };
      return {
        ...attrs,
        key: variantKey(attrs),
        price: Math.round(Number(v.price != null ? v.price : price) || 0),
        initialStock: v.stock != null ? Number(v.stock) : 0
      };
    });

    // Producto digital: no usa stock ni envío; al pagar se libera la descarga.
    // La clave R2 (digital_key) es SOLO servidor (nunca se expone al browser).
    const digital = !!p.digital;

    map.set(p.id, {
      id: p.id,
      product_title: p.product_title || '',
      description: p.description || '',
      image_url: p.image_url || '',
      price,
      stock: p.stock != null ? Number(p.stock) : null, // fallback simple
      digital,
      digital_key: digital ? String(p.digitalKey || '').trim() : '',
      digital_filename: digital ? String(p.digitalFilename || '').trim() : '',
      // Peso y dimensiones para cotizar el envío. Si faltan, shipping-quote usa
      // un peso y una caja por defecto.
      peso_gramos: numOrNull(p.peso_gramos),
      alto_cm: numOrNull(p.alto_cm),
      ancho_cm: numOrNull(p.ancho_cm),
      largo_cm: numOrNull(p.largo_cm),
      variants
    });
  }
  return map;
}

/* Unidades a sembrar en D1: cada variante, o una sola unidad '' si es simple.
   Para producto simple sin stock global definido, siembra 0 (y se registra). */
export function seedUnits(product) {
  if (product.variants.length) {
    return product.variants.map((v) => ({
      size: v.size, color: v.color, design: v.design, initialStock: v.initialStock
    }));
  }
  return [{ size: '', color: '', design: '', initialStock: product.stock != null ? product.stock : 0 }];
}

/* Valida y precia el carrito. Resuelve la variante elegida y su precio de
   servidor. NO valida stock: eso lo hace la reserva atómica en D1. */
export function priceCart(items, catalog) {
  if (!Array.isArray(items) || items.length === 0) return { error: 'Carrito vacío.' };
  if (items.length > 50) return { error: 'Demasiados ítems.' };

  const lines = [];
  let amount = 0;

  for (const raw of items) {
    const id = String(raw && raw.id ? raw.id : '');
    const qty = Number(raw && raw.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 20) {
      return { error: 'Cantidad inválida para ' + (id || 'un producto') + '.' };
    }

    const p = catalog.get(id);
    if (!p) return { error: 'Producto no disponible: ' + id + '.' };

    const attrs = { size: raw.size || '', color: raw.color || '', design: raw.design || '' };
    const key = variantKey(attrs);

    let unitPrice, label;
    if (p.variants.length) {
      const variant = p.variants.find((v) => v.key === key);
      if (!variant) return { error: 'Debes elegir una variante válida de ' + p.product_title + '.' };
      unitPrice = variant.price;
      label = [variant.size, variant.color, variant.design].filter(Boolean).join(' / ');
    } else {
      unitPrice = p.price;
      label = '';
    }
    if (unitPrice <= 0) return { error: 'Producto sin precio válido: ' + id + '.' };

    lines.push({
      id: p.id, key, product_title: p.product_title, variant_label: label,
      size: attrs.size, color: attrs.color, design: attrs.design,
      qty, unit_price: unitPrice, line_total: unitPrice * qty,
      // Marca digital + clave R2 (solo servidor; se guarda en la orden en KV).
      digital: !!p.digital,
      digital_key: p.digital ? p.digital_key : '',
      digital_filename: p.digital ? p.digital_filename : '',
    });
    amount += unitPrice * qty;
  }

  amount = Math.round(amount);
  if (amount <= 0) return { error: 'Monto inválido.' };
  return { lines, amount };
}

/* "Polerón BlackQuack (M) x2 + 1 más" — subject tope 255 en Flow. */
export function buildSubject(lines) {
  const l0 = lines[0];
  const head = l0.product_title + (l0.variant_label ? ' (' + l0.variant_label + ')' : '') + (l0.qty > 1 ? ' x' + l0.qty : '');
  const rest = lines.length - 1;
  const subject = 'BlackQuack — ' + head + (rest > 0 ? ' + ' + rest + ' producto' + (rest > 1 ? 's' : '') + ' más' : '');
  return subject.slice(0, 255);
}
