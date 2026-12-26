import { describe, expect, it } from 'vitest'
import { bucketShares, monthTotals } from '@/lib/como-te-fue'
import { eventosInsight, repartoNormal, tendencia } from './tendencia'

const categories = [
  { id: 'a', name: 'Alimentación', bucket: 'needs' as const, budgeted_amount: 1000 },
  { id: 'g', name: 'Restaurantes', bucket: 'wants' as const, budgeted_amount: 500 },
]
let n = 0
const gasto = (date: string, amount: number, category_id: string | null, rubro: string | null = null) =>
  ({ id: `t${n++}`, date, amount, category_id, evento_concepto_id: rubro, type: 'expense' as const, transaction_type: 'gasto' })
const txs = [
  { id: 'i', date: '2026-11-01', amount: 10000, category_id: null, evento_concepto_id: null, type: 'income' as const, transaction_type: 'ingreso' },
  gasto('2026-11-03', 2000.4, 'a'), gasto('2026-11-08', 1000, 'g', 'r1'), gasto('2026-11-09', 500.35, null, 'r2'),
  gasto('2026-12-03', 700, 'g'), gasto('2026-12-08', 300, 'a', 'r1'),
]
const eventos = [{ id: 'viaje', nombre: 'Viaje', rubros: [{ id: 'r1' }] }, { id: 'boda', nombre: 'Boda', rubros: [{ id: 'r2' }] }, { id: 'x', nombre: 'Nada', rubros: [{ id: 'r3' }] }]
const meses = ['2026-10', '2026-11', '2026-12']
const input = { meses, txs, categories, subs: [], eventos }
const fmt = (n: number) => `Q ${n}`

describe('tendencia', () => {
  it('Normal + Eventos = Todo en cada mes, y el ahorro no cambia', () => {
    const t = tendencia(input)
    const todo = monthTotals(txs, meses, categories, () => 0)
    meses.forEach((_, i) => {
      expect(t.normal[i].spent + t.eventosPorMes[i]).toBeCloseTo(todo[i].spent, 2)
      expect(t.normal[i].saved).toBe(todo[i].saved)
    })
    expect(t).toMatchObject({ mostrar: true, eventosPorMes: [0, 1500.35, 300], gastadoEventos: 1800.35, gastadoNormal: 2700.4 })
    expect(t.eventos.map((e) => [e.id, e.gastado])).toEqual([['viaje', 1300], ['boda', 500.35]])
  })
  it('sin gasto de eventos no hay selector', () => {
    expect(tendencia({ ...input, txs: txs.filter((t) => !t.evento_concepto_id) })).toMatchObject({ mostrar: false, eventos: [] })
  })
  it('el reparto Normal conserva el % de ahorro de Todo', () => {
    const t = tendencia(input)
    const r = repartoNormal(t.normal[1], t.eventosPorMes[1])!
    expect(r.needs + r.wants + r.eventos + r.savings).toBe(100)
    expect(r.savings).toBe(bucketShares(monthTotals(txs, ['2026-11'], categories, () => 0)[0])!.savings)
    expect(repartoNormal(t.normal[2], 300)).toBeNull()
  })
  it('describe los meses', () => {
    expect(eventosInsight(meses, [0, 1500, 300], fmt)).toBe('Gastaste Q 1800 en 2 meses. El que más pesó fue noviembre, con Q 1500.')
    expect(eventosInsight(meses, [0, 0, 300], fmt)).toBe('Todo se gastó en diciembre: Q 300.')
  })
})
