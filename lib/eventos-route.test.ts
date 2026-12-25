import { describe, it, expect, vi, beforeEach } from 'vitest'

const { state } = vi.hoisted(() => ({
  state: { plan: 'free', activos: 0, inserted: [] as { table: string; rows: unknown }[], archived: '2026-10-01T00:00:00Z' as string | null, borrador: true, rpcFalla: false, deleted: 0, updated: [] as unknown[] },
}))

vi.mock('@/lib/server/household-context', () => ({
  householdContext: async () => ({
    userId: 'u1', householdId: 'hh1', plan: { plan: state.plan, access: 'full' },
    admin: {
      rpc: (fn: string, args: unknown) => { state.inserted.push({ table: fn, rows: args }); return Promise.resolve({ error: state.rpcFalla ? { message: 'x' } : null }) },
      from: (table: string) => {
        const chain: Record<string, unknown> = {}
        const self = () => chain
        Object.assign(chain, {
          select: (_c: string, opts?: { head?: boolean }) => (opts?.head ? { eq: () => ({ is: () => Promise.resolve({ count: state.activos }) }) } : chain),
          eq: self, is: self,
          maybeSingle: () => Promise.resolve({ data: { id: 'e1', archived_at: state.archived, borrador: state.borrador } }),
          insert: (rows: unknown) => {
            state.inserted.push({ table, rows })
            return { select: () => ({ single: () => Promise.resolve({ data: { id: 'e1' }, error: null }) }), then: (f: (v: unknown) => void) => f({ error: null }) }
          },
          update: (v: unknown) => { state.updated.push(v); return { eq: () => ({ eq: () => Promise.resolve({ error: null }) }) } },
          delete: () => ({ eq: () => { state.deleted++; return Promise.resolve({ error: null }) } }),
        })
        return chain
      },
    },
  }),
}))

import { POST } from '@/app/api/eventos/route'
import { PATCH, PUT } from '@/app/api/eventos/[id]/route'

const post = (body: unknown) => POST(new Request('http://x/api/eventos', { method: 'POST', body: JSON.stringify(body) }))
const patch = (body: unknown) => PATCH(new Request('http://x/api/eventos/e1', { method: 'PATCH', body: JSON.stringify(body) }), { params: { id: 'e1' } })

const put = (body: unknown) => PUT(new Request('http://x/api/eventos/e1', { method: 'PUT', body: JSON.stringify(body) }), { params: { id: 'e1' } })
const boda = {
  tipo: 'boda', nombre: 'Boda', fechaInicio: '2027-02-01', total: 1500, familiaAsocia: false,
  rubros: [{ nombre: 'Lugar', presupuesto: 1500, meses: [{ mes: '2027-01', monto: 1500 }] }],
}

beforeEach(() => { state.plan = 'free'; state.activos = 0; state.inserted = []; state.archived = '2026-10-01T00:00:00Z'; state.borrador = true; state.rpcFalla = false; state.deleted = 0; state.updated = [] })

describe('POST /api/eventos', () => {
  it('Premium crea el evento y guarda rubros y meses juntos', async () => {
    state.plan = 'premium'
    expect((await post(boda)).status).toBe(201)
    expect(state.inserted[0]).toMatchObject({ table: 'eventos', rows: { household_id: 'hh1', presupuesto_total: 1500, borrador: false, familia_asocia: false } })
    expect(state.inserted[1]).toEqual({ table: 'guardar_evento_rubros', rows: {
      p_evento: 'e1', p_total: 1500, p_rubros: [{ nombre: 'Lugar', presupuesto: 1500, imprevistos: false, meses: [{ mes: '2027-01', monto: 1500 }] }],
    } })
  })
  it('si fallan los rubros, no queda un evento a medias', async () => {
    state.plan = 'premium'
    state.rpcFalla = true
    expect((await post(boda)).status).toBe(500)
    expect(state.deleted).toBe(1)
  })
  it('Gratis: 402 y no crea nada, aunque no tenga eventos', async () => {
    state.activos = 0
    const res = await post(boda)
    expect(res.status).toBe(402)
    expect(state.inserted).toEqual([])
  })
  it('Premium crea aunque tenga varios activos', async () => {
    state.plan = 'premium'
    state.activos = 3
    expect((await post(boda)).status).toBe(201)
  })
  it('datos inválidos: 400', async () => {
    state.plan = 'premium'
    expect((await post({ tipo: 'boda', nombre: '' })).status).toBe(400)
  })
})

describe('PATCH /api/eventos/[id]', () => {
  it('reactivar en Premium: 200', async () => {
    state.plan = 'premium'
    expect((await patch({ archivado: false })).status).toBe(200)
  })
  it('reactivar en Gratis: 402', async () => {
    expect((await patch({ archivado: false })).status).toBe(402)
  })
  it('terminar siempre se puede, también en Gratis', async () => {
    state.archived = null
    expect((await patch({ archivado: true })).status).toBe(200)
  })
  it('sin archivado booleano: 400', async () => {
    expect((await patch({})).status).toBe(400)
  })
})

describe('PUT /api/eventos/[id] (continuar un borrador)', () => {
  it('Premium lo convierte en evento', async () => {
    state.plan = 'premium'
    expect((await put(boda)).status).toBe(200)
    expect(state.updated[0]).toMatchObject({ borrador: false, nombre: 'Boda' })
  })
  it('Gratis: 402; evento ya creado: 409; ninguno cambia nada', async () => {
    expect((await put(boda)).status).toBe(402)
    state.plan = 'premium'
    state.borrador = false
    expect((await put(boda)).status).toBe(409)
    expect([state.inserted, state.updated]).toEqual([[], []])
  })
  it('si fallan los rubros sigue siendo borrador', async () => {
    state.plan = 'premium'
    state.rpcFalla = true
    expect((await put(boda)).status).toBe(500)
    expect(state.updated).toEqual([])
  })
})
