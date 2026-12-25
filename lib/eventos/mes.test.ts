import { describe, expect, it } from 'vitest'
import { analyzeMonth, monthTotals, type CtfCategory, type CtfTx } from '../como-te-fue'
import { enQueSeFue } from '../en-que-se-fue'
import { computeHome } from '../inicio'
import { DEFAULT_CAPS } from '../recomendaciones'
import { eventosDelMes, type EventosDelMesInput } from './mes'
import { presupuestoDeVista, totalesDeVista } from './vista'

const MES = '2026-11'
const fmt = (n: number) => `Q ${n}`
const categories: (CtfCategory & { budgeted_amount: number })[] = [
  { id: 'tra', name: 'Transporte', bucket: 'needs', budgeted_amount: 2000 },
  { id: 'res', name: 'Restaurantes y salidas', bucket: 'wants', budgeted_amount: 1500 },
  { id: 'aho', name: 'Ahorro', bucket: 'savings', budgeted_amount: 0 },
  { id: 'sue', name: 'Salario', bucket: 'income', budgeted_amount: 0 },
]
let n = 0
const tx = (category_id: string | null, amount: number, rubro: string | null = null, extra: Partial<CtfTx> = {}): CtfTx =>
  ({ id: `t${n++}`, category_id, amount, type: 'expense', date: `${MES}-14`, evento_concepto_id: rubro, ...extra })
const txs: CtfTx[] = [
  tx('sue', 20000, null, { type: 'income' }),
  tx('tra', 1500), tx('res', 1000.25), tx('aho', 3000),
  tx('tra', 2400.5, 'vuelos'), tx('res', 900, 'comida'), tx('res', 400, 'pastel'),
  tx(null, 500, 'vuelos', { id: 'deuda', transaction_type: 'ahorro' }),
  tx('tra', 999, 'vuelos', { date: '2026-10-20' }),
]
const intereses = new Map([['deuda', 100]])
const evento = (id: string, rubros: { id: string; meses: [string, number][] }[]) => ({
  id, nombre: id, fechaInicio: '2026-11-20', borrador: false, sumarAlPlan: true, reajustarMeses: false, mesTerminado: null, gastado: {},
  rubros: rubros.map((r) => ({ id: r.id, nombre: r.id, presupuesto: 0, imprevistos: false, meses: r.meses.map(([mes, monto]) => ({ mes, monto })) })),
})
const eventos = [
  evento('Viaje', [{ id: 'vuelos', meses: [[MES, 3000]] }, { id: 'comida', meses: [[MES, 800], ['2026-12', 500]] }]),
  evento('Cumple', [{ id: 'pastel', meses: [['2026-12', 400]] }]),
] as EventosDelMesInput['eventos']
const datos = (extra: Partial<EventosDelMesInput> = {}) => eventosDelMes({ txs, mes: MES, mesActual: MES, categories, intereses, eventos, ...extra })
const de = (vista: 'todo' | 'normal' | 'eventos') => totalesDeVista(txs, [MES], categories, () => 0, { vista }, intereses)[0]
const analisis = () => analyzeMonth({ categories, subs: [], incomes: [], txs, snapshots: {}, earliest: MES, intereses }, MES, DEFAULT_CAPS, fmt)

describe('eventosDelMes', () => {
  it('Normal + Eventos = Todo y los eventos suman el bloque', () => {
    const d = datos()
    expect(d.gastado).toBe(3800.5)
    expect(d.gastado + de('normal').spent).toBe(de('todo').spent)
    expect(de('eventos').spent).toBe(d.gastado)
    expect(d.eventos.reduce((s, e) => s + e.gastado, 0)).toBe(d.gastado)
    expect(de('normal').income).toBe(20000)
    expect(de('normal').saved).toBe(de('todo').saved)
  })
  it('mide cada rubro contra lo esperado ese mes', () => {
    const d = datos()
    expect(d.presupuesto).toBe(3800)
    expect(d.eventos[0].rubros).toEqual([
      { id: 'vuelos', nombre: 'vuelos', gastado: 2500.5, presupuesto: 3000 },
      { id: 'comida', nombre: 'comida', gastado: 900, presupuesto: 800 },
    ])
    expect(d.eventos[1]).toMatchObject({ gastado: 400, presupuesto: 0 })
  })
  it('un mes cerrado usa la foto', () => {
    const d = datos({ mesActual: '2026-12', fotos: [{ eventoId: 'Viaje', rubroId: 'vuelos', nombre: 'vuelos', mes: MES, monto: 1234 }] })
    expect(d.presupuesto).toBe(1234)
  })
  it('se muestra con gasto o con presupuesto, y se esconde sin nada', () => {
    expect(datos({ txs: [] }).mostrar).toBe(true)
    expect(datos({ txs: [], mes: '2026-08' }).mostrar).toBe(false)
    expect(datos({ mes: '2026-10' }).mostrar).toBe(true)
    // Todo el año: gasto de todos sus meses, sin presupuesto.
    expect(datos({ mes: '2026' })).toMatchObject({ mostrar: true, gastado: 4799.5, presupuesto: 0 })
  })
})

describe('el plan habitual se compara solo con el gasto normal', () => {
  it('topes, categorías y plan', () => {
    const a = analisis()
    expect(a.spend.tra.spent).toBe(1500)
    expect(a.spend.res.spent).toBe(1000.25)
    expect(a.current.spent).toBe(de('todo').spent)
    expect(a.highlights.bad.join()).not.toContain('se pasó de su plan')
  })
  it('Todo: bloque Eventos aparte y las partes suman el total', () => {
    const r = enQueSeFue({ month: MES, totals: de('normal'), txs, categories, planOf: analisis().planOf, intereses, eventos: datos(), fmt })!
    expect(r.tipos.map((t) => t.key)).toEqual(['needs', 'wants', 'eventos', 'savings'])
    expect(r.gastaste).toBe(de('todo').spent)
    expect(r.tipos.reduce((s, t) => s + t.monto, 0)).toBe(r.salidas)
    expect(r.presupuestoGasto).toBe(presupuestoDeVista('todo', 3500, 3800))
    for (const t of r.tipos) expect(Math.round(t.categorias.reduce((s, c) => s + c.gastado, 0) * 100) / 100).toBe(t.monto)
    expect(r.tasaAhorro).toBe(Math.round((de('todo').saved! / 20000) * 100))
    expect(r.mensaje).toContain('tu plan del mes')
  })
  it('Normal: sin bloque y con el ahorro del mes completo', () => {
    const r = enQueSeFue({ month: MES, totals: de('normal'), txs, categories, planOf: analisis().planOf, intereses, fmt })!
    expect(r.tipos.map((t) => t.key)).toEqual(['needs', 'wants', 'savings'])
    expect(r.gastaste).toBe(2500.25)
    expect(r.presupuestoGasto).toBe(3500)
    expect(r.tipos[2].monto).toBe(de('todo').savingsBucket)
  })
  it('Hoy puedes gastar no baja por un evento', () => {
    const hoy = new Date(2026, 10, 15)
    const con = computeHome(categories, txs.filter((t) => t.date.startsWith(MES)), hoy, 0, intereses)
    const sin = computeHome(categories, txs.filter((t) => t.date.startsWith(MES) && !t.evento_concepto_id), hoy, 0, intereses)
    expect(con.eventos).toBe(3800.5)
    expect({ ...con, eventos: 0 }).toEqual(sin)
  })
  it('sin eventos nada cambia', () => {
    const solo = txs.filter((t) => !t.evento_concepto_id)
    expect(totalesDeVista(solo, [MES], categories, () => 0, { vista: 'normal' })).toEqual(monthTotals(solo, [MES], categories, () => 0))
  })
})
