// El mes como Todo, Normal (sin eventos) o Eventos (solo eventos). Puro, para
// vitest. No suma por su cuenta: filtra los movimientos y usa monthTotals, la
// misma función de Resumen. Regla: Normal + Eventos = Todo, siempre.
//
// Solo los gastos cambian con la vista. Ingresos y ahorro salen del total.

import { monthTotals, type CtfCategory, type CtfTx, type MonthTotals } from '@/lib/como-te-fue'
import type { InteresesDeuda } from '@/lib/metricas-mes'

export type Vista = 'todo' | 'normal' | 'eventos'

export const VISTAS: { id: Vista; label: string }[] = [
  { id: 'todo', label: 'Todo' },
  { id: 'normal', label: 'Normal' },
  { id: 'eventos', label: 'Eventos' },
]

export interface TxConEvento {
  type?: string | null
  evento_concepto_id?: string | null
}

/** Rubro → su evento. */
export type EventoDeRubro = ReadonlyMap<string, string>

export function esDeEvento(tx: TxConEvento): boolean {
  return tx.type !== 'income' && !!tx.evento_concepto_id
}

/** Los gastos de la vista (los ingresos no son de ninguna). `eventoId` solo aplica en Eventos. */
export function gastosDeVista<T extends TxConEvento>(txs: T[], vista: Vista, eventoDe?: EventoDeRubro, eventoId?: string | null): T[] {
  return txs.filter((t) => {
    if (t.type === 'income') return false
    if (vista === 'todo') return true
    if (vista === 'normal') return !esDeEvento(t)
    return esDeEvento(t) && (!eventoId || eventoDe?.get(t.evento_concepto_id!) === eventoId)
  })
}

export interface OpcionesVista {
  vista: Vista
  eventoDe?: EventoDeRubro
  eventoId?: string | null
}

/** monthTotals con los gastos de la vista; ingresos, ahorro y apartado son del total del mes. */
export function totalesDeVista(
  txs: (CtfTx & TxConEvento)[],
  months: string[],
  categories: CtfCategory[],
  isFixedTx: (t: CtfTx) => boolean | number,
  { vista, eventoDe, eventoId }: OpcionesVista,
  intereses?: InteresesDeuda,
): MonthTotals[] {
  const todo = monthTotals(txs, months, categories, isFixedTx, intereses)
  if (vista === 'todo') return todo
  const parte = monthTotals(gastosDeVista(txs, vista, eventoDe, eventoId), months, categories, isFixedTx, intereses)
  return todo.map((t, i) => {
    const { needs, wants, spent, fixed, variable } = parte[i]
    return { ...t, needs, wants, spent, fixed, variable }
  })
}

/** Presupuesto de cada vista: Normal = plan habitual, Eventos = lo esperado ese mes, Todo = la suma. */
export function presupuestoDeVista(vista: Vista, habitual: number, eventos: number): number {
  const v = vista === 'normal' ? habitual : vista === 'eventos' ? eventos : habitual + eventos
  return Math.round(v * 100) / 100
}

/** El selector se esconde en meses sin gasto ni presupuesto de eventos. */
export function mostrarSelector(txsDelMes: TxConEvento[], esperadoEventos: number): boolean {
  return esperadoEventos > 0 || txsDelMes.some(esDeEvento)
}
