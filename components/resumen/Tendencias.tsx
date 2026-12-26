'use client';

// "Comparado con…" de Cómo te fue: los últimos meses, con su propio selector
// Todo · Normal · Eventos si alguno tuvo gasto de eventos.

import { useState } from 'react';
import { NotaEventos, SelectorVista } from '@/components/eventos/SelectorVista';
import type { MonthTotals } from '@/lib/como-te-fue';
import type { Tendencia } from '@/lib/eventos/tendencia';
import type { Vista } from '@/lib/eventos/vista';
import { BucketsChart, EventosChart, FixedVarChart } from './Graficas';

export function Tendencias({ series, datos, fixedNames, variableNames, fmt }: {
  series: MonthTotals[];
  datos: Tendencia;
  fixedNames: string[];
  variableNames: string[];
  fmt: (n: number, o?: { compact?: boolean }) => string;
}) {
  const [elegida, setElegida] = useState<Vista>('todo');
  const [eventoId, setEventoId] = useState<string | null>(null);
  const vista: Vista = datos.mostrar ? elegida : 'todo';
  const evento = datos.eventos.find((e) => e.id === eventoId) ?? null;
  const normal = vista === 'normal';
  return (
    <>
      {datos.mostrar && (
        <div className="mt-3 flex flex-col gap-2.5">
          <SelectorVista vista={vista} onVista={(v) => { setElegida(v); setEventoId(null); }} eventos={datos.eventos} eventoId={evento?.id ?? null} onEvento={setEventoId} />
          {vista === 'todo' && <NotaEventos eventos={datos.gastadoEventos} normal={datos.gastadoNormal} fmt={fmt} className="px-1" />}
        </div>
      )}
      {vista === 'eventos' ? (
        <EventosChart
          meses={datos.meses}
          porMes={evento?.porMes ?? datos.eventosPorMes}
          eventos={evento ? [evento] : datos.eventos}
          fmt={fmt}
        />
      ) : (
        <>
          <BucketsChart series={normal ? datos.normal : series} eventosPorMes={normal ? datos.eventosPorMes : undefined} fmt={fmt} />
          <FixedVarChart series={normal ? datos.normal : series} fixedNames={fixedNames} variableNames={variableNames} fmt={fmt} />
        </>
      )}
    </>
  );
}
