'use client'

// Asignar gastos por fechas: los gastos del rango llegan marcados y la persona
// desmarca lo que no fue del evento. Los pagos fijos y los que ya son de otro
// evento llegan sin marcar. Cada gasto trae un rubro sugerido que se puede cambiar.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { Check } from 'lucide-react'
import { AppShell } from '@/components/layout/AppShell'
import { BADGE_NEUTRAL, BADGE_WARN, ErrorBox, FieldLabel, INPUT_48, LINK_TEXT, ListCard, PageHeader, ROW_DIVIDER } from '@/components/layout/Pantalla'
import { PRIMARY_BUTTON, TEXT_MUTED, TEXT_STRONG } from '@/components/movimientos/ui'
import { OptionSheet } from '@/components/movimientos/OptionSheet'
import { StatusToast, type StatusMessage } from '@/components/movimientos/StatusToast'
import { PageSkeleton, SkeletonRows } from '@/components/motion/PageSkeleton'
import { BottomSheet } from '@/components/transactions/BottomSheet'
import { UndoToast } from '@/components/transactions/UndoToast'
import { useRecurring } from '@/components/recurring/useRecurring'
import { createClient } from '@/lib/supabase'
import { getUserHousehold } from '@/lib/household'
import { localToday } from '@/lib/dates'
import { useFormatMoney } from '@/lib/hooks/useFormatMoney'
import { useEffectivePlan } from '@/lib/hooks/useEffectivePlan'
import { isPremium } from '@/lib/plans'
import { categoryCapKeys, type CapCategory } from '@/lib/recomendaciones'
import { tipoDeMovimiento } from '@/lib/recurring/definicion'
import { plantillaDe, textoFechas } from '@/lib/eventos'
import { loadEventosParaAsignar, type Evento, type EventosParaAsignar } from '@/lib/eventos-data'
import { guardarAsignaciones, preseleccionado, rangoInicial, sugerirRubro, type CambioRubro } from '@/lib/eventos/asociar'

const MAX_GASTOS = 500

interface Gasto {
  id: string
  descripcion: string | null
  fecha: string
  monto: number
  categoryId: string | null
  categoria: string | null
  rubroId: string | null
  /** Pago fijo según el plan o los pagos marcados (los detectados se suman aparte). */
  fijo: boolean
}

type TxRow = {
  id: string; description: string | null; date: string; amount: number | string; category_id: string | null
  budget_sub_item_id: string | null; evento_concepto_id: string | null
}
type CatRow = CapCategory & { pace_mode: string | null }

export default function AsignarGastosPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const fmt = useFormatMoney()
  const plan = useEffectivePlan()
  const { state: recurring } = useRecurring()
  const supabase = useMemo(() => createClient(), [])
  const today = localToday()

  const [householdId, setHouseholdId] = useState('')
  const [eventos, setEventos] = useState<EventosParaAsignar | null>(null)
  const [rango, setRango] = useState<{ desde: string; hasta: string } | null>(null)
  const [gastos, setGastos] = useState<Gasto[] | null>(null)
  const [error, setError] = useState(false)
  const [topado, setTopado] = useState(false)
  // Lo que cambió la persona; el resto usa la preselección y la sugerencia.
  const [marcas, setMarcas] = useState<Record<string, boolean>>({})
  const [rubros, setRubros] = useState<Record<string, string>>({})
  const [eligiendo, setEligiendo] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [undo, setUndo] = useState<{ texto: string; detalle: string; hechos: CambioRubro[]; previos: CambioRubro[] } | null>(null)
  const [message, setMessage] = useState<StatusMessage | null>(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { router.push(`/login?next=/eventos/${id}/asignar`); return }
      const hh = await getUserHousehold(supabase, user.id)
      if (!hh) { router.push('/onboarding'); return }
      const e = await loadEventosParaAsignar(supabase, hh.id)
      if (cancelled) return
      const ev = e.asignables.find((x) => x.id === id)
      if (!ev) { router.replace(`/eventos/${id}`); return }
      setHouseholdId(hh.id)
      setEventos(e)
      setRango(rangoInicial(ev, today))
    })()
    return () => { cancelled = true }
  }, [supabase, router, id, today])

  // Sin Premium (o en modo solo ver) no se asignan gastos.
  const puede = !plan || (isPremium(plan.plan) && plan.access !== 'view')
  useEffect(() => { if (!puede) router.replace(`/eventos/${id}`) }, [puede, router, id])

  const { desde, hasta } = rango ?? { desde: '', hasta: '' }
  const rangoValido = !!desde && !!hasta && desde <= hasta

  const cargar = useCallback(async (): Promise<{ rows: Gasto[]; topado: boolean } | null> => {
    const [txs, cats, subs, pagos] = await Promise.all([
      supabase.from('transactions')
        .select('id, description, date, amount, category_id, budget_sub_item_id, evento_concepto_id')
        .eq('household_id', householdId).eq('type', 'expense').eq('transaction_type', 'gasto')
        .gte('date', desde).lte('date', hasta)
        .order('date').order('id').limit(MAX_GASTOS + 1),
      supabase.from('budget_categories').select('id, name, bucket, cap_key, parent_category_id, pace_mode').eq('household_id', householdId),
      supabase.from('budget_sub_items').select('id').eq('household_id', householdId).eq('is_fixed', true),
      supabase.from('bill_payments').select('transaction_id').eq('household_id', householdId).not('transaction_id', 'is', null),
    ])
    if (txs.error) return null
    const catRows = (cats.data ?? []) as CatRow[]
    const caps = categoryCapKeys(catRows)
    const cat = new Map(catRows.map((c) => [c.id, c]))
    const subFijos = new Set(((subs.data ?? []) as { id: string }[]).map((s) => s.id))
    const pagados = new Set(((pagos.data ?? []) as { transaction_id: string }[]).map((p) => p.transaction_id))
    const rows = (txs.data ?? []) as TxRow[]
    return {
      topado: rows.length > MAX_GASTOS,
      rows: rows.slice(0, MAX_GASTOS).map((t) => {
        const c = t.category_id ? cat.get(t.category_id) : undefined
        return {
          id: t.id, descripcion: t.description, fecha: t.date, monto: Number(t.amount), categoryId: t.category_id, categoria: c?.name ?? null, rubroId: t.evento_concepto_id,
          fijo: pagados.has(t.id) || (!!t.budget_sub_item_id && subFijos.has(t.budget_sub_item_id))
            || c?.pace_mode === 'fixed' || (!!c && caps[c.id] === 'vivienda'),
        }
      }),
    }
  }, [supabase, householdId, desde, hasta])

  useEffect(() => {
    if (!householdId || !rangoValido) return
    let cancelled = false
    setGastos(null)
    void cargar().then((r) => {
      if (cancelled) return
      setError(!r)
      setTopado(!!r?.topado)
      setGastos(r?.rows ?? [])
    })
    return () => { cancelled = true }
  }, [cargar, householdId, rangoValido])

  if (!plan || !puede || !eventos || !rango) return <PageSkeleton variant="detail" />
  const ev = eventos.asignables.find((e) => e.id === id)
  if (!ev) return <PageSkeleton variant="detail" />

  const eventoDe = new Map<string, Evento>(eventos.todos.flatMap((e) => e.rubros.map((r) => [r.id, e] as const)))
  // Se espera al detector de pagos recurrentes para no marcar uno por error.
  const listo = gastos !== null && recurring.status !== 'loading'
  const recurrentes = recurring.status === 'ok' ? recurring.data.tiposPorMovimiento : {}
  const subCats = new Set(recurring.status === 'ok' ? recurring.data.subscriptionCategoryIds : [])

  const enEste = (gastos ?? []).filter((g) => eventoDe.get(g.rubroId ?? '')?.id === ev.id).length
  const filas = (gastos ?? []).filter((g) => eventoDe.get(g.rubroId ?? '')?.id !== ev.id).map((g) => {
    const fijo = g.fijo || tipoDeMovimiento({ id: g.id, category_id: g.categoryId, type: 'expense' }, recurrentes, subCats) !== null
    const otroEvento = g.rubroId ? eventoDe.get(g.rubroId)?.nombre ?? 'otro evento' : null
    return {
      ...g, fijo, otroEvento,
      on: marcas[g.id] ?? preseleccionado({ fijo, otroEvento }),
      rubro: rubros[g.id] ?? sugerirRubro(g, ev),
    }
  })
  const elegidos = filas.filter((f) => f.on)
  const sinRubro = elegidos.filter((f) => !f.rubro).length
  const total = Math.round(elegidos.reduce((s, f) => s + f.monto, 0) * 100) / 100
  const nombreRubro = new Map(ev.rubros.map((r) => [r.id, r.nombre]))
  const n = (k: number) => `${k} ${k === 1 ? 'gasto' : 'gastos'}`
  const todos = filas.length > 0 && elegidos.length === filas.length

  /** Refleja en pantalla lo guardado y vuelve a leer lo gastado del evento. */
  async function aplicar(cambios: CambioRubro[]) {
    const nuevo = new Map(cambios.map((c) => [c.id, c.rubroId]))
    setGastos((gs) => gs?.map((g) => (nuevo.has(g.id) ? { ...g, rubroId: nuevo.get(g.id)! } : g)) ?? null)
    const e = await loadEventosParaAsignar(supabase, householdId)
    if (e.asignables.some((x) => x.id === id)) setEventos(e)
  }

  async function asignar() {
    if (sinRubro > 0) { setMessage({ text: `Elige el rubro de ${n(sinRubro)}.`, tone: 'error' }); return }
    const hechos = elegidos.map((f) => ({ id: f.id, rubroId: f.rubro }))
    const previos = elegidos.map((f) => ({ id: f.id, rubroId: f.rubroId }))
    setSaving(true)
    setUndo(null)
    const e = await guardarAsignaciones(supabase, hechos, previos)
    setSaving(false)
    if (e) { setMessage({ text: e, tone: 'error' }); return }
    setUndo({ texto: `${n(hechos.length)} ${hechos.length === 1 ? 'asignado' : 'asignados'}`, detalle: fmt(total), hechos, previos })
    await aplicar(hechos)
  }

  async function deshacer() {
    const u = undo
    setUndo(null)
    if (!u) return
    const e = await guardarAsignaciones(supabase, u.previos, u.hechos)
    if (e) { setMessage({ text: 'No se pudo deshacer. Intenta de nuevo.', tone: 'error' }); return }
    // Vuelven con lo que la persona había marcado y elegido.
    setMarcas((m) => ({ ...m, ...Object.fromEntries(u.hechos.map((h) => [h.id, true])) }))
    setRubros((r) => ({ ...r, ...Object.fromEntries(u.hechos.map((h) => [h.id, h.rubroId!])) }))
    await aplicar(u.previos)
  }

  const abierto = filas.find((f) => f.id === eligiendo)

  return (
    <AppShell title="Asignar gastos" currentPath="/plan" hideMobileBar>
      <div className="mx-auto flex max-w-2xl flex-col gap-3.5 pb-10 lg:mx-0">
        <PageHeader back={{ label: ev.nombre, href: `/eventos/${ev.id}` }} title="Asignar gastos" subtitle={`${plantillaDe(ev.tipo).emoji} ${ev.nombre}`} />
        <div className="flex gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <FieldLabel htmlFor="desde">Desde</FieldLabel>
            <input id="desde" type="date" value={desde} max={hasta || undefined} onChange={(e) => setRango({ desde: e.target.value, hasta })} className={INPUT_48} />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <FieldLabel htmlFor="hasta">Hasta</FieldLabel>
            <input id="hasta" type="date" value={hasta} min={desde || undefined} onChange={(e) => setRango({ desde, hasta: e.target.value })} className={INPUT_48} />
          </div>
        </div>

        {!rangoValido ? (
          <ErrorBox>Revisa las fechas: “Desde” va antes que “Hasta”.</ErrorBox>
        ) : error ? (
          <ErrorBox>No pudimos cargar tus gastos. Intenta de nuevo.</ErrorBox>
        ) : !listo ? (
          <SkeletonRows count={5} />
        ) : filas.length === 0 ? (
          <ListCard>
            <p className={`py-4 text-[14.5px] leading-[1.45] ${TEXT_MUTED}`}>
              {enEste > 0 ? `Todos los gastos de estas fechas ya están en el evento (${enEste}).` : 'No hay gastos en estas fechas. Prueba con otro rango.'}
            </p>
          </ListCard>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3">
              <p className={`text-[14px] leading-[1.4] ${TEXT_MUTED}`}>
                Desmarca lo que no fue del evento.{enEste > 0 && ` Ya hay ${n(enEste)} de estas fechas en el evento.`}
              </p>
              <button type="button" onClick={() => setMarcas((m) => ({ ...m, ...Object.fromEntries(filas.map((f) => [f.id, !todos])) }))} className={`h-11 flex-none text-[14px] font-bold ${LINK_TEXT}`}>
                {todos ? 'Ninguno' : 'Todos'}
              </button>
            </div>
            {topado && <p className={`text-[13px] ${TEXT_MUTED}`}>Se muestran los primeros {MAX_GASTOS} gastos. Usa un rango más corto para ver el resto.</p>}
            <ListCard>
              {filas.map((f) => (
                <div key={f.id} className={`flex flex-col py-2 ${ROW_DIVIDER}`}>
                  <label className="flex min-h-[48px] cursor-pointer items-center gap-3">
                    <input type="checkbox" checked={f.on} onChange={() => setMarcas((m) => ({ ...m, [f.id]: !f.on }))} className="peer sr-only" />
                    <span aria-hidden className={`flex h-6 w-6 flex-none items-center justify-center rounded-lg border-2 peer-focus-visible:ring-2 peer-focus-visible:ring-electric peer-focus-visible:ring-offset-2 ${f.on ? 'border-electric bg-electric' : 'border-[var(--zafi-border)]'}`}>
                      {f.on && <Check className="h-4 w-4 text-white" strokeWidth={3} />}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className={`truncate text-[15px] font-semibold ${TEXT_STRONG}`}>{f.descripcion || f.categoria || 'Gasto'}</span>
                      <span className={`truncate text-[13px] ${TEXT_MUTED}`}>{[textoFechas(f.fecha, null, today), f.categoria].filter(Boolean).join(' · ')}</span>
                    </span>
                    <span className={`flex-none font-outfit text-[15px] font-bold ${f.on ? TEXT_STRONG : TEXT_MUTED}`}>{fmt(f.monto)}</span>
                  </label>
                  {(f.on || f.fijo || f.otroEvento) && (
                    <div className="flex flex-wrap items-center gap-x-2 pl-9">
                      {f.on && (
                        <button type="button" onClick={() => setEligiendo(f.id)} aria-label={`Rubro de ${f.descripcion || 'este gasto'}: ${nombreRubro.get(f.rubro ?? '') ?? 'sin elegir'}. Cambiar`} className={`min-h-[36px] text-left text-[13.5px] font-semibold ${f.rubro ? LINK_TEXT : 'text-warning-text dark:text-warning'}`}>
                          {nombreRubro.get(f.rubro ?? '') ?? 'Elige el rubro'} ▾
                        </button>
                      )}
                      {f.fijo && <span className={BADGE_NEUTRAL}>Pago fijo</span>}
                      {f.otroEvento && <span className={BADGE_WARN}>En {f.otroEvento}</span>}
                    </div>
                  )}
                </div>
              ))}
            </ListCard>
            {elegidos.some((f) => f.otroEvento) && <p className={`text-[13px] leading-[1.4] ${TEXT_MUTED}`}>Un gasto solo puede estar en un evento: los marcados de otro evento se pasan a este.</p>}
            <div className="sticky bottom-[calc(84px+env(safe-area-inset-bottom))] z-10 lg:bottom-4">
              <button type="button" onClick={() => void asignar()} disabled={saving || elegidos.length === 0} className={`w-full shadow-lg disabled:opacity-100 ${PRIMARY_BUTTON} ${elegidos.length === 0 ? '!bg-ink-400' : ''}`}>
                {saving ? 'Guardando…' : elegidos.length === 0 ? 'Marca al menos un gasto' : `Asignar ${n(elegidos.length)} · ${fmt(total)}`}
              </button>
            </div>
          </>
        )}
      </div>

      <BottomSheet themed open={!!abierto} onClose={() => setEligiendo(null)} label="Elegir rubro">
        {abierto && (
          <OptionSheet<string>
            title={`¿En qué rubro va ${abierto.descripcion || 'este gasto'}?`}
            options={ev.rubros.map((r) => ({ value: r.id, label: r.nombre }))}
            selected={abierto.rubro}
            onSelect={(rid) => { setRubros((r) => ({ ...r, [abierto.id]: rid })); setEligiendo(null) }}
          />
        )}
      </BottomSheet>
      <UndoToast visible={!!undo && !message} title={undo?.texto ?? ''} subtitle={undo?.detalle} onUndo={() => void deshacer()} onDismiss={() => setUndo(null)} />
      <StatusToast message={message} onDone={() => setMessage(null)} />
    </AppShell>
  )
}
