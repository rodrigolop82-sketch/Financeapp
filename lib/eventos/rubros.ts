// Rubros de un evento: cuánto va, cuánto falta y cómo se reparte entre rubros
// y meses. Puro, para vitest. Reparte en centavos para que las partes siempre
// sumen el total exacto (lo exige guardar_evento_rubros en la base).

import { roundShares } from '@/lib/como-te-fue'

/** 'YYYY-MM' → monto esperado. */
export interface MesMonto {
  mes: string
  monto: number
}

export interface Rubro {
  id: string
  nombre: string
  presupuesto: number
  imprevistos?: boolean
  /** Vacío: todo en el mes del evento. */
  meses: MesMonto[]
}

const cent = (n: number) => Math.round((Number(n) || 0) * 100)
const suma = (xs: number[]) => xs.reduce((s, n) => s + cent(n), 0) / 100

/** Reparte `total` según los pesos, exacto al centavo (mayor residuo). Pesos en cero: partes iguales. */
export function repartir(total: number, pesos: number[]): number[] {
  if (pesos.length === 0) return []
  const t = Math.max(0, cent(total))
  const limpios = pesos.map((p) => (Number.isFinite(p) ? Math.max(0, p) : 0))
  const base = limpios.reduce((a, b) => a + b, 0)
  const w = base > 0 ? limpios : limpios.map(() => 1)
  const sw = base > 0 ? base : w.length
  const raw = w.map((p) => (t * p) / sw)
  const out = raw.map((r) => Math.floor(r + 1e-6))
  let falta = t - out.reduce((a, b) => a + b, 0)
  const orden = raw.map((r, i) => [r - out[i], i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1])
  for (const [, i] of orden) {
    if (falta <= 0) break
    out[i] += 1
    falta -= 1
  }
  return out.map((c) => c / 100)
}

/** Porcentaje entero de cada rubro; suman 100 si hay presupuesto. */
export function porcentajes(rubros: Pick<Rubro, 'presupuesto'>[]): number[] {
  return roundShares(rubros.map((r) => r.presupuesto))
}

/**
 * Montos a partir de porcentajes. Si suman 100, los montos suman el total
 * exacto; si suman menos (o más), lo que falta (o sobra) queda a la vista.
 */
export function montosDePorcentajes(total: number, pcts: number[]): number[] {
  const s = pcts.reduce((a, p) => a + Math.max(0, p), 0)
  if (!(s > 0)) return pcts.map(() => 0)
  return repartir((total * s) / 100, pcts)
}

/** Meses del rubro; sin meses definidos, todo en el mes del evento (vacío si no hay fecha). */
export function mesesDeRubro(r: Pick<Rubro, 'presupuesto' | 'meses'>, fechaEvento: string | null): MesMonto[] {
  if (r.meses.length > 0) return [...r.meses].sort((a, b) => a.mes.localeCompare(b.mes))
  if (!fechaEvento || !(r.presupuesto > 0)) return []
  return [{ mes: fechaEvento.slice(0, 7), monto: r.presupuesto }]
}

/** Cambia el monto del rubro y ajusta sus meses en la misma proporción. */
export function cambiarPresupuesto<T extends Rubro>(r: T, presupuesto: number): T {
  const montos = repartir(presupuesto, r.meses.map((m) => m.monto))
  return { ...r, presupuesto: Math.max(0, cent(presupuesto)) / 100, meses: r.meses.map((m, i) => ({ ...m, monto: montos[i] })) }
}

/**
 * "Ajustar imprevistos automáticamente": si los rubros pasan del total, rebaja
 * Imprevistos hasta donde alcance. `exceso` es lo que aún pasa del total.
 */
export function ajustarImprevistos<T extends Rubro>(rubros: T[], total: number): { rubros: T[]; exceso: number } {
  const pasa = Math.max(0, cent(suma(rubros.map((r) => r.presupuesto))) - cent(total)) / 100
  const imp = rubros.find((r) => r.imprevistos)
  const rebaja = Math.min(pasa, imp?.presupuesto ?? 0)
  if (!imp || rebaja <= 0) return { rubros, exceso: pasa }
  return {
    rubros: rubros.map((r) => (r === imp ? cambiarPresupuesto(r, suma([r.presupuesto, -rebaja])) : r)),
    exceso: suma([pasa, -rebaja]),
  }
}

/** Lo que falta por asignar: a rubros (contra el total) y a meses (por rubro). Cero = todo cuadra. */
export function sinAsignar(rubros: Rubro[], total: number): { rubros: number; meses: Record<string, number> } {
  const meses: Record<string, number> = {}
  for (const r of rubros) {
    if (r.meses.length === 0) continue
    const d = suma([r.presupuesto, ...r.meses.map((m) => -m.monto)])
    if (d !== 0) meses[r.id] = d
  }
  return { rubros: suma([total, ...rubros.map((r) => -r.presupuesto)]), meses }
}

/** Desde este % del rubro se avisa ("Avisarme si un rubro se acerca a su tope"). */
export const AVISO_RUBRO_PCT = 80

export type EstadoRubro = 'sin_gastos' | 'dentro' | 'cerca' | 'pasado'

export interface EjecucionRubro {
  gastado: number
  /** Presupuesto − gastado, nunca negativo. */
  porEjecutar: number
  /** Lo que pasó del presupuesto. */
  exceso: number
  /** % usado (puede pasar de 100); null sin presupuesto. */
  pct: number | null
  estado: EstadoRubro
}

export function ejecucion(presupuesto: number, gastado: number): EjecucionRubro {
  const p = Math.max(0, cent(presupuesto))
  const g = Math.max(0, cent(gastado))
  return {
    gastado: g / 100,
    porEjecutar: Math.max(0, p - g) / 100,
    exceso: Math.max(0, g - p) / 100,
    pct: p > 0 ? Math.round((g / p) * 100) : null,
    // El estado sale del monto y no del % redondeado (79.6 % aún no es 80).
    estado: g === 0 ? 'sin_gastos' : g > p ? 'pasado' : g * 100 >= p * AVISO_RUBRO_PCT ? 'cerca' : 'dentro',
  }
}

/** Gastado de cada rubro por mes: rubro → 'YYYY-MM' → monto. */
export type GastadoPorMes = Record<string, Record<string, number>>

export function gastadoPorMes(
  txs: { evento_concepto_id?: string | null; amount: number | string; date: string; type?: string | null }[],
): GastadoPorMes {
  const out: GastadoPorMes = {}
  for (const t of txs) {
    if (!t.evento_concepto_id || t.type === 'income') continue
    const mes = t.date.slice(0, 7)
    const r = (out[t.evento_concepto_id] ??= {})
    r[mes] = suma([r[mes] ?? 0, Number(t.amount)])
  }
  return out
}

/**
 * "Si un gasto se adelanta, reajustar los meses siguientes": lo gastado de más
 * hasta un mes se descuenta de los próximos meses esperados. Un gasto atrasado
 * no descuenta nada (se compara lo acumulado), y el mes del gasto conserva lo
 * que se esperaba. Se calcula al leer: si el gasto se borra, todo regresa.
 */
export function reajustarMeses(meses: MesMonto[], gastado: Record<string, number>): MesMonto[] {
  const orden = [...meses].sort((a, b) => a.mes.localeCompare(b.mes))
  let plan = 0
  return orden.map((m) => {
    const previo = Object.entries(gastado).reduce((s, [mes, g]) => (mes < m.mes ? s + cent(g) : s), 0)
    const adelanto = Math.max(0, previo - plan)
    plan += cent(m.monto)
    return { ...m, monto: Math.max(0, cent(m.monto) - adelanto) / 100 }
  })
}
