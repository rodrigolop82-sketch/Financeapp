'use client'

// Selector Todo · Normal · Eventos de Resumen y Movimientos, y la tarjeta del
// mes que lo acompaña en Resumen. Solo cambia lo que se ve.

import Link from 'next/link'
import { AvanceBar } from '@/components/eventos/AvanceBar'
import { LINK_TEXT, ROW_DIVIDER } from '@/components/layout/Pantalla'
import { CARD_BG, BORDER, TEXT_BODY, TEXT_MUTED, TEXT_STRONG } from '@/components/movimientos/ui'
import { CARD, CARD_LG } from '@/components/resumen/ctf-ui'
import type { EventoMes, EventosDelMes } from '@/lib/eventos/mes'
import { VISTAS, type Vista } from '@/lib/eventos/vista'

type Fmt = (n: number) => string

export function SelectorVista({ vista, onVista, eventos, eventoId, onEvento }: {
  vista: Vista
  onVista: (v: Vista) => void
  /** Los eventos del periodo; con más de uno se puede elegir cuál. */
  eventos: Pick<EventoMes, 'id' | 'nombre'>[]
  eventoId: string | null
  onEvento: (id: string | null) => void
}) {
  const opcion = (on: boolean) => (on ? 'bg-electric text-white font-bold' : `${TEXT_BODY} font-medium`)
  return (
    <div className="flex flex-col gap-2.5">
      <div role="radiogroup" aria-label="Qué gastos ver" className={`grid grid-cols-3 gap-1 p-1 ${CARD}`}>
        {VISTAS.map((v) => (
          <button key={v.id} type="button" role="radio" aria-checked={vista === v.id} onClick={() => onVista(v.id)}
            className={`h-11 rounded-xl text-[14px] transition-colors ${opcion(vista === v.id)}`}>
            {v.label}
          </button>
        ))}
      </div>
      {vista === 'eventos' && eventos.length > 1 && (
        <div role="radiogroup" aria-label="Qué evento ver" className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none]">
          {[{ id: null, nombre: 'Todos' }, ...eventos].map((e) => (
            <button key={e.id ?? 'todos'} type="button" role="radio" aria-checked={eventoId === e.id} onClick={() => onEvento(e.id)}
              className={`h-11 max-w-[220px] flex-none truncate rounded-full border px-4 text-[14px] ${eventoId === e.id ? 'border-electric' : `${BORDER} ${CARD_BG}`} ${opcion(eventoId === e.id)}`}>
              {e.nombre}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** "Q X fueron de eventos y Q Y del día a día." */
export function NotaEventos({ eventos, normal, fmt, className = '' }: { eventos: number; normal: number; fmt: Fmt; className?: string }) {
  if (!(eventos > 0)) return null
  return <p className={`text-[13.5px] leading-[1.4] ${TEXT_MUTED} ${className}`}>{fmt(eventos)} fueron de eventos y {fmt(normal)} del día a día.</p>
}

/** Gasto del mes en la vista elegida contra el presupuesto de esa vista. */
export function GastoDeVista({ vista, evento, gastado, presupuesto, eventos, normal, fmt }: {
  vista: Vista
  /** Nombre del evento elegido, si se ve uno solo. */
  evento: string | null
  gastado: number
  presupuesto: number
  eventos: number
  normal: number
  fmt: Fmt
}) {
  const titulo = vista === 'todo' ? 'Gasto total del mes' : vista === 'normal' ? 'Gasto normal, sin eventos' : `Solo ${evento ?? 'eventos'}`
  return (
    <section aria-label={titulo} aria-live="polite" className={`flex flex-col gap-2 px-4 py-[18px] ${CARD_LG}`}>
      <span className={`text-[13px] [overflow-wrap:anywhere] ${TEXT_MUTED}`}>{titulo}</span>
      <span className={`font-outfit text-[32px] font-extrabold leading-[1.1] tracking-[-0.02em] ${TEXT_STRONG}`}>{fmt(gastado)}</span>
      <AvanceBar presupuesto={presupuesto} gastado={gastado} fmt={fmt} sinMonto />
      {vista === 'todo' && <NotaEventos eventos={eventos} normal={normal} fmt={fmt} />}
    </section>
  )
}

/** Vista Eventos: cada evento con sus rubros del mes contra lo esperado. */
export function EventosDelMesLista({ datos, eventoId, fmt }: { datos: EventosDelMes; eventoId: string | null; fmt: Fmt }) {
  const lista = datos.eventos.filter((e) => !eventoId || e.id === eventoId)
  return (
    <>
      {lista.map((e) => (
        <section key={e.id} aria-label={e.nombre} className={`mt-3 px-4 py-1 ${CARD}`}>
          <Link href={`/eventos/${e.id}`} className={`flex min-h-[48px] items-center gap-2 ${ROW_DIVIDER}`}>
            <span className={`min-w-0 flex-1 truncate text-[15px] font-bold ${TEXT_STRONG}`}>{e.nombre}</span>
            <span className={`flex-none text-[14px] font-semibold ${LINK_TEXT}`}>Ver evento ›</span>
          </Link>
          {e.rubros.map((r) => (
            <div key={r.id ?? r.nombre} className={`flex flex-col gap-2 py-3 ${ROW_DIVIDER}`}>
              <span className={`text-[15px] font-semibold [overflow-wrap:anywhere] ${TEXT_STRONG}`}>{r.nombre}</span>
              <AvanceBar presupuesto={r.presupuesto} gastado={r.gastado} fmt={fmt} />
            </div>
          ))}
        </section>
      ))}
    </>
  )
}
