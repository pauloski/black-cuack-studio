import {defineType, defineField} from 'sanity'
import {CommentIcon} from '@sanity/icons/Comment'

const DIAS = [
  {title: 'Lunes', value: 'lunes'},
  {title: 'Martes', value: 'martes'},
  {title: 'Miércoles', value: 'miercoles'},
  {title: 'Jueves', value: 'jueves'},
  {title: 'Viernes', value: 'viernes'},
  {title: 'Sábado', value: 'sabado'},
  {title: 'Domingo', value: 'domingo'},
]

/**
 * Configuración del botón flotante de WhatsApp (espejo del `whatsappWidget` de
 * Contentful). Documento único (singleton, _id fijo `whatsappConfig`). Lo lee
 * /api/whatsapp-config y lo pinta js/whatsapp.js. NO contiene secretos.
 */
export const whatsappConfig = defineType({
  name: 'whatsappConfig',
  title: 'WhatsApp (widget)',
  type: 'document',
  icon: CommentIcon,
  fields: [
    defineField({
      name: 'activo',
      title: 'Activo',
      type: 'boolean',
      description: 'Interruptor maestro: muestra u oculta el botón.',
      initialValue: true,
    }),
    defineField({
      name: 'telefono',
      title: 'Teléfono',
      type: 'string',
      description: 'Con código país, sin +, ej. 56933819393.',
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'mensajePredeterminado',
      title: 'Mensaje predeterminado',
      type: 'text',
      rows: 2,
      description: 'Texto que se pre-rellena en el chat.',
    }),
    defineField({
      name: 'diasDisponibles',
      title: 'Días disponibles',
      type: 'array',
      of: [{type: 'string'}],
      options: {list: DIAS},
    }),
    defineField({
      name: 'horaInicio',
      title: 'Hora inicio',
      type: 'string',
      description: 'Formato 24h, ej. 09:00.',
    }),
    defineField({
      name: 'horaFin',
      title: 'Hora fin',
      type: 'string',
      description: 'Formato 24h, ej. 18:00.',
    }),
    defineField({
      name: 'ocultarFueraDeHorario',
      title: 'Ocultar fuera de horario',
      type: 'boolean',
      description: 'true: se oculta fuera de horario. false: se muestra con el mensaje alterno.',
      initialValue: false,
    }),
    defineField({
      name: 'mensajeFueraDeHorario',
      title: 'Mensaje fuera de horario',
      type: 'text',
      rows: 2,
    }),
  ],
  preview: {
    select: {activo: 'activo', telefono: 'telefono'},
    prepare({activo, telefono}) {
      return {title: 'WhatsApp (widget)', subtitle: (activo ? 'Activo' : 'Inactivo') + (telefono ? ' · ' + telefono : '')}
    },
  },
})
