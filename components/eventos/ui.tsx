'use client'

// Piezas de Eventos: tarjeta de evento, calendario por mes, interruptor con
// texto y campo de monto que guarda al salir.

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { BADGE_NEUTRAL, BADGE_OK, BADGE_WARN, INPUT_48, ROW_DIVIDER, Tile } from '@/components/layout/Pantalla'
import { CARD } from '@/components/resumen/ctf-ui'
import { TEXT_MUTED, TEXT_STRONG } from '@/components/movimientos/ui'
import { Switch } from '@/components/cuenta/AccountUI'
import { longMonth } from '@/lib/como-te-fue'
import { montoConcepto, plantillaDe, textoCuenta, textoFechas } from '@/lib/eventos'
import type { Evento } from '@/lib/eventos-data'
import { mesCorto, mesesSeguidos, porVenir, revisar, textoRevision } from '@/lib/eventos/estado'
import type { MesCalendario } from '@/lib/eventos/plan'
import { AvanceBar } from './AvanceBar'

type Fmt = (n: number) => string

export function EstadoBadge({ evento, inverse = false }: { evento: Pick<Evento, 'rubros' | 'total' | 'gastado' | 'archivedAt'>; inverse?: boolean }) {
  if (evento.archivedAt) return <span className={inverse ? 'flex-none rounded-full bg-white/15 px-2.5 py-1 text-[13px] font-bold' : BADGE_NEUTRAL}>Terminado</span>
  const revisa = revisar(evento.rubros, evento.total, evento.gastado).porRevisar
  if (inverse) {
    return (
      <span className={`flex-none rounded-full px-2.5 py-1 text-[13px] font-bold ${revisa ? 'bg-warning/20 text-[#FCD34D]' : 'bg-[#10B981]/20 text-[#6EE7B7]'}`}>
        {revisa ? 'Por revisar' : 'En línea'}
      </span>
    )
  }
  return <span className={revisa ? BADGE_WARN : BADGE_OK}>{revisa ? 'Por revisar' : 'En línea'}</span>
}

/** Tarjeta de un evento en "Mis eventos". Sin `href` es solo una muestra. */
export function EventoCard({ evento: e, today, fmt, href }: { evento: Evento; today: string; fmt: Fmt; href?: string }) {
  const sigue = e.archivedAt ? null : porVenir(e, e.gastado, today.slice(0, 7))[0]
  const revision = e.archivedAt ? null : textoRevision(revisar(e.rubros, e.total, e.gastado), fmt)
  const pie = revision ?? (sigue ? `Próximo gasto esperado: ${longMonth(sigue.mes)}${sigue.mes.slice(0, 4) !== today.slice(0, 4) ? ` ${sigue.mes.slice(0, 4)}` : ''} · ${fmt(sigue.monto).replace(/ /g, '\u00a0')}` : null)
  const cuenta = e.archivedAt ? null : textoCuenta(e.fechaInicio, e.fechaFin, today)
  const body = (
    <>
      <span className="flex items-start gap-3">
        <Tile>{plantillaDe(e.tipo).emoji}</Tile>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={`text-[15px] font-bold leading-[1.3] [overflow-wrap:anywhere] ${TEXT_STRONG}`}>{e.nombre}</span>
          <span className={`text-[13px] leading-[1.35] ${TEXT_MUTED}`}>{[textoFechas(e.fechaInicio, e.fechaFin, today), cuenta?.toLowerCase()].filter(Boolean).join(' · ')}</span>
        </span>
        <EstadoBadge evento={e} />
      </span>
      <AvanceBar presupuesto={e.total} gastado={e.ejecucion.gastado} fmt={fmt} />
      {pie && <span className={`text-[13px] leading-[1.4] ${revision ? 'text-warning-text dark:text-warning' : TEXT_MUTED}`}>{pie}</span>}
    </>
  )
  const cls = `flex flex-col gap-2.5 p-4 ${CARD}`
  return href ? <Link href={href} className={`${cls} transition duration-150 active:scale-[0.98]`}>{body}</Link> : <div className={cls}>{body}</div>
}

/** Barras por mes: lo ejecutado sólido y lo planeado con borde. */
export function CalendarioEvento({ meses, mesActual, fmt }: { meses: MesCalendario[]; mesActual: string; fmt: Fmt }) {
  const filas = mesesSeguidos(meses)
  const max = Math.max(1, ...filas.map((m) => Math.max(m.planeado, m.ejecutado)))
  const alto = (n: number) => (n > 0 ? Math.max(5, Math.round((n / max) * 72)) : 0)
  return (
    <div className="flex flex-col gap-3">
      <div className="overflow-x-auto pb-1" tabIndex={filas.length > 10 ? 0 : undefined}>
        <ul className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${filas.length}, minmax(${filas.length > 10 ? 30 : 0}px, 1fr))` }}>
          {filas.map((m) => (
            <li key={m.mes} className="flex min-w-0 flex-col items-center gap-1.5">
              <span className="sr-only">
                {longMonth(m.mes)} {m.mes.slice(0, 4)}: {fmt(m.ejecutado)} ejecutado, {fmt(m.planeado)} planeado
              </span>
              <span aria-hidden className="relative flex h-[72px] w-full max-w-[44px] items-end">
                {m.planeado === 0 && m.ejecutado === 0 && <span className="h-[3px] w-full rounded-sm bg-[var(--zafi-border-light)]" />}
                {m.planeado > 0 && (
                  <span className="absolute inset-x-0 bottom-0 rounded-[5px] border-[1.5px] border-electric-light bg-electric-light/20" style={{ height: alto(m.planeado) }} />
                )}
                {m.ejecutado > 0 && <span className="absolute inset-x-0 bottom-0 rounded-[5px] bg-electric" style={{ height: alto(m.ejecutado) }} />}
              </span>
              <span aria-hidden className={`text-xs ${m.mes === mesActual ? `font-bold ${TEXT_STRONG}` : TEXT_MUTED}`}>{mesCorto(m.mes)}</span>
            </li>
          ))}
        </ul>
      </div>
      <div aria-hidden className={`flex gap-4 text-[13px] ${TEXT_MUTED}`}>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-[3px] bg-electric" />Ejecutado</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-[3px] border-[1.5px] border-electric-light bg-electric-light/20" />Planeado</span>
      </div>
    </div>
  )
}

/** Fila con texto, ayuda e interruptor. */
export function SwitchRow({ label, help, checked, onChange, disabled = false }: {
  label: string
  help: string
  checked: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
}) {
  return (
    <div className={`flex items-center gap-3 py-3 ${ROW_DIVIDER}`}>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={`text-[15px] font-semibold leading-[1.3] ${TEXT_STRONG}`}>{label}</span>
        <span className={`text-[13px] leading-[1.35] ${TEXT_MUTED}`}>{help}</span>
      </span>
      {disabled
        ? <span className={BADGE_NEUTRAL}>Familiar</span>
        : <Switch checked={checked} onChange={onChange} label={label} />}
    </div>
  )
}

const texto = (n: number) => (n ? n.toLocaleString('en-US', { maximumFractionDigits: 2 }) : '')

/** Número que se guarda al salir del campo o con Enter (mientras se escribe no recalcula nada). */
export function NumeroInput({ value, onCommit, label, sufijo, className = '', id, max }: {
  value: number
  onCommit: (n: number) => void
  label: string
  /** "%" al final; sin sufijo es un monto en Q. */
  sufijo?: string
  className?: string
  id?: string
  max?: number
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const ref = useRef<HTMLInputElement>(null)
  const recien = useRef(false)
  useEffect(() => { if (document.activeElement !== ref.current) setDraft(null) }, [value])
  return (
    <span className="relative block">
      <input
        ref={ref}
        id={id}
        aria-label={label}
        inputMode="decimal"
        autoComplete="off"
        value={draft ?? texto(value)}
        maxLength={14}
        placeholder={sufijo ? '0' : '0.00'}
        // Se selecciona todo sin cambiar el texto: escribir reemplaza el valor.
        onFocus={(e) => { e.currentTarget.select(); recien.current = true }}
        onClick={(e) => { if (recien.current) e.currentTarget.select(); recien.current = false }}
        onChange={(e) => { recien.current = false; setDraft(e.target.value) }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
        onBlur={() => {
          const n = draft === null ? null : montoConcepto(draft)
          setDraft(null)
          if (n !== null) { const v = max === undefined ? n : Math.min(n, max); if (v !== value) onCommit(v) }
        }}
        className={`${INPUT_48} text-right font-outfit font-bold ${sufijo ? 'pr-7' : ''} ${className}`}
      />
      {sufijo && <span aria-hidden className={`pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[14px] ${TEXT_MUTED}`}>{sufijo}</span>}
    </span>
  )
}
