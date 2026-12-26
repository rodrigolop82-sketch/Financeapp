import { beforeEach, describe, expect, it, vi } from 'vitest'

const enviados: { body: string }[] = []
vi.mock('@/lib/push-send', () => ({ sendPushToUser: async (_u: string, p: { body: string }) => { enviados.push(p); return 1 } }))
vi.mock('@/lib/plans', () => ({ getEffectivePlan: async () => ({ plan: 'family' }) }))

import { computeProgress } from '@/lib/challenges/progress'
import { computeStartBaseline, loadProgressTxs } from '@/lib/challenges/data'
import { getCategoryTip } from '@/lib/challenges/tip-data'
import { pickFeaturedCard } from '@/lib/home/featured-card'
import { sendWeeklySummaries } from '@/lib/pagos-cron'
import { gastoSeparado } from './gasto'

const fmt = (n: number) => `Q ${n}`
/** Supabase de mentira: cada tabla devuelve sus filas, filtradas solo por fecha. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const admin = (tablas: Record<string, any[]>): any => ({
  from: (t: string) => {
    let rows = tablas[t] ?? []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const q: any = new Proxy({}, {
      get: (_, m) => {
        if (m === 'then') return (ok: (r: unknown) => unknown) => ok({ data: rows, error: null })
        if (m === 'single' || m === 'maybeSingle') return async () => ({ data: rows[0] ?? null, error: null })
        return (c: string, v: string) => {
          if (m === 'gte' && c === 'date') rows = rows.filter((r) => r.date >= v)
          if (m === 'lte' && c === 'date') rows = rows.filter((r) => r.date <= v)
          return q
        }
      },
    })
    return q
  },
})
const gasto = (date: string, amount: number, evento: string | null = null) =>
  ({ date, amount, category_id: 'res', type: 'expense', transaction_type: 'gasto', evento_concepto_id: evento, scope: 'shared' })

beforeEach(() => { enviados.length = 0 })

describe('los eventos no cuentan en retos ni avisos', () => {
  it('un gasto de evento no rompe el reto, pero sí es registro del día', async () => {
    const txs = await loadProgressTxs(admin({ transactions: [gasto('2026-12-02', 600, 'r1')] }), 'h', '2026-12-01', '2026-12-03')
    const reto = { startedAt: '2026-12-01', durationDays: 14, categoryId: 'res', baselineDaily: 50 }
    expect(computeProgress({ ...reto, type: 'no_spend_category' }, txs, '2026-12-03')).toMatchObject({ completedDays: [true, true, true], estimatedSavings: 150 })
    expect(computeProgress({ ...reto, type: 'logging_streak' }, txs, '2026-12-03').completedDays).toEqual([false, true, false])
  })
  it('la línea base no sube por un evento', async () => {
    const filas = [gasto('2026-08-15', 1), gasto('2026-09-10', 910), gasto('2026-10-05', 9000, 'r1')]
    expect(await computeStartBaseline(admin({ transactions: filas }), 'h', 'res', '2026-12-01')).toBe(10)
  })
  it('el tip solo aparece si te pasaste con gasto del día a día', async () => {
    const con = (txs: unknown[]) => getCategoryTip(admin({
      transactions: txs as never[], budget_categories: [{ id: 'res', name: 'Restaurantes', budgeted_amount: 500, pace_mode: 'linear', expected_day: null, archived_at: null }],
    }), 'h', 'res', '2026-12-20')
    expect((await con([gasto('2026-12-02', 100), gasto('2026-12-03', 5000, 'r1')])).tip).toBeNull()
    expect((await con([gasto('2026-12-02', 900), gasto('2026-12-03', 5000, 'r1')])).tip).toMatchObject({ purchases: 1, spent: 900, overBudget: 400 })
  })
  it('el aviso del domingo separa los eventos y no culpa a la categoría', async () => {
    const correr = (txs: unknown[]) => sendWeeklySummaries(admin({
      household_members: [{ household_id: 'h', user_id: 'u', access: 'full', role: 'member' }], households: [{ owner_id: 'u' }],
      transactions: txs as never[], budget_categories: [{ id: 'res', name: 'Restaurantes', budgeted_amount: 3100 }],
    }), '2026-12-20', fmt)
    await correr([gasto('2026-12-15', 200), gasto('2026-12-16', 5000, 'r1')])
    await correr([gasto('2026-12-15', 200)])
    expect(enviados.map((p) => p.body)).toEqual([
      'Gastaron Q 200 en su día a día y Q 5000 en eventos. Van bien con el plan del mes.',
      'Gastaron Q 200. Van bien con el plan del mes.',
    ])
  })
  it('textos y tarjeta de Inicio', () => {
    expect(gastoSeparado(486, 1386, fmt)).toBe('Q 486 en tu día a día y Q 1386 en eventos')
    expect(gastoSeparado(486, 0, fmt)).toBe('Q 486')
    const s = { weekStart: '2026-12-14', total: 486, viewed: false, sparse: false }
    expect(pickFeaturedCard({ weekday: 1, snapshot: { ...s, eventos: 1386 } })).toEqual({ kind: 'snapshot', weekStart: '2026-12-14', total: 486, eventos: 1386 })
    expect(pickFeaturedCard({ weekday: 1, snapshot: { ...s, eventos: 0 } })).toEqual({ kind: 'snapshot', weekStart: '2026-12-14', total: 486 })
  })
})
