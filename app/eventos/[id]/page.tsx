'use client'

// Detalle de un evento: cuánto falta, cuánto pesa cada mes, sus rubros, lo que
// viene, los gastos asignados, "Ahorrar para esto" (meta) y terminar o eliminar.
// Sin Premium se ve igual pero sin editar (terminar y eliminar sí se puede).

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { AppShell } from '@/components/layout/AppShell'
import {
  Chevron,
  DANGER_TEXT_BUTTON, ErrorBox, FieldLabel, GroupTitle, HERO, HERO_MUTED, HERO_STYLE, INPUT_48, LINK_TEXT, ListCard,
  PageHeader, PillButton, ROW_DIVIDER, RowBody, SheetHeader, Tile,
} from '@/components/layout/Pantalla'
import { PRIMARY_BUTTON, TEXT_MUTED, TEXT_STRONG, TILE_BG } from '@/components/movimientos/ui'
import { AddRow, Note, ProgressBar, RowAmount } from '@/components/plan/ui'
import { BottomSheet } from '@/components/transactions/BottomSheet'
import { StatusToast, type StatusMessage } from '@/components/movimientos/StatusToast'
import { PageSkeleton } from '@/components/motion/PageSkeleton'
import { PremiumSheet } from '@/components/premium/PremiumSheet'
import { createClient } from '@/lib/supabase'
import { getUserHousehold } from '@/lib/household'
import { localToday } from '@/lib/dates'
import { useFormatMoney } from '@/lib/hooks/useFormatMoney'
import { useEffectivePlan } from '@/lib/hooks/useEffectivePlan'
import { isPremium } from '@/lib/plans'
import { longMonth } from '@/lib/como-te-fue'
import { notifyScoreInputsChanged } from '@/lib/score-feedback'
import { MAX_NOMBRE, metaParaEvento, personasEvento, plantillaDe, textoCuenta, textoFechas } from '@/lib/eventos'
import { gastadoRubro, loadEventos, type Evento } from '@/lib/eventos-data'
import { guardarAsignaciones } from '@/lib/eventos/asociar'
import { UndoToast } from '@/components/transactions/UndoToast'
import { OptionSheet } from '@/components/movimientos/OptionSheet'
import { mesCargado, mesCorto, porVenir, revisar, textoRevision } from '@/lib/eventos/estado'
import { calendario } from '@/lib/eventos/plan'
import { ejecucion, mesesDeRubro } from '@/lib/eventos/rubros'
import { CalendarioEvento, EstadoBadge, SwitchRow } from '@/components/eventos/ui'
import { CARD } from '@/components/resumen/ctf-ui'
import { openAddSheet } from '@/components/dashboard/BottomNav'
import { TRANSACTIONS_CHANGED_EVENT } from '@/components/add/AddSheet'

const BACK = { label: 'Eventos', href: '/plan?s=eventos' }

interface TxRow { id: string; description: string | null; amount: number; date: string; evento_concepto_id: string }
interface GoalRow { id: string; name: string; target_amount: number; current_amount: number }

type Sheet =
  | { kind: 'evento' }
  | { kind: 'gasto'; tx: TxRow }
  | { kind: 'eliminar' }

export default function EventoPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const params = useSearchParams()
  const fmt = useFormatMoney()
  const plan = useEffectivePlan()
  const supabase = useMemo(() => createClient(), [])
  const today = localToday()

  const [householdId, setHouseholdId] = useState<string | null>(null)
  const [evento, setEvento] = useState<Evento | null | undefined>(undefined)
  const [txs, setTxs] = useState<TxRow[]>([])
  const [goal, setGoal] = useState<GoalRow | null>(null)
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [busy, setBusy] = useState(false)
  const [undo, setUndo] = useState<{ texto: string; id: string; rubroId: string } | null>(null)
  const [premiumOpen, setPremiumOpen] = useState(false)
  const [message, setMessage] = useState<StatusMessage | null>(null)

  const load = useCallback(async () => {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { router.push(`/login?next=/eventos/${id}`); return }
    const hh = await getUserHousehold(supabase, user.id)
    if (!hh) { router.push('/onboarding'); return }
    setHouseholdId(hh.id)
    const rows = await loadEventos(supabase, hh.id, { id })
    const ev = rows?.[0] ?? null
    if (ev?.borrador) { router.replace(`/eventos/nuevo?borrador=${id}`); return }
    setEvento(ev)
    if (!ev) return
    const cIds = ev.rubros.map((c) => c.id)
    const [{ data: t }, { data: g }] = await Promise.all([
      cIds.length
        ? supabase.from('transactions').select('id, description, amount, date, evento_concepto_id').in('evento_concepto_id', cIds).neq('type', 'income').order('date', { ascending: false }).limit(200)
        : Promise.resolve({ data: [] }),
      ev.goalId
        ? supabase.from('financial_goals').select('id, name, target_amount, current_amount').eq('id', ev.goalId).maybeSingle()
        : Promise.resolve({ data: null }),
    ])
    setTxs(((t ?? []) as TxRow[]).map((x) => ({ ...x, amount: Number(x.amount) })))
    setGoal(g ? { ...(g as GoalRow), target_amount: Number((g as GoalRow).target_amount), current_amount: Number((g as GoalRow).current_amount) } : null)
  }, [supabase, router, id])

  useEffect(() => {
    void load()
    const onChange = () => { void load() }
    window.addEventListener(TRANSACTIONS_CHANGED_EVENT, onChange)
    return () => window.removeEventListener(TRANSACTIONS_CHANGED_EVENT, onChange)
  }, [load])

  // Recién creado o recién guardado: un aviso.
  useEffect(() => {
    const nuevo = params.get('nuevo') === '1'
    if (!nuevo && params.get('guardado') !== '1') return
    const plantilla = params.get('plantilla')
    setMessage(
      plantilla === '0' ? { text: 'Rubros guardados, pero no se pudo guardar la plantilla.', tone: 'error' }
      : { text: nuevo ? 'Evento creado. Al agregar un gasto, asígnalo a este evento.' : plantilla ? 'Rubros guardados. La plantilla está en Nuevo evento.' : 'Rubros guardados', tone: 'ok' },
    )
    router.replace(`/eventos/${id}`, { scroll: false })
  }, [params, router, id])

  if (evento === undefined) return <PageSkeleton variant="detail" />
  if (evento === null) {
    return (
      <AppShell title="Evento" currentPath="/plan" hideMobileBar>
        <PageHeader back={BACK} title="Evento" />
        <ErrorBox>No encontramos ese evento. Puede que ya lo hayan eliminado.</ErrorBox>
      </AppShell>
    )
  }

  const ev = evento
  const p = plantillaDe(ev.tipo)
  const mes = today.slice(0, 7)
  const cuenta = ev.archivedAt ? 'Terminado' : textoCuenta(ev.fechaInicio, ev.fechaFin, today)
  const canWrite = !!plan && plan.access !== 'view'
  const canEdit = canWrite && isPremium(plan.plan)
  // Con el interruptor de familia apagado, solo quien administra el hogar asigna gastos.
  const canAsignar = canEdit && !ev.archivedAt && (ev.familiaAsocia || plan.isOwner)
  const nombreRubro = new Map(ev.rubros.map((c) => [c.id, c.nombre]))
  const revision = ev.archivedAt ? null : textoRevision(revisar(ev.rubros, ev.total, ev.gastado), fmt)
  const cal = calendario(ev, ev.gastado)
  const delMes = cal.find((c) => c.mes === mes)
  const cargado = ev.archivedAt ? null : mesCargado(cal, mes)
  const viene = ev.archivedAt ? [] : porVenir(ev, ev.gastado, mes)
  const editarRubros = `/eventos/${ev.id}/rubros`
  const fail = (text = 'No se pudo guardar. Intenta de nuevo.') => setMessage({ text, tone: 'error' })

  /** Cambia el rubro de un gasto o lo quita del evento (null). */
  async function moverGasto(tx: TxRow, rubroId: string | null) {
    setSheet(null)
    if (rubroId === tx.evento_concepto_id) return
    setBusy(true)
    const error = await guardarAsignaciones(supabase, [{ id: tx.id, rubroId }], [])
    setBusy(false)
    if (error) { fail(error); return }
    const nombre = tx.description || 'El gasto'
    // Quitarlo se puede deshacer solo si después se puede volver a asignar.
    if (rubroId || canAsignar) setUndo({ texto: rubroId ? `${nombre} pasó a ${nombreRubro.get(rubroId)}` : `${nombre} ya no es del evento`, id: tx.id, rubroId: tx.evento_concepto_id })
    else setMessage({ text: `${nombre} ya no es del evento`, tone: 'ok' })
    await load()
  }

  async function deshacerGasto() {
    const u = undo
    setUndo(null)
    if (!u) return
    const error = await guardarAsignaciones(supabase, [{ id: u.id, rubroId: u.rubroId }], [])
    if (error) { fail('No se pudo deshacer. Intenta de nuevo.'); return }
    await load()
  }

  async function guardarEvento(f: DatosEvento) {
    const personas = personasEvento(f.personas.trim())
    if (!f.nombre.trim()) { fail('Ponle nombre al evento.'); return }
    if (f.inicio && f.fin && f.fin < f.inicio) { fail('La fecha final es antes de la inicial.'); return }
    if (personas === undefined) { fail('Revisa cuántas personas son.'); return }
    setBusy(true)
    const { error } = await supabase.from('eventos').update({
      nombre: f.nombre.replace(/\s+/g, ' ').trim(), fecha_inicio: f.inicio || null, fecha_fin: f.fin || null, personas,
      sumar_al_plan: f.sumarAlPlan, avisar_80: f.avisar80, familia_asocia: f.familiaAsocia, updated_at: new Date().toISOString(),
    }).eq('id', ev.id)
    setBusy(false)
    if (error) { fail(); return }
    setSheet(null)
    const cambioMes = (f.inicio || '').slice(0, 7) !== (ev.fechaInicio ?? '').slice(0, 7) && ev.rubros.some((r) => r.meses.length > 0)
    setMessage({ text: cambioMes ? 'Guardado. Revisa los meses de cada rubro: siguen como estaban.' : 'Guardado', tone: 'ok' })
    await load()
  }

  async function archivar(archivado: boolean) {
    setBusy(true)
    const res = await fetch(`/api/eventos/${ev.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ archivado }),
    }).catch(() => null)
    setBusy(false)
    if (res?.status === 402) { setPremiumOpen(true); return }
    if (!res?.ok) { fail(); return }
    setMessage({ text: archivado ? 'Evento terminado' : 'Evento activo otra vez', tone: 'ok' })
    await load()
  }

  async function eliminar() {
    setBusy(true)
    const { error } = await supabase.from('eventos').delete().eq('id', ev.id)
    setBusy(false)
    if (error) { fail('No se pudo eliminar. Intenta de nuevo.'); return }
    router.push('/plan?s=eventos')
  }

  /** "Ahorrar para esto": crea la meta con el presupuesto y la fecha del evento. */
  async function ahorrar() {
    if (ev.total <= 0) { fail('Primero anota cuánto piensas gastar.'); return }
    setBusy(true)
    const { data: { user } } = await supabase.auth.getUser()
    const m = metaParaEvento({ tipo: ev.tipo, nombre: ev.nombre, fechaInicio: ev.fechaInicio }, ev.total, today)
    const { data, error } = await supabase.from('financial_goals').insert({
      user_id: user?.id, household_id: householdId, name: m.name, emoji: m.emoji, target_amount: m.targetAmount,
      monthly_contribution: m.monthlyContribution, target_date: m.targetDate, goal_type: m.goalType, shared: true,
    }).select('id').single()
    if (error || !data) { setBusy(false); fail('No se pudo crear la meta.'); return }
    await supabase.from('eventos').update({ goal_id: (data as { id: string }).id }).eq('id', ev.id)
    setBusy(false)
    notifyScoreInputsChanged()
    setMessage({ text: `Meta creada: aparta ${fmt(m.monthlyContribution)} al mes`, tone: 'ok' })
    await load()
  }

  const conAnio = (m: string) => m.slice(0, 4) !== mes.slice(0, 4)

  return (
    <AppShell title={ev.nombre} currentPath="/plan" hideMobileBar>
      <div className="mx-auto flex max-w-2xl flex-col pb-10 lg:mx-0 zafi-stagger">
        <PageHeader
          back={BACK}
          title={`${p.emoji} ${ev.nombre}`}
          right={canEdit && <PillButton onClick={() => router.push(editarRubros)}>Editar rubros</PillButton>}
        />

        <section className={`mt-3 flex flex-col gap-4 p-5 ${HERO}`} style={HERO_STYLE}>
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-1.5">
              <span className="font-outfit text-[26px] font-extrabold leading-none">{cuenta ?? 'Sin fecha'}</span>
              <span className={`text-sm ${HERO_MUTED}`}>
                {[ev.fechaInicio ? textoFechas(ev.fechaInicio, ev.fechaFin, today) : null, ev.personas ? `${ev.personas} ${ev.personas === 1 ? 'persona' : 'personas'}` : null].filter(Boolean).join(' · ')}
              </span>
            </div>
            <EstadoBadge evento={ev} inverse />
          </div>
          <div className="flex flex-col gap-2">
            <div className="h-2.5 overflow-hidden rounded-full bg-white/15" role="progressbar" aria-label="Ejecutado" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, ev.ejecucion.pct ?? 0)}>
              <div className="h-full rounded-full transition-[width] duration-[600ms]" style={{ width: `${Math.min(100, ev.ejecucion.pct ?? 0)}%`, background: ev.ejecucion.exceso > 0 ? '#F87171' : '#60A5FA' }} />
            </div>
            <div className={`flex flex-wrap justify-between gap-x-3 text-[13px] ${HERO_MUTED}`}>
              <span>{ev.ejecucion.pct === null ? 'Sin presupuesto' : `${ev.ejecucion.pct}% ejecutado`}</span>
              {delMes && <span className="first-letter:uppercase">{longMonth(mes)}: {fmt(delMes.ejecutado)}{delMes.planeado > 0 && ` de ${fmt(delMes.planeado)}`}</span>}
            </div>
          </div>
          <dl className="grid grid-cols-3 gap-2.5 border-t border-white/15 pt-3.5">
            {[['Presupuesto', ev.total], ['Gastado', ev.ejecucion.gastado], ev.ejecucion.exceso > 0 ? ['Te pasaste', ev.ejecucion.exceso] : ['Por ejecutar', ev.ejecucion.porEjecutar]].map(([k, v]) => (
              <div key={k} className="flex min-w-0 flex-col gap-0.5">
                <dt className={`text-[13px] ${HERO_MUTED}`}>{k}</dt>
                <dd className="font-outfit text-[17px] font-extrabold">{fmt(v as number)}</dd>
              </div>
            ))}
          </dl>
        </section>
        {revision && <Note tone="warn">{revision}.</Note>}
        {plan && canWrite && !canEdit && (
          <Note>Editar eventos es parte de Premium. <Link href="/planes?from=eventos" className="font-bold underline underline-offset-2">Ver planes</Link></Note>
        )}

        {cal.length > 0 && (
          <>
            <GroupTitle>Calendario de ejecución</GroupTitle>
            <section className={`flex flex-col gap-3.5 p-4 ${CARD}`}>
              <h3 className={`text-[16px] font-bold ${TEXT_STRONG}`}>Cuánto pesa el evento cada mes</h3>
              <CalendarioEvento meses={cal} mesActual={mes} fmt={fmt} />
              {cargado && (
                <Note tone="warn" className="">
                  <span className="first-letter:uppercase">{longMonth(cargado.mes)}</span> concentra {cargado.pct}% del evento ({fmt(cargado.monto)}).
                  {canEdit && <> <Link href={editarRubros} className="font-bold underline underline-offset-2">Repartir</Link></>}
                </Note>
              )}
            </section>
          </>
        )}

        <GroupTitle>Rubros y meses de gasto</GroupTitle>
        <ListCard>
          {ev.rubros.map((c) => {
            const e = ejecucion(c.presupuesto, gastadoRubro(ev.gastado, c.id))
            const meses = mesesDeRubro(c, ev.fechaInicio)
            const color = e.estado === 'pasado' ? '#EF4444' : e.estado === 'cerca' ? '#F59E0B' : '#2563EB'
            const ayuda = e.estado === 'sin_gastos'
              ? (c.imprevistos && ev.total > 0 ? `Reserva · ${Math.round((c.presupuesto / ev.total) * 100)}% del total` : 'Sin gastos todavía')
              : e.pct === null ? 'Sin presupuesto' : e.estado === 'pasado' ? `Te pasaste ${fmt(e.exceso)}` : `${e.pct}% usado · quedan ${fmt(e.porEjecutar)}`
            const body = (
              <>
                <span className="flex w-full items-baseline justify-between gap-3">
                  <span className={`min-w-0 text-[15px] font-bold [overflow-wrap:anywhere] ${TEXT_STRONG}`}>{c.nombre}</span>
                  <span className="flex-none"><span className={`font-outfit text-base font-extrabold ${TEXT_STRONG}`}>{fmt(e.gastado)}</span> <span className={`text-[13px] ${TEXT_MUTED}`}>/ {fmt(c.presupuesto)}</span></span>
                </span>
                <ProgressBar ratio={c.presupuesto > 0 ? e.gastado / c.presupuesto : e.gastado > 0 ? 1 : 0} color={color} className="w-full" />
                <span className={`flex w-full items-center justify-between gap-3 text-[13px] ${TEXT_MUTED}`}>
                  <span className={e.estado === 'pasado' && c.presupuesto > 0 ? 'font-semibold text-danger-text dark:text-[var(--zafi-error-text)]' : ''}>{ayuda}</span>
                  <span className="flex flex-wrap justify-end gap-1.5">{meses.map((m) => <span key={m.mes} className={`rounded-full px-2 py-0.5 ${TILE_BG}`}>{mesCorto(m.mes)}</span>)}</span>
                </span>
              </>
            )
            const cls = `flex w-full flex-col gap-2 py-3.5 text-left ${ROW_DIVIDER}`
            return canEdit
              ? <Link key={c.id} href={`${editarRubros}?r=${c.id}`} className={`${cls} transition duration-150 active:scale-[0.98]`}>{body}</Link>
              : <div key={c.id} className={cls}>{body}</div>
          })}
          {ev.rubros.length === 0 && <p className={`py-3 text-sm ${TEXT_MUTED}`}>Agrega lo que piensas gastar, rubro por rubro.</p>}
          {canEdit && <AddRow label={ev.rubros.length ? 'Personalizar rubros y meses' : 'Agregar rubros'} onClick={() => router.push(editarRubros)} />}
        </ListCard>

        {viene.length > 0 && (
          <>
            <GroupTitle>Esperado en los próximos meses</GroupTitle>
            <ListCard>
              {viene.map((m) => {
                const fila = (
                  <>
                    <span aria-hidden className={`flex h-11 w-11 flex-none flex-col items-center justify-center rounded-xl leading-tight ${TILE_BG}`}>
                      <span className={`text-[13px] font-bold ${TEXT_STRONG}`}>{mesCorto(m.mes)}</span>
                      {conAnio(m.mes) && <span className={`text-[11px] ${TEXT_MUTED}`}>{m.mes.slice(0, 4)}</span>}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className={`truncate text-[15px] font-semibold ${TEXT_STRONG}`}><span className="sr-only">{longMonth(m.mes)}: </span>{m.rubros.slice(0, 3).map((x, i) => (i ? x.nombre.toLowerCase() : x.nombre)).join(', ')}</span>
                      <span className={`text-[13px] ${TEXT_MUTED}`}>{m.rubros.length} {m.rubros.length === 1 ? 'rubro' : 'rubros'}</span>
                    </span>
                    <RowAmount>{fmt(m.monto)}</RowAmount>
                  </>
                )
                const clase = `flex items-center gap-3 py-3 ${ROW_DIVIDER}`
                return ev.sumarAlPlan
                  ? <Link key={m.mes} href={`/plan/mensual?mes=${m.mes}`} className={clase}>{fila}<Chevron /></Link>
                  : <div key={m.mes} className={clase}>{fila}</div>
              })}
            </ListCard>
          </>
        )}

        {canAsignar && ev.rubros.length > 0 && (
          <div className="mt-5 flex flex-col gap-1">
            <button type="button" onClick={() => openAddSheet({ eventoId: ev.id })} className={PRIMARY_BUTTON}>Registrar gasto del evento</button>
            <Link href={`/eventos/${ev.id}/asignar`} className={`flex h-11 items-center justify-center text-[15px] font-semibold ${LINK_TEXT}`}>Asignar gastos por fechas</Link>
          </div>
        )}

        {(goal || canEdit) && <><GroupTitle>Ahorrar para esto</GroupTitle>
        <ListCard>
          {goal ? (
            <Link href={`/metas/${goal.id}?from=plan`} className="flex flex-col gap-2 py-3">
              <span className="flex items-center gap-3">
                <RowBody tile={<Tile>🎯</Tile>} name={goal.name} help={<>{fmt(goal.current_amount)} de {fmt(goal.target_amount)} ahorrado</>} />
                <span className={`text-[13px] font-semibold ${LINK_TEXT}`}>Ver meta ›</span>
              </span>
              <ProgressBar ratio={goal.target_amount > 0 ? goal.current_amount / goal.target_amount : 0} color="#22C55E" />
            </Link>
          ) : (
            <div className="flex flex-col gap-2 py-3">
              <p className={`text-[14px] leading-[1.45] ${TEXT_MUTED}`}>
                {ev.total > 0
                  ? `Crea una meta de ${fmt(ev.total)}${ev.fechaInicio && ev.fechaInicio > today ? ` para antes del evento: unos ${fmt(metaParaEvento({ tipo: ev.tipo, nombre: ev.nombre, fechaInicio: ev.fechaInicio }, ev.total, today).monthlyContribution)} al mes` : ''}.`
                  : 'Cuando anotes el presupuesto, puedes crear una meta para juntarlo.'}
              </p>
              <button type="button" onClick={() => void ahorrar()} disabled={busy || ev.total <= 0} className={`${PRIMARY_BUTTON} disabled:opacity-60`}>
                Ahorrar para esto
              </button>
            </div>
          )}
        </ListCard></>}

        <GroupTitle>Gastos del evento</GroupTitle>
        <ListCard>
          {txs.length === 0 ? (
            <p className={`py-3 text-sm leading-[1.45] ${TEXT_MUTED}`}>
              Aún no hay gastos.{canAsignar && ' Registra uno, asigna varios por fechas o abre un gasto en Movimientos y toca “Evento”.'}
            </p>
          ) : txs.map((t) => {
            const body = (
              <>
                <RowBody
                  tile={<Tile>🧾</Tile>}
                  name={t.description || 'Gasto'}
                  help={`${nombreRubro.get(t.evento_concepto_id) ?? ''} · ${textoFechas(t.date, null, today)}`}
                />
                <RowAmount>{fmt(t.amount)}</RowAmount>
              </>
            )
            return canWrite
              ? <button key={t.id} type="button" disabled={busy} onClick={() => setSheet({ kind: 'gasto', tx: t })} className={`flex w-full items-center gap-3 py-3 text-left transition duration-150 active:scale-[0.98] ${ROW_DIVIDER}`}>{body}</button>
              : <div key={t.id} className={`flex items-center gap-3 py-3 ${ROW_DIVIDER}`}>{body}</div>
          })}
        </ListCard>
        {canWrite && (
          <div className="mt-6 flex flex-col gap-1">
            {canEdit && <button type="button" onClick={() => setSheet({ kind: 'evento' })} className={`h-11 text-[15px] font-semibold ${LINK_TEXT}`}>Editar datos del evento</button>}
            <button type="button" onClick={() => void archivar(!ev.archivedAt)} disabled={busy} className={`h-11 text-[15px] font-semibold ${LINK_TEXT}`}>
              {ev.archivedAt ? 'Volver a activarlo' : 'Terminar evento'}
            </button>
            <button type="button" onClick={() => setSheet({ kind: 'eliminar' })} className={DANGER_TEXT_BUTTON}>Eliminar evento</button>
          </div>
        )}
      </div>

      <BottomSheet themed open={!!sheet} onClose={() => setSheet(null)} label={sheet?.kind === 'evento' ? 'Editar evento' : sheet?.kind === 'gasto' ? 'Gasto del evento' : 'Eliminar evento'}>
        {sheet?.kind === 'gasto' && (
          <GastoDelEvento
            tx={sheet.tx}
            subtitulo={`${fmt(sheet.tx.amount)} · ${nombreRubro.get(sheet.tx.evento_concepto_id) ?? ''}`}
            rubros={canEdit ? ev.rubros : []}
            sinVuelta={!canAsignar}
            onRubro={(rubroId) => void moverGasto(sheet.tx, rubroId)}
          />
        )}
        {sheet?.kind === 'evento' && (
          <EventoForm ev={ev} busy={busy} emoji={p.emoji} familiar={plan?.plan === 'family'} onSave={(f) => void guardarEvento(f)} />
        )}
        {sheet?.kind === 'eliminar' && (
          <div className="flex flex-col gap-3 px-5 pb-[calc(24px+env(safe-area-inset-bottom))] pt-2">
            <SheetHeader emoji="🗑️" title={`¿Eliminar ${ev.nombre}?`} subtitle="Se borran el evento y sus rubros. Los gastos siguen en Movimientos, sin evento." />
            <button type="button" onClick={() => void eliminar()} disabled={busy} className="h-[50px] rounded-full bg-danger text-[15px] font-bold text-white">Sí, eliminar</button>
            <button type="button" onClick={() => setSheet(null)} className={`h-11 text-[15px] font-semibold ${LINK_TEXT}`}>Cancelar</button>
          </div>
        )}
      </BottomSheet>
      <PremiumSheet reason="eventos" open={premiumOpen} onClose={() => setPremiumOpen(false)} />
      <UndoToast visible={!!undo && !message} title={undo?.texto ?? ''} onUndo={() => void deshacerGasto()} onDismiss={() => setUndo(null)} />
      <StatusToast message={message} onDone={() => setMessage(null)} />
    </AppShell>
  )
}

/** Cambiar el rubro de un gasto del evento o quitarlo. */
function GastoDelEvento({ tx, subtitulo, rubros, sinVuelta, onRubro }: {
  tx: TxRow
  subtitulo: string
  /** Vacío: solo se puede quitar. */
  rubros: { id: string; nombre: string }[]
  /** Si lo quita, no podrá volver a asignarlo. */
  sinVuelta: boolean
  onRubro: (rubroId: string | null) => void
}) {
  const [cambiar, setCambiar] = useState(false)
  if (cambiar) {
    return <OptionSheet<string> title="¿En qué rubro va?" options={rubros.map((r) => ({ value: r.id, label: r.nombre }))} selected={tx.evento_concepto_id} onSelect={onRubro} />
  }
  return (
    <div className="flex flex-col gap-3 px-5 pb-[calc(24px+env(safe-area-inset-bottom))] pt-2">
      <SheetHeader emoji="🧾" title={tx.description || 'Gasto'} subtitle={subtitulo} />
      {rubros.length > 1 && <button type="button" onClick={() => setCambiar(true)} className={PRIMARY_BUTTON}>Cambiar rubro</button>}
      <button type="button" onClick={() => onRubro(null)} className={DANGER_TEXT_BUTTON}>Quitar del evento</button>
      <p className={`text-center text-[13px] leading-[1.4] ${TEXT_MUTED}`}>Sigue en Movimientos con su categoría.{sinVuelta && ' No podrás volver a asignarlo a este evento.'}</p>
    </div>
  )
}

interface DatosEvento {
  nombre: string
  inicio: string
  fin: string
  personas: string
  sumarAlPlan: boolean
  avisar80: boolean
  familiaAsocia: boolean
}

function EventoForm({ ev, busy, emoji, familiar, onSave }: {
  ev: Evento
  busy: boolean
  emoji: string
  familiar: boolean
  onSave: (f: DatosEvento) => void
}) {
  const [f, setF] = useState<DatosEvento>({
    nombre: ev.nombre, inicio: ev.fechaInicio ?? '', fin: ev.fechaFin ?? '', personas: ev.personas ? String(ev.personas) : '',
    sumarAlPlan: ev.sumarAlPlan, avisar80: ev.avisar80, familiaAsocia: ev.familiaAsocia,
  })
  const set = <K extends keyof DatosEvento>(k: K, v: DatosEvento[K]) => setF((x) => ({ ...x, [k]: v }))
  return (
    <div className="flex flex-col gap-4 overflow-y-auto px-5 pb-[calc(24px+env(safe-area-inset-bottom))] pt-2 [&>*]:shrink-0">
      <SheetHeader emoji={emoji} title="Datos del evento" />
      <div className="flex flex-col gap-1.5">
        <FieldLabel htmlFor="ev-nombre">Nombre</FieldLabel>
        <input id="ev-nombre" value={f.nombre} maxLength={MAX_NOMBRE} onChange={(e) => set('nombre', e.target.value)} className={INPUT_48} />
      </div>
      <div className="flex gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <FieldLabel htmlFor="ev-inicio">Fecha</FieldLabel>
          <input id="ev-inicio" type="date" value={f.inicio} onChange={(e) => set('inicio', e.target.value)} className={INPUT_48} />
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <FieldLabel htmlFor="ev-fin">Hasta</FieldLabel>
          <input id="ev-fin" type="date" value={f.fin} min={f.inicio || undefined} onChange={(e) => set('fin', e.target.value)} className={INPUT_48} />
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <FieldLabel htmlFor="ev-personas">Personas</FieldLabel>
        <input id="ev-personas" inputMode="numeric" value={f.personas} onChange={(e) => set('personas', e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="Opcional" className={INPUT_48} />
      </div>
      <div>
        <SwitchRow label="Sumar este evento a mi plan mensual" help="Cada mes se agrega lo esperado de este evento" checked={f.sumarAlPlan} onChange={(v) => set('sumarAlPlan', v)} />
        <SwitchRow label="Avisarme si un rubro se acerca a su tope" help="Al llegar a 80% del rubro" checked={f.avisar80} onChange={(v) => set('avisar80', v)} />
        <SwitchRow label="Que mi familia pueda asociar gastos" help={familiar ? 'Todos en el hogar pueden asignar gastos a este evento' : 'Solo plan Premium Familiar'} checked={f.familiaAsocia} onChange={(v) => set('familiaAsocia', v)} disabled={!familiar} />
      </div>
      <button type="button" onClick={() => onSave(f)} disabled={busy} className={PRIMARY_BUTTON}>{busy ? 'Guardando…' : 'Guardar'}</button>
    </div>
  )
}
