// Plantillas de eventos: rubros con su % del total y cuántos meses antes del
// evento se gasta cada uno. Puro, para vitest. "Mis plantillas"
// (evento_plantillas) usa el mismo formato.

import { addMonths } from '@/lib/como-te-fue'
import { montosDePorcentajes, repartir, type MesMonto } from './rubros'

export type EventoTipo = 'vacacion' | 'boda' | 'graduacion' | 'comunion' | 'cumpleanos' | 'otro'

export interface RubroPlantilla {
  nombre: string
  /** % del presupuesto total. */
  pct: number
  imprevistos?: boolean
  /** `antes`: meses antes del evento (0 = el mes del evento). `pct`: parte del rubro. Vacío = mes del evento. */
  meses: { antes: number; pct: number }[]
}

export interface Plantilla {
  tipo: EventoTipo
  emoji: string
  label: string
  /** Nombre que se sugiere al crear (vacío en "En blanco"). */
  nombre: string
  rubros: RubroPlantilla[]
}

export interface NuevoRubro {
  nombre: string
  presupuesto: number
  imprevistos: boolean
  meses: MesMonto[]
}

/** Rubro de plantilla: nombre, % y [meses antes, % del rubro]. */
const r = (nombre: string, pct: number, ...meses: [number, number][]): RubroPlantilla =>
  ({ nombre, pct, meses: (meses.length ? meses : [[0, 100] as [number, number]]).map(([antes, p]) => ({ antes, pct: p })) })
const imprevistos = (pct: number): RubroPlantilla => ({ ...r('Imprevistos', pct), imprevistos: true })

export const PLANTILLAS: Plantilla[] = [
  {
    tipo: 'vacacion', emoji: '🏖️', label: 'Vacación', nombre: 'Vacación',
    rubros: [
      r('Vuelos', 30, [9, 100]), r('Hospedaje', 28, [9, 31.25], [2, 68.75]), r('Comida', 14), r('Transporte local', 6),
      r('Actividades', 8, [1, 46.875], [0, 53.125]), r('Compras y souvenirs', 5, [1, 40], [0, 60]), r('Seguros y documentos', 2, [1, 100]), imprevistos(7),
    ],
  },
  {
    tipo: 'boda', emoji: '💍', label: 'Boda', nombre: 'Boda',
    rubros: [
      r('Lugar', 18, [9, 40], [1, 60]), r('Banquete', 28, [6, 30], [0, 70]), r('Bebidas', 6), r('Música', 7, [3, 30], [0, 70]),
      r('Vestuario', 10, [5, 50], [1, 50]), r('Fotografía y video', 9, [6, 40], [0, 60]), r('Flores y decoración', 8, [1, 50], [0, 50]),
      r('Invitaciones', 3, [3, 100]), r('Anillos', 5, [2, 100]), imprevistos(6),
    ],
  },
  {
    tipo: 'graduacion', emoji: '🎓', label: 'Graduación', nombre: 'Graduación',
    rubros: [
      r('Ceremonia y derechos', 22, [2, 100]), r('Fiesta', 30, [1, 40], [0, 60]), r('Atuendo', 15, [1, 100]), r('Fotos', 10),
      r('Comida', 10), r('Invitaciones', 5, [1, 100]), imprevistos(8),
    ],
  },
  {
    tipo: 'comunion', emoji: '🕊️', label: 'Primera comunión', nombre: 'Primera comunión',
    rubros: [
      r('Banquete', 38, [2, 30], [0, 70]), r('Atuendo', 14, [1, 100]), r('Invitaciones', 5, [2, 100]), r('Recuerdos', 8, [1, 100]),
      r('Decoración', 10), r('Pastel', 7), r('Fotografía', 10), imprevistos(8),
    ],
  },
  {
    tipo: 'cumpleanos', emoji: '🎂', label: 'Cumpleaños o XV años', nombre: 'Cumpleaños',
    rubros: [
      r('Salón', 28, [2, 40], [0, 60]), r('Comida', 28), r('Pastel', 7), r('Música', 12, [1, 30], [0, 70]),
      r('Decoración', 10), r('Recuerdos', 8, [1, 100]), imprevistos(7),
    ],
  },
  { tipo: 'otro', emoji: '✏️', label: 'En blanco', nombre: '', rubros: [] },
]

export function plantillaDe(tipo: EventoTipo | string | null | undefined): Plantilla {
  return PLANTILLAS.find((p) => p.tipo === tipo) ?? PLANTILLAS[PLANTILLAS.length - 1]
}

export function esTipoEvento(v: unknown): v is EventoTipo {
  return typeof v === 'string' && PLANTILLAS.some((p) => p.tipo === v)
}

/**
 * Rubros de la plantilla con montos y meses para un total y una fecha. Un mes
 * que ya pasó se mueve al actual (o al del evento, si el evento ya fue). Sin
 * fecha no hay meses: los pone al elegirla.
 */
export function rubrosDePlantilla(rubros: RubroPlantilla[], total: number, fecha: string | null, mesActual: string): NuevoRubro[] {
  const montos = montosDePorcentajes(total, rubros.map((x) => x.pct))
  const mesEvento = fecha?.slice(0, 7) ?? null
  return rubros.map((x, i) => {
    const meses: MesMonto[] = []
    if (mesEvento && montos[i] > 0 && x.meses.length > 0) {
      const partes = repartir(montos[i], x.meses.map((m) => m.pct))
      const minimo = mesActual < mesEvento ? mesActual : mesEvento
      x.meses.forEach((m, j) => {
        const ideal = addMonths(mesEvento, -m.antes)
        const mes = ideal < minimo ? minimo : ideal
        const ya = meses.find((y) => y.mes === mes)
        if (ya) ya.monto = Math.round((ya.monto + partes[j]) * 100) / 100
        else if (partes[j] > 0) meses.push({ mes, monto: partes[j] })
      })
      meses.sort((a, b) => a.mes.localeCompare(b.mes))
    }
    return { nombre: x.nombre, presupuesto: montos[i], imprevistos: !!x.imprevistos, meses }
  })
}

/** Lo guardado en evento_plantillas.rubros (JSON) a rubros válidos. */
export function leerPlantilla(json: unknown): RubroPlantilla[] {
  if (!Array.isArray(json)) return []
  const num = (v: unknown) => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0)
  return json.flatMap((x) => {
    const o = (x ?? {}) as Record<string, unknown>
    const nombre = typeof o.nombre === 'string' ? o.nombre.trim() : ''
    if (!nombre) return []
    const meses = (Array.isArray(o.meses) ? o.meses : []).map((m) => ({ antes: Math.round(Number((m as { antes?: unknown })?.antes) || 0), pct: num((m as { pct?: unknown })?.pct) }))
    return [{ nombre, pct: num(o.pct), ...(o.imprevistos === true ? { imprevistos: true } : {}), meses }]
  })
}
