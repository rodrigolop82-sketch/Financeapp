// Los eventos de un mes para el selector Todo · Normal · Eventos: cuánto se
// gastó y cuánto se esperaba, por evento y por rubro. Puro, para vitest. Lo
// gastado sale de monthTotals, así que Normal + Eventos = Todo.

import { monthTotals, type CtfCategory, type CtfTx } from '@/lib/como-te-fue'
import type { InteresesDeuda } from '@/lib/metricas-mes'
import { esDeEvento } from './gasto'
import { esperadoDelMes, totalEsperado, type EventoPlan, type FotoRubro } from './plan'
import type { GastadoPorMes } from './rubros'
import { mostrarSelector } from './vista'

export interface RubroMes {
  /** null si el rubro se borró después de cerrar el mes. */
  id: string | null
  nombre: string
  gastado: number
  presupuesto: number
}

export interface EventoMes {
  id: string
  nombre: string
  gastado: number
  presupuesto: number
  rubros: RubroMes[]
}

export interface EventosDelMes {
  /** Hay gasto o presupuesto de eventos: se muestra el selector. */
  mostrar: boolean
  gastado: number
  presupuesto: number
  eventos: EventoMes[]
}

export interface EventosDelMesInput {
  txs: CtfTx[]
  /** 'YYYY-MM', o 'YYYY' para todo el año (sin presupuesto). */
  mes: string
  mesActual: string
  categories: CtfCategory[]
  intereses?: InteresesDeuda
  eventos: (EventoPlan & { gastado: GastadoPorMes })[]
  fotos?: FotoRubro[]
}

export function eventosDelMes({ txs, mes, mesActual, categories, intereses, eventos, fotos = [] }: EventosDelMesInput): EventosDelMes {
  const propios = txs.filter((t) => esDeEvento(t) && t.date.startsWith(mes))
  const gasto = (de: CtfTx[]) => (de.length ? monthTotals(de, [mes], categories, () => 0, intereses)[0].spent : 0)
  const porRubro = new Map<string, CtfTx[]>()
  for (const t of propios) porRubro.set(t.evento_concepto_id!, [...(porRubro.get(t.evento_concepto_id!) ?? []), t])

  const gastado = Object.assign({}, ...eventos.map((e) => e.gastado)) as GastadoPorMes
  const esperado = esperadoDelMes(eventos, mes, mesActual, gastado, fotos)
  const lista = eventos.map((e): EventoMes => {
    const plan = esperado.find((x) => x.eventoId === e.id)
    const rubros = e.rubros.map((r): RubroMes => ({
      id: r.id, nombre: r.nombre,
      gastado: gasto(porRubro.get(r.id) ?? []),
      presupuesto: plan?.rubros.find((x) => x.rubroId === r.id)?.monto ?? 0,
    }))
    for (const x of plan?.rubros ?? []) if (!x.rubroId) rubros.push({ id: null, nombre: x.nombre, gastado: 0, presupuesto: x.monto })
    return {
      id: e.id, nombre: e.nombre,
      gastado: gasto(e.rubros.flatMap((r) => porRubro.get(r.id) ?? [])),
      presupuesto: plan?.total ?? 0,
      rubros: rubros.filter((r) => r.gastado > 0 || r.presupuesto > 0).sort((a, b) => b.gastado - a.gastado || b.presupuesto - a.presupuesto),
    }
  }).filter((e) => e.gastado > 0 || e.presupuesto > 0)

  const presupuesto = totalEsperado(esperado)
  return { mostrar: mostrarSelector(propios, presupuesto), gastado: gasto(propios), presupuesto, eventos: lista }
}
