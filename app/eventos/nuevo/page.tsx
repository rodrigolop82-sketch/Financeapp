'use client'

// Nuevo evento: elegir plantilla y configurarlo (nombre, fecha, personas y
// presupuesto). Zafi reparte el total en rubros y meses según la fecha. Con
// ?borrador={id} continúa uno guardado.

import { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Trash2 } from 'lucide-react'
import { AppShell } from '@/components/layout/AppShell'
import { DANGER_TEXT_BUTTON, ErrorBox, FieldLabel, GroupTitle, INPUT_48, LINK_TEXT, ListCard, PageHeader, ROW_DIVIDER, RowBody, Tile } from '@/components/layout/Pantalla'
import { CARD } from '@/components/resumen/ctf-ui'
import { PRIMARY_BUTTON, TEXT_MUTED, TEXT_STRONG } from '@/components/movimientos/ui'
import { PageSkeleton } from '@/components/motion/PageSkeleton'
import { PremiumSheet } from '@/components/premium/PremiumSheet'
import { StatusToast, type StatusMessage } from '@/components/movimientos/StatusToast'
import { CalendarioEvento, NumeroInput, SwitchRow } from '@/components/eventos/ui'
import { BloqueoEventos } from '@/components/eventos/BloqueoEventos'
import { createClient } from '@/lib/supabase'
import { getUserHousehold } from '@/lib/household'
import { localToday } from '@/lib/dates'
import { useFormatMoney } from '@/lib/hooks/useFormatMoney'
import { useEffectivePlan } from '@/lib/hooks/useEffectivePlan'
import { isPremium } from '@/lib/plans'
import { MAX_NOMBRE, PLANTILLAS, personasEvento, plantillaDe, puedeCrearEvento, type EventoTipo } from '@/lib/eventos'
import { loadEventos, loadMisPlantillas, type MiPlantilla } from '@/lib/eventos-data'
import { mesCorto } from '@/lib/eventos/estado'
import { calendario } from '@/lib/eventos/plan'
import { rubrosDePlantilla, type RubroPlantilla } from '@/lib/eventos/plantillas'
import { aPlantilla } from '@/lib/eventos/editor'

const BACK = { label: 'Eventos', href: '/plan?s=eventos' }

/** De qué salen los rubros: una plantilla de Zafi, una propia o la del borrador. */
interface Base { tipo: EventoTipo; label: string; rubros: RubroPlantilla[] }

interface Form {
  nombre: string
  fecha: string
  personas: string
  total: number
  sumarAlPlan: boolean
  avisar80: boolean
  familiaAsocia: boolean
}

const VACIO: Form = { nombre: '', fecha: '', personas: '', total: 0, sumarAlPlan: true, avisar80: true, familiaAsocia: true }

export default function NuevoEventoPage() {
  return <Suspense fallback={<PageSkeleton variant="detail" />}><NuevoEvento /></Suspense>
}

function NuevoEvento() {
  const router = useRouter()
  const borradorId = useSearchParams().get('borrador')
  const fmt = useFormatMoney()
  const plan = useEffectivePlan()
  const supabase = useMemo(() => createClient(), [])
  const today = localToday()
  const mes = today.slice(0, 7)

  const [listo, setListo] = useState(false)
  const [base, setBase] = useState<Base | null>(null)
  // La referencia tiene lo último aunque el campo se guarde al tocar el botón.
  const formRef = useRef<Form>(VACIO)
  const [form, setFormState] = useState<Form>(VACIO)
  const setForm = (f: Form) => { formRef.current = f; setFormState(f) }
  const [mias, setMias] = useState<MiPlantilla[]>([])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [premiumOpen, setPremiumOpen] = useState(false)
  const [message, setMessage] = useState<StatusMessage | null>(null)
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm({ ...formRef.current, [k]: v })

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { router.push('/login?next=/eventos/nuevo'); return }
      const hh = await getUserHousehold(supabase, user.id)
      if (!hh) { router.push('/onboarding'); return }
      const [plantillas, evs] = await Promise.all([
        loadMisPlantillas(supabase, hh.id),
        borradorId ? loadEventos(supabase, hh.id, { id: borradorId }) : Promise.resolve([]),
      ])
      if (cancelled) return
      const ev = evs?.[0]
      if (borradorId && (!ev || !ev.borrador)) { router.replace(ev ? `/eventos/${ev.id}` : BACK.href); return }
      setMias(plantillas)
      if (ev) {
        const p = plantillaDe(ev.tipo)
        // Con montos se usan sus propios rubros (puede venir de "Mis plantillas").
        const propios = ev.fechaInicio && ev.rubros.some((r) => r.presupuesto > 0) ? aPlantilla(ev.rubros, ev.fechaInicio) : p.rubros
        setBase({ tipo: ev.tipo, label: p.label, rubros: propios })
        setForm({
          nombre: ev.nombre, fecha: ev.fechaInicio ?? '', personas: ev.personas ? String(ev.personas) : '', total: ev.total,
          sumarAlPlan: ev.sumarAlPlan, avisar80: ev.avisar80, familiaAsocia: ev.familiaAsocia,
        })
      }
      setListo(true)
    })()
    return () => { cancelled = true }
  }, [supabase, router, borradorId])

  const rubros = useMemo(
    () => (base ? rubrosDePlantilla(base.rubros, form.total, form.fecha || null, mes) : []),
    [base, form.total, form.fecha, mes],
  )

  if (!listo || !plan) return <PageSkeleton variant="detail" />

  const escribe = plan.access !== 'view'
  if (!puedeCrearEvento(isPremium(plan.plan)) || !escribe) {
    return (
      <AppShell title="Nuevo evento" currentPath="/plan" hideMobileBar>
        <div className="mx-auto max-w-2xl pb-10 lg:mx-0">
          <PageHeader back={BACK} title="Nuevo evento" />
          {escribe ? <BloqueoEventos today={today} fmt={fmt} family={!plan.isOwner} /> : <div className="mt-3.5"><ErrorBox>Estás en modo solo ver. Pídele a quien paga el plan que cree el evento.</ErrorBox></div>}
        </div>
      </AppShell>
    )
  }

  function elegir(b: Base, nombre: string) {
    const actual = formRef.current
    const sugerido = base ? [plantillaDe(base.tipo).nombre, base.label].includes(actual.nombre) : false
    setBase(b)
    setForm({ ...actual, nombre: !actual.nombre || sugerido ? nombre : actual.nombre })
    setError('')
    window.scrollTo({ top: 0 })
  }

  async function guardar(borrador: boolean) {
    if (!base) return
    // En iPhone tocar un botón no saca el foco del campo: así se guarda el monto.
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur()
    const f = formRef.current
    const falta = !f.nombre.trim() ? 'Ponle nombre al evento.'
      : personasEvento(f.personas.trim()) === undefined ? 'Revisa cuántas personas son.'
      : borrador ? ''
      : !f.fecha ? 'Elige la fecha del evento, o guárdalo como borrador.'
      : !(f.total > 0) ? 'Escribe el presupuesto total, o guárdalo como borrador.' : ''
    setError(falta)
    if (falta) return
    setSaving(true)
    try {
      const res = await fetch(borradorId ? `/api/eventos/${borradorId}` : '/api/eventos', {
        method: borradorId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tipo: base.tipo, nombre: f.nombre, fechaInicio: f.fecha || null, personas: f.personas.trim() || null, total: f.total, borrador,
          sumarAlPlan: f.sumarAlPlan, avisar80: f.avisar80, familiaAsocia: f.familiaAsocia,
          rubros: rubrosDePlantilla(base.rubros, f.total, f.fecha || null, mes),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.status === 402) { setPremiumOpen(true); return }
      if (!res.ok) throw new Error(data?.error || 'No se pudo guardar el evento.')
      if (borrador) router.push(BACK.href)
      // En blanco no trae rubros: sigue directo a armarlos.
      else router.replace(base.rubros.length > 0 ? `/eventos/${data.id}?nuevo=1` : `/eventos/${data.id}/rubros`)
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : 'No se pudo guardar el evento.', tone: 'error' })
    } finally {
      setSaving(false)
    }
  }

  async function eliminarBorrador() {
    setSaving(true)
    const { error: e } = await supabase.from('eventos').delete().eq('id', borradorId!)
    setSaving(false)
    if (e) { setMessage({ text: 'No se pudo eliminar. Intenta de nuevo.', tone: 'error' }); return }
    router.push(BACK.href)
  }

  async function eliminarPlantilla(p: MiPlantilla) {
    const { error: e } = await supabase.from('evento_plantillas').delete().eq('id', p.id)
    if (e) { setMessage({ text: 'No se pudo eliminar. Intenta de nuevo.', tone: 'error' }); return }
    setMias((xs) => xs.filter((x) => x.id !== p.id))
    setMessage({ text: 'Plantilla eliminada. Tus eventos no cambian.', tone: 'ok' })
  }

  if (!base) {
    return (
      <AppShell title="Nuevo evento" currentPath="/plan" hideMobileBar>
        <div className="mx-auto flex max-w-2xl flex-col pb-10 lg:mx-0 zafi-stagger">
          <PageHeader back={BACK} title="¿Qué vas a celebrar o planear?" subtitle="Elige una base. Rubros, montos y fechas se pueden cambiar después." />
          <div className="mt-4 grid grid-cols-2 gap-3">
            {PLANTILLAS.map((p) => (
              <button
                key={p.tipo}
                type="button"
                onClick={() => elegir({ tipo: p.tipo, label: p.label, rubros: p.rubros }, p.nombre)}
                className={`flex min-w-0 flex-col items-start gap-1.5 p-4 text-left transition duration-150 active:scale-[0.97] ${
                  p.rubros.length > 0 ? CARD : 'rounded-[18px] border-[1.5px] border-dashed border-[var(--zafi-border)]'
                }`}
              >
                <Tile>{p.emoji}</Tile>
                <span className={`mt-1 text-[15px] font-bold leading-[1.25] ${TEXT_STRONG}`}>{p.label}</span>
                <span className={`text-[13px] leading-[1.35] ${TEXT_MUTED}`}>
                  {p.rubros.length > 0 ? p.rubros.slice(0, 4).map((r, i) => (i ? r.nombre.toLowerCase() : r.nombre)).join(', ') : 'Tú armas los rubros desde cero'}
                </span>
                <span className={`mt-auto pt-1 text-[13px] font-semibold ${p.rubros.length > 0 ? LINK_TEXT : TEXT_MUTED}`}>
                  {p.rubros.length > 0 ? `${p.rubros.length} rubros` : 'Sin rubros'}
                </span>
              </button>
            ))}
          </div>
          <GroupTitle>Mis plantillas</GroupTitle>
          <ListCard>
            {mias.length === 0 && (
              <p className={`py-3.5 text-[14px] leading-[1.45] ${TEXT_MUTED}`}>Guarda cualquier evento como plantilla para reutilizar tus rubros, porcentajes y meses.</p>
            )}
            {mias.map((p) => (
              <div key={p.id} className={`flex items-center gap-1 ${ROW_DIVIDER}`}>
                <button type="button" onClick={() => elegir({ tipo: p.tipo, label: p.nombre, rubros: p.rubros }, p.nombre)} className="flex min-w-0 flex-1 items-center gap-3 py-3 transition duration-150 active:scale-[0.98]">
                  <RowBody tile={<Tile>{plantillaDe(p.tipo).emoji}</Tile>} name={p.nombre} help={`${p.rubros.length} ${p.rubros.length === 1 ? 'rubro' : 'rubros'}`} />
                </button>
                <button type="button" onClick={() => void eliminarPlantilla(p)} aria-label={`Eliminar la plantilla ${p.nombre}`} className={`flex h-11 w-11 flex-none items-center justify-center ${TEXT_MUTED}`}>
                  <Trash2 className="h-[18px] w-[18px]" aria-hidden />
                </button>
              </div>
            ))}
          </ListCard>
        </div>
        <StatusToast message={message} onDone={() => setMessage(null)} />
      </AppShell>
    )
  }

  const cal = calendario({ fechaInicio: form.fecha || null, rubros: rubros.map((r, i) => ({ id: String(i), ...r })) }, {})
  const familiar = plan.plan === 'family'

  return (
    <AppShell title="Configura tu evento" currentPath="/plan" hideMobileBar>
      <div className="mx-auto flex max-w-2xl flex-col gap-4 pb-10 lg:mx-0">
        <PageHeader back={BACK} title="Configura tu evento" />
        <div className={`flex items-center gap-3 p-3.5 ${CARD}`}>
          <RowBody
            tile={<Tile>{plantillaDe(base.tipo).emoji}</Tile>}
            name={base.rubros.length > 0 ? `Plantilla: ${base.label}` : 'Evento en blanco'}
            help={base.rubros.length > 0 ? `${base.rubros.length} rubros sugeridos` : 'Armas los rubros al crearlo'}
          />
          <button type="button" onClick={() => setBase(null)} className={`h-11 flex-none px-1 text-[14px] font-bold ${LINK_TEXT}`}>Cambiar</button>
        </div>

        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor="ev-nombre">Nombre del evento</FieldLabel>
          <input id="ev-nombre" value={form.nombre} maxLength={MAX_NOMBRE} onChange={(e) => set('nombre', e.target.value)} placeholder="Ej: Vacaciones en familia" className={INPUT_48} />
        </div>
        <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-3">
          <div className="flex min-w-0 flex-col gap-1.5">
            <FieldLabel htmlFor="ev-fecha">Fecha</FieldLabel>
            <input id="ev-fecha" type="date" value={form.fecha} onChange={(e) => set('fecha', e.target.value)} className={INPUT_48} />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <FieldLabel htmlFor="ev-personas">Personas</FieldLabel>
            <input id="ev-personas" inputMode="numeric" value={form.personas} onChange={(e) => set('personas', e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="Opcional" className={INPUT_48} />
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor="ev-total">Presupuesto total</FieldLabel>
          <NumeroInput id="ev-total" label="Presupuesto total" value={form.total} onCommit={(n) => set('total', n)} className="!h-14 !text-left !text-[22px]" />
        </div>

        <section className={`flex flex-col gap-3 p-4 ${CARD}`}>
          <div>
            <h2 className={`text-[16px] font-bold ${TEXT_STRONG}`}>¿Cuándo lo vas a gastar?</h2>
            <p className={`mt-0.5 text-[13.5px] leading-[1.45] ${TEXT_MUTED}`}>
              {cal.length > 0
                ? 'Zafi ubicó cada rubro en un mes según la fecha del evento. Después lo ajustas rubro por rubro.'
                : base.rubros.length > 0 ? 'Pon la fecha y el presupuesto para ver cuánto pesa cada mes.' : 'Al crear el evento agregas tus rubros y sus meses.'}
            </p>
          </div>
          {cal.length > 0 && (
            <>
              <CalendarioEvento meses={cal} mesActual={mes} fmt={fmt} />
              <p className={`text-[13.5px] leading-[1.5] ${TEXT_STRONG}`}>{cal.map((c) => `${mesCorto(c.mes)} ${fmt(c.planeado)}`).join(' · ')}</p>
            </>
          )}
        </section>

        <ListCard>
          <SwitchRow label="Sumar este evento a mi plan mensual" help="Cada mes se agrega lo esperado de este evento" checked={form.sumarAlPlan} onChange={(v) => set('sumarAlPlan', v)} />
          <SwitchRow label="Avisarme si un rubro se acerca a su tope" help="Al llegar a 80% del rubro" checked={form.avisar80} onChange={(v) => set('avisar80', v)} />
          <SwitchRow label="Que mi familia pueda asociar gastos" help={familiar ? 'Todos en el hogar pueden asignar gastos a este evento' : 'Solo plan Premium Familiar'} checked={form.familiaAsocia} onChange={(v) => set('familiaAsocia', v)} disabled={!familiar} />
        </ListCard>

        {error && <ErrorBox>{error}</ErrorBox>}
        <div className="flex flex-col gap-1.5">
          <button type="button" onClick={() => void guardar(false)} disabled={saving} className={PRIMARY_BUTTON}>{saving ? 'Guardando…' : 'Crear evento'}</button>
          <button type="button" onClick={() => void guardar(true)} disabled={saving} className={`h-11 text-[15px] font-semibold ${LINK_TEXT}`}>Guardar como borrador</button>
          {borradorId && <button type="button" onClick={() => void eliminarBorrador()} disabled={saving} className={DANGER_TEXT_BUTTON}>Eliminar borrador</button>}
        </div>
      </div>
      <PremiumSheet reason="eventos" open={premiumOpen} onClose={() => setPremiumOpen(false)} />
      <StatusToast message={message} onDone={() => setMessage(null)} />
    </AppShell>
  )
}
