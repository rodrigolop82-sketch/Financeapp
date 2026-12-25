import { describe, expect, it } from 'vitest'
import type { CtfCategory, CtfTx } from '@/lib/como-te-fue'
import { calendario, esperadoDelMes, totalEsperado, type EventoPlan } from './plan'
import {
  ajustarImprevistos, cambiarPresupuesto, ejecucion, gastadoPorMes, mesesDeRubro, montosDePorcentajes,
  porcentajes, reajustarMeses, repartir, sinAsignar, type Rubro,
} from './rubros'
import { gastosDeVista, mostrarSelector, presupuestoDeVista, totalesDeVista } from './vista'

const cats = [
  { id: 'super', name: 'Súper', bucket: 'needs' },
  { id: 'salidas', name: 'Salidas', bucket: 'wants' },
  { id: 'ahorro', name: 'Ahorro', bucket: 'savings' },
] as unknown as CtfCategory[]
type Tx = CtfTx & { evento_concepto_id: string | null }
let n = 0
const tx = (date: string, amount: number, category_id: string | null, rubro: string | null = null, type = 'expense') =>
  ({ id: `t${++n}`, date, amount, category_id, type, evento_concepto_id: rubro }) as unknown as Tx
const fijo = (t: CtfTx) => t.category_id === 'super'
const eventoDe = new Map([['vuelos', 'viaje'], ['hotel', 'viaje'], ['pastel', 'cumple']])
const txs = [
  tx('2026-10-01', 9000, null, null, 'income'),
  tx('2026-10-03', 1200.35, 'super'),
  tx('2026-10-04', 80.1, null),
  tx('2026-10-05', 2400.2, 'salidas', 'vuelos'),
  tx('2026-10-06', 400.15, 'super', 'pastel'),
  tx('2026-10-07', 500, 'ahorro'),
  tx('2026-11-02', 300, 'salidas', 'vuelos'),
  tx('2026-12-02', 100, 'super'),
]
const total = (mes: string, vista: 'todo' | 'normal' | 'eventos', eventoId?: string, list = txs) =>
  totalesDeVista(list, [mes], cats, fijo, { vista, eventoDe, eventoId })[0]

describe('vistas del mes', () => {
  it('Normal + Eventos = Todo en cada parte del gasto y cada mes', () => {
    for (const mes of ['2026-10', '2026-11', '2026-12']) {
      const [t, a, b] = (['todo', 'normal', 'eventos'] as const).map((v) => total(mes, v))
      for (const k of ['spent', 'needs', 'wants', 'fixed', 'variable'] as const) expect(a[k] + b[k]).toBeCloseTo(t[k], 2)
    }
    expect(total('2026-10', 'todo').spent).toBe(4080.8)
    expect(total('2026-10', 'normal').spent).toBe(1280.45)
  })

  it('ingresos y ahorro no cambian con la vista', () => {
    const t = total('2026-10', 'todo')
    for (const v of ['normal', 'eventos'] as const) {
      expect(total('2026-10', v)).toMatchObject({ income: t.income, saved: t.saved, savingsBucket: t.savingsBucket })
    }
  })

  it('dos eventos el mismo mes: cada uno por separado suma el total de eventos', () => {
    expect(total('2026-10', 'eventos', 'viaje').spent).toBe(2400.2)
    expect(total('2026-10', 'eventos', 'cumple').spent).toBe(400.15)
    expect(total('2026-10', 'eventos').spent).toBe(2800.35)
  })

  it('mes sin eventos: Normal es Todo y el selector se esconde', () => {
    expect(total('2026-12', 'normal')).toEqual(total('2026-12', 'todo'))
    expect(total('2026-12', 'eventos').spent).toBe(0)
    const dic = txs.filter((t) => t.date.startsWith('2026-12'))
    expect(mostrarSelector(dic, 0)).toBe(false)
    expect(mostrarSelector(dic, 10)).toBe(true)
    expect(mostrarSelector(txs, 0)).toBe(true)
  })

  it('evento eliminado: sus gastos vuelven a Normal y Todo no cambia', () => {
    const sin = txs.map((t) => (eventoDe.get(t.evento_concepto_id ?? '') === 'viaje' ? { ...t, evento_concepto_id: null } : t))
    expect(total('2026-10', 'todo', undefined, sin)).toEqual(total('2026-10', 'todo'))
    expect(total('2026-10', 'normal', undefined, sin).spent).toBe(3680.65)
  })

  it('los ingresos no son de ninguna vista, aunque traigan rubro', () => {
    const raro = [tx('2026-10-01', 5, null, 'vuelos', 'income')]
    expect(gastosDeVista(raro, 'eventos')).toEqual([])
    expect(mostrarSelector(raro, 0)).toBe(false)
  })

  it('presupuesto por vista', () => {
    expect(presupuestoDeVista('normal', 9500.1, 13700.2)).toBe(9500.1)
    expect(presupuestoDeVista('eventos', 9500.1, 13700.2)).toBe(13700.2)
    expect(presupuestoDeVista('todo', 9500.1, 13700.2)).toBe(23200.3)
  })
})

const rubro = (id: string, presupuesto: number, meses: [string, number][] = [], imprevistos = false): Rubro => ({
  id, nombre: id, presupuesto, imprevistos, meses: meses.map(([mes, monto]) => ({ mes, monto })),
})
const suma = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100

describe('reparto y redondeo', () => {
  it('las partes siempre suman el total exacto', () => {
    expect(repartir(100, [1, 1, 1])).toEqual([33.34, 33.33, 33.33])
    expect(repartir(0.05, [1, 1, 1])).toEqual([0.02, 0.02, 0.01])
    expect(repartir(100, [0, 0])).toEqual([50, 50])
    expect(repartir(100, [])).toEqual([])
    for (const t of [0.01, 99.99, 12345.67, 40000]) expect(suma(repartir(t, [30, 28, 14, 6, 8, 5, 2, 7]))).toBe(t)
  })

  it('porcentajes: ida y vuelta', () => {
    expect(montosDePorcentajes(40000, [30, 28, 14, 6, 8, 5, 2, 7])).toEqual([12000, 11200, 5600, 2400, 3200, 2000, 800, 2800])
    expect(porcentajes([1, 1, 1].map((presupuesto) => ({ presupuesto })))).toEqual([34, 33, 33])
    expect(suma(montosDePorcentajes(1000, [30, 30]))).toBe(600)
    expect(montosDePorcentajes(1000, [0, 0])).toEqual([0, 0])
  })

  it('cambiar el monto reparte sus meses en proporción', () => {
    const r = cambiarPresupuesto(rubro('hotel', 300, [['2026-10', 100], ['2027-05', 200]]), 100)
    expect(r.meses.map((m) => m.monto)).toEqual([33.33, 66.67])
  })

  it('sin meses: todo en el mes del evento; sin fecha, en ninguno', () => {
    expect(mesesDeRubro(rubro('a', 50), '2027-07-12')).toEqual([{ mes: '2027-07', monto: 50 }])
    expect(mesesDeRubro(rubro('a', 50), null)).toEqual([])
  })

  it('dice qué falta asignar', () => {
    const rs = [rubro('a', 60, [['2026-10', 50]]), rubro('b', 30)]
    expect(sinAsignar(rs, 100)).toEqual({ rubros: 10, meses: { a: 10 } })
  })
})

describe('imprevistos', () => {
  const base = [rubro('a', 80), rubro('imp', 30, [['2027-06', 10], ['2027-07', 20]], true)]
  it('rebaja solo lo que pasa del total, y sus meses', () => {
    const r = ajustarImprevistos(base, 100)
    expect(r.exceso).toBe(0)
    expect(r.rubros[1].presupuesto).toBe(20)
    expect(suma(r.rubros[1].meses.map((m) => m.monto))).toBe(20)
  })
  it('si no alcanza, queda en cero y avisa cuánto pasa', () => {
    const r = ajustarImprevistos(base, 70)
    expect(r.rubros[1].presupuesto).toBe(0)
    expect(r.exceso).toBe(10)
  })
  it('sin pasarse, o sin Imprevistos, no toca nada', () => {
    expect(ajustarImprevistos(base, 200)).toEqual({ rubros: base, exceso: 0 })
    expect(ajustarImprevistos([rubro('a', 80)], 70).exceso).toBe(10)
  })
})

describe('ejecución de un rubro', () => {
  it('estados, con aviso al 80 %', () => {
    expect(ejecucion(100, 0).estado).toBe('sin_gastos')
    expect(ejecucion(1000, 799.9)).toMatchObject({ estado: 'dentro', pct: 80 })
    expect(ejecucion(100, 80).estado).toBe('cerca')
    expect(ejecucion(100, 100)).toMatchObject({ estado: 'cerca', porEjecutar: 0, exceso: 0 })
  })
  it('rubro excedido y rubro sin presupuesto', () => {
    expect(ejecucion(100, 130.5)).toEqual({ gastado: 130.5, porEjecutar: 0, exceso: 30.5, pct: 131, estado: 'pasado' })
    expect(ejecucion(0, 20)).toMatchObject({ pct: null, estado: 'pasado', exceso: 20 })
  })
})

describe('reajuste de meses', () => {
  const meses = [{ mes: '2026-10', monto: 100 }, { mes: '2027-05', monto: 30 }, { mes: '2027-07', monto: 200 }]
  const montos = (g: Record<string, number>) => reajustarMeses(meses, g).map((m) => m.monto)
  it('un gasto adelantado baja los próximos meses, en orden', () => {
    expect(montos({ '2026-10': 150 })).toEqual([100, 0, 180])
    expect(montos({ '2026-12': 120 })).toEqual([100, 10, 200])
    expect(montos({ '2026-10': 900 })).toEqual([100, 0, 0])
  })
  it('un gasto a tiempo o atrasado no cambia nada', () => {
    expect(montos({ '2026-10': 100 })).toEqual([100, 30, 200])
    expect(montos({ '2026-11': 100 })).toEqual([100, 30, 200])
    expect(montos({})).toEqual([100, 30, 200])
  })
})

describe('plan del mes con eventos', () => {
  const evento = (x: Partial<EventoPlan> = {}): EventoPlan => ({
    id: 'viaje', nombre: 'Viaje', fechaInicio: '2027-07-12', borrador: false, sumarAlPlan: true, reajustarMeses: true, mesTerminado: null,
    rubros: [rubro('vuelos', 100, [['2026-10', 100]]), rubro('hotel', 300, [['2026-10', 100], ['2027-05', 200]]), rubro('imp', 50, [], true)],
    ...x,
  })
  const cumple = evento({ id: 'cumple', nombre: 'Cumple', rubros: [rubro('pastel', 40.4, [['2026-10', 40.4]])] })
  const t = (es: EventoPlan[], mes: string, ...r: [string?, Parameters<typeof esperadoDelMes>[3]?, Parameters<typeof esperadoDelMes>[4]?]) =>
    totalEsperado(esperadoDelMes(es, mes, r[0] ?? '2026-10', r[1], r[2]))

  it('suma los rubros del mes y separa por evento', () => {
    const oct = esperadoDelMes([evento(), cumple], '2026-10', '2026-10')
    expect(totalEsperado(oct)).toBe(240.4)
    expect(totalEsperado(oct, 'cumple')).toBe(40.4)
    expect(t([evento()], '2027-07')).toBe(50)
    expect(esperadoDelMes([evento()], '2026-11', '2026-10')).toEqual([])
  })

  it('borradores y eventos fuera del plan no cuentan; terminado, solo hasta ese mes', () => {
    expect(t([evento({ borrador: true })], '2026-10')).toBe(0)
    expect(t([evento({ sumarAlPlan: false })], '2026-10')).toBe(0)
    const fin = evento({ mesTerminado: '2026-10' })
    expect(t([fin], '2026-10')).toBe(200)
    expect(t([fin], '2027-05')).toBe(0)
  })

  it('un mes cerrado usa su foto aunque el evento cambie', () => {
    const foto = [
      { eventoId: 'viaje', rubroId: 'vuelos', nombre: 'Vuelos', mes: '2026-10', monto: 90 },
      { eventoId: 'viaje', rubroId: null, nombre: 'Borrado', mes: '2026-10', monto: 15 },
    ]
    expect(t([evento({ sumarAlPlan: false })], '2026-10', '2026-11', {}, foto)).toBe(105)
    expect(t([evento()], '2026-10', '2026-10', {}, foto)).toBe(200)
    expect(t([cumple], '2026-10', '2026-11', {}, foto)).toBe(40.4)
  })

  it('un gasto adelantado baja el mes siguiente solo si el evento lo pide', () => {
    const g = gastadoPorMes([
      { evento_concepto_id: 'hotel', amount: '150', date: '2026-10-05', type: 'expense' },
      { evento_concepto_id: 'hotel', amount: 999, date: '2026-10-05', type: 'income' },
      { evento_concepto_id: null, amount: 999, date: '2026-10-05', type: 'expense' },
    ])
    expect(t([evento()], '2027-05', '2026-10', g)).toBe(150)
    expect(t([evento({ reajustarMeses: false })], '2027-05', '2026-10', g)).toBe(200)
  })

  it('calendario: plan y gasto de todos los meses, también fuera de lo planeado', () => {
    expect(calendario(evento(), { hotel: { '2026-10': 90, '2026-12': 10.5 } })).toEqual([
      { mes: '2026-10', planeado: 200, ejecutado: 90 },
      { mes: '2026-12', planeado: 0, ejecutado: 10.5 },
      { mes: '2027-05', planeado: 200, ejecutado: 0 },
      { mes: '2027-07', planeado: 50, ejecutado: 0 },
    ])
  })
})
