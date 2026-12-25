'use client'

// Pantalla de Eventos para el plan Gratis sin eventos: qué es, qué incluye y
// una muestra con datos de ejemplo.

import { useState } from 'react'
import Link from 'next/link'
import { CARD } from '@/components/resumen/ctf-ui'
import { BADGE_WARN, LINK_TEXT, SheetHeader } from '@/components/layout/Pantalla'
import { PRIMARY_BUTTON, TEXT_MUTED, TEXT_STRONG, TILE_BG } from '@/components/movimientos/ui'
import { BottomSheet } from '@/components/transactions/BottomSheet'
import { PremiumCheck } from '@/components/premium/PremiumSheet'
import { addMonths } from '@/lib/como-te-fue'
import { PLANTILLAS, plantillaDe } from '@/lib/eventos'
import type { Evento } from '@/lib/eventos-data'
import { calendario } from '@/lib/eventos/plan'
import { rubrosDePlantilla } from '@/lib/eventos/plantillas'
import { ejecucion } from '@/lib/eventos/rubros'
import { CalendarioEvento, EventoCard } from './ui'

const INCLUYE = [
  'Plantillas listas para cada tipo de evento',
  'Mes de gasto por rubro, para saber cuándo pesa',
  'Rubros y montos que tú ajustas a tu medida',
  'Gastos del evento compartidos con tu familia (plan Familiar)',
]

/** Vacación de Q 40,000 dentro de 9 meses, con los vuelos y el anticipo ya pagados. */
function ejemplo(today: string): Evento {
  const mes = today.slice(0, 7)
  const fecha = `${addMonths(mes, 9)}-12`
  const rubros = rubrosDePlantilla(plantillaDe('vacacion').rubros, 40000, fecha, mes).map((r, i) => ({ id: `r${i}`, ...r }))
  return {
    id: 'ejemplo', householdId: '', comercios: {}, tipo: 'vacacion', nombre: 'Vacaciones en familia', fechaInicio: fecha, fechaFin: null, personas: 4, goalId: null,
    archivedAt: null, mesTerminado: null, borrador: false, sumarAlPlan: true, avisar80: true, familiaAsocia: true, reajustarMeses: true,
    ajustarImprevistos: true, rubros, gastado: { r0: { [mes]: 11400 }, r1: { [mes]: 3500 } }, total: 40000, ejecucion: ejecucion(40000, 14900),
  }
}

export function BloqueoEventos({ today, fmt, family }: { today: string; fmt: (n: number) => string; family: boolean }) {
  const [muestra, setMuestra] = useState(false)
  const demo = ejemplo(today)
  return (
    <div className="mt-3.5 flex flex-col gap-5">
      <section className={`flex flex-col gap-3 p-5 ${CARD}`}>
        <p aria-hidden className="flex gap-2.5">
          {PLANTILLAS.slice(0, 4).map((p) => <span key={p.tipo} className={`flex h-11 w-11 items-center justify-center rounded-xl text-[22px] ${TILE_BG}`}>{p.emoji}</span>)}
        </p>
        <h2 className={`font-serif text-[27px] leading-[1.15] ${TEXT_STRONG}`}>Planea los momentos grandes sin sustos</h2>
        <p className={`text-[15px] leading-[1.5] [text-wrap:pretty] ${TEXT_MUTED}`}>
          Vacaciones, bodas, graduaciones, primeras comuniones. Un presupuesto propio para cada evento, con los meses de gasto que tú defines.
        </p>
      </section>
      <ul className="flex flex-col gap-3 px-1">
        {INCLUYE.map((t) => (
          <li key={t} className={`flex items-start gap-3 text-[15px] leading-[1.4] ${TEXT_STRONG}`}><PremiumCheck />{t}</li>
        ))}
      </ul>
      <div className="flex flex-col items-center gap-3">
        <span className={BADGE_WARN}>👑 Incluido en Premium y Familiar</span>
        <Link href={family ? '/planes?tier=family&from=eventos' : '/planes?from=eventos'} className={`flex items-center justify-center ${PRIMARY_BUTTON}`}>Ver planes Premium</Link>
        <button type="button" onClick={() => setMuestra(true)} className={`h-11 text-[15px] font-semibold ${LINK_TEXT}`}>Ver cómo se ve</button>
      </div>
      <BottomSheet themed open={muestra} onClose={() => setMuestra(false)} label="Ejemplo de un evento">
        <div className="flex flex-col gap-4 overflow-y-auto px-5 pb-[calc(24px+env(safe-area-inset-bottom))] pt-2 [&>*]:shrink-0">
          <SheetHeader emoji="👀" title="Así se ve un evento" subtitle="Es un ejemplo, no son datos tuyos" />
          <EventoCard evento={demo} today={today} fmt={fmt} />
          <div className={`p-4 ${CARD}`}>
            <p className={`mb-3 text-[15px] font-bold ${TEXT_STRONG}`}>Cuánto pesa cada mes</p>
            <CalendarioEvento meses={calendario(demo, demo.gastado)} mesActual={today.slice(0, 7)} fmt={fmt} />
          </div>
          <button type="button" onClick={() => setMuestra(false)} className={PRIMARY_BUTTON}>Entendido</button>
        </div>
      </BottomSheet>
    </div>
  )
}
