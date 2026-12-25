// Asociar gastos a eventos: qué evento y rubro se sugieren, qué se preselecciona
// en "Asignar gastos por fechas" y cómo se guarda en lote. Puro salvo
// `guardarAsignaciones`, que solo usa el cliente que recibe.

import type { SupabaseClient } from '@supabase/supabase-js'
import { getMerchantKey } from '@/lib/transactions/merchant-key'
import { mesesDeRubro, type GastadoPorMes, type Rubro } from './rubros'

export interface EventoAsignable {
  id: string
  fechaInicio: string | null
  fechaFin: string | null
  rubros: Rubro[]
  gastado: GastadoPorMes
  /** Comercio (getMerchantKey) → rubro del gasto más reciente asignado aquí. */
  comercios: Record<string, string>
}

export interface GastoBase {
  descripcion: string | null
  fecha: string
  categoria: string | null
}

/** Lo que eligió la persona; null = lo sugerido. */
export interface Asignacion {
  eventoId: string | null
  rubroId: string | null
}

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const palabras = (s: string) => norm(s).split(/[^a-z0-9]+/).filter(Boolean)

/**
 * De qué suele ser un gasto (`dice`: inicio de palabra en la descripción o la
 * categoría) y en qué rubro cae (`rubro`: inicio de palabra en su nombre, por
 * preferencia). Lo más específico va primero.
 */
const TEMAS: { dice: string[]; rubro: string[] }[] = [
  { dice: ['vuelo', 'avion', 'aereo', 'aerolinea', 'avianca', 'volaris', 'boleto'], rubro: ['vuelo', 'avion', 'boleto', 'transporte'] },
  { dice: ['hotel', 'hostal', 'airbnb', 'booking', 'hosped', 'aloja'], rubro: ['hosped', 'hotel', 'aloja'] },
  { dice: ['seguro', 'pasaporte', 'visa', 'tramite'], rubro: ['seguro', 'documento'] },
  { dice: ['pastel', 'reposteria'], rubro: ['pastel', 'postre', 'comida', 'banquete'] },
  { dice: ['licor', 'cerveza', 'vino', 'bebida'], rubro: ['bebida', 'licor', 'banquete', 'comida'] },
  { dice: ['invitacion', 'imprenta'], rubro: ['invitacion'] },
  { dice: ['anillo', 'joyeria'], rubro: ['anillo'] },
  { dice: ['foto', 'video'], rubro: ['foto'] },
  { dice: ['musica', 'dj', 'mariachi', 'marimba', 'orquesta', 'sonido'], rubro: ['musica', 'fiesta'] },
  { dice: ['flor', 'decoracion', 'globo'], rubro: ['decoracion', 'flor'] },
  { dice: ['toga', 'diploma', 'matricula'], rubro: ['ceremonia', 'derecho', 'atuendo'] },
  { dice: ['recuerdo', 'souvenir', 'sorpresa', 'pinata'], rubro: ['recuerdo', 'souvenir', 'compras'] },
  { dice: ['salon', 'alquiler', 'jardin'], rubro: ['salon', 'lugar', 'fiesta'] },
  { dice: ['tour', 'museo', 'excursion', 'entrada', 'parque', 'buceo'], rubro: ['actividad', 'tour', 'entretenimiento'] },
  { dice: ['vestido', 'traje', 'zapato', 'ropa', 'vestuario', 'maquillaje', 'peinado'], rubro: ['vestuario', 'atuendo', 'ropa', 'compras'] },
  { dice: ['uber', 'taxi', 'gasolina', 'bus', 'traslado', 'peaje', 'parqueo', 'transporte'], rubro: ['transporte', 'traslado', 'gasolina'] },
  { dice: ['banquete', 'catering', 'restaurante', 'cena', 'almuerzo', 'desayuno', 'comida', 'cafe', 'aliment', 'super', 'pizza', 'pollo'], rubro: ['banquete', 'comida', 'aliment', 'restaurante'] },
  { dice: ['entretenimiento', 'diversion'], rubro: ['actividad', 'entretenimiento'] },
]

const empieza = (ps: string[], raices: string[]) => raices.some((r) => ps.some((p) => (r.length <= 3 ? p === r : p.startsWith(r))))

function rubroPorTexto(texto: string, rubros: Rubro[]): Rubro | null {
  const ps = palabras(texto)
  if (ps.length === 0) return null
  // El nombre del rubro escrito tal cual ("Pastel de Sofía" → Pastel).
  const directo = rubros.find((r) => palabras(r.nombre).some((p) => p.length >= 5 && ps.includes(p)))
  if (directo) return directo
  for (const t of TEMAS) {
    if (!empieza(ps, t.dice)) continue
    for (const raiz of t.rubro) {
      const hit = rubros.find((r) => empieza(palabras(r.nombre), [raiz]))
      if (hit) return hit
    }
  }
  return null
}

/** Rubro sugerido: el del mismo comercio, por descripción, por categoría o Imprevistos. null: hay que elegir. */
export function sugerirRubro(g: GastoBase, e: Pick<EventoAsignable, 'rubros' | 'comercios'>): string | null {
  const key = getMerchantKey(g.descripcion)
  const previo = key ? e.comercios[key] : undefined
  if (previo && e.rubros.some((r) => r.id === previo)) return previo
  // En un evento en blanco, Imprevistos es un rubro escrito a mano.
  const respaldo = e.rubros.find((r) => r.imprevistos) ?? e.rubros.find((r) => norm(r.nombre).trim() === 'imprevistos')
  const normales = e.rubros.filter((r) => r !== respaldo)
  const hit = rubroPorTexto(g.descripcion ?? '', normales) ?? rubroPorTexto(g.categoria ?? '', normales)
  return (hit ?? respaldo ?? (e.rubros.length === 1 ? e.rubros[0] : null))?.id ?? null
}

const dias = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000

/** Evento sugerido: donde ya está ese comercio, el que ocurre en esa fecha, el que espera gasto ese mes o el más cercano. */
export function sugerirEvento<T extends EventoAsignable>(g: GastoBase, eventos: T[]): T | null {
  const key = getMerchantKey(g.descripcion)
  const cercania = (e: T) => {
    if (!e.fechaInicio) return Infinity
    if (g.fecha >= e.fechaInicio && g.fecha <= (e.fechaFin ?? e.fechaInicio)) return 0
    return Math.min(dias(g.fecha, e.fechaInicio), dias(g.fecha, e.fechaFin ?? e.fechaInicio))
  }
  const puntos = (e: T) => {
    if (cercania(e) === 0) return 3
    if (key && e.comercios[key]) return 2
    return e.rubros.some((r) => mesesDeRubro(r, e.fechaInicio).some((m) => m.mes === g.fecha.slice(0, 7) && m.monto > 0)) ? 1 : 0
  }
  return [...eventos].sort((a, b) => puntos(b) - puntos(a) || (cercania(a) === cercania(b) ? 0 : cercania(a) - cercania(b)))[0] ?? null
}

/** Evento y rubro finales: lo elegido y, donde no se eligió, lo sugerido. */
export function resolverAsignacion<T extends EventoAsignable>(
  a: Asignacion | null, g: GastoBase, eventos: T[],
): { evento: T; rubroId: string | null } | null {
  if (!a) return null
  const evento = eventos.find((e) => e.id === a.eventoId) ?? sugerirEvento(g, eventos)
  if (!evento) return null
  const elegido = evento.rubros.some((r) => r.id === a.rubroId) ? a.rubroId : null
  return { evento, rubroId: elegido ?? sugerirRubro(g, evento) }
}

/** Con este gasto, cómo queda el rubro en el mes. null si no se esperaba nada ese mes. */
export function llegasA(e: EventoAsignable, rubroId: string, mes: string, monto: number): { esperado: number; total: number } | null {
  const r = e.rubros.find((x) => x.id === rubroId)
  const esperado = r ? mesesDeRubro(r, e.fechaInicio).find((m) => m.mes === mes)?.monto ?? 0 : 0
  if (!(esperado > 0)) return null
  return { esperado, total: Math.round(((e.gastado[rubroId]?.[mes] ?? 0) + monto) * 100) / 100 }
}

function sumarDias(fecha: string, n: number): string {
  const d = new Date(`${fecha}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/**
 * Fechas con que abre "Asignar gastos": las del evento, o los últimos 30 días si
 * aún no llega. Un viaje sin fecha de fin propone una semana; el resto, su día.
 */
export function rangoInicial(e: Pick<EventoAsignable, 'fechaInicio' | 'fechaFin'> & { tipo: string }, today: string): { desde: string; hasta: string } {
  if (e.fechaInicio && e.fechaInicio <= today) {
    const fin = e.fechaFin ?? (e.tipo === 'vacacion' ? sumarDias(e.fechaInicio, 6) : e.fechaInicio)
    return { desde: e.fechaInicio, hasta: fin < today ? fin : today }
  }
  return { desde: sumarDias(today, -30), hasta: today }
}

/** Se preselecciona todo menos los pagos fijos y lo que ya es de otro evento. */
export function preseleccionado(g: { fijo: boolean; otroEvento: string | null }): boolean {
  return !g.fijo && !g.otroEvento
}

export interface CambioRubro { id: string; rubroId: string | null }

/** Un grupo por rubro y de máximo `max` gastos (la lista de ids va en la URL). */
export function agruparCambios(cambios: CambioRubro[], max = 100): { rubroId: string | null; ids: string[] }[] {
  const por = new Map<string | null, string[]>()
  for (const c of cambios) por.set(c.rubroId, [...(por.get(c.rubroId) ?? []), c.id])
  return Array.from(por).flatMap(([rubroId, ids]) =>
    Array.from({ length: Math.ceil(ids.length / max) }, (_, i) => ({ rubroId, ids: ids.slice(i * max, (i + 1) * max) })))
}

/** Mensaje para la persona según el error de la base. */
export function textoErrorAsignar(message: string | undefined): string {
  if (message?.includes('eventos_premium')) return 'Asignar gastos a eventos es parte de Premium.'
  if (message?.includes('evento_sin_familia')) return 'Solo quien administra el hogar puede asignar gastos a ese evento.'
  return 'No se pudo guardar el cambio. Intenta de nuevo.'
}

/**
 * Guarda el rubro de varios gastos. Si un grupo falla, regresa los anteriores
 * a como estaban (`previos`) para no dejarlo a medias. Devuelve el error o null.
 */
export async function guardarAsignaciones(supabase: SupabaseClient, cambios: CambioRubro[], previos: CambioRubro[]): Promise<string | null> {
  const guardar = async (g: { rubroId: string | null; ids: string[] }) =>
    (await supabase.from('transactions').update({ evento_concepto_id: g.rubroId }).in('id', g.ids)).error
  const hechos: string[] = []
  for (const g of agruparCambios(cambios)) {
    const error = await guardar(g)
    if (error) {
      for (const p of agruparCambios(previos.filter((x) => hechos.includes(x.id)))) await guardar(p)
      return textoErrorAsignar(error.message)
    }
    hechos.push(...g.ids)
  }
  return null
}
