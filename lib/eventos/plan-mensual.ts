// "Plan mensual": el presupuesto de un mes es el del día a día más lo esperado
// de cada evento, siempre por separado. Puro, para vitest. En un mes cerrado
// mandan las fotos (budget_snapshots y evento_plan_snapshots).

import { planDelMes, type PlanCategory, type PlanSubItem } from '@/lib/plan-del-mes'
import { esperadoDelMes, totalEsperado, type EventoDelMes, type EventoPlan, type FotoRubro } from './plan'
import { mesesDeRubro, type GastadoPorMes } from './rubros'
import { presupuestoDeVista } from './vista'

type Categoria = PlanCategory & { archived_at?: string | null }
type ConGasto = EventoPlan & { gastado: GastadoPorMes }

export interface PlanMensual {
  mes: string
  cerrado: boolean
  /** Mes cerrado sin foto del plan habitual: se muestra el plan de hoy. */
  sinFoto: boolean
  /** Lo básico + gustos. */
  habitual: number
  /** Lo esperado de los eventos. */
  eventos: number
  total: number
  porEvento: EventoDelMes[]
}

export function planMensual({ mes, mesActual, categories, subs, snapshots = {}, eventos, fotos = [] }: {
  mes: string
  mesActual: string
  categories: Categoria[]
  subs: PlanSubItem[]
  /** Foto del plan de ese mes por categoría (vacío si no hay). */
  snapshots?: Record<string, number>
  eventos: ConGasto[]
  fotos?: FotoRubro[]
}): PlanMensual {
  const cerrado = mes < mesActual
  const conFoto = cerrado && Object.keys(snapshots).length > 0
  const deEseMes = conFoto ? snapshots : {}
  // Misma regla que Resumen. Una archivada solo cuenta si estaba en la foto.
  const habitual = categories
    .filter((c) => (c.bucket === 'needs' || c.bucket === 'wants') && (!c.archived_at || c.id in deEseMes))
    .reduce((s, c) => s + planDelMes(c, subs, deEseMes), 0)
  const gastado = Object.assign({}, ...eventos.map((e) => e.gastado)) as GastadoPorMes
  const porEvento = esperadoDelMes(eventos, mes, mesActual, gastado, fotos).sort((a, b) => b.total - a.total)
  const deEventos = totalEsperado(porEvento)
  return {
    mes, cerrado, sinFoto: cerrado && !conFoto,
    habitual: presupuestoDeVista('normal', habitual, deEventos),
    eventos: deEventos,
    total: presupuestoDeVista('todo', habitual, deEventos),
    porEvento,
  }
}

/** Primer y último mes que vale la pena ver: los de los eventos, y siempre el actual. */
export function rangoPlanMensual(eventos: EventoPlan[], fotos: FotoRubro[], mesActual: string): { desde: string; hasta: string } {
  const meses = [mesActual, ...fotos.map((f) => f.mes)]
  for (const e of eventos) {
    if (e.borrador || !e.sumarAlPlan) continue
    for (const r of e.rubros) {
      for (const m of mesesDeRubro(r, e.fechaInicio)) if (m.monto > 0 && (!e.mesTerminado || m.mes <= e.mesTerminado)) meses.push(m.mes)
    }
  }
  meses.sort()
  return { desde: meses[0], hasta: meses[meses.length - 1] }
}

/** Desde este % del evento en un solo mes se sugiere repartirlo. */
export const CONCENTRA_PCT = 30

/** Qué % del evento cae en ese mes, si es mucho y hay más meses entre los que repartir; si no, null. */
export function concentracion(e: EventoPlan, delMes: EventoDelMes): number | null {
  const todos = e.rubros.flatMap((r) => mesesDeRubro(r, e.fechaInicio)).filter((m) => m.monto > 0)
  const total = todos.reduce((s, m) => s + m.monto, 0)
  if (!(total > 0) || new Set(todos.map((m) => m.mes)).size < 2) return null
  const pct = Math.round((delMes.total / total) * 100)
  return pct >= CONCENTRA_PCT ? Math.min(100, pct) : null
}
