'use client'

// Tarjeta navy del presupuesto de un mes: lo habitual y lo de eventos por
// separado. La usan Plan mensual y Plan › Del mes.

import { HERO, HERO_MUTED, HERO_STYLE } from '@/components/layout/Pantalla'
import { ProgressBar } from '@/components/plan/ui'
import { TEXT_STRONG } from '@/components/movimientos/ui'
import { longMonth } from '@/lib/como-te-fue'
import type { PlanMensual } from '@/lib/eventos/plan-mensual'

type Fmt = (n: number) => string
const HABITUAL = '#94A3B8'
const EVENTOS = '#60A5FA'

export function PresupuestoDelMes({ plan, fmt, children }: { plan: PlanMensual; fmt: Fmt; children?: React.ReactNode }) {
  const partes = [{ label: 'Habitual', monto: plan.habitual, color: HABITUAL }, { label: 'Eventos', monto: plan.eventos, color: EVENTOS }]
  return (
    <section aria-label={`Presupuesto de ${longMonth(plan.mes)}`} className={`mt-3 flex flex-col gap-1.5 ${HERO}`} style={{ ...HERO_STYLE, padding: '20px 22px' }}>
      <span className={`text-[15px] ${HERO_MUTED}`}>Presupuesto de {longMonth(plan.mes)}</span>
      <span className="font-outfit text-[36px] font-extrabold leading-none tracking-[-0.02em]">{fmt(plan.total)}</span>
      <div aria-hidden className="mt-2.5 flex h-2.5 gap-0.5 overflow-hidden rounded-[5px] bg-[#2A4A6E]">
        {plan.total > 0 && partes.filter((p) => p.monto > 0).map((p) => <span key={p.label} className="block h-full" style={{ width: `${(p.monto / plan.total) * 100}%`, background: p.color }} />)}
      </div>
      <div className={`mt-1 flex flex-wrap justify-between gap-x-4 gap-y-1.5 text-[14px] ${HERO_MUTED}`}>
        {partes.map((p) => (
          <span key={p.label} className="flex items-center gap-1.5">
            <span aria-hidden className="h-2.5 w-2.5 rounded-[3px]" style={{ background: p.color }} />
            {p.label} <b className="font-outfit font-bold text-white">{fmt(p.monto)}</b>
          </span>
        ))}
      </div>
      {children}
    </section>
  )
}

/** Rubros esperados del mes; la barra compara unos con otros. */
export function RubrosDelMes({ rubros, fmt }: { rubros: { rubroId: string | null; nombre: string; monto: number }[]; fmt: Fmt }) {
  const max = Math.max(1, ...rubros.map((r) => r.monto))
  return (
    <ul className="flex flex-col gap-3 py-3">
      {rubros.map((r) => (
        <li key={r.rubroId ?? r.nombre} className="flex flex-col gap-1.5">
          <span className={`flex justify-between gap-3 text-[14px] ${TEXT_STRONG}`}>
            <span className="min-w-0 [overflow-wrap:anywhere]">{r.nombre}</span>
            <b className="flex-none font-outfit font-bold">{fmt(r.monto)}</b>
          </span>
          <ProgressBar ratio={r.monto / max} color={EVENTOS} />
        </li>
      ))}
    </ul>
  )
}
