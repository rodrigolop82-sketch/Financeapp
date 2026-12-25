import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { agruparCambios, guardarAsignaciones, llegasA, preseleccionado, rangoInicial, resolverAsignacion, sugerirEvento, sugerirRubro, type EventoAsignable, type GastoBase } from './asociar'
import { PLANTILLAS, plantillaDe, rubrosDePlantilla, type EventoTipo } from './plantillas'

const evento = (tipo: EventoTipo, fechaInicio: string | null, extra: Partial<EventoAsignable> = {}): EventoAsignable => ({
  id: tipo, fechaInicio, fechaFin: null, gastado: {}, comercios: {},
  rubros: rubrosDePlantilla(plantillaDe(tipo).rubros, 40000, fechaInicio, '2026-10').map((r) => ({ id: `${tipo}:${r.nombre}`, ...r })), ...extra,
})
const gasto = (descripcion: string | null, categoria: string | null = null, fecha = '2026-10-14'): GastoBase => ({ descripcion, categoria, fecha })
const viaje = evento('vacacion', '2027-07-12')
const rubro = (g: GastoBase, e = viaje) => sugerirRubro(g, e)?.split(':')[1] ?? null

describe('rubro sugerido', () => {
  it('por descripción antes que por categoría', () => {
    expect(rubro(gasto('Boletos de avión', 'Transporte'))).toBe('Vuelos')
    expect(rubro(gasto('Hotel Casa Santo', 'Varios personales'))).toBe('Hospedaje')
    expect(rubro(gasto('UBER TRIP', 'Varios personales'))).toBe('Transporte local')
  })
  it('por categoría cuando la descripción no dice nada', () => {
    expect(rubro(gasto('La Fonda', 'Restaurantes y salidas'))).toBe('Comida')
    expect(rubro(gasto(null, 'Transporte'))).toBe('Transporte local')
    expect(rubro(gasto('Zara', 'Ropa'))).toBe('Compras y souvenirs')
    expect(rubro(gasto('Cine', 'Entretenimiento'))).toBe('Actividades')
    expect(rubro(gasto('La Torre', 'Alimentación'), evento('boda', '2027-01-01'))).toBe('Banquete')
  })
  it('sin pista: Imprevistos; sin Imprevistos hay que elegir', () => {
    expect(rubro(gasto('XYZ', 'Varios personales'))).toBe('Imprevistos')
    expect(rubro(gasto('XYZ'), { ...viaje, rubros: viaje.rubros.map((r) => ({ ...r, imprevistos: false })) })).toBe('Imprevistos')
    // Palabras parecidas no cuentan: "busto" no es "bus".
    expect(rubro(gasto('Busto', null))).toBe('Imprevistos')
    expect(sugerirRubro(gasto('XYZ'), { ...viaje, rubros: viaje.rubros.slice(0, 2) })).toBeNull()
    expect(sugerirRubro(gasto('XYZ'), { ...viaje, rubros: viaje.rubros.slice(0, 1) })).toBe('vacacion:Vuelos')
  })
  it('el mismo comercio va al rubro de la vez pasada', () => {
    const e = { ...viaje, comercios: { 'hotel atitlan': 'vacacion:Actividades', viejo: 'borrado' } }
    expect(rubro(gasto('Hotel Atitlán'), e)).toBe('Actividades')
    expect(rubro(gasto('Viejo'), e)).toBe('Imprevistos')
  })
  it('siempre es un rubro del evento, en todas las plantillas', () => {
    for (const p of PLANTILLAS.filter((x) => x.rubros.length)) for (const d of ['Pastel', 'Hotel', 'DJ', 'Vestido', 'Taxi', '???']) {
      const e = evento(p.tipo, '2027-07-12')
      expect(e.rubros.map((r) => r.id)).toContain(sugerirRubro(gasto(d), e))
    }
  })
})

describe('evento sugerido', () => {
  const cumple = evento('cumpleanos', '2026-10-14')
  it('el de esa fecha; si no, el comercio; si no, el que espera gasto ese mes; si no, el más cercano', () => {
    expect(sugerirEvento(gasto('X'), [viaje, cumple])?.id).toBe('cumpleanos')
    expect(sugerirEvento(gasto('Avianca', null, '2026-12-05'), [cumple, { ...viaje, comercios: { avianca: 'vacacion:Vuelos' } }])?.id).toBe('vacacion')
    expect(sugerirEvento(gasto('X', null, '2027-05-02'), [cumple, viaje])?.id).toBe('vacacion')
    expect(sugerirEvento(gasto('X', null, '2026-11-20'), [viaje, cumple])?.id).toBe('cumpleanos')
    expect(sugerirEvento(gasto('X'), [])).toBeNull()
  })
  it('entre el inicio y el fin', () => {
    const e = evento('vacacion', '2026-10-10', { fechaFin: '2026-10-20' })
    expect(sugerirEvento(gasto('X'), [cumple, e].map((x) => (x === cumple ? { ...x, fechaInicio: '2026-10-15' } : x)))?.id).toBe('vacacion')
  })
  it('lo elegido manda; un rubro de otro evento se vuelve a sugerir', () => {
    expect(resolverAsignacion(null, gasto('X'), [viaje])).toBeNull()
    expect(resolverAsignacion({ eventoId: 'vacacion', rubroId: 'cumpleanos:Pastel' }, gasto('Hotel'), [cumple, viaje])?.rubroId).toBe('vacacion:Hospedaje')
    expect(resolverAsignacion({ eventoId: 'vacacion', rubroId: 'vacacion:Comida' }, gasto('Hotel'), [cumple, viaje])?.rubroId).toBe('vacacion:Comida')
  })
})

describe('asignar por fechas', () => {
  it('rango inicial', () => {
    expect(rangoInicial({ tipo: 'boda', fechaInicio: '2026-10-10', fechaFin: '2026-10-20' }, '2026-10-14')).toEqual({ desde: '2026-10-10', hasta: '2026-10-14' })
    expect(rangoInicial({ tipo: 'boda', fechaInicio: '2026-09-01', fechaFin: null }, '2026-10-14')).toEqual({ desde: '2026-09-01', hasta: '2026-09-01' })
    expect(rangoInicial({ tipo: 'boda', fechaInicio: '2027-01-01', fechaFin: null }, '2026-10-31')).toEqual({ desde: '2026-10-01', hasta: '2026-10-31' })
    const viajeSinFin = { tipo: 'vacacion', fechaInicio: '2026-10-28', fechaFin: null }
    expect(rangoInicial(viajeSinFin, '2026-11-20')).toEqual({ desde: '2026-10-28', hasta: '2026-11-03' })
    expect(rangoInicial(viajeSinFin, '2026-10-30')).toEqual({ desde: '2026-10-28', hasta: '2026-10-30' })
  })
  it('fijos y los de otro evento no se preseleccionan', () => {
    expect(preseleccionado({ fijo: false, otroEvento: null })).toBe(true)
    expect(preseleccionado({ fijo: true, otroEvento: null })).toBe(false)
    expect(preseleccionado({ fijo: false, otroEvento: 'Cumpleaños' })).toBe(false)
  })
  it('esperado del mes con el gasto incluido', () => {
    const e = { ...viaje, gastado: { 'vacacion:Hospedaje': { '2026-10': 500 } } }
    expect(llegasA(e, 'vacacion:Hospedaje', '2026-10', 1000)).toEqual({ esperado: 3500, total: 1500 })
    expect(llegasA(e, 'vacacion:Hospedaje', '2026-11', 1000)).toBeNull()
  })
  it('agrupa por rubro y parte listas largas', () => {
    const c = [...Array.from({ length: 5 }, (_, i) => ({ id: `a${i}`, rubroId: 'A' })), { id: 'b', rubroId: null }]
    expect(agruparCambios(c, 2).map((g) => [g.rubroId, g.ids.length])).toEqual([['A', 2], ['A', 2], ['A', 1], [null, 1]])
  })
  it('si un grupo falla, los anteriores vuelven a como estaban', async () => {
    const llamadas: [string | null, string[]][] = []
    const db = { from: () => ({ update: (v: { evento_concepto_id: string | null }) => ({ in: async (_: string, ids: string[]) => {
      llamadas.push([v.evento_concepto_id, ids])
      return { error: v.evento_concepto_id === 'B' ? { message: 'eventos_premium' } : null }
    } }) }) } as unknown as SupabaseClient
    const error = await guardarAsignaciones(db, [{ id: '1', rubroId: 'A' }, { id: '2', rubroId: 'B' }], [{ id: '1', rubroId: 'Z' }, { id: '2', rubroId: null }])
    expect(error).toMatch('Premium')
    expect(llamadas).toEqual([['A', ['1']], ['B', ['2']], ['Z', ['1']]])
  })
})
