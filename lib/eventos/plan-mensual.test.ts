import { describe, expect, it } from 'vitest'
import { concentracion, planMensual, rangoPlanMensual } from './plan-mensual'
import type { EventoPlan } from './plan'

const categories = [
  { id: 'a', name: 'Alimentación', bucket: 'needs' as const, budgeted_amount: 5000 },
  { id: 'g', name: 'Restaurantes', bucket: 'wants' as const, budgeted_amount: 1500 },
  { id: 'm', name: 'Fondo', bucket: 'savings' as const, budgeted_amount: 900 },
  { id: 'x', name: 'Vieja', bucket: 'wants' as const, budgeted_amount: 300, archived_at: '2026-11-15' },
]
const ev = (id: string, meses: [string, number][], extra: Partial<EventoPlan> = {}) => ({
  id, nombre: id, fechaInicio: '2027-07-10', borrador: false, sumarAlPlan: true, reajustarMeses: false, mesTerminado: null, gastado: {},
  rubros: [{ id: `${id}-r`, nombre: 'Rubro', presupuesto: 0, imprevistos: false, meses: meses.map(([mes, monto]) => ({ mes, monto })) }], ...extra,
})
const viaje = ev('viaje', [['2026-11', 1000], ['2026-12', 3000], ['2027-07', 6000]])
const base = { mesActual: '2026-12', categories, subs: [], eventos: [viaje, ev('boda', [['2026-12', 500.5]])] }

describe('planMensual', () => {
  it('suma los eventos aparte del día a día, sin metas ni archivadas', () => {
    const p = planMensual({ ...base, mes: '2026-12' })
    expect(p).toMatchObject({ habitual: 6500, eventos: 3500.5, total: 10000.5, cerrado: false, sinFoto: false })
    expect(p.porEvento.map((e) => e.eventoId)).toEqual(['viaje', 'boda'])
    expect(planMensual({ ...base, mes: '2027-07' })).toMatchObject({ habitual: 6500, eventos: 6000 })
  })
  it('un mes cerrado usa sus fotos aunque el plan haya cambiado', () => {
    const p = planMensual({
      ...base, mes: '2026-11', snapshots: { a: 4000, g: 1000, m: 700, x: 300 },
      fotos: [{ eventoId: 'viaje', rubroId: 'viaje-r', nombre: 'Vuelos', mes: '2026-11', monto: 800 }],
    })
    expect(p).toMatchObject({ habitual: 5300, eventos: 800, total: 6100, cerrado: true, sinFoto: false })
    expect(planMensual({ ...base, mes: '2026-11' })).toMatchObject({ habitual: 6500, sinFoto: true })
    // Sin foto de una categoría vale su plan de hoy, igual que en Resumen.
    expect(planMensual({ ...base, mes: '2026-11', snapshots: { a: 4000 } })).toMatchObject({ habitual: 5500, sinFoto: false })
  })
  it('no cuenta borradores ni eventos fuera del plan', () => {
    const eventos = [ev('b', [['2026-12', 9]], { borrador: true }), ev('c', [['2026-12', 9]], { sumarAlPlan: false })]
    expect(planMensual({ ...base, eventos, mes: '2026-12' })).toMatchObject({ eventos: 0, total: 6500 })
    expect(rangoPlanMensual(eventos, [], '2026-12')).toEqual({ desde: '2026-12', hasta: '2026-12' })
  })
  it('navega entre los meses de los eventos e incluye el actual', () => {
    expect(rangoPlanMensual([viaje], [], '2026-12')).toEqual({ desde: '2026-11', hasta: '2027-07' })
    expect(rangoPlanMensual([ev('t', [['2026-10', 5], ['2027-03', 5]], { mesTerminado: '2026-11' })], [], '2026-12')).toEqual({ desde: '2026-10', hasta: '2026-12' })
  })
  it('avisa si un mes concentra el evento', () => {
    const de = (mes: string) => concentracion(viaje, planMensual({ ...base, mes }).porEvento.find((e) => e.eventoId === 'viaje')!)
    expect([de('2027-07'), de('2026-12'), de('2026-11')]).toEqual([60, 30, null])
    const uno = ev('uno', [['2026-12', 100]])
    expect(concentracion(uno, planMensual({ ...base, eventos: [uno], mes: '2026-12' }).porEvento[0])).toBeNull()
  })
})
