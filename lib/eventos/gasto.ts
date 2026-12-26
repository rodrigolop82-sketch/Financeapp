// ¿Este movimiento es un gasto de un evento? Lo usan todas las cuentas que
// comparan contra el plan habitual (topes, "Hoy puedes gastar", presupuesto).

export interface TxConEvento {
  type?: string | null
  evento_concepto_id?: string | null
}

export function esDeEvento(tx: TxConEvento): boolean {
  return tx.type !== 'income' && !!tx.evento_concepto_id
}

/** Los movimientos del día a día: sin los gastos de eventos (los ingresos se quedan). */
export function sinEventos<T extends TxConEvento>(txs: T[]): T[] {
  return txs.filter((t) => !esDeEvento(t))
}

/** "Q 486", o "Q 486 en {tu} día a día y Q 1,386 en eventos" para los avisos. */
export function gastoSeparado(normal: number, eventos: number, fmt: (n: number) => string, de: 'tu' | 'su' = 'tu'): string {
  return eventos > 0 ? `${fmt(normal)} en ${de} día a día y ${fmt(eventos)} en eventos` : fmt(normal)
}
