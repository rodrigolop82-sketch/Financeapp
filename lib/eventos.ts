// Eventos: presupuesto para una ocasión (cumpleaños, graduación, vacación,
// boda o algo desde cero). Puro, para vitest: validación, totales,
// acceso Premium y la meta de "Ahorrar para esto". Las plantillas, los rubros
// por mes y las vistas viven en lib/eventos/. Tablas: 20261105 y 20261108.

import { esTipoEvento, plantillaDe, type EventoTipo, type NuevoRubro } from './eventos/plantillas'
import { AVISO_RUBRO_PCT } from './eventos/rubros'

export { PLANTILLAS, esTipoEvento, plantillaDe } from './eventos/plantillas'
export type { EventoTipo, NuevoRubro, Plantilla } from './eventos/plantillas'

/**
 * Eventos es de Premium (y de la prueba): solo Premium crea o reactiva
 * eventos. En Gratis los que ya existan se pueden ver, no crear nuevos.
 */
export function puedeCrearEvento(premium: boolean): boolean {
  return premium
}

export const MAX_NOMBRE = 80
export const MAX_CONCEPTOS = 40
export const MAX_MONTO = 100_000_000

export interface NuevoEvento {
  tipo: EventoTipo
  nombre: string
  fechaInicio: string | null
  personas: number | null
  total: number
  borrador: boolean
  sumarAlPlan: boolean
  avisar80: boolean
  familiaAsocia: boolean
  rubros: NuevoRubro[]
}

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/

function limpiar(v: unknown, max: number): string {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max).trim() : ''
}

function fecha(v: unknown): string | null | undefined {
  if (v === undefined || v === null || v === '') return null
  return typeof v === 'string' && FECHA_RE.test(v) && Number.isFinite(Date.parse(v)) ? v : undefined
}

/** Monto escrito ("Q 1,250.50", "800") o número; null si no es válido. */
export function montoConcepto(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return 0
  if (typeof v === 'string' && v.includes('-')) return null
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[^\d.]/g, ''))
  if (!Number.isFinite(n) || n < 0 || n > MAX_MONTO) return null
  return Math.round(n * 100) / 100
}

/** Personas escritas: entero de 1 a 100,000; null vacío; undefined si no es válido. */
export function personasEvento(v: unknown): number | null | undefined {
  if (v === undefined || v === null || v === '') return null
  const n = Number(v)
  return Number.isInteger(n) && n >= 1 && n <= 100_000 ? n : undefined
}

const MES_RE = /^\d{4}-(0[1-9]|1[0-2])$/
const centavos = (n: number) => Math.round(n * 100)

/**
 * Valida lo que manda "Configura tu evento". Un borrador solo necesita nombre;
 * para crear el evento hacen falta fecha y presupuesto.
 */
export function parseNuevoEvento(body: unknown): { ok: true; value: NuevoEvento } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Datos inválidos' }
  const b = body as Record<string, unknown>
  if (!esTipoEvento(b.tipo)) return { ok: false, error: 'Elige un tipo de evento' }
  const nombre = limpiar(b.nombre, MAX_NOMBRE)
  if (!nombre) return { ok: false, error: 'Ponle nombre al evento' }
  const borrador = b.borrador === true
  const fechaInicio = fecha(b.fechaInicio)
  if (fechaInicio === undefined) return { ok: false, error: 'Revisa la fecha' }
  const personas = personasEvento(b.personas)
  if (personas === undefined) return { ok: false, error: 'Revisa cuántas personas son' }
  const total = montoConcepto(b.total)
  if (total === null) return { ok: false, error: 'Revisa el presupuesto total' }
  if (!borrador && !fechaInicio) return { ok: false, error: 'Elige la fecha del evento' }
  if (!borrador && total <= 0) return { ok: false, error: 'Escribe el presupuesto total' }

  const raw = Array.isArray(b.rubros) ? b.rubros : []
  if (raw.length > MAX_CONCEPTOS) return { ok: false, error: `Hasta ${MAX_CONCEPTOS} rubros por evento` }
  const rubros: NuevoRubro[] = []
  for (const c of raw) {
    const r = (c ?? {}) as Record<string, unknown>
    const n = limpiar(r.nombre, MAX_NOMBRE)
    if (!n) continue
    const presupuesto = montoConcepto(r.presupuesto)
    if (presupuesto === null) return { ok: false, error: `Revisa el monto de ${n}` }
    const meses: NuevoRubro['meses'] = []
    for (const m of Array.isArray(r.meses) ? r.meses : []) {
      const mes = (m as { mes?: unknown })?.mes
      const monto = montoConcepto((m as { monto?: unknown })?.monto)
      if (typeof mes !== 'string' || !MES_RE.test(mes) || monto === null || meses.some((x) => x.mes === mes)) {
        return { ok: false, error: `Revisa los meses de ${n}` }
      }
      meses.push({ mes, monto })
    }
    if (meses.length > 0 && meses.reduce((s, m) => s + centavos(m.monto), 0) !== centavos(presupuesto)) {
      return { ok: false, error: `Los meses de ${n} no suman su monto` }
    }
    rubros.push({ nombre: n, presupuesto, imprevistos: r.imprevistos === true && !rubros.some((x) => x.imprevistos), meses })
  }
  if (rubros.reduce((s, r) => s + centavos(r.presupuesto), 0) > centavos(total)) {
    return { ok: false, error: 'Los rubros pasan del presupuesto total' }
  }
  return {
    ok: true,
    value: {
      tipo: b.tipo, nombre, fechaInicio, personas, total, borrador,
      sumarAlPlan: b.sumarAlPlan !== false, avisar80: b.avisar80 !== false, familiaAsocia: b.familiaAsocia !== false, rubros,
    },
  }
}

export interface ConceptoResumen {
  id: string
  nombre: string
  presupuesto: number
  gastado: number
}

export interface ResumenEvento {
  presupuesto: number
  gastado: number
  /** Presupuesto − gastado (negativo si se pasó). */
  restante: number
  /** 0–100+ (para la barra). */
  pct: number
  /** Conceptos que ya se pasaron de su presupuesto. */
  pasados: number
  /** Gastos asignados al evento sin concepto con presupuesto (presupuesto 0). */
  sinPresupuesto: number
}

export function resumenEvento(conceptos: ConceptoResumen[]): ResumenEvento {
  const presupuesto = conceptos.reduce((s, c) => s + c.presupuesto, 0)
  const gastado = conceptos.reduce((s, c) => s + c.gastado, 0)
  return {
    presupuesto,
    gastado,
    restante: Math.round((presupuesto - gastado) * 100) / 100,
    pct: presupuesto > 0 ? Math.round((gastado / presupuesto) * 100) : gastado > 0 ? 100 : 0,
    pasados: conceptos.filter((c) => c.presupuesto > 0 && c.gastado > c.presupuesto).length,
    sinPresupuesto: conceptos.filter((c) => c.presupuesto === 0 && c.gastado > 0).reduce((s, c) => s + c.gastado, 0),
  }
}

/** Gastado por concepto a partir de los movimientos asignados (solo gastos). */
export function gastadoPorConcepto(txs: { evento_concepto_id: string | null; amount: number | string; type?: string | null }[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const t of txs) {
    if (!t.evento_concepto_id || t.type === 'income') continue
    m.set(t.evento_concepto_id, Math.round(((m.get(t.evento_concepto_id) ?? 0) + Number(t.amount)) * 100) / 100)
  }
  return m
}

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

function corto(d: string, conAnio: boolean): string {
  const [y, m, day] = d.split('-').map(Number)
  return `${day} ${MESES[m - 1]}${conAnio ? ` ${y}` : ''}`
}

/** "12 dic", "12–15 dic", "28 dic – 3 ene 2027" o "Sin fecha". */
export function textoFechas(inicio: string | null, fin: string | null, today: string): string {
  if (!inicio && !fin) return 'Sin fecha'
  const a = inicio ?? fin!
  const b = inicio && fin && fin !== inicio ? fin : null
  const otroAnio = (d: string) => d.slice(0, 4) !== today.slice(0, 4)
  if (!b) return corto(a, otroAnio(a))
  if (a.slice(0, 7) === b.slice(0, 7)) return `${Number(a.slice(8))}–${corto(b, otroAnio(b))}`
  return `${corto(a, false)} – ${corto(b, otroAnio(b) || otroAnio(a))}`
}

/** "Faltan 12 días", "Es hoy", "En curso" o "Terminó" (null sin fecha). */
export function textoCuenta(inicio: string | null, fin: string | null, today: string): string | null {
  if (!inicio) return null
  const dias = Math.round((Date.parse(inicio) - Date.parse(today)) / 86_400_000)
  if (dias > 1) return `Faltan ${dias} días`
  if (dias === 1) return 'Es mañana'
  if (dias === 0) return 'Es hoy'
  if (fin && fin >= today) return 'En curso'
  return 'Ya pasó'
}

/**
 * "Ahorrar para esto": meta con el presupuesto del evento y su fecha. El
 * aporte mensual reparte el total entre los meses que faltan (mínimo 1).
 */
export function metaParaEvento(e: { tipo: EventoTipo; nombre: string; fechaInicio: string | null }, total: number, today: string) {
  const p = plantillaDe(e.tipo)
  let meses = 1
  if (e.fechaInicio && e.fechaInicio > today) {
    const [y1, m1] = today.split('-').map(Number)
    const [y2, m2] = e.fechaInicio.split('-').map(Number)
    meses = Math.max(1, (y2 - y1) * 12 + (m2 - m1))
  }
  return {
    name: e.nombre,
    emoji: p.emoji === '✏️' ? '🎯' : p.emoji,
    goalType: e.tipo === 'vacacion' ? ('travel' as const) : ('custom' as const),
    targetAmount: Math.round(total * 100) / 100,
    targetDate: e.fechaInicio && e.fechaInicio > today ? e.fechaInicio : null,
    monthlyContribution: Math.ceil(total / meses),
  }
}

export type EstadoAvance = 'sin_presupuesto' | 'dentro' | 'casi' | 'pasado'

export interface Avance {
  estado: EstadoAvance
  /** Gastado / presupuesto en % (puede pasar de 100; null sin presupuesto). */
  pct: number | null
  /** Lo que queda (0 si se pasó). */
  restante: number
  /** Cuánto se pasó (0 si no). */
  exceso: number
  /** Ancho de cada tramo de la barra (0–1): lo gastado dentro del presupuesto y el exceso. */
  barra: { dentro: number; exceso: number }
}

/** Desde este % se avisa que ya casi se acaba (el mismo de los avisos del rubro). */
export const CASI_PCT = AVISO_RUBRO_PCT

/**
 * Ejecución real contra el presupuesto, para la barra de avance. Si se pasó,
 * la barra se reparte entre lo presupuestado y el exceso (el total es lo gastado).
 */
export function avance(presupuesto: number, gastado: number): Avance {
  const p = Math.max(0, presupuesto)
  const g = Math.max(0, gastado)
  const r2 = (n: number) => Math.round(n * 100) / 100
  if (p === 0) {
    return { estado: 'sin_presupuesto', pct: null, restante: 0, exceso: r2(g), barra: { dentro: 0, exceso: g > 0 ? 1 : 0 } }
  }
  const pct = Math.round((g / p) * 100)
  if (g > p) {
    return { estado: 'pasado', pct, restante: 0, exceso: r2(g - p), barra: { dentro: p / g, exceso: (g - p) / g } }
  }
  return { estado: pct >= CASI_PCT ? 'casi' : 'dentro', pct, restante: r2(p - g), exceso: 0, barra: { dentro: g / p, exceso: 0 } }
}
