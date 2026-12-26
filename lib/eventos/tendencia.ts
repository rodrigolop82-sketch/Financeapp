// Los últimos meses como Todo, Normal o Eventos, para las gráficas de "Cómo te
// fue". Puro, para vitest. Cada serie sale de monthTotals: Normal + Eventos = Todo.

import { fixedResolver, longMonth, roundShares, type CtfCategory, type CtfTx, type MonthTotals } from '@/lib/como-te-fue'
import type { InteresesDeuda } from '@/lib/metricas-mes'
import type { PlanSubItem } from '@/lib/plan-del-mes'
import { totalesDeVista } from './vista'

export interface EventoTendencia {
  id: string
  nombre: string
  gastado: number
  porMes: number[]
}

export interface Tendencia {
  /** Hay gasto de eventos en alguno de los meses: se muestra el selector. */
  mostrar: boolean
  meses: string[]
  /** Totales sin el gasto de eventos; ingresos y ahorro siguen siendo del total. */
  normal: MonthTotals[]
  gastadoNormal: number
  gastadoEventos: number
  eventosPorMes: number[]
  eventos: EventoTendencia[]
}

const suma = (xs: number[]) => Math.round(xs.reduce((s, x) => s + x, 0) * 100) / 100

export function tendencia({ meses, txs, categories, subs, intereses, eventos }: {
  meses: string[]
  txs: CtfTx[]
  categories: CtfCategory[]
  subs: PlanSubItem[]
  intereses?: InteresesDeuda
  eventos: { id: string; nombre: string; rubros: { id: string }[] }[]
}): Tendencia {
  const fijo = fixedResolver(categories, subs).share
  const eventoDe = new Map(eventos.flatMap((e) => e.rubros.map((r) => [r.id, e.id] as const)))
  const de = (vista: 'normal' | 'eventos', eventoId?: string) => totalesDeVista(txs, meses, categories, fijo, { vista, eventoDe, eventoId }, intereses)
  const normal = de('normal')
  const eventosPorMes = de('eventos').map((t) => t.spent)
  const gastadoEventos = suma(eventosPorMes)
  return {
    mostrar: gastadoEventos > 0,
    meses, normal, eventosPorMes, gastadoEventos,
    gastadoNormal: suma(normal.map((t) => t.spent)),
    eventos: gastadoEventos > 0
      ? eventos.map((e) => {
        const porMes = de('eventos', e.id).map((t) => t.spent)
        return { id: e.id, nombre: e.nombre, porMes, gastado: suma(porMes) }
      }).filter((e) => e.gastado > 0).sort((a, b) => b.gastado - a.gastado)
      : [],
  }
}

/**
 * Reparto del mes en la vista Normal. Lo de eventos ocupa su parte (`eventos`)
 * para que el % de ahorro sea el mismo que en Todo. null sin ingresos.
 */
export function repartoNormal(normal: MonthTotals, eventos: number): { needs: number; wants: number; savings: number; eventos: number } | null {
  if (normal.saved === null) return null
  const ahorro = Math.max(0, normal.saved)
  if (!(normal.needs + normal.wants + eventos + ahorro > 0)) return null
  const [needs, wants, ev, savings] = roundShares([normal.needs, normal.wants, eventos, ahorro])
  return { needs, wants, savings, eventos: ev }
}

/** Subtítulo de "Gasto en eventos por mes". */
export function eventosInsight(meses: string[], porMes: number[], fmt: (n: number) => string): string {
  const max = Math.max(0, ...porMes)
  if (!(max > 0)) return 'Sin gasto de eventos en estos meses.'
  const con = porMes.filter((x) => x > 0).length
  if (con === 1) return `Todo se gastó en ${longMonth(meses[porMes.indexOf(max)])}: ${fmt(max)}.`
  return `Gastaste ${fmt(suma(porMes))} en ${con} meses. El que más pesó fue ${longMonth(meses[porMes.indexOf(max)])}, con ${fmt(max)}.`
}
