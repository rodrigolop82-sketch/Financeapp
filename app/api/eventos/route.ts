import { NextResponse } from 'next/server'
import { householdContext } from '@/lib/server/household-context'
import { isPremium } from '@/lib/plans'
import { parseNuevoEvento, puedeCrearEvento } from '@/lib/eventos'

export const dynamic = 'force-dynamic'

// Crear un evento (o su borrador) con sus rubros y meses. Pasa por aquí (y no
// por el cliente) para revisar que sea Premium: Eventos es parte de Premium.
export async function POST(request: Request) {
  const ctx = await householdContext({ write: true })
  if (ctx instanceof NextResponse) return ctx
  const parsed = parseNuevoEvento(await request.json().catch(() => null))
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const v = parsed.value

  if (!puedeCrearEvento(isPremium(ctx.plan.plan))) {
    return NextResponse.json({ error: 'premium', limit: true }, { status: 402 })
  }

  const { data, error } = await ctx.admin.from('eventos').insert({
    household_id: ctx.householdId, created_by: ctx.userId, tipo: v.tipo, nombre: v.nombre, fecha_inicio: v.fechaInicio,
    personas: v.personas, presupuesto_total: v.total, borrador: v.borrador,
    sumar_al_plan: v.sumarAlPlan, avisar_80: v.avisar80, familia_asocia: v.familiaAsocia,
  }).select('id').single()
  if (error || !data) return NextResponse.json({ error: 'No se pudo crear el evento' }, { status: 500 })

  if (v.rubros.length > 0) {
    const { error: rErr } = await ctx.admin.rpc('guardar_evento_rubros', { p_evento: data.id, p_rubros: v.rubros, p_total: v.total })
    if (rErr) {
      await ctx.admin.from('eventos').delete().eq('id', data.id)
      return NextResponse.json({ error: 'No se pudo crear el evento' }, { status: 500 })
    }
  }
  return NextResponse.json({ ok: true, id: data.id }, { status: 201 })
}
