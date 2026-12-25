'use client'

// Plan › Eventos: "Mis eventos" con lo ejecutado del mes, abiertos, borradores
// y pasados. En Gratis sin eventos muestra la pantalla de Premium; con eventos
// de antes, se ven sin poder crear más.

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase'
import { getUserHousehold } from '@/lib/household'
import { localToday } from '@/lib/dates'
import { useFormatMoney } from '@/lib/hooks/useFormatMoney'
import { useEffectivePlan } from '@/lib/hooks/useEffectivePlan'
import { isPremium } from '@/lib/plans'
import { longMonth } from '@/lib/como-te-fue'
import { plantillaDe, puedeCrearEvento } from '@/lib/eventos'
import { loadEventos, type Evento } from '@/lib/eventos-data'
import { esperadoDelMes, totalEsperado } from '@/lib/eventos/plan'
import { ErrorBox, GroupTitle, LINK_TEXT, RowBody, Tile } from '@/components/layout/Pantalla'
import { CARD } from '@/components/resumen/ctf-ui'
import { PRIMARY_BUTTON, TEXT_MUTED, TEXT_STRONG } from '@/components/movimientos/ui'
import { PlanHero } from '@/components/plan/ui'
import { SkeletonRows } from '@/components/motion/PageSkeleton'
import { PremiumSheet } from '@/components/premium/PremiumSheet'
import { BloqueoEventos } from './BloqueoEventos'
import { EventoCard } from './ui'

const suma = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100

function faltantes(e: Evento): string {
  const f = [!e.fechaInicio && 'fecha', !(e.total > 0) && 'presupuesto'].filter(Boolean)
  return f.length ? `Falta ${f.join(' y ')}` : 'Listo para crearlo'
}

export function EventosView({ addRequest = 0 }: { addRequest?: number } = {}) {
  const router = useRouter()
  const fmt = useFormatMoney()
  const plan = useEffectivePlan()
  const supabase = useMemo(() => createClient(), [])
  const [eventos, setEventos] = useState<Evento[] | null>(null)
  const [error, setError] = useState(false)
  const [premiumOpen, setPremiumOpen] = useState(false)
  const [verPasados, setVerPasados] = useState(false)
  const today = localToday()
  const mes = today.slice(0, 7)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { router.push('/login'); return }
      const hh = await getUserHousehold(supabase, user.id)
      if (!hh) { router.push('/onboarding'); return }
      const rows = await loadEventos(supabase, hh.id)
      if (cancelled) return
      setError(!rows)
      setEventos(rows ?? [])
    })()
    return () => { cancelled = true }
  }, [supabase, router])

  const premium = plan ? isPremium(plan.plan) : true
  const canWrite = plan?.access !== 'view'

  // Eventos es de Premium: en Gratis, "Nuevo evento" abre la hoja de Premium.
  const openNew = useCallback(() => {
    if (!puedeCrearEvento(premium)) { setPremiumOpen(true); return }
    router.push('/eventos/nuevo')
  }, [premium, router])
  useEffect(() => { if (addRequest > 0 && plan) openNew() }, [addRequest, plan]) // eslint-disable-line react-hooks/exhaustive-deps

  const todos = eventos ?? []
  const abiertos = todos.filter((e) => !e.archivedAt && !e.borrador)
  const borradores = todos.filter((e) => !e.archivedAt && e.borrador)
  const pasados = todos.filter((e) => e.archivedAt)

  const gastado = todos.reduce((acc, e) => Object.assign(acc, e.gastado), {} as Evento['gastado'])
  const delMes = suma(Object.values(gastado).map((g) => g[mes] ?? 0))
  const esperado = totalEsperado(esperadoDelMes(todos, mes, mes, gastado))
  const total = suma(todos.map((e) => e.ejecucion.gastado))

  const cargando = eventos === null || !plan
  return (
    <>
      <div className="flex max-w-2xl flex-col zafi-stagger">
        {error && <div className="mt-3.5"><ErrorBox>No pudimos cargar tus eventos. Intenta de nuevo.</ErrorBox></div>}
        {cargando ? (
          <div className="mt-3.5"><SkeletonRows count={3} /></div>
        ) : error ? null : !premium && todos.length === 0 ? (
          <BloqueoEventos today={today} fmt={fmt} family={!plan.isOwner} />
        ) : (
          <>
            {abiertos.length > 0 && (
              <PlanHero
                label={`Ejecutado en ${longMonth(mes)} en eventos`}
                amount={fmt(delMes)}
                sub={<>{esperado > 0 ? `de ${fmt(esperado)} esperados · ${Math.round((delMes / esperado) * 100)}%` : 'No esperabas gastos de eventos este mes'}<br />Gastado en total en tus eventos: {fmt(total)}</>}
                pct={esperado > 0 ? delMes / esperado : undefined}
                bar={delMes > esperado ? '#F59E0B' : '#60A5FA'}
              />
            )}
            {todos.length === 0 && (
              <div className={`mt-3.5 flex flex-col items-center gap-3 px-5 py-8 text-center ${CARD}`}>
                <span aria-hidden className="text-[40px] leading-none">🎉</span>
                <p className={`text-[17px] font-bold ${TEXT_STRONG}`}>Planea tu próximo evento</p>
                <p className={`text-sm leading-[1.45] [text-wrap:pretty] ${TEXT_MUTED}`}>
                  Unas vacaciones, una boda, una graduación o un cumpleaños: elige una plantilla y Zafi reparte el presupuesto en rubros y meses.
                </p>
              </div>
            )}
            {abiertos.length > 0 && (
              <section>
                <GroupTitle>Eventos abiertos</GroupTitle>
                <div className="flex flex-col gap-2.5">
                  {abiertos.map((e) => <EventoCard key={e.id} evento={e} today={today} fmt={fmt} href={`/eventos/${e.id}`} />)}
                </div>
              </section>
            )}
            {borradores.length > 0 && (
              <section>
                <GroupTitle>Borradores</GroupTitle>
                <div className="flex flex-col gap-2.5">
                  {borradores.map((e) => (
                    <button
                      key={e.id}
                      type="button"
                      disabled={!canWrite}
                      onClick={() => (premium ? router.push(`/eventos/nuevo?borrador=${e.id}`) : setPremiumOpen(true))}
                      className="flex items-center gap-3 rounded-[18px] border-[1.5px] border-dashed border-[var(--zafi-border)] p-4 text-left transition duration-150 active:scale-[0.98]"
                    >
                      <RowBody tile={<Tile>{plantillaDe(e.tipo).emoji}</Tile>} name={e.nombre} help={faltantes(e)} />
                      {canWrite && <span className={`flex-none text-[14px] font-bold ${LINK_TEXT}`}>Continuar</span>}
                    </button>
                  ))}
                </div>
              </section>
            )}
            {canWrite && (
              <button type="button" onClick={openNew} className={`mt-5 ${PRIMARY_BUTTON}`}>{premium ? '+ Nuevo evento' : '👑 Nuevo evento'}</button>
            )}
            {!premium && (
              <p className={`mx-1 mt-2 text-[13px] leading-[1.4] ${TEXT_MUTED}`}>
                Crear y editar eventos es parte de Premium. Los que ya tienes siguen aquí.{' '}
                <Link href="/planes?from=eventos" className={`font-semibold ${LINK_TEXT}`}>Ver planes</Link>
              </p>
            )}
            {pasados.length > 0 && (
              <section className="mt-3">
                <button type="button" onClick={() => setVerPasados((v) => !v)} aria-expanded={verPasados} className={`h-11 w-full text-[15px] font-semibold ${TEXT_MUTED}`}>
                  {verPasados ? 'Ocultar eventos pasados' : `Eventos pasados (${pasados.length})`}
                </button>
                {verPasados && (
                  <div className="mt-1 flex flex-col gap-2.5">
                    {pasados.map((e) => <EventoCard key={e.id} evento={e} today={today} fmt={fmt} href={`/eventos/${e.id}`} />)}
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>
      <PremiumSheet reason="eventos" open={premiumOpen} onClose={() => setPremiumOpen(false)} />
    </>
  )
}
