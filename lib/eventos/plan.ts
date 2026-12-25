// Lo que los eventos suman al plan de cada mes. Puro, para vitest.
//
// Cuenta un evento abierto con "Sumar este evento a mi plan mensual". Los
// borradores no cuentan; uno terminado cuenta solo hasta el mes en que terminó.
// En un mes cerrado manda la foto que se guardó al cerrarlo
// (evento_plan_snapshots); si el evento no tiene foto de ese mes, el plan actual.

import { mesesDeRubro, reajustarMeses, type GastadoPorMes, type MesMonto, type Rubro } from './rubros'

export interface EventoPlan {
  id: string
  nombre: string
  fechaInicio: string | null
  borrador: boolean
  sumarAlPlan: boolean
  reajustarMeses: boolean
  /** Mes en que terminó ('YYYY-MM'), o null si sigue abierto. */
  mesTerminado: string | null
  rubros: Rubro[]
}

export interface FotoRubro {
  eventoId: string
  /** null si el rubro se borró después de cerrar el mes. */
  rubroId: string | null
  nombre: string
  mes: string
  monto: number
}

export interface EventoDelMes {
  eventoId: string
  nombre: string
  total: number
  rubros: { rubroId: string | null; nombre: string; monto: number }[]
}

const r2 = (n: number) => Math.round(n * 100) / 100

export function esperadoDelMes(
  eventos: EventoPlan[],
  mes: string,
  mesActual: string,
  gastado: GastadoPorMes = {},
  fotos: FotoRubro[] = [],
): EventoDelMes[] {
  const out: EventoDelMes[] = []
  for (const e of eventos) {
    if (e.mesTerminado && mes > e.mesTerminado) continue
    const foto = mes < mesActual ? fotos.filter((f) => f.eventoId === e.id && f.mes === mes) : []
    if (foto.length === 0 && (e.borrador || !e.sumarAlPlan)) continue

    const base = foto.length > 0
      ? foto.map((f) => ({ rubroId: f.rubroId, nombre: f.nombre, monto: f.monto }))
      : e.rubros.map((r) => ({
          rubroId: r.id as string | null,
          nombre: r.nombre,
          monto: mesesDeRubro(r, e.fechaInicio).find((m) => m.mes === mes)?.monto ?? 0,
        }))

    const rubros = base
      .map((b) => {
        const r = b.rubroId ? e.rubros.find((x) => x.id === b.rubroId) : undefined
        if (!e.reajustarMeses || !r) return b
        // El monto del mes puede venir de la foto; los anteriores, del plan.
        const otros: MesMonto[] = mesesDeRubro(r, e.fechaInicio).filter((m) => m.mes !== mes)
        const ajustado = reajustarMeses([...otros, { mes, monto: b.monto }], gastado[r.id] ?? {})
        return { ...b, monto: ajustado.find((m) => m.mes === mes)!.monto }
      })
      .filter((b) => b.monto > 0)
      .sort((a, b) => b.monto - a.monto)
    if (rubros.length === 0) continue
    out.push({ eventoId: e.id, nombre: e.nombre, total: r2(rubros.reduce((s, b) => s + b.monto, 0)), rubros })
  }
  return out
}

/** Total esperado del mes; con `eventoId`, solo ese evento. */
export function totalEsperado(delMes: EventoDelMes[], eventoId?: string | null): number {
  return r2(delMes.reduce((s, e) => (!eventoId || e.eventoId === eventoId ? s + e.total : s), 0))
}

export interface MesCalendario {
  mes: string
  planeado: number
  ejecutado: number
}

/** "Calendario de ejecución" del detalle: todos los meses con plan o gasto. */
export function calendario(e: Pick<EventoPlan, 'fechaInicio' | 'rubros'>, gastado: GastadoPorMes): MesCalendario[] {
  const m = new Map<string, MesCalendario>()
  const fila = (mes: string) => {
    if (!m.has(mes)) m.set(mes, { mes, planeado: 0, ejecutado: 0 })
    return m.get(mes)!
  }
  for (const r of e.rubros) {
    for (const x of mesesDeRubro(r, e.fechaInicio)) fila(x.mes).planeado = r2(fila(x.mes).planeado + x.monto)
    for (const [mes, g] of Object.entries(gastado[r.id] ?? {})) fila(mes).ejecutado = r2(fila(mes).ejecutado + g)
  }
  return Array.from(m.values()).sort((a, b) => a.mes.localeCompare(b.mes))
}
