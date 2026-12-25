'use client'

// Plan mensual: el presupuesto de cada mes con lo habitual y lo que se espera
// gastar en eventos, por separado. ?mes=YYYY-MM.

import { Suspense, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { AppShell } from '@/components/layout/AppShell'
import { Chevron, ErrorBox, LINK_TEXT, ListCard, PageHeader, RowBody, ROW_DIVIDER, Tile } from '@/components/layout/Pantalla'
import { RowAmount } from '@/components/plan/ui'
import { PresupuestoDelMes, RubrosDelMes } from '@/components/eventos/PlanMensual'
import { TEXT_MUTED, TEXT_STRONG } from '@/components/movimientos/ui'
import { CARD } from '@/components/resumen/ctf-ui'
import { PageSkeleton } from '@/components/motion/PageSkeleton'
import { createClient } from '@/lib/supabase'
import { getUserHousehold } from '@/lib/household'
import { addMonths, longMonth } from '@/lib/como-te-fue'
import { localMonth } from '@/lib/dates'
import { plantillaDe } from '@/lib/eventos'
import { loadEventos, loadFotosEventos, type Evento } from '@/lib/eventos-data'
import type { FotoRubro } from '@/lib/eventos/plan'
import { concentracion, planMensual, rangoPlanMensual } from '@/lib/eventos/plan-mensual'
import { useFormatMoney } from '@/lib/hooks/useFormatMoney'
import { useEffectivePlan } from '@/lib/hooks/useEffectivePlan'
import { isPremium } from '@/lib/plans'
import type { BudgetCategory, BudgetSubItem } from '@/types'

export default function PlanMensualPage() {
  return (
    <Suspense fallback={<PageSkeleton variant="detail" />}>
      <PlanMensual />
    </Suspense>
  )
}

interface Datos {
  categories: BudgetCategory[]
  subs: BudgetSubItem[]
  /** Foto del plan por mes ('YYYY-MM') y categoría. */
  snapshots: Record<string, Record<string, number>>
  eventos: Evento[]
  fotos: FotoRubro[]
}

function PlanMensual() {
  const router = useRouter()
  const params = useSearchParams()
  const fmt = useFormatMoney()
  const plan = useEffectivePlan()
  const supabase = useMemo(() => createClient(), [])
  const actual = localMonth()
  const [datos, setDatos] = useState<Datos | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { router.push('/login?next=/plan/mensual'); return }
      const hh = await getUserHousehold(supabase, user.id)
      if (!hh) { router.push('/onboarding'); return }
      const [cats, subs, snaps, eventos, fotos] = await Promise.all([
        supabase.from('budget_categories').select('*').eq('household_id', hh.id),
        supabase.from('budget_sub_items').select('*').eq('household_id', hh.id),
        supabase.from('budget_snapshots').select('category_id, month, amount').eq('household_id', hh.id),
        loadEventos(supabase, hh.id),
        loadFotosEventos(supabase, hh.id),
      ])
      if (cancelled) return
      if (cats.error || subs.error || snaps.error || !eventos) { setError(true); return }
      const snapshots: Datos['snapshots'] = {}
      for (const s of (snaps.data ?? []) as { category_id: string; month: string; amount: number | string }[]) {
        (snapshots[s.month.slice(0, 7)] ??= {})[s.category_id] = Number(s.amount) || 0
      }
      setDatos({ categories: (cats.data ?? []) as BudgetCategory[], subs: (subs.data ?? []) as BudgetSubItem[], snapshots, eventos, fotos })
    })()
    return () => { cancelled = true }
  }, [supabase, router])

  const pedido = params.get('mes') ?? actual
  const rango = datos ? rangoPlanMensual(datos.eventos, datos.fotos, actual) : null
  const valido = /^\d{4}-(0[1-9]|1[0-2])$/.test(pedido) ? pedido : actual
  const mes = !rango ? valido : valido < rango.desde ? rango.desde : valido > rango.hasta ? rango.hasta : valido

  if (!error && (!datos || !plan)) return <PageSkeleton variant="detail" />

  const p = datos && planMensual({ mes, mesActual: actual, categories: datos.categories, subs: datos.subs, snapshots: datos.snapshots[mes], eventos: datos.eventos, fotos: datos.fotos })
  const puedeEditar = !!plan && isPremium(plan.plan) && plan.access !== 'view'
  const ir = (m: string) => router.replace(`/plan/mensual?mes=${m}`, { scroll: false })
  const flecha = `flex h-11 w-11 flex-none items-center justify-center rounded-[10px] text-xl font-bold disabled:opacity-30 ${TEXT_STRONG}`

  return (
    <AppShell title="Plan mensual" currentPath="/plan" hideMobileBar>
      <div className="mx-auto flex max-w-2xl flex-col pb-10 lg:mx-0">
        <PageHeader back={{ href: '/plan', label: 'Plan' }} title="Plan mensual" />
        {error || !p || !rango ? <div className="mt-3.5"><ErrorBox>No pudimos cargar tu plan. Intenta de nuevo.</ErrorBox></div> : (
          <>
            <div className={`mt-3 flex items-center justify-between p-1 ${CARD}`}>
              <button type="button" onClick={() => ir(addMonths(mes, -1))} disabled={mes <= rango.desde} aria-label="Mes anterior" className={flecha}>‹</button>
              <span aria-live="polite" className={`text-base font-bold first-letter:uppercase ${TEXT_STRONG}`}>{longMonth(mes)} {mes.slice(0, 4)}</span>
              <button type="button" onClick={() => ir(addMonths(mes, 1))} disabled={mes >= rango.hasta} aria-label="Mes siguiente" className={flecha}>›</button>
            </div>

            <PresupuestoDelMes plan={p} fmt={fmt} />
            {p.cerrado && (
              <p className={`mt-2.5 px-1 text-[13px] leading-[1.4] ${TEXT_MUTED}`}>
                {p.sinFoto ? 'Este mes ya cerró sin guardar tu plan habitual: se muestra el de hoy.' : 'Este mes ya cerró: así estaba tu plan.'}
              </p>
            )}

            <ListCard className="mt-3">
              <Link href={p.cerrado ? `/resumen?mes=${mes}` : '/plan'} className="flex items-center gap-3 py-3.5">
                <RowBody tile={<Tile>🏠</Tile>} name="Gastos del día a día" help="Tus categorías habituales" />
                <RowAmount>{fmt(p.habitual)}</RowAmount>
                <Chevron />
              </Link>
            </ListCard>

            {p.porEvento.length === 0 && (
              <p className={`mt-3 px-1 text-[14px] leading-[1.45] ${TEXT_MUTED}`}>No esperas gastos de eventos en {longMonth(mes)}.</p>
            )}
            {p.porEvento.map((e) => {
              const ev = datos!.eventos.find((x) => x.id === e.eventoId)!
              const pct = p.cerrado ? null : concentracion(ev, e)
              return (
                <ListCard key={e.eventoId} className="mt-3">
                  <Link href={`/eventos/${e.eventoId}`} className={`flex items-center gap-3 py-3.5 ${ROW_DIVIDER}`}>
                    <RowBody tile={<Tile>{plantillaDe(ev.tipo).emoji}</Tile>} name={e.nombre} help={`${e.rubros.length} ${e.rubros.length === 1 ? 'rubro' : 'rubros'} este mes`} />
                    <RowAmount>{fmt(e.total)}</RowAmount>
                    <Chevron />
                  </Link>
                  <RubrosDelMes rubros={e.rubros} fmt={fmt} />
                  {pct !== null && puedeEditar && (
                    <div className="flex flex-col border-t border-[var(--zafi-border-light)] pb-1.5 pt-3">
                      <span className={`text-[14px] font-semibold first-letter:uppercase ${TEXT_STRONG}`}>{longMonth(mes)} concentra {pct}% del evento</span>
                      <span className={`text-[13px] leading-[1.4] ${TEXT_MUTED}`}>Si pasas rubros a otros meses, baja lo que pesa en {longMonth(mes)}.</span>
                      <Link href={`/eventos/${e.eventoId}/rubros`} className={`flex h-11 items-center self-start text-[14px] font-semibold ${LINK_TEXT}`}>Mover rubros de mes ›</Link>
                    </div>
                  )}
                </ListCard>
              )
            })}
            {p.porEvento.length > 0 && !p.cerrado && (
              <p className={`mt-2.5 px-1 text-[13px] leading-[1.4] ${TEXT_MUTED}`}>Estas cifras salen de los meses que definiste en cada rubro del evento.</p>
            )}
          </>
        )}
      </div>
    </AppShell>
  )
}
