// Carga de eventos con sus conceptos y lo gastado (cliente con RLS).
import type { SupabaseClient } from '@supabase/supabase-js'
import { plantillaDe, type EventoTipo } from './eventos'
import type { EventoPlan } from './eventos/plan'
import { leerPlantilla, type RubroPlantilla } from './eventos/plantillas'
import { ejecucion, gastadoPorMes, type EjecucionRubro, type GastadoPorMes, type Rubro } from './eventos/rubros'

export interface Evento extends EventoPlan {
  tipo: EventoTipo
  fechaFin: string | null
  personas: number | null
  goalId: string | null
  archivedAt: string | null
  avisar80: boolean
  familiaAsocia: boolean
  ajustarImprevistos: boolean
  /** Presupuesto total; en eventos de antes, la suma de sus rubros. */
  total: number
  /** Lo gastado en todos sus meses contra el total. */
  ejecucion: EjecucionRubro
  gastado: GastadoPorMes
}

type EventoRow = {
  id: string; tipo: EventoTipo; nombre: string; fecha_inicio: string | null; fecha_fin: string | null
  goal_id: string | null; archived_at: string | null; created_at: string; personas: number | null
  presupuesto_total: number | string | null; borrador: boolean; sumar_al_plan: boolean; avisar_80: boolean
  familia_asocia: boolean; reajustar_meses: boolean; ajustar_imprevistos: boolean
}
type RubroRow = {
  id: string; evento_id: string; nombre: string; presupuesto: number | string; orden: number; created_at: string; imprevistos: boolean
  evento_concepto_meses: { mes: string; monto: number | string }[] | null
}
type TxRow = { id: string; evento_concepto_id: string | null; amount: number | string; type: string | null; date: string }

/** Mes de Guatemala de un instante. */
const mesDe = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Guatemala' }).slice(0, 7)

/** Gasto total de un rubro (todos los meses). */
export function gastadoRubro(gastado: GastadoPorMes, id: string): number {
  return Math.round(Object.values(gastado[id] ?? {}).reduce((s, n) => s + n, 0) * 100) / 100
}

/** Eventos del hogar (abiertos primero, luego terminados), o null si falla. */
export async function loadEventos(supabase: SupabaseClient, householdId: string, opts: { id?: string } = {}): Promise<Evento[] | null> {
  let q = supabase.from('eventos')
    .select('id, tipo, nombre, fecha_inicio, fecha_fin, goal_id, archived_at, created_at, personas, presupuesto_total, borrador, sumar_al_plan, avisar_80, familia_asocia, reajustar_meses, ajustar_imprevistos')
    .eq('household_id', householdId)
  if (opts.id) q = q.eq('id', opts.id)
  const { data: evs, error } = await q
  if (error) return null
  const rows = (evs ?? []) as EventoRow[]
  if (rows.length === 0) return []
  const { data: cs, error: cErr } = await supabase.from('evento_conceptos')
    .select('id, evento_id, nombre, presupuesto, orden, created_at, imprevistos, evento_concepto_meses(mes, monto)')
    .in('evento_id', rows.map((e) => e.id)).order('orden').order('created_at')
  if (cErr) return null
  const conceptos = (cs ?? []) as RubroRow[]
  const cIds = conceptos.map((c) => c.id)
  const txs: TxRow[] = []
  for (let from = 0; cIds.length > 0; from += 1000) {
    const { data, error: tErr } = await supabase.from('transactions').select('id, evento_concepto_id, amount, type, date')
      .in('evento_concepto_id', cIds).order('id').range(from, from + 999)
    if (tErr) return null
    txs.push(...((data ?? []) as TxRow[]))
    if (!data || data.length < 1000) break
  }
  const gastado = gastadoPorMes(txs)

  return rows
    .sort((a, b) => (a.archived_at ? 1 : 0) - (b.archived_at ? 1 : 0)
      || (a.fecha_inicio ?? '9999').localeCompare(b.fecha_inicio ?? '9999')
      || a.created_at.localeCompare(b.created_at))
    .map((e) => {
      const rubros: Rubro[] = conceptos.filter((c) => c.evento_id === e.id).map((c) => ({
        id: c.id, nombre: c.nombre, presupuesto: Number(c.presupuesto) || 0, imprevistos: c.imprevistos,
        meses: (c.evento_concepto_meses ?? []).map((m) => ({ mes: m.mes.slice(0, 7), monto: Number(m.monto) || 0 }))
          .sort((a, b) => a.mes.localeCompare(b.mes)),
      }))
      const propio: GastadoPorMes = Object.fromEntries(rubros.filter((r) => gastado[r.id]).map((r) => [r.id, gastado[r.id]]))
      const total = e.presupuesto_total === null ? rubros.reduce((s, r) => s + r.presupuesto, 0) : Number(e.presupuesto_total)
      return {
        id: e.id, tipo: e.tipo, nombre: e.nombre, fechaInicio: e.fecha_inicio, fechaFin: e.fecha_fin, personas: e.personas,
        goalId: e.goal_id, archivedAt: e.archived_at, mesTerminado: e.archived_at ? mesDe(e.archived_at) : null,
        borrador: e.borrador, sumarAlPlan: e.sumar_al_plan, avisar80: e.avisar_80, familiaAsocia: e.familia_asocia,
        reajustarMeses: e.reajustar_meses, ajustarImprevistos: e.ajustar_imprevistos,
        rubros, gastado: propio, total: Math.round(total * 100) / 100,
        ejecucion: ejecucion(total, rubros.reduce((s, r) => s + gastadoRubro(propio, r.id), 0)),
      }
    })
}

export interface MiPlantilla {
  id: string
  nombre: string
  tipo: EventoTipo
  rubros: RubroPlantilla[]
}

/** "Mis plantillas" del hogar, de la más nueva a la más vieja ([] si falla). */
export async function loadMisPlantillas(supabase: SupabaseClient, householdId: string): Promise<MiPlantilla[]> {
  const { data } = await supabase.from('evento_plantillas').select('id, nombre, tipo, rubros')
    .eq('household_id', householdId).order('created_at', { ascending: false }).limit(50)
  return ((data ?? []) as (Omit<MiPlantilla, 'rubros'> & { rubros: unknown })[]).map((p) => ({ ...p, rubros: leerPlantilla(p.rubros) }))
}

/** Opciones para asignar un gasto: conceptos de los eventos activos. */
export interface OpcionConcepto {
  conceptoId: string
  eventoId: string
  evento: string
  concepto: string
  emoji: string
}

/**
 * Conceptos de los eventos activos, para "¿Es para un evento?" al agregar o
 * editar un gasto. [] si no hay eventos (o falta la migración).
 */
export async function loadOpcionesEventos(supabase: SupabaseClient, householdId?: string): Promise<OpcionConcepto[]> {
  // Sin hogar, RLS ya limita a los hogares de la persona.
  let q = supabase
    .from('eventos')
    .select('id, tipo, nombre, fecha_inicio, evento_conceptos(id, nombre, orden)')
    .is('archived_at', null)
    .eq('borrador', false)
  if (householdId) q = q.eq('household_id', householdId)
  const { data, error } = await q
    .order('fecha_inicio', { ascending: true, nullsFirst: false })
  if (error || !data) return []
  type Row = { id: string; tipo: EventoTipo; nombre: string; evento_conceptos: { id: string; nombre: string; orden: number }[] | null }
  return (data as Row[]).flatMap((e) =>
    [...(e.evento_conceptos ?? [])].sort((a, b) => a.orden - b.orden).map((c) => ({
      conceptoId: c.id, eventoId: e.id, evento: e.nombre, concepto: c.nombre, emoji: plantillaDe(e.tipo).emoji,
    })))
}

/** "🎂 Cumpleaños de Sofía › Pastel". */
export function etiquetaConcepto(o: OpcionConcepto): string {
  return `${o.emoji} ${o.evento} › ${o.concepto}`
}
