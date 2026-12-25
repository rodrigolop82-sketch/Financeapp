'use client'

// "Asignar a un evento": interruptor, evento y rubro sugeridos, y cómo queda
// lo esperado del mes. Se usa al agregar un gasto y en el detalle de uno.

import { useState } from 'react'
import { Switch } from '@/components/cuenta/AccountUI'
import { BORDER, PRIMARY_BUTTON, SHEET_TITLE, TEXT_BODY, TEXT_MUTED, TEXT_STRONG } from '@/components/movimientos/ui'
import { DANGER_TEXT_BUTTON } from '@/components/layout/Pantalla'
import { longMonth } from '@/lib/como-te-fue'
import { plantillaDe } from '@/lib/eventos'
import type { Evento } from '@/lib/eventos-data'
import { llegasA, resolverAsignacion, type Asignacion, type GastoBase } from '@/lib/eventos/asociar'

function Chips({ label, options, value, onSelect }: {
  label: string
  options: { id: string; label: string }[]
  value: string | null
  onSelect: (id: string) => void
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className={`text-[13px] font-semibold ${TEXT_MUTED}`}>{label}</span>
      <div role="group" aria-label={label} className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            aria-pressed={o.id === value}
            onClick={() => onSelect(o.id)}
            className={`min-h-[40px] max-w-full rounded-full border px-3.5 py-1.5 text-left text-[13.5px] font-semibold leading-tight [overflow-wrap:anywhere] transition duration-150 active:scale-95 ${
              o.id === value ? 'border-electric bg-electric text-white' : `${BORDER} ${TEXT_BODY} bg-[var(--zafi-card)]`
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}

export function AsignarEvento({ eventos, value, onChange, gasto, monto, fmt }: {
  eventos: Evento[]
  value: Asignacion | null
  onChange: (a: Asignacion | null) => void
  gasto: GastoBase
  monto: number
  fmt: (n: number) => string
}) {
  const r = resolverAsignacion(value, gasto, eventos)
  const mes = gasto.fecha.slice(0, 7)
  const llega = r?.rubroId ? llegasA(r.evento, r.rubroId, mes, monto) : null
  return (
    <section className={`flex flex-col gap-3.5 rounded-2xl border p-3.5 ${BORDER}`}>
      <div className="flex items-center gap-3">
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={`text-[15px] font-semibold ${TEXT_STRONG}`}>🎉 Asignar a un evento</span>
          {r && <span className={`truncate text-[13px] ${TEXT_MUTED}`}>{eventos.length > 1 && !value?.eventoId ? 'Sugerido por fecha y comercio' : r.evento.nombre}</span>}
        </span>
        <Switch checked={!!value} onChange={(on) => onChange(on ? { eventoId: null, rubroId: null } : null)} label="Asignar a un evento" />
      </div>
      {r && (
        <>
          {eventos.length > 1 && (
            <Chips
              label="Evento"
              options={eventos.map((e) => ({ id: e.id, label: `${plantillaDe(e.tipo).emoji} ${e.nombre}` }))}
              value={r.evento.id}
              onSelect={(id) => onChange({ eventoId: id, rubroId: null })}
            />
          )}
          <Chips
            label={r.rubroId ? 'Rubro' : 'Elige el rubro'}
            options={r.evento.rubros.map((x) => ({ id: x.id, label: x.nombre }))}
            value={r.rubroId}
            onSelect={(id) => onChange({ eventoId: r.evento.id, rubroId: id })}
          />
          <p className={`text-[13px] leading-[1.45] ${TEXT_MUTED}`}>
            {llega && <>Esperado en {longMonth(mes)}: {fmt(llega.esperado)}. {monto > 0 && <>Con este gasto llegas a <b className={llega.total > llega.esperado ? 'text-warning-text dark:text-warning' : TEXT_STRONG}>{fmt(llega.total)}</b>. </>}</>}
            Cuenta en el rubro del evento y no baja tu presupuesto del día a día.
          </p>
        </>
      )}
    </section>
  )
}

/** Hoja "Evento" de un gasto ya registrado. */
export function EventoDeGasto({ eventos, rubroActual, etiquetaActual, gasto, monto, fmt, saving, onSave }: {
  /** Donde se puede asignar (vacío sin Premium o sin permiso). */
  eventos: Evento[]
  rubroActual: string | null
  etiquetaActual: string | null
  gasto: GastoBase
  monto: number
  fmt: (n: number) => string
  saving: boolean
  onSave: (rubroId: string | null) => void
}) {
  const actual = eventos.find((e) => e.rubros.some((r) => r.id === rubroActual))
  const [a, setA] = useState<Asignacion | null>(rubroActual && actual ? { eventoId: actual.id, rubroId: rubroActual } : rubroActual ? null : { eventoId: null, rubroId: null })
  const rubro = resolverAsignacion(a, gasto, eventos)?.rubroId ?? null
  // Asignado a un evento terminado o de otra persona: solo se puede quitar.
  const soloQuitar = !!rubroActual && !actual
  return (
    <div className="flex flex-col gap-4 overflow-y-auto px-5 pb-[calc(30px+env(safe-area-inset-bottom))] pt-1.5 [&>*]:shrink-0">
      <h2 tabIndex={-1} className={SHEET_TITLE}>¿Es para un evento?</h2>
      {soloQuitar && <p className={`text-[14.5px] leading-[1.45] ${TEXT_BODY}`}>Está en {etiquetaActual ?? 'un evento'}. Si lo quitas, sigue en Movimientos con su categoría.</p>}
      {!soloQuitar && <AsignarEvento eventos={eventos} value={a} onChange={setA} gasto={gasto} monto={monto} fmt={fmt} />}
      {soloQuitar
        ? <button type="button" disabled={saving} onClick={() => onSave(null)} className={DANGER_TEXT_BUTTON}>Quitar del evento</button>
        : <button type="button" disabled={saving || (!!a && !rubro)} onClick={() => onSave(rubro)} className={`${PRIMARY_BUTTON} disabled:opacity-60`}>{saving ? 'Guardando…' : 'Guardar'}</button>}
    </div>
  )
}
