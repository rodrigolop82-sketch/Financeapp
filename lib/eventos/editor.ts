// Edición de "Rubros y meses". Puro, para vitest. Los meses de un rubro siempre
// suman su monto: al cambiar uno, la diferencia va a los otros meses.

import { addMonths } from '@/lib/como-te-fue'
import type { NuevoRubro, RubroPlantilla } from './plantillas'
import { ajustarImprevistos, cambiarPresupuesto, mesesDeRubro, type MesMonto, type Rubro } from './rubros'

const r2 = (n: number) => Math.round(n * 100) / 100
const totalDe = (rs: { presupuesto: number }[]) => r2(rs.reduce((s, r) => s + r.presupuesto, 0))

/** Cambia el monto de un rubro; con `ajustar`, Imprevistos absorbe lo que pase del total. */
export function cambiarMonto(rubros: Rubro[], id: string, monto: number, total: number, ajustar: boolean): Rubro[] {
  const nuevo = rubros.map((r) => (r.id === id ? cambiarPresupuesto(r, monto) : r))
  if (!ajustar || nuevo.find((r) => r.id === id)?.imprevistos) return nuevo
  return ajustarImprevistos(nuevo, total).rubros
}

/** % del total con un decimal. */
export function pctDelTotal(presupuesto: number, total: number): number {
  return total > 0 ? Math.round((presupuesto / total) * 1000) / 10 : 0
}

/** Cambia el % de un rubro. Si solo faltan o sobran centavos para el total, los toma este rubro. */
export function cambiarPct(rubros: Rubro[], id: string, pct: number, total: number, ajustar: boolean): Rubro[] {
  const nuevo = cambiarMonto(rubros, id, r2((total * Math.max(0, pct)) / 100), total, ajustar)
  const resto = r2(total - totalDe(nuevo))
  if (resto === 0 || Math.abs(resto) >= 1) return nuevo
  return nuevo.map((r) => (r.id === id && r.presupuesto + resto >= 0 ? cambiarPresupuesto(r, r2(r.presupuesto + resto)) : r))
}

/** Cambia el monto de un mes; la diferencia la absorben los otros meses, del último al primero. */
export function cambiarMes(r: Rubro, mes: string, monto: number, fecha: string | null): Rubro {
  const meses = mesesDeRubro(r, fecha).map((m) => ({ ...m }))
  const este = meses.find((m) => m.mes === mes)
  if (!este) return r
  const otros = meses.filter((m) => m !== este)
  if (otros.length === 0) return { ...r, meses: [{ mes, monto: r.presupuesto }] }
  este.monto = r2(Math.min(Math.max(0, monto), r.presupuesto))
  let dif = r2(r.presupuesto - meses.reduce((s, m) => s + m.monto, 0))
  for (const m of otros.reverse()) {
    const nuevo = Math.max(0, r2(m.monto + dif))
    dif = r2(dif - (nuevo - m.monto))
    m.monto = nuevo
    if (dif === 0) break
  }
  return { ...r, meses }
}

/** Agrega un mes en cero (o con todo el monto si es el primero). */
export function agregarMes(r: Rubro, mes: string, fecha: string | null): Rubro {
  const meses = mesesDeRubro(r, fecha)
  if (meses.some((m) => m.mes === mes)) return r
  return { ...r, meses: [...meses, { mes, monto: meses.length === 0 ? r.presupuesto : 0 }].sort((a, b) => a.mes.localeCompare(b.mes)) }
}

/** Mueve lo de un mes a otro (si ya existe, se juntan). */
export function moverMes(r: Rubro, de: string, a: string, fecha: string | null): Rubro {
  if (de === a) return r
  const out = new Map<string, number>()
  for (const m of mesesDeRubro(r, fecha)) {
    const mes = m.mes === de ? a : m.mes
    out.set(mes, r2((out.get(mes) ?? 0) + m.monto))
  }
  return { ...r, meses: Array.from(out, ([mes, monto]): MesMonto => ({ mes, monto })).sort((x, y) => x.mes.localeCompare(y.mes)) }
}

/** Quita un mes y pasa su monto al más cercano que quede. El último no se quita. */
export function quitarMes(r: Rubro, mes: string, fecha: string | null): Rubro {
  const meses = mesesDeRubro(r, fecha)
  const i = meses.findIndex((m) => m.mes === mes)
  if (i < 0 || meses.length < 2) return r
  return moverMes(r, mes, meses[i + 1]?.mes ?? meses[i - 1].mes, fecha)
}

/** Meses para elegir: del actual al del evento (mínimo un año), más los que ya se usan. */
export function mesesParaElegir(mesActual: string, fecha: string | null, usados: string[]): string[] {
  const ev = fecha?.slice(0, 7) ?? mesActual
  const minimo = addMonths(mesActual, 11)
  const fin = addMonths(ev, 1) > minimo ? addMonths(ev, 1) : minimo
  const set = new Set([...usados, ev])
  for (let m = mesActual, i = 0; m <= fin && i < 60; m = addMonths(m, 1), i++) set.add(m)
  return Array.from(set).sort()
}

/** "Restablecer a la plantilla": los rubros con el mismo nombre conservan su id (y sus gastos). */
export function restablecer(actuales: Rubro[], plantilla: NuevoRubro[], nuevoId: () => string): Rubro[] {
  const clave = (n: string) => n.trim().toLowerCase()
  const libres = [...actuales]
  return plantilla.map((p) => {
    const i = libres.findIndex((a) => clave(a.nombre) === clave(p.nombre))
    const id = i >= 0 ? libres.splice(i, 1)[0].id : nuevoId()
    return { id, ...p }
  })
}

const distancia = (a: string, b: string) => {
  const [y1, m1] = a.split('-').map(Number)
  const [y2, m2] = b.split('-').map(Number)
  return (y2 - y1) * 12 + (m2 - m1)
}

/** "Guardar como mi plantilla": porcentajes y meses relativos al evento. */
export function aPlantilla(rubros: Rubro[], fecha: string | null): RubroPlantilla[] {
  const total = totalDe(rubros)
  const p6 = (n: number) => Math.round(n * 1e6) / 1e6
  return rubros.map((r) => ({
    nombre: r.nombre,
    pct: total > 0 ? p6((r.presupuesto / total) * 100) : 0,
    ...(r.imprevistos ? { imprevistos: true } : {}),
    meses: fecha && r.presupuesto > 0
      ? r.meses.filter((m) => m.monto > 0).map((m) => ({ antes: distancia(m.mes, fecha.slice(0, 7)), pct: p6((m.monto / r.presupuesto) * 100) }))
      : [],
  }))
}

/** Formato de guardar_evento_rubros: sin meses en cero y con id solo si ya existe en la base. */
export function paraGuardar(rubros: Rubro[], existentes: ReadonlySet<string>) {
  return rubros.map((r) => ({
    ...(existentes.has(r.id) ? { id: r.id } : {}),
    nombre: r.nombre.replace(/\s+/g, ' ').trim(),
    presupuesto: r.presupuesto,
    imprevistos: !!r.imprevistos,
    meses: r.meses.filter((m) => m.monto > 0),
  }))
}
