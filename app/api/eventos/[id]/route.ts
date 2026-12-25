import { NextResponse } from 'next/server'
import { householdContext } from '@/lib/server/household-context'
import { isPremium } from '@/lib/plans'
import { parseNuevoEvento, puedeCrearEvento } from '@/lib/eventos'

export const dynamic = 'force-dynamic'

// Terminar (archivar) o reactivar un evento: { archivado: boolean }.
// Reactivar es solo de Premium; terminar siempre se puede.
export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  const ctx = await householdContext({ write: true })
  if (ctx instanceof NextResponse) return ctx
  const body = await request.json().catch(() => null) as { archivado?: unknown } | null
  if (typeof body?.archivado !== 'boolean') return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })

  const { data: ev } = await ctx.admin.from('eventos').select('id, archived_at')
    .eq('id', params.id).eq('household_id', ctx.householdId).maybeSingle()
  if (!ev) return NextResponse.json({ error: 'No encontramos ese evento' }, { status: 404 })

  if (!body.archivado && ev.archived_at && !puedeCrearEvento(isPremium(ctx.plan.plan))) {
    return NextResponse.json({ error: 'premium', limit: true }, { status: 402 })
  }
  const now = new Date().toISOString()
  const { error } = await ctx.admin.from('eventos')
    .update({ archived_at: body.archivado ? (ev.archived_at ?? now) : null, updated_at: now })
    .eq('id', ev.id).eq('household_id', ctx.householdId)
  if (error) return NextResponse.json({ error: 'No se pudo guardar' }, { status: 500 })
  return NextResponse.json({ ok: true })
}

// Continuar un borrador: lo guarda otra vez como borrador o crea el evento.
// Un borrador no tiene gastos, así que sus rubros se reemplazan completos.
export async function PUT(request: Request, { params }: { params: { id: string } }) {
  const ctx = await householdContext({ write: true })
  if (ctx instanceof NextResponse) return ctx
  const parsed = parseNuevoEvento(await request.json().catch(() => null))
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const v = parsed.value
  if (!puedeCrearEvento(isPremium(ctx.plan.plan))) {
    return NextResponse.json({ error: 'premium', limit: true }, { status: 402 })
  }

  const { data: ev } = await ctx.admin.from('eventos').select('id, borrador')
    .eq('id', params.id).eq('household_id', ctx.householdId).maybeSingle()
  if (!ev) return NextResponse.json({ error: 'No encontramos ese borrador' }, { status: 404 })
  if (!ev.borrador) return NextResponse.json({ error: 'Este evento ya fue creado' }, { status: 409 })

  // Los rubros primero: si algo falla, sigue siendo un borrador.
  const { error: rErr } = await ctx.admin.rpc('guardar_evento_rubros', { p_evento: ev.id, p_rubros: v.rubros, p_total: v.total })
  if (rErr) return NextResponse.json({ error: 'No se pudo guardar' }, { status: 500 })
  const { error } = await ctx.admin.from('eventos').update({
    tipo: v.tipo, nombre: v.nombre, fecha_inicio: v.fechaInicio, fecha_fin: null, personas: v.personas, borrador: v.borrador,
    sumar_al_plan: v.sumarAlPlan, avisar_80: v.avisar80, familia_asocia: v.familiaAsocia, updated_at: new Date().toISOString(),
  }).eq('id', ev.id).eq('household_id', ctx.householdId)
  if (error) return NextResponse.json({ error: 'No se pudo guardar' }, { status: 500 })
  return NextResponse.json({ ok: true, id: ev.id })
}
