import {defineType, defineField, defineArrayMember} from 'sanity'
import {RocketIcon} from '@sanity/icons/Rocket'

/**
 * Landing page editable desde Sanity. Se publica sola en /l/<slug>.
 *
 * Secciones con "Mostrar/Ocultar": el render del servidor (functions/l/[slug].js)
 * pinta solo las visibles. El vínculo al taller es por ID (los talleres viven en
 * D1, no en Sanity); para producto se referencia el documento del catálogo.
 *
 * Dataset público → sin secretos. El texto es contenido de marketing.
 */
export const landingPage = defineType({
  name: 'landingPage',
  title: 'Landing',
  type: 'document',
  icon: RocketIcon,
  groups: [
    {name: 'general', title: 'General', default: true},
    {name: 'hero', title: 'Hero'},
    {name: 'secciones', title: 'Secciones'},
    {name: 'cierre', title: 'Cierre'},
  ],
  fields: [
    // ---- General ----
    defineField({
      name: 'titulo',
      title: 'Nombre interno',
      type: 'string',
      group: 'general',
      description: 'Solo para identificar la landing en Sanity. Ej. "Taller de Verano 2027".',
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'slug',
      title: 'URL (slug)',
      type: 'slug',
      group: 'general',
      options: {source: 'titulo', maxLength: 64},
      description: 'Define la dirección pública: la landing vive en /l/<slug>. Ej. "verano".',
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'activa',
      title: 'Publicada',
      type: 'boolean',
      group: 'general',
      description: 'Si está apagada, la landing no se muestra (devuelve 404).',
      initialValue: true,
    }),
    defineField({
      name: 'tipo',
      title: 'Tipo',
      type: 'string',
      group: 'general',
      options: {
        list: [
          {title: 'Taller (inscripción)', value: 'taller'},
          {title: 'Producto (venta)', value: 'producto'},
        ],
        layout: 'radio',
      },
      initialValue: 'taller',
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'tallerId',
      title: 'ID del taller',
      type: 'string',
      group: 'general',
      hidden: ({parent}) => parent?.tipo !== 'taller',
      description:
        'Pega aquí el ID del taller creado en el panel de pagos (ej. "animakids-verano-2027"). ' +
        'De ahí se toman fechas, lugar, valor, cupos y el formulario de inscripción.',
    }),
    defineField({
      name: 'producto',
      title: 'Producto',
      type: 'reference',
      to: [{type: 'product'}],
      group: 'general',
      hidden: ({parent}) => parent?.tipo !== 'producto',
      description: 'Producto del catálogo que se vende en esta landing.',
    }),

    // ---- Hero ----
    defineField({
      name: 'heroTitulo',
      title: 'Título del hero',
      type: 'string',
      group: 'hero',
      description: 'El titular grande. Si lo dejas vacío, se usa el nombre del taller/producto.',
    }),
    defineField({
      name: 'heroBajada',
      title: 'Bajada',
      type: 'text',
      rows: 2,
      group: 'hero',
      description: 'Una o dos líneas bajo el título.',
    }),
    defineField({
      name: 'heroCta',
      title: 'Texto del botón',
      type: 'string',
      group: 'hero',
      description: 'Ej. "Reservar cupo" (taller) o "Comprar" (producto).',
    }),
    defineField({
      name: 'heroImagen',
      title: 'Imagen del hero',
      type: 'image',
      options: {hotspot: true},
      group: 'hero',
      description: 'Foto de fondo del hero. Recomendado horizontal, buena resolución.',
    }),

    // ---- Secciones (con Mostrar/Ocultar) ----
    defineField({
      name: 'mostrarContador',
      title: 'Mostrar contador',
      type: 'boolean',
      group: 'secciones',
      description: 'Taller: "Quedan X de N cupos". Producto: stock o descargas disponibles.',
      initialValue: true,
    }),
    defineField({
      name: 'mostrarDetalles',
      title: 'Mostrar detalles',
      type: 'boolean',
      group: 'secciones',
      description: 'Tarjeta con fechas, lugar y valor (taller) o specs (producto).',
      initialValue: true,
    }),
    defineField({
      name: 'mostrarBeneficios',
      title: 'Mostrar beneficios / "Qué incluye"',
      type: 'boolean',
      group: 'secciones',
      initialValue: true,
    }),
    defineField({
      name: 'beneficiosTitulo',
      title: 'Título de la sección beneficios',
      type: 'string',
      group: 'secciones',
      initialValue: 'Qué incluye',
      hidden: ({parent}) => !parent?.mostrarBeneficios,
    }),
    defineField({
      name: 'beneficios',
      title: 'Beneficios',
      type: 'array',
      group: 'secciones',
      hidden: ({parent}) => !parent?.mostrarBeneficios,
      of: [
        defineArrayMember({
          type: 'object',
          fields: [
            defineField({name: 'titulo', title: 'Título', type: 'string', validation: (r) => r.required()}),
            defineField({name: 'texto', title: 'Texto', type: 'string'}),
          ],
          preview: {
            select: {title: 'titulo', subtitle: 'texto'},
          },
        }),
      ],
    }),
    defineField({
      name: 'mostrarGaleria',
      title: 'Mostrar galería de fotos',
      type: 'boolean',
      group: 'secciones',
      initialValue: false,
    }),
    defineField({
      name: 'galeriaTitulo',
      title: 'Título de la galería',
      type: 'string',
      group: 'secciones',
      initialValue: 'Un vistazo',
      hidden: ({parent}) => !parent?.mostrarGaleria,
    }),
    defineField({
      name: 'galeria',
      title: 'Fotos de muestra',
      type: 'array',
      group: 'secciones',
      hidden: ({parent}) => !parent?.mostrarGaleria,
      of: [defineArrayMember({type: 'image', options: {hotspot: true}})],
      options: {layout: 'grid'},
    }),
    defineField({
      name: 'mostrarTestimonios',
      title: 'Mostrar testimonios',
      type: 'boolean',
      group: 'secciones',
      description: 'Usa los testimonios curados del sitio (los mismos de la home).',
      initialValue: true,
    }),
    defineField({
      name: 'mostrarFaq',
      title: 'Mostrar preguntas frecuentes',
      type: 'boolean',
      group: 'secciones',
      initialValue: false,
    }),
    defineField({
      name: 'faqTitulo',
      title: 'Título de preguntas frecuentes',
      type: 'string',
      group: 'secciones',
      initialValue: 'Preguntas frecuentes',
      hidden: ({parent}) => !parent?.mostrarFaq,
    }),
    defineField({
      name: 'faq',
      title: 'Preguntas',
      type: 'array',
      group: 'secciones',
      hidden: ({parent}) => !parent?.mostrarFaq,
      of: [
        defineArrayMember({
          type: 'object',
          fields: [
            defineField({name: 'pregunta', title: 'Pregunta', type: 'string', validation: (r) => r.required()}),
            defineField({name: 'respuesta', title: 'Respuesta', type: 'text', rows: 3, validation: (r) => r.required()}),
          ],
          preview: {select: {title: 'pregunta', subtitle: 'respuesta'}},
        }),
      ],
    }),

    // ---- Cierre (Sobre nosotros) ----
    defineField({
      name: 'mostrarAbout',
      title: 'Mostrar "Sobre nosotros"',
      type: 'boolean',
      group: 'cierre',
      initialValue: true,
    }),
    defineField({
      name: 'aboutTitulo',
      title: 'Título',
      type: 'string',
      group: 'cierre',
      initialValue: 'Sobre BlackQuack',
      hidden: ({parent}) => !parent?.mostrarAbout,
    }),
    defineField({
      name: 'aboutTexto',
      title: 'Texto',
      type: 'text',
      rows: 4,
      group: 'cierre',
      hidden: ({parent}) => !parent?.mostrarAbout,
    }),
    defineField({
      name: 'aboutImagen',
      title: 'Imagen',
      type: 'image',
      options: {hotspot: true},
      group: 'cierre',
      hidden: ({parent}) => !parent?.mostrarAbout,
    }),
  ],
  preview: {
    select: {title: 'titulo', slug: 'slug.current', tipo: 'tipo', activa: 'activa', media: 'heroImagen'},
    prepare({title, slug, tipo, activa, media}) {
      return {
        title: `${title}${activa ? '' : ' (oculta)'}`,
        subtitle: `/l/${slug || '…'} · ${tipo === 'producto' ? 'Producto' : 'Taller'}`,
        media,
      }
    },
  },
})
