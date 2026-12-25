// Cómo va un evento: "En línea" o "Por revisar", y qué gasto sigue. Puro.

import { mesesDeRubro, reajustarMeses, type GastadoPorMes, type Rubro } from './rubros'
import type { EventoPlan, MesCalendario } from './plan'
import { addMonths, shortMonth } from '@/lib/como-te-fue'

const r2 = (n: number) => Math.round(n * 100) / 100
const gastadoDe = (r: Rubro, g: GastadoPorMes) => r2(Object.values(g[r.id] ?? {}).reduce((s, n) => s + n, 0))

export interface Revision {
  porRevisar: boolean
  /** Rubros que pasaron su presupuesto, del más pasado al menos. */
  pasados: { nombre: string; exceso: number }[]
  /** Cuánto pasa el evento de su total (0 si no). */
  exceso: number
}

export function revisar(rubros: Rubro[], total: number, gastado: GastadoPorMes): Revision {
  const pasados = rubros
    .map((r) => ({ nombre: r.nombre, exceso: r2(gastadoDe(r, gastado) - r.presupuesto) }))
    .filter((p) => p.exceso > 0)
    .sort((a, b) => b.exceso - a.exceso)
  const exceso = Math.max(0, r2(rubros.reduce((s, r) => s + gastadoDe(r, gastado), 0) - total))
  return { porRevisar: pasados.length > 0 || exceso > 0, pasados, exceso }
}

/** "Banquete va Q 300 sobre lo planeado", "Banquete e Invitaciones van…", "3 rubros van…". */
export function textoRevision(v: Revision, fmt: (n: number) => string): string | null {
  if (!v.porRevisar) return null
  if (v.pasados.length === 0) return `Te pasaste ${fmt(v.exceso)} del total`
  const suma = fmt(r2(v.pasados.reduce((s, p) => s + p.exceso, 0)))
  if (v.pasados.length === 1) return `${v.pasados[0].nombre} va ${suma} sobre lo planeado`
  if (v.pasados.length > 2) return `${v.pasados.length} rubros van ${suma} sobre lo planeado`
  const [a, b] = v.pasados.map((p) => p.nombre)
  return `${a} ${/^h?i(?!e)/i.test(b) ? 'e' : 'y'} ${b} van ${suma} sobre lo planeado`
}

export interface MesPorVenir {
  mes: string
  monto: number
  rubros: { nombre: string; monto: number }[]
}

/** Lo que falta gastar por mes, desde el actual (descuenta lo ya gastado ese mes y lo adelantado). */
export function porVenir(e: Pick<EventoPlan, 'rubros' | 'fechaInicio' | 'reajustarMeses'>, gastado: GastadoPorMes, mesActual: string): MesPorVenir[] {
  const out = new Map<string, MesPorVenir>()
  for (const r of e.rubros) {
    const g = gastado[r.id] ?? {}
    const base = mesesDeRubro(r, e.fechaInicio)
    for (const m of e.reajustarMeses ? reajustarMeses(base, g) : base) {
      const falta = r2(m.monto - (g[m.mes] ?? 0))
      if (m.mes < mesActual || falta <= 0) continue
      const fila = out.get(m.mes) ?? { mes: m.mes, monto: 0, rubros: [] }
      fila.monto = r2(fila.monto + falta)
      fila.rubros.push({ nombre: r.nombre, monto: falta })
      out.set(m.mes, fila)
    }
  }
  const lista = Array.from(out.values()).sort((a, b) => a.mes.localeCompare(b.mes))
  lista.forEach((f) => f.rubros.sort((a, b) => b.monto - a.monto))
  return lista
}

/** Rellena los meses vacíos entre el primero y el último (máximo 36). */
export function mesesSeguidos(cal: MesCalendario[]): MesCalendario[] {
  if (cal.length === 0) return []
  const de = new Map(cal.map((c) => [c.mes, c]))
  const fin = cal[cal.length - 1].mes
  const out: MesCalendario[] = []
  for (let m = cal[0].mes; m <= fin; m = addMonths(m, 1)) {
    out.push(de.get(m) ?? { mes: m, planeado: 0, ejecutado: 0 })
    if (out.length >= 36) return cal
  }
  return out
}

/** Mes por venir que concentra un tercio o más del plan, si hay más de un mes. */
export function mesCargado(cal: MesCalendario[], mesActual: string): { mes: string; monto: number; pct: number } | null {
  const conPlan = cal.filter((c) => c.planeado > 0)
  const total = conPlan.reduce((s, c) => s + c.planeado, 0)
  if (conPlan.length < 2) return null
  const max = conPlan.filter((c) => c.mes > mesActual).sort((a, b) => b.planeado - a.planeado)[0]
  if (!max || max.planeado * 3 < total) return null
  return { mes: max.mes, monto: max.planeado, pct: Math.round((max.planeado / total) * 100) }
}

/** "Oct" o "Oct 2026". */
export function mesCorto(mes: string, conAnio = false): string {
  return conAnio ? `${shortMonth(mes)} ${mes.slice(0, 4)}` : shortMonth(mes)
}
