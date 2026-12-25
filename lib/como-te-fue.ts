// Datos de "Cómo te fue" (/resumen): totales por mes, gasto por tope,
// lo que salió bien / lo que se pasó y las gráficas de 6 meses. Puro (sin
// React ni Supabase) para probarlo con vitest.
//
// Ingresos, gasto y ahorro salen de lib/metricas-mes (la misma cuenta que el
// puntaje, Movimientos y Cerrar el mes):
// - "Gastaste" = Lo básico + Gustos + sin categoría + intereses de deudas.
// - Lo que va a Ahorro y deudas no es gasto; se muestra aparte.
// - "Ingresos recibidos" = movimientos type='income' del mes.
// - "Ahorro" = ingresos − gastaste. Sin ingresos registrados no hay ahorro.

import { sinEventos } from './eventos/gasto';
import {
  categoryPlan, planSummary, subMonthly, type PlanCategory, type PlanIncome, type PlanSubItem,
} from './plan-del-mes';
import {
  buildRecommendations, CAP_KEYS, categoryCapKeys, planByCapKey, planOverCaps,
  type CapGroupInput, type CapKey, type CapOk, type ExpenseKind, type PlanItem, type RecommendationResult,
} from './recomendaciones';
import { destinoDe, metricasMes, type InteresesDeuda } from './metricas-mes';

export interface CtfCategory extends PlanCategory {
  icon?: string | null;
  parent_category_id?: string | null;
  cap_key?: string | null;
  archived_at?: string | null;
}

export interface CtfTx {
  id: string;
  category_id: string | null;
  budget_sub_item_id?: string | null;
  amount: number | string;
  type: 'expense' | 'income';
  date: string;
  description?: string | null;
  /** Columna heredada: identifica pagos a deudas sin categoría. */
  transaction_type?: string | null;
  /** Rubro del evento al que pertenece el gasto. */
  evento_concepto_id?: string | null;
}

const SHORT = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const LONG = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

export function addMonths(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** 'Sep' para '2026-09'. */
export function shortMonth(month: string): string {
  return SHORT[Number(month.split('-')[1]) - 1] ?? '';
}

/** "Septiembre", o "Septiembre 2025" si no es del año de `current`. */
export function monthTitle(month: string, current: string): string {
  const name = longMonth(month).replace(/^./, (c) => c.toUpperCase());
  return month.slice(0, 4) === current.slice(0, 4) ? name : `${name} ${month.slice(0, 4)}`;
}

/** 'septiembre' para '2026-09'. */
export function longMonth(month: string): string {
  return LONG[Number(month.split('-')[1]) - 1] ?? '';
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// ── Fijo / variable ──────────────────────────────────

/** Un movimiento "es" una parte si su monto está a ±10 % del de la parte. */
export const PART_MATCH_TOLERANCE = 0.1;

/**
 * ¿Un gasto es fijo? Devuelve la parte fija del gasto, de 0 a 1:
 * · Con parte asignada: el `is_fixed` de esa parte.
 * · Sin parte, en una categoría sin partes: su `pace_mode`.
 * · Sin parte, en una categoría con partes todas fijas o todas variables: esa.
 * · Sin parte, en una categoría MEZCLADA (p. ej. colegiaturas fijas + útiles
 *   variables): si el monto se parece al de una sola parte, esa parte; si no,
 *   se reparte según lo que el plan tiene como fijo en la categoría. Antes,
 *   todo se iba a variables y una colegiatura sin parte salía variable.
 */
export function fixedResolver(categories: CtfCategory[], subs: PlanSubItem[]) {
  const subFixed = new Map(subs.map((s) => [s.id, !!s.is_fixed]));
  const partsOf = new Map<string, PlanSubItem[]>();
  for (const s of subs) partsOf.set(s.category_id, [...(partsOf.get(s.category_id) ?? []), s]);
  const catShare = new Map<string, number>();
  for (const c of categories) {
    const own = partsOf.get(c.id) ?? [];
    if (own.length === 0) { catShare.set(c.id, c.pace_mode === 'fixed' ? 1 : 0); continue; }
    const total = own.reduce((t, s) => t + subMonthly(s), 0);
    const fixedPlan = own.filter((s) => s.is_fixed).reduce((t, s) => t + subMonthly(s), 0);
    // Sin montos en el plan, cuenta cada parte por igual.
    catShare.set(c.id, total > 0 ? fixedPlan / total : own.filter((s) => s.is_fixed).length / own.length);
  }
  const near = (amount: number, ref: number) => ref > 0 && Math.abs(amount - ref) / ref <= PART_MATCH_TOLERANCE;

  const share = (t: Pick<CtfTx, 'category_id' | 'budget_sub_item_id'> & { amount?: number | string }): number => {
    if (t.budget_sub_item_id && subFixed.has(t.budget_sub_item_id)) return subFixed.get(t.budget_sub_item_id)! ? 1 : 0;
    if (!t.category_id) return 0;
    const base = catShare.get(t.category_id) ?? 0;
    if (base === 0 || base === 1) return base;
    const amount = Number(t.amount);
    if (Number.isFinite(amount) && amount > 0) {
      const hits = (partsOf.get(t.category_id) ?? []).filter((s) => near(amount, Number(s.amount)) || near(amount, subMonthly(s)));
      const kinds = new Set(hits.map((s) => !!s.is_fixed));
      if (kinds.size === 1) return kinds.has(true) ? 1 : 0;
    }
    return base;
  };

  return {
    /** Parte fija del plan de la categoría (0 a 1). */
    categoryShare: (id: string | null) => (id ? catShare.get(id) ?? 0 : 0),
    /** La categoría es mayormente fija según su plan. */
    category: (id: string | null) => (id ? (catShare.get(id) ?? 0) >= 0.5 : false),
    /** Parte fija del gasto (0 a 1). */
    share,
    /** Compatibilidad: ¿el gasto es mayormente fijo? */
    tx: (t: Pick<CtfTx, 'category_id' | 'budget_sub_item_id'> & { amount?: number | string }) => share(t) >= 0.5,
  };
}

// ── Totales por mes ──────────────────────────────────

export interface MonthTotals {
  month: string;
  income: number;
  /** Hay ingresos registrados en el mes. */
  hasIncome: boolean;
  /** Lo básico + sin categoría + intereses de deudas. */
  needs: number;
  wants: number;
  /** Lo que se fue a Ahorro y deudas: apartado + abonos a deudas (no es gasto). */
  savingsBucket: number;
  /** Categorías de Ahorro y deudas con movimientos, de mayor a menor. */
  savingsNames: string[];
  /** "Gastaste": needs + wants. */
  spent: number;
  fixed: number;
  variable: number;
  /** Ahorro del mes: income − spent; null sin ingresos registrados. */
  saved: number | null;
  /** El mes tiene algún movimiento. */
  hasData: boolean;
}

export function monthTotals(
  txs: CtfTx[],
  months: string[],
  categories: CtfCategory[],
  isFixedTx: (t: CtfTx) => boolean | number,
  intereses?: InteresesDeuda,
): MonthTotals[] {
  const bucketOf = new Map(categories.map((c) => [c.id, c.bucket]));
  const nameOf = new Map(categories.map((c) => [c.id, c.name]));
  return months.map((month) => {
    const m = metricasMes(txs, month, categories, intereses);
    // Fijos / variables: reparte el gasto; los intereses de deudas son fijos.
    let fixed = m.intereses;
    let variable = 0;
    const bySaving = new Map<string, number>();
    for (const tx of txs) {
      if (!tx.date.startsWith(month)) continue;
      const amt = Number(tx.amount) || 0;
      const destino = destinoDe(tx, bucketOf, intereses);
      if (destino === 'basico' || destino === 'gustos') {
        const f = Number(isFixedTx(tx));
        fixed += amt * f;
        variable += amt * (1 - f);
      } else if (destino === 'apartado') {
        const name = nameOf.get(tx.category_id!) ?? '';
        bySaving.set(name, (bySaving.get(name) ?? 0) + amt);
      }
    }
    if (m.abonosDeuda > 0) bySaving.set('Pagos a deudas', (bySaving.get('Pagos a deudas') ?? 0) + m.abonosDeuda);
    return {
      month,
      income: m.ingresos,
      hasIncome: m.tieneIngresos,
      needs: m.basico,
      wants: m.gustos,
      savingsBucket: round2(m.apartado + m.abonosDeuda),
      savingsNames: Array.from(bySaving).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k]) => k),
      spent: m.consumo,
      fixed: round2(fixed),
      variable: round2(variable),
      saved: m.ahorro,
      hasData: m.hayMovimientos,
    };
  });
}

/** Redondea porcentajes para que sumen 100 (mayor residuo). */
export function roundShares(values: number[]): number[] {
  const total = values.reduce((a, v) => a + Math.max(0, v), 0);
  if (!(total > 0)) return values.map(() => 0);
  const raw = values.map((v) => (Math.max(0, v) / total) * 100);
  const floor = raw.map(Math.floor);
  let left = 100 - floor.reduce((a, v) => a + v, 0);
  const order = raw.map((v, i) => [v - Math.floor(v), i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) { if (left <= 0) break; floor[i] += 1; left -= 1; }
  return floor;
}

/** Ahorro del mes (ingresos − gastaste); null sin ingresos registrados. */
export function monthSaved(t: MonthTotals): number | null {
  return t.saved;
}

/**
 * Lo que quedó sin mover: ahorro − lo que se fue a Ahorro y deudas. Negativo
 * si apartaste más de lo que te sobró. null sin ingresos registrados.
 */
export function monthLeftover(t: MonthTotals): number | null {
  return t.saved === null ? null : round2(t.saved - t.savingsBucket);
}

/**
 * Reparto del mes en Lo básico / Gustos / Ahorro sobre los ingresos. null
 * sin ingresos registrados (no se inventa un % de ahorro) o sin movimientos.
 */
export function bucketShares(t: MonthTotals): { needs: number; wants: number; savings: number } | null {
  if (t.saved === null) return null;
  const savings = Math.max(0, t.saved);
  if (!(t.needs + t.wants + savings > 0)) return null;
  const [needs, wants, sav] = roundShares([t.needs, t.wants, savings]);
  return { needs, wants, savings: sav };
}

/** % de ahorro del mes sobre los ingresos (null sin ingresos). */
export function savingsPct(t: MonthTotals): number | null {
  if (t.saved === null || !(t.income > 0)) return null;
  return Math.round((t.saved / t.income) * 100);
}

/** Fijos / variables en % del gasto del mes. */
export function fixedVarShares(t: MonthTotals): { fixed: number; variable: number } | null {
  if (!(t.spent > 0)) return null;
  const [fixed, variable] = roundShares([t.fixed, t.variable]);
  return { fixed, variable };
}

/** Meses de la gráfica: hasta 6 terminando en `month`, desde el primero con datos. */
export function chartMonths(month: string, earliest: string | null, n = 6): string[] {
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const m = addMonths(month, -i);
    if (!earliest || m >= earliest || m === month) out.push(m);
  }
  return out;
}

/** Subtítulo de "¿A dónde se va tu dinero?". */
export function bucketsInsight(series: MonthTotals[]): string {
  const withData = series.filter((t) => savingsPct(t) !== null);
  const last = series[series.length - 1];
  const lastPct = last ? savingsPct(last) : null;
  if (withData.length < 2 || lastPct === null) return 'Así se repartió tu dinero este mes. Lo sano: 50% lo básico, 30% gustos y 20% ahorro.';
  if (withData.every((t) => t.savingsBucket > 0)) {
    return `Apartaste para ahorro todos los meses. En ${longMonth(last.month)} llegaste a ${lastPct}%${lastPct >= 20 ? ': vas por buen camino.' : '; lo sano es 20%.'}`;
  }
  const first = withData[0];
  const firstPct = savingsPct(first)!;
  const n = series.length - series.indexOf(first);
  const wantsShare = (t: MonthTotals) => (t.income > 0 ? Math.round((t.wants / t.income) * 100) : 0);
  if (lastPct <= firstPct - 2) {
    const wantsUp = wantsShare(last) >= wantsShare(first) + 2;
    return `Tu ahorro bajó de ${firstPct}% a ${lastPct}% en ${n} meses${wantsUp ? ', mientras los gustos subieron' : ''}.`;
  }
  if (lastPct >= firstPct + 2) return `Tu ahorro subió de ${firstPct}% a ${lastPct}% en ${n} meses. Vas por buen camino.`;
  return `Tu ahorro se ha mantenido cerca de ${lastPct}% en ${n} meses.`;
}

/** Subtítulo de "Fijos vs variables". */
export function fixedVarInsight(series: MonthTotals[], fmt: (n: number) => string): string {
  const tail = 'Son los más fáciles de bajar; los fijos piden cambiar contratos, deudas o servicios.';
  const withSpend = series.filter((t) => t.spent > 0);
  const last = series[series.length - 1];
  if (withSpend.length < 2 || !last || !(last.spent > 0)) return `Los variables cambian según lo que hagas. ${tail}`;
  const first = withSpend[0];
  const diff = last.variable - first.variable;
  const since = longMonth(first.month);
  if (diff >= 100) return `Los variables subieron ${fmt(diff)} desde ${since}. ${tail}`;
  if (diff <= -100) return `Los variables bajaron ${fmt(-diff)} desde ${since}. ${tail}`;
  return `Tus variables se han mantenido estables desde ${since}. ${tail}`;
}

// ── Gasto por categoría y por tope ───────────────────

export interface CategorySpend {
  id: string;
  name: string;
  bucket: string;
  spent: number;
  fixedSpent: number;
  /** Gasto por parte (budget_sub_item_id) o '' si no tiene. */
  bySub: Record<string, number>;
}

/** Gasto del mes por categoría (solo Lo básico y Gustos). */
export function spendByCategory(
  txs: CtfTx[],
  month: string,
  categories: CtfCategory[],
  isFixedTx: (t: CtfTx) => boolean | number,
): Record<string, CategorySpend> {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const out: Record<string, CategorySpend> = {};
  for (const tx of txs) {
    if (tx.type !== 'expense' || !tx.date.startsWith(month) || !tx.category_id) continue;
    const c = byId.get(tx.category_id);
    if (!c || (c.bucket !== 'needs' && c.bucket !== 'wants')) continue;
    const row = out[c.id] ??= { id: c.id, name: c.name, bucket: c.bucket, spent: 0, fixedSpent: 0, bySub: {} };
    const amt = Number(tx.amount) || 0;
    row.spent = round2(row.spent + amt);
    row.fixedSpent = round2(row.fixedSpent + amt * Number(isFixedTx(tx)));
    const sk = tx.budget_sub_item_id ?? '';
    row.bySub[sk] = round2((row.bySub[sk] ?? 0) + amt);
  }
  return out;
}

/** Agrupa el gasto por tope; `topSub` es la categoría o parte con más gasto. */
export function capGroups(
  spend: Record<string, CategorySpend>,
  capKeyOf: Record<string, CapKey | null>,
  subs: PlanSubItem[],
  planFixedOf: (categoryId: string) => boolean,
  categories: CtfCategory[],
): CapGroupInput[] {
  const subName = new Map(subs.map((s) => [s.id, s.name]));
  const groups: CapGroupInput[] = [];
  for (const key of CAP_KEYS) {
    const cats = categories.filter((c) => capKeyOf[c.id] === key);
    if (cats.length === 0) continue;
    let spent = 0;
    let fixedSpent = 0;
    let topSub: { name: string; amount: number } | null = null;
    for (const c of cats) {
      const s = spend[c.id];
      if (!s) continue;
      spent += s.spent;
      fixedSpent += s.fixedSpent;
      // Subcategoría: la parte si el gasto tiene parte; si no, la categoría.
      for (const [sk, amount] of Object.entries(s.bySub)) {
        const name = (sk && subName.get(sk)) || c.name;
        if (!topSub || amount > topSub.amount) topSub = { name, amount };
      }
    }
    groups.push({
      key, spent: round2(spent), fixedSpent: round2(fixedSpent), topSub,
      planFixed: cats.every((c) => planFixedOf(c.id)),
    });
  }
  return groups;
}

/** Partidas del plan vigente (Lo básico y Gustos) con su tope. */
export function planItems(
  categories: CtfCategory[],
  subs: PlanSubItem[],
  capKeyOf: Record<string, CapKey | null>,
): PlanItem[] {
  return categories
    .filter((c) => (c.bucket === 'needs' || c.bucket === 'wants') && !c.archived_at)
    .map((c) => ({
      categoryId: c.id,
      key: capKeyOf[c.id] ?? null,
      plan: round2(categoryPlan(c, subs)),
      parts: subs.filter((s) => s.category_id === c.id).map((s) => ({ id: s.id, monthly: round2(subMonthly(s)) })),
    }));
}

// ── Lo que salió bien / Lo que se pasó ───────────────

export interface CategoryHistory {
  id: string;
  name: string;
  spent: number;
  /** Mes anterior (null si ese mes no tiene datos). */
  prev: number | null;
  /** Promedio de los 3 meses anteriores con datos (null si no hay). */
  avg3: number | null;
  /** Plan de la categoría para el mes. */
  plan: number;
}

export interface HighlightsInput {
  categories: CategoryHistory[];
  okCaps: CapOk[];
  /** % de ahorro del mes y de un mes anterior para comparar. */
  savingsNow: number | null;
  savingsThen: { month: string; pct: number } | null;
  prevMonth: string;
  fmt: (n: number) => string;
}

const MAX_ITEMS = 3;

/** Toma uno de cada lista por turnos hasta `max`. */
function interleave(lists: string[][], max: number): string[] {
  const out: string[] = [];
  for (let i = 0; out.length < max && lists.some((l) => l.length > i); i++) {
    for (const l of lists) if (l[i] && out.length < max) out.push(l[i]);
  }
  return out;
}

export function monthHighlights({ categories, okCaps, savingsNow, savingsThen, prevMonth, fmt }: HighlightsInput): { good: string[]; bad: string[] } {
  // Bien: topes respetados y bajas contra el mes anterior.
  const capsOk = okCaps.map((c) => `${c.name}: ${Math.round(c.pct)}% de tus ingresos, bajo tu tope de ${c.cap}%.`);
  const drops = categories
    .filter((c) => c.prev !== null && c.prev > 0 && c.prev - c.spent >= Math.max(100, c.prev * 0.1))
    .sort((a, b) => (b.prev! - b.spent) - (a.prev! - a.spent))
    .map((c) => `Gastaste ${fmt(c.prev! - c.spent)} menos en ${c.name.toLowerCase()} que en ${longMonth(prevMonth)}.`);
  const healthy = savingsNow !== null && savingsNow >= 20 ? [`Ahorraste el ${savingsNow}% de tus ingresos: lo sano es 20% o más.`] : [];

  // Mal: subidas contra el promedio, categorías sobre plan y caída del ahorro.
  const rises = categories
    .filter((c) => c.avg3 !== null && c.avg3 > 0 && c.spent - c.avg3 >= Math.max(150, c.avg3 * 0.15))
    .sort((a, b) => (b.spent - b.avg3!) - (a.spent - a.avg3!));
  const risen = new Set(rises.map((c) => c.id));
  const overPlan = categories
    .filter((c) => c.plan > 0 && c.spent - c.plan >= 1 && !risen.has(c.id))
    .sort((a, b) => (b.spent - b.plan) - (a.spent - a.plan))
    .map((c) => `${c.name} se pasó de su plan por ${fmt(c.spent - c.plan)}.`);
  const savingsDrop = savingsNow !== null && savingsThen && savingsThen.pct - savingsNow >= 2
    ? [`Tu ahorro bajó a ${Math.max(0, savingsNow)}%; en ${longMonth(savingsThen.month)} era ${savingsThen.pct}%.`]
    : [];

  return {
    good: interleave([capsOk, drops, healthy], MAX_ITEMS),
    bad: interleave([
      rises.map((c) => `${c.name}: ${fmt(c.spent)}, ${fmt(c.spent - c.avg3!)} más que tu promedio.`),
      overPlan,
      savingsDrop,
    ], MAX_ITEMS),
  };
}

/** Promedio de los meses con datos (null si ninguno). */
export function averageOf(values: (number | null)[]): number | null {
  const v = values.filter((x): x is number => x !== null);
  return v.length ? round2(v.reduce((a, x) => a + x, 0) / v.length) : null;
}

// ── Detalle por categoría ────────────────────────────

export interface CategoryStatus {
  text: string;
  tone: 'warning' | 'ok';
}

/** "Pasa tope 30%", "+Q 350 vs plan" o "En línea". */
export function categoryStatus(
  opts: { capOver: boolean; cap: number | null; spent: number; plan: number },
  fmt: (n: number) => string,
): CategoryStatus {
  if (opts.capOver && opts.cap !== null) return { text: `Pasa tope ${opts.cap}%`, tone: 'warning' };
  if (opts.plan > 0 && opts.spent - opts.plan >= 1) return { text: `+${fmt(opts.spent - opts.plan)} vs plan`, tone: 'warning' };
  return { text: 'En línea', tone: 'ok' };
}

/** "+Q 350", "−Q 120" o "Igual" (lo gastado contra el plan). */
export function vsPlanText(spent: number, plan: number, fmt: (n: number) => string): { text: string; over: boolean } {
  const d = round2(spent - plan);
  if (d >= 1) return { text: `+${fmt(d)}`, over: true };
  if (d <= -1) return { text: `−${fmt(-d)}`, over: false };
  return { text: 'Igual', over: false };
}

export interface MerchantGroup {
  name: string;
  total: number;
  count: number;
}

/** Comercios de una lista de movimientos, de mayor a menor gasto. */
export function merchantGroups(
  txs: { description?: string | null; amount: number | string }[],
  nameOf: (description: string) => string,
): MerchantGroup[] {
  const map = new Map<string, MerchantGroup>();
  for (const t of txs) {
    const name = nameOf(t.description ?? '') || 'Sin nombre';
    const key = name.toLowerCase();
    const g = map.get(key) ?? { name, total: 0, count: 0 };
    g.total = round2(g.total + (Number(t.amount) || 0));
    g.count += 1;
    map.set(key, g);
  }
  return Array.from(map.values()).sort((a, b) => b.total - a.total);
}

/** "1 vez" / "3 veces". */
export function timesText(n: number): string {
  return n === 1 ? '1 vez' : `${n} veces`;
}

// ── Todo el mes de una vez ───────────────────────────

export interface AnalyzeInput {
  categories: CtfCategory[];
  subs: PlanSubItem[];
  incomes: PlanIncome[];
  txs: CtfTx[];
  /** Plan guardado al cerrar el mes, por categoría. */
  snapshots: Record<string, number>;
  earliest: string | null;
  /** Intereses de los pagos a deudas (lib/metricas-mes-data). */
  intereses?: InteresesDeuda;
}

export interface MonthAnalysis {
  month: string;
  /** Hasta 6 meses terminando en `month`. */
  series: MonthTotals[];
  /** Totales del mes con todo, también lo de eventos. */
  current: MonthTotals;
  savedPct: number | null;
  capKeyOf: Record<string, CapKey | null>;
  /** Gasto por categoría sin lo de eventos: es lo que se compara con el plan y los topes. */
  spend: Record<string, CategorySpend>;
  /** Plan del mes por categoría (el guardado al cerrar o el vigente). */
  planOf: Record<string, number>;
  kindOf: Record<string, ExpenseKind>;
  recs: RecommendationResult;
  highlights: { good: string[]; bad: string[] };
  /** Plan vigente (el que se ajusta con "Aplicar a mi plan"). */
  planItems: PlanItem[];
  /** Ingresos del plan vigente (o los recibidos si el plan no tiene). */
  planIncome: number;
  /** Topes que el plan vigente pasa. */
  planAlert: CapKey[];
}

export function analyzeMonth(
  input: AnalyzeInput,
  month: string,
  caps: Record<CapKey, number>,
  fmt: (n: number) => string,
): MonthAnalysis {
  const { categories, subs, incomes, txs, snapshots, earliest, intereses } = input;
  const fixed = fixedResolver(categories, subs);
  const capKeyOf = categoryCapKeys(categories);
  const series = monthTotals(txs, chartMonths(month, earliest), categories, fixed.share, intereses);
  const current = series[series.length - 1];
  // Los gastos de eventos se miden contra su rubro, no contra la categoría.
  const normales = sinEventos(txs);
  const spend = spendByCategory(normales, month, categories, fixed.share);
  const groups = capGroups(spend, capKeyOf, subs, fixed.category, categories);
  const recs = buildRecommendations(groups, current.income, caps, fmt);

  const planOf: Record<string, number> = {};
  const kindOf: Record<string, ExpenseKind> = {};
  for (const c of categories) {
    planOf[c.id] = c.id in snapshots ? snapshots[c.id] : round2(categoryPlan(c, subs));
    const s = spend[c.id];
    kindOf[c.id] = s && s.spent > 0
      ? (s.fixedSpent * 2 >= s.spent ? 'fijo' : 'variable')
      : (fixed.category(c.id) ? 'fijo' : 'variable');
  }

  // Historia por categoría: mes anterior y promedio de los 3 anteriores con datos.
  const prevMonths = [1, 2, 3].map((i) => addMonths(month, -i));
  const hasData = (m: string) => series.find((t) => t.month === m)?.hasData ?? false;
  const prevSpend = prevMonths.map((m) => (hasData(m) ? spendByCategory(normales, m, categories, fixed.share) : null));
  const ids = new Set([...Object.keys(spend), ...prevSpend.flatMap((p) => (p ? Object.keys(p) : []))]);
  const history: CategoryHistory[] = Array.from(ids).map((id) => {
    const c = categories.find((x) => x.id === id)!;
    const ofMonth = (p: Record<string, CategorySpend> | null) => (p ? p[id]?.spent ?? 0 : null);
    return {
      id, name: c.name, spent: spend[id]?.spent ?? 0,
      prev: ofMonth(prevSpend[0]),
      avg3: averageOf(prevSpend.map(ofMonth)),
      plan: planOf[id] ?? 0,
    };
  });
  const savedPct = savingsPct(current);
  const then = series.find((t) => t.month !== month && t.income > 0);
  const highlights = monthHighlights({
    categories: history,
    okCaps: recs.ok,
    savingsNow: savedPct,
    savingsThen: then ? { month: then.month, pct: savingsPct(then)! } : null,
    prevMonth: prevMonths[0],
    fmt,
  });

  const items = planItems(categories, subs, capKeyOf);
  const planned = planSummary(categories.filter((c) => !c.archived_at), subs, incomes).income;
  const planIncome = planned > 0 ? planned : current.income;
  return {
    month, series, current, savedPct, capKeyOf, spend, planOf, kindOf, recs, highlights,
    planItems: items, planIncome,
    planAlert: planOverCaps(planByCapKey(items), planIncome, caps),
  };
}

/** "Gastaste Q 640 menos" vs el mes anterior (null si ese mes no tiene datos). */
export function vsMesAnteriorTexto(cur: MonthTotals, prev: MonthTotals | undefined, fmt: (n: number) => string): string | null {
  if (!prev || !prev.hasData) return null;
  const d = round2(cur.spent - prev.spent);
  if (Math.abs(d) < 1) return `Gastaste igual que en ${longMonth(prev.month)}`;
  return d < 0 ? `Gastaste ${fmt(-d)} menos` : `Gastaste ${fmt(d)} más`;
}
