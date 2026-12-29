import {defineType, defineField} from 'sanity'
import {ComponentIcon} from '@sanity/icons/Component'

/**
 * Variante de producto — espejo del content type `productVariant` de Contentful (§5.1).
 * La variante NO tiene SKU propio: se identifica por sus atributos (talla / color /
 * diseño) bajo su producto padre, igual que la llave de stock en D1 (variantKey).
 * El precio cae al del producto si falta. `stock` es el stock INICIAL (D1 manda en vivo).
 */
export const productVariant = defineType({
  name: 'productVariant',
  title: 'Variante',
  type: 'document',
  icon: ComponentIcon,
  fields: [
    defineField({
      name: 'size',
      title: 'Talla',
      type: 'string',
    }),
    defineField({
      name: 'color',
      title: 'Color',
      type: 'string',
    }),
    defineField({
      name: 'design',
      title: 'Diseño',
      type: 'string',
    }),
    defineField({
      name: 'price',
      title: 'Precio (CLP)',
      type: 'number',
      description: 'Si falta, cae al precio del producto. Entero en pesos chilenos.',
      validation: (rule) => rule.integer().min(0),
    }),
    defineField({
      name: 'stock',
      title: 'Stock inicial',
      type: 'number',
      description: 'Semilla. El stock EN VIVO lo manda D1, no este campo.',
      validation: (rule) => rule.integer().min(0),
    }),
  ],
  preview: {
    select: {size: 'size', color: 'color', design: 'design', price: 'price'},
    prepare({size, color, design, price}) {
      const axes = [size, color, design].filter(Boolean).join(' · ')
      return {
        title: axes || 'Variante',
        subtitle: price != null ? `$${price.toLocaleString('es-CL')}` : undefined,
      }
    },
  },
})
