import {defineType, defineField, defineArrayMember} from 'sanity'
import {PackageIcon} from '@sanity/icons/Package'

/**
 * Producto — espejo del content type `product` de Contentful (ver ARCHITECTURE.md §5.1).
 *
 * Notas de migración Contentful → Sanity:
 *  - El SKU vive en el campo `sku` (en Contentful era el campo `id`, displayField).
 *    NO se usa como _id de Sanity; es la llave para enlazar con D1 y para hacer
 *    upsert al importar.
 *  - `stock` aquí es el stock INICIAL (semilla). La verdad en vivo sigue en D1.
 *  - Contentful guardaba la descripción como `descripcin` (sin tilde); aquí es `description`.
 */
export const product = defineType({
  name: 'product',
  title: 'Producto',
  type: 'document',
  icon: PackageIcon,
  fields: [
    defineField({
      name: 'sku',
      title: 'SKU',
      type: 'string',
      description: 'Código visible del producto, ej. BQ-001. Llave para enlazar con el stock en D1.',
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'title',
      title: 'Título',
      type: 'string',
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'description',
      title: 'Descripción',
      type: 'text',
      rows: 3,
    }),
    defineField({
      name: 'category',
      title: 'Categoría',
      type: 'string',
    }),
    defineField({
      name: 'visible',
      title: 'Mostrar en la tienda',
      type: 'boolean',
      description:
        'Si está apagado, el producto NO aparece en el listado de la tienda, pero ' +
        'sigue comprándose desde su landing (/l/<slug>). Útil para productos ' +
        'exclusivos de una campaña.',
      initialValue: true,
    }),
    defineField({
      name: 'price',
      title: 'Precio (CLP)',
      type: 'number',
      description: 'Precio del producto simple / fallback. Entero en pesos chilenos.',
      validation: (rule) => rule.required().integer().min(0),
    }),
    defineField({
      name: 'stock',
      title: 'Stock inicial',
      type: 'number',
      description: 'Semilla para productos simples. El stock EN VIVO lo manda D1, no este campo.',
      validation: (rule) => rule.integer().min(0),
    }),
    defineField({
      name: 'image',
      title: 'Imagen principal',
      type: 'image',
      options: {hotspot: true},
    }),
    defineField({
      name: 'imageViews',
      title: 'Imágenes adicionales',
      type: 'array',
      of: [defineArrayMember({type: 'image', options: {hotspot: true}})],
    }),
    defineField({
      name: 'variants',
      title: 'Variantes',
      type: 'array',
      of: [defineArrayMember({type: 'reference', to: [{type: 'productVariant'}]})],
    }),
    defineField({
      name: 'details',
      title: 'Detalles',
      type: 'array',
      description: 'Bloque de texto enriquecido (equivale al RichText de Contentful).',
      of: [defineArrayMember({type: 'block'})],
    }),
    // --- Producto digital (descarga que se libera al pagar) ---
    defineField({
      name: 'digital',
      title: 'Es producto digital',
      type: 'boolean',
      description:
        'Si está activo: no usa stock ni envío; al pagarse, el comprador obtiene un link de descarga. El archivo vive privado en R2 (no se sube aquí).',
      initialValue: false,
      fieldset: 'digital',
    }),
    defineField({
      name: 'digitalKey',
      title: 'Clave del archivo en R2',
      type: 'string',
      description:
        'Ruta del archivo en el bucket privado bqs-productos, ej. BQ-010/plantillas.zip. Súbelo con el script de admin; aquí solo va la ruta.',
      fieldset: 'digital',
      // Obligatoria solo si el producto es digital.
      validation: (rule) =>
        rule.custom((value, context) => {
          const doc = context.document as {digital?: boolean} | undefined
          if (doc?.digital && !String(value || '').trim()) return 'Un producto digital necesita la clave del archivo en R2.'
          return true
        }),
    }),
    defineField({
      name: 'digitalFilename',
      title: 'Nombre de archivo al descargar',
      type: 'string',
      description: 'Nombre con el que se guarda la descarga, ej. Plantillas-BlackQuack.zip. Si se deja vacío, se usa el de la clave R2.',
      fieldset: 'digital',
    }),
    // --- Envío (para cotizar courier) ---
    defineField({
      name: 'weightGrams',
      title: 'Peso (g)',
      type: 'number',
      description: 'Para cotizar el envío. Si falta, el backend usa 500 g por defecto.',
      validation: (rule) => rule.integer().min(0),
      fieldset: 'shipping',
    }),
    defineField({
      name: 'heightCm',
      title: 'Alto (cm)',
      type: 'number',
      validation: (rule) => rule.integer().min(0),
      fieldset: 'shipping',
    }),
    defineField({
      name: 'widthCm',
      title: 'Ancho (cm)',
      type: 'number',
      validation: (rule) => rule.integer().min(0),
      fieldset: 'shipping',
    }),
    defineField({
      name: 'lengthCm',
      title: 'Largo (cm)',
      type: 'number',
      validation: (rule) => rule.integer().min(0),
      fieldset: 'shipping',
    }),
  ],
  fieldsets: [
    {name: 'digital', title: 'Producto digital (descarga al pagar)', options: {collapsible: true, collapsed: true}},
    {name: 'shipping', title: 'Envío (peso y dimensiones)', options: {collapsible: true, collapsed: true}},
  ],
  preview: {
    select: {title: 'title', subtitle: 'sku', media: 'image'},
  },
})
