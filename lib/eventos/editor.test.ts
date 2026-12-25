import { describe, expect, it } from 'vitest'
import { agregarMes, aPlantilla, cambiarMes, cambiarMonto, cambiarPct, mesesParaElegir, moverMes, paraGuardar, pctDelTotal, quitarMes, restablecer } from './editor'
import { mesCargado, mesCorto, mesesSeguidos, porVenir, revisar, textoRevision } from './estado'
import { calendario } from './plan'
import { PLANTILLAS, leerPlantilla, plantillaDe, rubrosDePlantilla } from './plantillas'
import type { Rubro } from './rubros'

const FECHA = '2027-07-12'
const suma = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100
const vacacion = (total = 40000, fecha: string | null = FECHA, hoy = '2026-10') =>
  rubrosDePlantilla(plantillaDe('vacacion').rubros, total, fecha, hoy).map((r, i): Rubro => ({ id: `r${i}`, ...r }))
const porMes = (rs: Rubro[]) => Object.fromEntries(calendario({ fechaInicio: FECHA, rubros: rs }, {}).map((c) => [c.mes, c.planeado]))
const cuadra = (r: Rubro) => expect(suma(r.meses.map((m) => m.monto))).toBe(r.presupuesto)

describe('plantillas', () => {
  it('las seis, con porcentajes que suman 100 y un solo Imprevistos', () => {
    expect(PLANTILLAS.map((p) => p.tipo)).toEqual(['vacacion', 'boda', 'graduacion', 'comunion', 'cumpleanos', 'otro'])
    for (const p of PLANTILLAS.slice(0, -1)) {
      expect(suma(p.rubros.map((r) => r.pct)), p.tipo).toBe(100)
      expect(p.rubros.filter((r) => r.imprevistos)).toHaveLength(1)
      for (const r of p.rubros) expect(suma(r.meses.map((m) => m.pct)), r.nombre).toBe(100)
    }
    expect(plantillaDe('raro').tipo).toBe('otro')
  })
  it('vacación de Q40,000 reparte como el diseño', () => {
    expect(porMes(vacacion())).toEqual({ '2026-10': 15500, '2027-05': 7700, '2027-06': 3100, '2027-07': 13700 })
  })
  it('montos y meses cuadran con cualquier total', () => {
    for (const p of PLANTILLAS) for (const t of [100, 999.99, 12345.67]) {
      const rs = rubrosDePlantilla(p.rubros, t, '2027-02-10', '2026-12')
      if (rs.length) expect(suma(rs.map((r) => r.presupuesto))).toBe(t)
      rs.forEach((r) => cuadra({ id: 'x', ...r }))
    }
  })
  it('los meses que ya pasaron van al actual; un evento pasado, a su mes; sin fecha, sin meses', () => {
    expect(vacacion(40000, FECHA, '2027-06')[1].meses).toEqual([{ mes: '2027-06', monto: 11200 }])
    expect(vacacion(40000, FECHA, '2027-09').every((r) => r.meses.every((m) => m.mes === '2027-07'))).toBe(true)
    expect(vacacion(40000, null).every((r) => r.meses.length === 0)).toBe(true)
  })
  it('guardar como mi plantilla y volver a usarla da lo mismo', () => {
    const copia = leerPlantilla(JSON.parse(JSON.stringify(aPlantilla(vacacion(), FECHA))))
    expect(rubrosDePlantilla(copia, 40000, FECHA, '2026-10')).toEqual(vacacion().map(({ id, ...r }) => { void id; return r }))
    expect(leerPlantilla([{ nombre: ' ' }, { nombre: 'A', pct: 'x' }, null])).toEqual([{ nombre: 'A', pct: 0, meses: [] }])
    expect(leerPlantilla({})).toEqual([])
  })
})

describe('editar rubros', () => {
  it('subir un rubro rebaja Imprevistos solo si está activo', () => {
    const con = cambiarMonto(vacacion(), 'r0', 13000, 40000, true)
    expect(con[7].presupuesto).toBe(1800)
    expect(suma(con.map((r) => r.presupuesto))).toBe(40000)
    expect(cambiarMonto(vacacion(), 'r0', 13000, 40000, false)[7].presupuesto).toBe(2800)
    con.forEach(cuadra)
  })
  it('porcentajes: los centavos que sobran los toma el rubro', () => {
    const rs: Rubro[] = [{ id: 'a', nombre: 'A', presupuesto: 66.67, meses: [] }, { id: 'b', nombre: 'B', presupuesto: 0, meses: [] }]
    expect(cambiarPct(rs, 'b', 33.3, 100.01, false)[1].presupuesto).toBe(33.34)
    expect(cambiarPct(rs, 'b', 10, 100, false)[1].presupuesto).toBe(10)
    expect(pctDelTotal(12345, 40000)).toBe(30.9)
    expect(pctDelTotal(5, 0)).toBe(0)
  })
  it('los meses siempre suman el rubro', () => {
    const h = vacacion()[1]
    const a = cambiarMes(h, '2026-10', 5000, FECHA)
    expect(a.meses.map((m) => m.monto)).toEqual([5000, 6200])
    expect(cambiarMes(h, '2026-10', 99999, FECHA).meses.map((m) => m.monto)).toEqual([11200, 0])
    const tres = cambiarMes(agregarMes(h, '2027-01', FECHA), '2027-01', 9000, FECHA)
    expect(tres.meses.map((m) => m.monto)).toEqual([2200, 9000, 0])
    for (const r of [a, tres, quitarMes(tres, '2027-01', FECHA), moverMes(h, '2026-10', '2027-05', FECHA)]) cuadra(r)
    expect(quitarMes(h, '2026-10', FECHA).meses).toEqual([{ mes: '2027-05', monto: 11200 }])
  })
  it('un rubro sin meses parte del mes del evento', () => {
    const r: Rubro = { id: 'a', nombre: 'A', presupuesto: 100, meses: [] }
    expect(agregarMes(r, '2027-01', FECHA).meses).toEqual([{ mes: '2027-01', monto: 0 }, { mes: '2027-07', monto: 100 }])
    expect(agregarMes(r, '2027-01', null).meses).toEqual([{ mes: '2027-01', monto: 100 }])
    expect(quitarMes(r, '2027-07', FECHA)).toBe(r)
  })
  it('restablecer conserva los rubros con el mismo nombre', () => {
    let n = 0
    const out = restablecer([{ id: 'viejo', nombre: 'vuelos ', presupuesto: 1, meses: [] }], rubrosDePlantilla(plantillaDe('vacacion').rubros, 100, FECHA, '2026-10'), () => `n${++n}`)
    expect(out.map((r) => r.id).slice(0, 2)).toEqual(['viejo', 'n1'])
  })
  it('para guardar: id solo si existe y sin meses en cero', () => {
    const r: Rubro = { id: 'a', nombre: ' A  b ', presupuesto: 10, meses: [{ mes: '2027-01', monto: 0 }, { mes: '2027-02', monto: 10 }] }
    expect(paraGuardar([r], new Set())).toEqual([{ nombre: 'A b', presupuesto: 10, imprevistos: false, meses: [{ mes: '2027-02', monto: 10 }] }])
    expect(paraGuardar([r], new Set(['a']))[0]).toMatchObject({ id: 'a' })
  })
  it('meses para elegir: del actual hasta después del evento, más los usados', () => {
    const ms = mesesParaElegir('2026-10', FECHA, ['2026-08'])
    expect([ms[0], ms[1], ms[ms.length - 1]]).toEqual(['2026-08', '2026-10', '2027-09'])
    expect(mesesParaElegir('2026-10', '2028-12-01', []).at(-1)).toBe('2029-01')
  })
})

describe('estado del evento', () => {
  const fmt = (n: number) => `Q ${n}`
  const rs: Rubro[] = ['Banquete', 'Invitaciones', 'Pastel'].map((nombre, i) => ({ id: `r${i}`, nombre, presupuesto: 100, meses: [] }))
  const t = (g: number[]) => textoRevision(revisar(rs, 300, Object.fromEntries(g.map((x, i) => [`r${i}`, { '2026-10': x }]))), fmt)
  it('por revisar cuando un rubro o el total se pasan', () => {
    expect(t([100, 50])).toBeNull()
    expect(t([110])).toBe('Banquete va Q 10 sobre lo planeado')
    expect(t([110, 105])).toBe('Banquete e Invitaciones van Q 15 sobre lo planeado')
    expect(t([110, 105, 101])).toBe('3 rubros van Q 16 sobre lo planeado')
    expect(textoRevision(revisar(rs, 50, { r0: { '2026-10': 80 } }), fmt)).toBe('Te pasaste Q 30 del total')
  })
  it('lo que viene descuenta lo gastado este mes y lo adelantado', () => {
    const e = { rubros: vacacion(), fechaInicio: FECHA, reajustarMeses: true }
    expect(porVenir(e, { r0: { '2026-10': 11400 }, r1: { '2026-10': 4500 } }, '2026-10').slice(0, 2).map((m) => [m.mes, m.monto]))
      .toEqual([['2026-10', 600], ['2027-05', 6700]])
  })
  it('calendario seguido y mes más cargado', () => {
    const cal = calendario({ fechaInicio: FECHA, rubros: vacacion() }, {})
    expect(mesesSeguidos(cal)).toHaveLength(10)
    expect(mesesSeguidos([])).toEqual([])
    expect(mesCargado(cal, '2026-10')).toEqual({ mes: '2027-07', monto: 13700, pct: 34 })
    expect(mesCargado(cal, '2027-07')).toBeNull()
    expect(mesCorto('2026-10', true)).toBe('Oct 2026')
  })
})
