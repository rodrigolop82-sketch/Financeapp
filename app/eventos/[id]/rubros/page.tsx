'use client'

// Rubros y meses de un evento: montos o porcentajes, en qué meses se gasta
// cada rubro, orden, y los ajustes automáticos. Todo se guarda junto
// (guardar_evento_rubros), así nunca queda a medias.

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { ArrowDown, ArrowUp, ChevronDown, X } from 'lucide-react'
import { AppShell } from '@/components/layout/AppShell'
import { DANGER_TEXT_BUTTON, ErrorBox, FieldLabel, INPUT_48, LINK_TEXT, ListCard, PageHeader, Segmented } from '@/components/layout/Pantalla'
import { CARD } from '@/components/resumen/ctf-ui'
import { Note } from '@/components/plan/ui'
import { PRIMARY_BUTTON, TEXT_MUTED, TEXT_STRONG, TILE_BG } from '@/components/movimientos/ui'
import { PageSkeleton } from '@/components/motion/PageSkeleton'
import { StatusToast, type StatusMessage } from '@/components/movimientos/StatusToast'
import { NumeroInput, SwitchRow } from '@/components/eventos/ui'
import { createClient } from '@/lib/supabase'
import { getUserHousehold } from '@/lib/household'
import { localToday } from '@/lib/dates'
import { useFormatMoney } from '@/lib/hooks/useFormatMoney'
import { useEffectivePlan } from '@/lib/hooks/useEffectivePlan'
import { isPremium } from '@/lib/plans'
import { MAX_CONCEPTOS, MAX_NOMBRE, plantillaDe } from '@/lib/eventos'
import { gastadoRubro, loadEventos, type Evento } from '@/lib/eventos-data'
import { agregarMes, aPlantilla, cambiarMes, cambiarMonto, cambiarPct, mesesParaElegir, moverMes, paraGuardar, pctDelTotal, quitarMes, restablecer } from '@/lib/eventos/editor'
import { mesCorto } from '@/lib/eventos/estado'
import { rubrosDePlantilla } from '@/lib/eventos/plantillas'
import { mesesDeRubro, sinAsignar, type Rubro } from '@/lib/eventos/rubros'

interface Edicion {
  total: number
  rubros: Rubro[]
  reajustar: boolean
  imprevistos: boolean
}

export default function RubrosPage() {
  return <Suspense fallback={<PageSkeleton variant="detail" />}><RubrosEditor /></Suspense>
}

function RubrosEditor() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const abrir = useSearchParams().get('r')
  const fmt = useFormatMoney()
  /** Con centavos solo cuando los hay ("Falta Q 0.40" y no "Falta Q 0"). */
  const fmtX = (n: number) => fmt(n, Number.isInteger(n) ? undefined : { showDecimals: true })
  const plan = useEffectivePlan()
  const supabase = useMemo(() => createClient(), [])
  const today = localToday()
  const mesActual = today.slice(0, 7)

  const [evento, setEvento] = useState<Evento | null | undefined>(undefined)
  const [householdId, setHouseholdId] = useState('')
  // La referencia tiene lo último aunque el campo se guarde al tocar el botón.
  const ref = useRef<Edicion>({ total: 0, rubros: [], reajustar: true, imprevistos: true })
  const [ed, setEd] = useState<Edicion>(ref.current)
  const editar = useCallback((fn: (e: Edicion) => Edicion) => { ref.current = fn(ref.current); setEd(ref.current) }, [])
  const setRubros = (fn: (rs: Rubro[], e: Edicion) => Rubro[]) => editar((e) => ({ ...e, rubros: fn(e.rubros, e) }))
  const setRubro = (rid: string, fn: (r: Rubro) => Rubro) => setRubros((rs) => rs.map((r) => (r.id === rid ? fn(r) : r)))

  const [modo, setModo] = useState<'montos' | 'pct'>('montos')
  const [abierto, setAbierto] = useState<string | null>(abrir)
  const [comoPlantilla, setComoPlantilla] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState<StatusMessage | null>(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { router.push(`/login?next=/eventos/${id}/rubros`); return }
      const hh = await getUserHousehold(supabase, user.id)
      if (!hh) { router.push('/onboarding'); return }
      const ev = (await loadEventos(supabase, hh.id, { id }))?.[0] ?? null
      if (cancelled) return
      if (ev?.borrador) { router.replace(`/eventos/nuevo?borrador=${id}`); return }
      setHouseholdId(hh.id)
      if (ev) editar(() => ({ total: ev.total, rubros: ev.rubros, reajustar: ev.reajustarMeses, imprevistos: ev.ajustarImprevistos }))
      setEvento(ev)
    })()
    return () => { cancelled = true }
  }, [supabase, router, id, editar])

  // Sin Premium (o en modo solo ver) los rubros no se editan.
  const puede = !plan || (isPremium(plan.plan) && plan.access !== 'view')
  useEffect(() => { if (!puede) router.replace(`/eventos/${id}`) }, [puede, router, id])

  const back = { label: evento?.nombre ?? 'Evento', href: `/eventos/${id}` }
  if (evento === undefined || !plan || !puede) return <PageSkeleton variant="detail" />
  if (evento === null) {
    return (
      <AppShell title="Rubros y meses" currentPath="/plan" hideMobileBar>
        <PageHeader back={{ label: 'Eventos', href: '/plan?s=eventos' }} title="Rubros y meses" />
        <ErrorBox>No encontramos ese evento. Puede que ya lo hayan eliminado.</ErrorBox>
      </AppShell>
    )
  }

  const ev = evento
  const fecha = ev.fechaInicio
  const plantilla = plantillaDe(ev.tipo)
  const falta = sinAsignar(ed.rubros, ed.total).rubros
  const suma = Math.round((ed.total - falta) * 100) / 100
  const cuadra = falta === 0 && ed.total > 0

  function agregarRubro() {
    const nuevo: Rubro = { id: crypto.randomUUID(), nombre: '', presupuesto: Math.max(0, falta), meses: [] }
    setRubros((rs) => {
      // Imprevistos se queda al final.
      const i = rs.length > 0 && rs[rs.length - 1].imprevistos ? rs.length - 1 : rs.length
      return [...rs.slice(0, i), nuevo, ...rs.slice(i)]
    })
    setAbierto(nuevo.id)
  }

  function mover(rid: string, delta: number) {
    setRubros((rs) => {
      const i = rs.findIndex((r) => r.id === rid)
      const j = i + delta
      if (i < 0 || j < 0 || j >= rs.length) return rs
      const out = [...rs]
      ;[out[i], out[j]] = [out[j], out[i]]
      return out
    })
  }

  function quitar(r: Rubro) {
    const gastado = gastadoRubro(ev.gastado, r.id)
    setRubros((rs) => rs.filter((x) => x.id !== r.id))
    setAbierto(null)
    if (gastado > 0) setMessage({ text: `Al guardar, ${fmt(gastado)} de ${r.nombre} pasan a Imprevistos.`, tone: 'ok' })
  }

  function volverAPlantilla() {
    setRubros((rs, e) => restablecer(rs, rubrosDePlantilla(plantilla.rubros, e.total, fecha, mesActual), () => crypto.randomUUID()))
    setAbierto(null)
    setMessage({ text: `Rubros de la plantilla ${plantilla.label}. Guarda para aplicarlos.`, tone: 'ok' })
  }

  async function guardar() {
    // En iPhone tocar un botón no saca el foco del campo: así se guarda lo escrito.
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur()
    const e = ref.current
    const sinNombre = e.rubros.find((r) => !r.nombre.trim())
    if (sinNombre) { setAbierto(sinNombre.id); setError('Ponle nombre a cada rubro.'); return }
    const pasa = -sinAsignar(e.rubros, e.total).rubros
    if (pasa > 0) { setError(`Los rubros pasan ${fmtX(pasa)} del total. Baja un rubro o sube el presupuesto.`); return }
    setError('')
    setSaving(true)
    const { error: rErr } = await supabase.rpc('guardar_evento_rubros', {
      p_evento: ev.id, p_total: e.total, p_rubros: paraGuardar(e.rubros, new Set(ev.rubros.map((r) => r.id))),
    })
    const { error: eErr } = rErr ? { error: rErr } : await supabase.from('eventos')
      .update({ reajustar_meses: e.reajustar, ajustar_imprevistos: e.imprevistos }).eq('id', ev.id)
    if (eErr) {
      setSaving(false)
      setMessage({ text: eErr.message?.includes('rubro_no_encontrado') ? 'Alguien más cambió estos rubros. Recarga la página.' : 'No se pudo guardar. Intenta de nuevo.', tone: 'error' })
      return
    }
    let extra = ''
    if (comoPlantilla) {
      const conMeses = e.rubros.map((r) => ({ ...r, meses: mesesDeRubro(r, fecha) }))
      const { error: pErr } = await supabase.from('evento_plantillas').insert({
        household_id: householdId, nombre: ev.nombre, tipo: ev.tipo, rubros: aPlantilla(conMeses, fecha),
      })
      extra = pErr ? '&plantilla=0' : '&plantilla=1'
    }
    router.push(`/eventos/${ev.id}?guardado=1${extra}`)
  }

  const opcionesMes = mesesParaElegir(mesActual, fecha, ed.rubros.flatMap((r) => r.meses.map((m) => m.mes)))

  return (
    <AppShell title="Rubros y meses" currentPath="/plan" hideMobileBar>
      <div className="mx-auto flex max-w-2xl flex-col gap-3 pb-10 lg:mx-0">
        <PageHeader back={back} title="Rubros y meses" />
        <Segmented label="Ver en montos o porcentajes" options={[{ value: 'montos', label: 'Montos' }, { value: 'pct', label: 'Porcentajes' }]} value={modo} onChange={setModo} />

        <div className="flex items-center gap-3">
          <FieldLabel htmlFor="ev-total">Presupuesto total</FieldLabel>
          <span className="ml-auto block w-[150px]">
            <NumeroInput id="ev-total" label="Presupuesto total" value={ed.total} onCommit={(n) => editar((e) => ({ ...e, total: n }))} />
          </span>
        </div>
        <div aria-live="polite">
          {cuadra
            ? <Note tone="ok" className=""><span className="flex justify-between gap-3 font-semibold"><span>✓ Todo asignado a rubros y a meses</span><span className="flex-none whitespace-nowrap font-outfit">{fmt(ed.total)}</span></span></Note>
            : falta > 0
              ? <Note tone="info" className="">Faltan {fmtX(falta)} por asignar a un rubro.</Note>
              : falta < 0 && (
                <Note tone="warn" className="">
                  Los rubros pasan {fmtX(-falta)} del total.{' '}
                  <button type="button" onClick={() => editar((e) => ({ ...e, total: suma }))} className="font-bold underline underline-offset-2">Subir el total a {fmtX(suma)}</button>
                </Note>
              )}
        </div>

        <ul className="flex flex-col gap-2.5">
          {ed.rubros.map((r, i) => {
            const open = abierto === r.id
            const meses = mesesDeRubro(r, fecha)
            const nombre = r.nombre || 'Rubro nuevo'
            const libres = opcionesMes.filter((m) => !meses.some((x) => x.mes === m))
            const siguiente = libres.find((m) => m > (meses[meses.length - 1]?.mes ?? '') ) ?? libres[0]
            return (
              <li key={r.id} className={`${CARD} ${open ? '!border-electric' : ''}`}>
                <div className="flex items-center gap-2.5 p-3 pl-4">
                  <button type="button" onClick={() => setAbierto(open ? null : r.id)} aria-expanded={open} className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 text-left">
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className={`text-[15px] font-bold leading-[1.25] [overflow-wrap:anywhere] ${TEXT_STRONG}`}>{nombre}</span>
                      <span className={`text-[13px] ${meses.length > 0 ? LINK_TEXT : TEXT_MUTED}`}>{meses.length > 0 ? meses.map((m) => mesCorto(m.mes)).join(' · ') : r.presupuesto > 0 ? 'Sin mes' : 'Sin presupuesto'}</span>
                      {r.presupuesto > 0 && <span className={`text-[12.5px] ${TEXT_MUTED}`}>{modo === 'montos' ? `${pctDelTotal(r.presupuesto, ed.total)}% del total` : fmtX(r.presupuesto)}</span>}
                    </span>
                    <ChevronDown aria-hidden className={`h-4 w-4 flex-none transition-transform ${TEXT_MUTED} ${open ? 'rotate-180' : ''}`} />
                  </button>
                  <span className={`block flex-none ${modo === 'montos' ? 'w-[112px]' : 'w-[84px]'}`}>
                    {modo === 'montos'
                      ? <NumeroInput label={`Monto de ${nombre}`} value={r.presupuesto} onCommit={(n) => setRubros((rs, e) => cambiarMonto(rs, r.id, n, e.total, e.imprevistos))} />
                      : <NumeroInput label={`Porcentaje de ${nombre}`} sufijo="%" max={100} value={pctDelTotal(r.presupuesto, ed.total)} onCommit={(n) => setRubros((rs, e) => cambiarPct(rs, r.id, n, e.total, e.imprevistos))} />}
                  </span>
                </div>
                {open && (
                  <div className="flex flex-col gap-3 border-t border-[var(--zafi-border-light)] p-4">
                    <div className="flex flex-col gap-1.5">
                      <FieldLabel htmlFor={`n-${r.id}`}>Nombre del rubro</FieldLabel>
                      <input id={`n-${r.id}`} value={r.nombre} maxLength={MAX_NOMBRE} autoFocus={!r.nombre} onChange={(e) => setRubro(r.id, (x) => ({ ...x, nombre: e.target.value }))} placeholder="Ej: Hospedaje" className={INPUT_48} />
                    </div>
                    <span className={`text-[13.5px] font-semibold ${TEXT_MUTED}`}>¿En qué meses lo vas a gastar?</span>
                    {meses.map((m) => {
                      const gastado = ev.gastado[r.id]?.[m.mes] ?? 0
                      return (
                        <div key={m.mes} className="flex items-center gap-2">
                          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <select aria-label={`Mes de ${nombre}`} value={m.mes} onChange={(e) => setRubro(r.id, (x) => moverMes(x, m.mes, e.target.value, fecha))} className={`${INPUT_48} !h-11 !px-2.5`}>
                              {[m.mes, ...libres].sort().map((o) => <option key={o} value={o}>{mesCorto(o, true)}</option>)}
                            </select>
                            <span className={`text-[12.5px] ${gastado > 0 ? 'text-success-text dark:text-[var(--zafi-success-text)]' : TEXT_MUTED}`}>{gastado > 0 ? `Ejecutado ${fmt(gastado)}` : 'Planeado'}</span>
                          </span>
                          <span className="block w-[112px] flex-none self-start">
                            {meses.length === 1
                              ? <span className={`flex h-11 items-center justify-end px-3.5 font-outfit text-[15px] font-bold ${TEXT_STRONG}`}>{fmtX(r.presupuesto)}</span>
                              : <NumeroInput label={`Monto de ${nombre} en ${mesCorto(m.mes, true)}`} value={m.monto} max={r.presupuesto} onCommit={(n) => setRubro(r.id, (x) => cambiarMes(x, m.mes, n, fecha))} className="!h-11" />}
                          </span>
                          {meses.length > 1 && (
                            <button type="button" onClick={() => setRubro(r.id, (x) => quitarMes(x, m.mes, fecha))} aria-label={`Quitar ${mesCorto(m.mes, true)}`} className={`flex h-11 w-9 flex-none items-center justify-center self-start ${TEXT_MUTED}`}>
                              <X className="h-4 w-4" aria-hidden />
                            </button>
                          )}
                        </div>
                      )
                    })}
                    {meses.length > 1 && (
                      <p className={`flex justify-between gap-3 text-[13.5px] ${TEXT_MUTED}`}>
                        <span>Si cambias un mes, el resto se ajusta solo</span>
                        <span className="flex-none font-outfit font-bold text-success-text dark:text-[var(--zafi-success-text)]">{fmtX(r.presupuesto)}</span>
                      </p>
                    )}
                    {siguiente && (
                      <button type="button" onClick={() => setRubro(r.id, (x) => agregarMes(x, siguiente, fecha))} className={`h-11 self-start text-[14.5px] font-bold ${LINK_TEXT}`}>+ Agregar mes</button>
                    )}
                    <div className="flex items-center gap-2 border-t border-[var(--zafi-border-light)] pt-2">
                      <button type="button" disabled={i === 0} onClick={() => mover(r.id, -1)} aria-label={`Subir ${nombre}`} className={`flex h-11 w-11 items-center justify-center rounded-full disabled:opacity-40 ${TILE_BG} ${TEXT_STRONG}`}><ArrowUp className="h-4 w-4" aria-hidden /></button>
                      <button type="button" disabled={i === ed.rubros.length - 1} onClick={() => mover(r.id, 1)} aria-label={`Bajar ${nombre}`} className={`flex h-11 w-11 items-center justify-center rounded-full disabled:opacity-40 ${TILE_BG} ${TEXT_STRONG}`}><ArrowDown className="h-4 w-4" aria-hidden /></button>
                      <button type="button" onClick={() => quitar(r)} className={`ml-auto ${DANGER_TEXT_BUTTON}`}>Quitar rubro</button>
                    </div>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
        {ed.rubros.length === 0 && <p className={`px-1 text-sm leading-[1.45] ${TEXT_MUTED}`}>Agrega lo que piensas gastar, rubro por rubro.</p>}
        {ed.rubros.length < MAX_CONCEPTOS && (
          <button type="button" onClick={agregarRubro} className="flex h-[50px] items-center justify-center rounded-[14px] border-[1.5px] border-dashed border-electric-soft text-[15px] font-semibold text-electric-dark dark:text-electric-soft">+ Agregar rubro</button>
        )}

        <ListCard>
          <SwitchRow label="Si un gasto se adelanta, reajustar los meses siguientes" help="Zafi descuenta lo ya gastado del próximo mes esperado de ese rubro" checked={ed.reajustar} onChange={(v) => editar((e) => ({ ...e, reajustar: v }))} />
          <SwitchRow label="Ajustar imprevistos automáticamente" help="Si subes un rubro, Zafi rebaja Imprevistos para no pasar el total" checked={ed.imprevistos} onChange={(v) => editar((e) => ({ ...e, imprevistos: v }))} />
          <SwitchRow label="Guardar como mi plantilla" help="Reutiliza rubros, porcentajes y meses en otro evento" checked={comoPlantilla} onChange={setComoPlantilla} />
        </ListCard>

        {error && <ErrorBox>{error}</ErrorBox>}
        <button type="button" onClick={() => void guardar()} disabled={saving} className={PRIMARY_BUTTON}>{saving ? 'Guardando…' : 'Guardar cambios'}</button>
        {plantilla.rubros.length > 0 && (
          <button type="button" onClick={volverAPlantilla} className={DANGER_TEXT_BUTTON}>Restablecer a la plantilla {plantilla.label}</button>
        )}
      </div>
      <StatusToast message={message} onDone={() => setMessage(null)} />
    </AppShell>
  )
}
