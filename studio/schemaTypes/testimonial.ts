import {defineType, defineField} from 'sanity'
import {StarIcon} from '@sanity/icons/Star'

/**
 * Testimonio / reseña (curado). Documento múltiple. Lo lee /api/testimonials
 * (cacheado en el edge) y lo pinta la sección de testimonios del sitio
 * (hoy en talleres.html). NO contiene secretos. El texto se transcribe a mano
 * desde Google u otra fuente, con atribución a la persona.
 */
export const testimonial = defineType({
  name: 'testimonial',
  title: 'Testimonio',
  type: 'document',
  icon: StarIcon,
  fields: [
    defineField({
      name: 'nombre',
      title: 'Nombre',
      type: 'string',
      description: 'Persona que deja la reseña, ej. "Makarena Garrido".',
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'rol',
      title: 'Rol o relación',
      type: 'string',
      description: 'Opcional. Ej. "Apoderada", "Local Guide", "Colegio Montessori".',
    }),
    defineField({
      name: 'texto',
      title: 'Testimonio',
      type: 'text',
      rows: 4,
      description: 'El texto de la reseña, tal cual lo escribió la persona.',
      validation: (rule) => rule.required().max(600),
    }),
    defineField({
      name: 'rating',
      title: 'Estrellas',
      type: 'number',
      description: 'De 1 a 5.',
      initialValue: 5,
      validation: (rule) => rule.required().min(1).max(5).integer(),
    }),
    defineField({
      name: 'fuente',
      title: 'Fuente',
      type: 'string',
      description: 'De dónde viene, ej. "Google", "WhatsApp", "Instagram".',
      initialValue: 'Google',
    }),
    defineField({
      name: 'avatar',
      title: 'Foto (opcional)',
      type: 'image',
      options: {hotspot: true},
      description: 'Foto de la persona. Si no hay, se muestra su inicial.',
    }),
    defineField({
      name: 'destacado',
      title: 'Mostrar en el sitio',
      type: 'boolean',
      description: 'Si está apagado, el testimonio no aparece en la web.',
      initialValue: true,
    }),
    defineField({
      name: 'orden',
      title: 'Orden',
      type: 'number',
      description: 'Menor aparece primero. Deja vacío para ordenar por fecha.',
    }),
    defineField({
      name: 'fecha',
      title: 'Fecha',
      type: 'date',
      description: 'Opcional. Fecha de la reseña.',
    }),
  ],
  orderings: [
    {
      title: 'Orden manual',
      name: 'ordenAsc',
      by: [{field: 'orden', direction: 'asc'}],
    },
  ],
  preview: {
    select: {title: 'nombre', rating: 'rating', texto: 'texto', media: 'avatar', on: 'destacado'},
    prepare({title, rating, texto, media, on}) {
      const stars = '★'.repeat(Number(rating) || 0)
      return {
        title: `${title}${on ? '' : ' (oculto)'}`,
        subtitle: `${stars} · ${texto ? texto.slice(0, 50) : ''}`,
        media,
      }
    },
  },
})
