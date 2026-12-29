import {defineType, defineField} from 'sanity'
import {CogIcon} from '@sanity/icons/Cog'

/**
 * Configuración del sitio (singleton, _id fijo `siteConfig`). Hoy solo el
 * interruptor de la tienda. Lo lee /api/site-config (cacheado en el edge) y lo
 * aplica js/storefront.js (setStoreVisible). NO contiene secretos.
 */
export const siteConfig = defineType({
  name: 'siteConfig',
  title: 'Configuración del sitio',
  type: 'document',
  icon: CogIcon,
  fields: [
    defineField({
      name: 'storeEnabled',
      title: 'Tienda activada',
      type: 'boolean',
      description:
        'Enciende o apaga toda la tienda: link "Tienda" del menú, carrito y búsqueda, páginas de tienda y las secciones comerciales de la portada. Tarda ~5 min en reflejarse (caché).',
      initialValue: false,
    }),
  ],
  preview: {
    select: {on: 'storeEnabled'},
    prepare({on}) {
      return {title: 'Configuración del sitio', subtitle: on ? 'Tienda: ACTIVADA' : 'Tienda: desactivada'}
    },
  },
})
