import { describe, it, expect } from 'vitest'
import {
  CASI_PCT, avance, gastadoPorConcepto, metaParaEvento, parseNuevoEvento,
  puedeCrearEvento, resumenEvento, textoCuenta, textoFechas,
} from './eventos'

const TODAY = '2026-10-17'

describe('resumen y gastado', () => {
  it('suma solo gastos asignados, por concepto', () => {
    const g = gastadoPorConcepto([
      { evento_concepto_id: 'pastel', amount: 300, type: 'expense' },
      { evento_concepto_id: 'pastel', amount: '200.5', type: 'expense' },
      { evento_concepto_id: 'lugar', amount: 1000, type: 'expense' },
      { evento_concepto_id: 'lugar', amount: 999, type: 'income' },
      { evento_concepto_id: null, amount: 50, type: 'expense' },
    ])
    expect(Object.fromEntries(g)).toEqual({ pastel: 500.5, lugar: 1000 })
  })
  it('presupuesto, gastado, restante y conceptos pasados', () => {
    const r = resumenEvento([
      { id: 'a', nombre: 'Pastel', presupuesto: 450, gastado: 500.5 },
      { id: 'b', nombre: 'Lugar', presupuesto: 1500, gastado: 1000 },
      { id: 'c', nombre: 'Extras', presupuesto: 0, gastado: 80 },
    ])
    expect(r).toEqual({ presupuesto: 1950, gastado: 1580.5, restante: 369.5, pct: 81, pasados: 1, sinPresupuesto: 80 })
    expect(resumenEvento([]).pct).toBe(0)
  })
})

describe('parseNuevoEvento', () => {
  const ok = {
    tipo: 'comunion', nombre: '  Comunión  de Sofía ', fechaInicio: '2027-03-20', personas: '60', total: 'Q 18,000',
    rubros: [
      { nombre: 'Banquete', presupuesto: 100.5, meses: [{ mes: '2027-01', monto: 50.25 }, { mes: '2027-03', monto: 50.25 }] },
      { nombre: ' ', presupuesto: 10 },
      { nombre: 'Imprevistos', presupuesto: 0, imprevistos: true },
    ],
  }
  const error = (cambio: object) => { const r = parseNuevoEvento({ ...ok, ...cambio }); return r.ok ? null : r.error }
  it('limpia, ignora rubros sin nombre y deja los interruptores encendidos', () => {
    const r = parseNuevoEvento(ok)
    expect(r.ok && r.value).toMatchObject({
      nombre: 'Comunión de Sofía', personas: 60, total: 18000, borrador: false, sumarAlPlan: true, avisar80: true, familiaAsocia: true,
      rubros: [{ nombre: 'Banquete', imprevistos: false }, { nombre: 'Imprevistos', imprevistos: true, meses: [] }],
    })
  })
  it('para crear hacen falta fecha y presupuesto; un borrador solo necesita nombre', () => {
    expect(error({ fechaInicio: null })).toMatch('fecha')
    expect(error({ total: '' })).toMatch('presupuesto total')
    expect(error({ fechaInicio: null, total: '', rubros: [], borrador: true })).toBeNull()
    expect(error({ nombre: '', borrador: true })).toMatch('nombre')
  })
  it('rechaza lo que no cuadra', () => {
    expect(error({ tipo: 'fiesta' })).toBeTruthy()
    expect(error({ personas: 2.5 })).toBeTruthy()
    expect(error({ total: 50 })).toMatch('pasan del presupuesto')
    const conMeses = (meses: unknown) => error({ rubros: [{ nombre: 'A', presupuesto: 10, meses }] })
    expect(conMeses([{ mes: '2027-01', monto: 9 }])).toMatch('no suman')
    expect(conMeses([{ mes: '2027-13', monto: 10 }])).toMatch('meses')
    expect(conMeses([{ mes: '2027-01', monto: 5 }, { mes: '2027-01', monto: 5 }])).toMatch('meses')
    expect(error({ rubros: Array.from({ length: 41 }, () => ({ nombre: 'x' })) })).toMatch('40')
  })
})

describe('acceso', () => {
  it('solo Premium (o la prueba) crea eventos', () => {
    expect(puedeCrearEvento(false)).toBe(false)
    expect(puedeCrearEvento(true)).toBe(true)
  })
})

describe('fechas', () => {
  it('rango corto y cuenta regresiva', () => {
    expect(textoFechas(null, null, TODAY)).toBe('Sin fecha')
    expect(textoFechas('2026-12-12', null, TODAY)).toBe('12 dic')
    expect(textoFechas('2026-12-12', '2026-12-15', TODAY)).toBe('12–15 dic')
    expect(textoFechas('2026-12-28', '2027-01-03', TODAY)).toBe('28 dic – 3 ene 2027')
    expect(textoCuenta('2026-10-29', null, TODAY)).toBe('Faltan 12 días')
    expect(textoCuenta('2026-10-18', null, TODAY)).toBe('Es mañana')
    expect(textoCuenta('2026-10-17', null, TODAY)).toBe('Es hoy')
    expect(textoCuenta('2026-10-15', '2026-10-20', TODAY)).toBe('En curso')
    expect(textoCuenta('2026-10-01', null, TODAY)).toBe('Ya pasó')
    expect(textoCuenta(null, null, TODAY)).toBeNull()
  })
})

describe('Ahorrar para esto', () => {
  it('reparte el presupuesto entre los meses que faltan', () => {
    expect(metaParaEvento({ tipo: 'vacacion', nombre: 'Semuc', fechaInicio: '2027-04-10' }, 6000, TODAY)).toEqual({
      name: 'Semuc', emoji: '🏖️', goalType: 'travel', targetAmount: 6000, targetDate: '2027-04-10', monthlyContribution: 1000,
    })
    const pronto = metaParaEvento({ tipo: 'otro', nombre: 'Fiesta', fechaInicio: '2026-10-25' }, 900, TODAY)
    expect(pronto).toMatchObject({ emoji: '🎯', goalType: 'custom', monthlyContribution: 900 })
    expect(metaParaEvento({ tipo: 'boda', nombre: 'Boda', fechaInicio: null }, 50000, TODAY).targetDate).toBeNull()
  })
})

describe('avance (barra de ejecución)', () => {
  it('dentro del presupuesto: cuánto queda', () => {
    expect(avance(3500, 1840)).toEqual({ estado: 'dentro', pct: 53, restante: 1660, exceso: 0, barra: { dentro: 1840 / 3500, exceso: 0 } })
    expect(avance(400, 0)).toMatchObject({ estado: 'dentro', pct: 0, restante: 400 })
  })
  it(`casi: desde ${CASI_PCT} %`, () => {
    expect(avance(500, 450)).toMatchObject({ estado: 'casi', pct: 90, restante: 50 })
    expect(avance(500, 500)).toMatchObject({ estado: 'casi', pct: 100, restante: 0, exceso: 0 })
  })
  it('se pasó: el exceso y la barra repartida', () => {
    const a = avance(450, 600)
    expect(a).toMatchObject({ estado: 'pasado', pct: 133, restante: 0, exceso: 150 })
    expect(a.barra.dentro + a.barra.exceso).toBeCloseTo(1)
    expect(a.barra.exceso).toBeCloseTo(0.25)
  })
  it('sin presupuesto', () => {
    expect(avance(0, 80)).toEqual({ estado: 'sin_presupuesto', pct: null, restante: 0, exceso: 80, barra: { dentro: 0, exceso: 1 } })
    expect(avance(0, 0).barra).toEqual({ dentro: 0, exceso: 0 })
  })
})
