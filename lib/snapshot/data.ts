// Capa de datos del resumen semanal (solo servidor, service role).
// Los números se calculan al momento; weekly_snapshots solo guarda el
// comentario de IA (con su huella) y si la semana ya se vio.

import { createHash } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fixedResolver, type CtfCategory } from '../como-te-fue'
import { localMonth } from '../dates'
import type { PlanSubItem } from '../plan-del-mes'
import { esDeEvento, sinEventos } from '../eventos/gasto'
import { generateSnapshotCommentary } from './ai'
import { snapshotDataKey } from './prompt'
import {
  addDays, averagePreviousWeeks, lastCompleteWeekStart, mondayOf, semanaPorVista,
  type SemanaPorVista, type SnapshotCategory, type SnapshotTx, type WeeklySnapshot,
} from './weekly'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = SupabaseClient<any>

export interface SuggestedSaving {
  goalId: string
  goalName: string
  amount: number
}

export interface SnapshotView {
  /** La semana sin eventos y solo con eventos (`snapshot` es Todo). */
  vistas: Pick<SemanaPorVista, 'normal' | 'eventos' | 'porEvento'>
  snapshot: WeeklySnapshot
  /** Promedio de las 4 semanas completas anteriores, sin eventos (cuando no hay presupuesto). */
  avgPrevWeeks: number | null
  /** Primera y última semana navegables. */
  firstWeek: string
  latestWeek: string
  /** Premium: comentario de IA validado (null ⇒ observación determinista). */
  aiCommentary: string | null
  /** Premium: "Ahorrar Q x" hacia la meta principal. */
  suggestedSaving: SuggestedSaving | null
}

const PAGE = 1000

type RawTx = SnapshotTx & { subItemId: string | null }

async function loadExpenses(admin: Admin, hid: string, from: string, to: string): Promise<RawTx[]> {
  const rows: RawTx[] = []
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await admin
      .from('transactions')
      .select('id, date, amount, category_id, budget_sub_item_id, evento_concepto_id')
      .eq('household_id', hid)
      .eq('type', 'expense')
      .eq('transaction_type', 'gasto')
      .gte('date', from)
      .lte('date', to)
      .order('date', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + PAGE - 1)
    if (error) throw new Error('No se pudieron leer los movimientos')
    for (const t of (data ?? []) as { date: string; amount: number; category_id: string | null; budget_sub_item_id: string | null; evento_concepto_id: string | null }[]) {
      rows.push({ date: t.date, amount: Number(t.amount), categoryId: t.category_id, subItemId: t.budget_sub_item_id, evento_concepto_id: t.evento_concepto_id })
    }
    if (!data || data.length < PAGE) return rows
  }
}

/** Los eventos de esos rubros, para nombrarlos ([] si falla: se ven juntos). */
async function eventosDeRubros(admin: Admin, hid: string, ids: string[]): Promise<{ id: string; nombre: string; rubros: string[] }[]> {
  if (ids.length === 0) return []
  const { data } = await admin.from('evento_conceptos').select('id, eventos!inner(id, nombre, household_id)')
    .in('id', ids).eq('eventos.household_id', hid)
  const out = new Map<string, { id: string; nombre: string; rubros: string[] }>()
  for (const r of (data ?? []) as unknown as { id: string; eventos: { id: string; nombre: string } }[]) {
    const e = out.get(r.eventos.id) ?? { id: r.eventos.id, nombre: r.eventos.nombre, rubros: [] }
    e.rubros.push(r.id)
    out.set(e.id, e)
  }
  return Array.from(out.values())
}

/** Primera semana completa con movimientos (null si aún no hay ninguna). */
export async function weekBounds(admin: Admin, hid: string, today: string): Promise<{ first: string; latest: string } | null> {
  const { data } = await admin.from('transactions').select('date').eq('household_id', hid).order('date', { ascending: true }).limit(1)
  const earliest = data?.[0]?.date as string | undefined
  const latest = lastCompleteWeekStart(today)
  if (!earliest) return null
  const first = mondayOf(earliest)
  return first <= latest ? { first, latest } : null
}

/** Meta principal (la activa más avanzada sin completar), como en Inicio. */
async function mainGoal(admin: Admin, hid: string, userId: string): Promise<{ id: string; name: string } | null> {
  const { data } = await admin
    .from('financial_goals')
    .select('id, name, status, current_amount, target_amount, user_id, household_id, shared')
    .or(`user_id.eq.${userId},and(household_id.eq.${hid},shared.eq.true)`)
  type G = { id: string; name: string; status: string; current_amount: number; target_amount: number }
  const ratio = (g: G) => (Number(g.target_amount) > 0 ? Number(g.current_amount) / Number(g.target_amount) : 0)
  const best = ((data ?? []) as G[]).filter((g) => g.status === 'active' && ratio(g) < 1).sort((a, b) => ratio(b) - ratio(a))[0]
  return best ? { id: best.id, name: best.name } : null
}

export async function loadWeeklySnapshot(
  admin: Admin,
  hid: string,
  weekStart: string,
): Promise<{ snapshot: WeeklySnapshot; vistas: SnapshotView['vistas']; avgPrevWeeks: number | null }> {
  const from = addDays(weekStart, -28)
  const to = addDays(weekStart, 6)
  const months = Array.from(new Set([weekStart.slice(0, 7), to.slice(0, 7)]))
  const currentMonth = localMonth()

  const [txs, catsRes, snapsRes, subsRes] = await Promise.all([
    loadExpenses(admin, hid, from, to),
    admin.from('budget_categories').select('id, name, bucket, pace_mode, budgeted_amount').eq('household_id', hid),
    admin.from('budget_snapshots').select('category_id, month, amount').eq('household_id', hid).in('month', months.map((m) => `${m}-01`)),
    admin.from('budget_sub_items').select('id, category_id, name, amount, is_fixed, recurrence').eq('household_id', hid),
  ])

  type Cat = { id: string; name: string; bucket: string; pace_mode: string | null; budgeted_amount: number | null }
  const rawCats = (catsRes.data ?? []) as Cat[]
  const spendCats = rawCats.filter((c) => c.bucket === 'needs' || c.bucket === 'wants')
  // Fijo/variable igual que Cómo te fue: por las partes del plan (una categoría
  // mezclada reparte su gasto), no solo por la marca de la categoría.
  const resolver = fixedResolver(spendCats as unknown as CtfCategory[], (subsRes.data ?? []) as PlanSubItem[])
  const categories: SnapshotCategory[] = spendCats.map((c) => {
    const fixedShare = resolver.categoryShare(c.id)
    return { id: c.id, name: c.name, fixed: fixedShare >= 0.5, fixedShare }
  })

  // Plan de cada mes: el guardado al cerrar el mes si existe; si no, el vigente.
  const snaps = (snapsRes.data ?? []) as { category_id: string; month: string; amount: number }[]
  const budgets: Record<string, Record<string, number>> = {}
  for (const m of months) {
    const closed = snaps.filter((s) => s.month.slice(0, 7) === m)
    budgets[m] = {}
    if (closed.length > 0 && m < currentMonth) {
      for (const s of closed) budgets[m][s.category_id] = Number(s.amount)
    } else {
      for (const c of spendCats) budgets[m][c.id] = Number(c.budgeted_amount ?? 0)
    }
  }

  const spendIds = new Set(spendCats.map((c) => c.id))
  // Movimientos de categorías de ahorro/ingreso no son gasto semanal.
  const savingIds = new Set(rawCats.filter((c) => !spendIds.has(c.id)).map((c) => c.id))
  const relevant: SnapshotTx[] = txs
    .filter((t) => !(t.categoryId && savingIds.has(t.categoryId)))
    .map((t) => ({
      date: t.date, amount: t.amount, categoryId: t.categoryId, evento_concepto_id: t.evento_concepto_id,
      fixedShare: resolver.share({ category_id: t.categoryId, budget_sub_item_id: t.subItemId, amount: t.amount }),
    }))

  const rubros = Array.from(new Set(relevant.filter((t) => esDeEvento(t) && t.date >= weekStart).map((t) => t.evento_concepto_id!)))
  const { todo, ...vistas } = semanaPorVista({ weekStart, txs: relevant, categories, budgets }, await eventosDeRubros(admin, hid, rubros))
  return { snapshot: todo, vistas, avgPrevWeeks: averagePreviousWeeks(sinEventos(relevant), categories, weekStart) }
}

export function dataHash(s: WeeklySnapshot): string {
  return createHash('sha256').update(snapshotDataKey(s)).digest('hex').slice(0, 32)
}

/**
 * Comentario de IA en caché por (hogar, semana); se regenera solo si cambian
 * los datos. Solo para hogares con `snapshot.ai_commentary` (quien llama lo
 * verifica).
 */
async function cachedCommentary(admin: Admin, hid: string, s: WeeklySnapshot): Promise<string | null> {
  if (s.isSparse) return null
  const hash = dataHash(s)
  const { data: row } = await admin
    .from('weekly_snapshots')
    .select('ai_commentary, data_hash')
    .eq('household_id', hid)
    .eq('week_start', s.weekStart)
    .maybeSingle()
  if (row?.ai_commentary && row.data_hash === hash) return row.ai_commentary as string
  const text = await generateSnapshotCommentary(s)
  if (text) {
    await admin.from('weekly_snapshots').upsert(
      { household_id: hid, week_start: s.weekStart, ai_commentary: text, data_hash: hash, ai_generated_at: new Date().toISOString() },
      { onConflict: 'household_id,week_start' },
    )
  }
  return text
}

export async function getWeeklySnapshot(
  admin: Admin,
  opts: { householdId: string; userId: string; weekStart: string; bounds: { first: string; latest: string }; premium: boolean },
): Promise<SnapshotView> {
  const { householdId: hid } = opts
  const { snapshot, vistas, avgPrevWeeks } = await loadWeeklySnapshot(admin, hid, opts.weekStart)
  let aiCommentary: string | null = null
  let suggestedSaving: SuggestedSaving | null = null
  if (opts.premium) {
    // El comentario habla del día a día, igual que el ritmo; sin eventos es la semana completa.
    aiCommentary = await cachedCommentary(admin, hid, vistas.normal).catch(() => null)
    if (snapshot.surplusVsExpected && snapshot.surplusVsExpected > 0) {
      const goal = await mainGoal(admin, hid, opts.userId).catch(() => null)
      if (goal) suggestedSaving = { goalId: goal.id, goalName: goal.name, amount: Math.floor(snapshot.surplusVsExpected) }
    }
  }
  return { snapshot, vistas, avgPrevWeeks, firstWeek: opts.bounds.first, latestWeek: opts.bounds.latest, aiCommentary, suggestedSaving }
}

/** Marca la semana más reciente como vista (para la tarjeta de Inicio). */
export async function markViewed(admin: Admin, hid: string, weekStart: string): Promise<void> {
  const { data: row } = await admin.from('weekly_snapshots').select('id, viewed_at').eq('household_id', hid).eq('week_start', weekStart).maybeSingle()
  if (row?.viewed_at) return
  if (row) await admin.from('weekly_snapshots').update({ viewed_at: new Date().toISOString() }).eq('id', row.id)
  else await admin.from('weekly_snapshots').insert({ household_id: hid, week_start: weekStart, viewed_at: new Date().toISOString() })
}
