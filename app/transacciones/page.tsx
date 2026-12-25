'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase';
import { localToday } from '@/lib/dates';
import type { BudgetCategory, SearchTransaction } from '@/types';
import { useFormatMoney } from '@/lib/hooks/useFormatMoney';
import { getUserHousehold } from '@/lib/household';
import {
  dayTotalText, groupByMonth, monthLabel, periodLabel, periodRange, searchScopeText, yearMonths, type Period,
} from '@/lib/movimientos';
import { StatementImportFlow } from '@/components/statement-import/StatementImportFlow';
import { AppShell } from '@/components/layout/AppShell';
import { openAddSheet } from '@/components/dashboard/BottomNav';
import { TRANSACTIONS_CHANGED_EVENT, type TxChangedDetail } from '@/components/add/AddSheet';
import { BottomSheet } from '@/components/transactions/BottomSheet';
import { MonthSummary } from '@/components/movimientos/MonthSummary';
import { MovimientosSearch, type TypeFilter } from '@/components/movimientos/MovimientosSearch';
import { TxDayGroup } from '@/components/movimientos/TxDayGroup';
import { SwipeRow, txRowData } from '@/components/movimientos/SwipeRow';
import { OptionSheet } from '@/components/movimientos/OptionSheet';
import { useTxSheets } from '@/components/movimientos/useTxSheets';
import { BORDER, CARD_BG, TEXT_MUTED, TEXT_STRONG } from '@/components/movimientos/ui';
import { GroupTitle, PillButton } from '@/components/layout/Pantalla';
import { CARD, GREEN_TEXT } from '@/components/resumen/ctf-ui';
import { Calendar, Receipt, ChevronDown, X } from 'lucide-react';
import { PageSkeleton, SkeletonRows } from '@/components/motion/PageSkeleton';
import { IMPORT_BANNER_EVENT } from '@/components/statement-import/StatementImportFlow';
import { importBannerText, parseImportBanner, type ImportBanner } from '@/lib/motion';
import { ApplePaySheet } from '@/components/movimientos/ApplePaySheet';
import { DuplicatesReview } from '@/components/movimientos/DuplicatesReview';
import { UndoToast } from '@/components/transactions/UndoToast';
import { DELETE_UNDO_MS } from '@/lib/transactions/undo-delete';
import { undoMerges, type MergeUndo } from '@/lib/duplicates/data';
import { PremiumInline } from '@/components/premium/PremiumInline';
import { PremiumSheet } from '@/components/premium/PremiumSheet';
import { fetchEffectivePlan } from '@/lib/plan-client';
import { openViewOnlySheet } from '@/components/premium/ViewOnlySheet';
import { useHouseholdPeople } from '@/lib/hooks/useHouseholdPeople';
import { freeHistoryStart } from '@/lib/plans';
import { hiddenHistoryText } from '@/lib/premium';
import { appendUnique, filterKey, nextReloadLimit } from '@/lib/movimientos-paging';
import type { CtfCategory, CtfTx } from '@/lib/como-te-fue';
import { NotaEventos, SelectorVista } from '@/components/eventos/SelectorVista';
import { loadFotosEventos } from '@/lib/eventos-data';
import { eventosDelMes } from '@/lib/eventos/mes';
import type { FotoRubro } from '@/lib/eventos/plan';
import { gastosDeVista, type Vista } from '@/lib/eventos/vista';
import { resumirMovimientos, type InteresesDeuda, type MetricasCategoria, type MetricasTx } from '@/lib/metricas-mes';
import { loadMetricasInput } from '@/lib/metricas-mes-data';
import { useRecurring } from '@/components/recurring/useRecurring';
import { TIPO_LABEL, tipoDeMovimiento } from '@/lib/recurring/definicion';

const PAGE_SIZE = 40;
const SWIPE_HINT_KEY = 'zafi:swipe-hint';

function readSwipeCount(): number {
  try { return Number(localStorage.getItem(SWIPE_HINT_KEY)) || 0; } catch { return 0; }
}

/** "Oct", "Oct 25" (si es de otro año) o "2026" (todo el año). */
function shortPeriod(period: Period, today: string): string {
  if (period === 'year') return today.slice(0, 4);
  const [name, year] = monthLabel(period, today).split(' ');
  return year ? `${name.slice(0, 3)} ${year.slice(2)}` : name.slice(0, 3);
}

/** Totales por mes de la búsqueda (de /api/transactions/search). */
interface MonthTotal {
  month: string;
  count: number;
  sum_expense: number;
  sum_income: number;
}

export default function MovimientosPage() {
  const router = useRouter();
  const fmt = useFormatMoney();
  const supabase = useMemo(() => createClient(), []);
  const today = localToday();

  const [categories, setCategories] = useState<BudgetCategory[]>([]);
  const [ready, setReady] = useState(false);
  const [householdId, setHouseholdId] = useState('');
  const [importing, setImporting] = useState(false);

  // Lo que se mira sin buscar: un mes o todo el año.
  const [month, setMonth] = useState<Period>(() => today.slice(0, 7));
  // Dónde busca: al empezar a buscar pasa a todo el año.
  const [searchScope, setSearchScope] = useState<Period>('year');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  // Hogares de 2: Todos / {persona} / Personal.
  const household = useHouseholdPeople();
  const [personFilter, setPersonFilter] = useState<string>('all');

  const [rows, setRows] = useState<SearchTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [reloadGen, setReloadGen] = useState(0);
  const cursor = useRef<{ date: string; id: string } | null>(null);
  const [totals, setTotals] = useState<MonthTotal[] | null>(null);
  // Movimientos del periodo para los totales; `periodo` dice de cuál son.
  const [metricas, setMetricas] = useState<{ periodo: string; txs: MetricasTx[]; categories: MetricasCategoria[]; intereses: InteresesDeuda; fotos: FotoRubro[] } | null>(null);
  // Todo · Normal · Eventos.
  const [vistaElegida, setVistaElegida] = useState<Vista>('todo');
  const [eventoElegido, setEventoElegido] = useState<string | null>(null);
  // Suscripción / Pago fijo de cada movimiento (lib/recurring/definicion).
  const { state: recurring } = useRecurring();
  const recurringTag = useMemo(() => {
    if (recurring.status !== 'ok') return () => null;
    const subCats = new Set(recurring.data.subscriptionCategoryIds);
    const byTx = recurring.data.tiposPorMovimiento;
    return (tx: SearchTransaction) => {
      const t = tipoDeMovimiento(tx, byTx, subCats);
      return t ? TIPO_LABEL[t] : null;
    };
  }, [recurring]);
  // Gratis: primer día visible (null = sin límite) y cuántos quedan ocultos antes.
  const [historyStart, setHistoryStart] = useState<string | null>(null);
  const [hidden, setHidden] = useState<{ count: number; before: string } | null>(null);
  const [premiumOpen, setPremiumOpen] = useState(false);
  const [viewOnly, setViewOnly] = useState(false);
  // Desde cuándo son hogar (unir cuentas): separa "Antes del hogar".
  const [familySince, setFamilySince] = useState<{ date: string; name: string } | null>(null);

  const [openRowId, setOpenRowId] = useState<string | null>(null);
  const [swipeCount, setSwipeCount] = useState(3);
  const [periodSheet, setPeriodSheet] = useState<'browse' | 'search' | null>(null);

  const reload = useCallback(() => setReloadGen((g) => g + 1), []);
  const sheets = useTxSheets({ rows, setRows, categories, fmt, today, onChanged: reload, loading });

  useEffect(() => { setSwipeCount(readSwipeCount()); }, []);

  // ?q= (por ejemplo desde la alerta de Inicio) es la búsqueda inicial.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('q');
    if (q) { setQuery(q); setDebouncedQuery(q); }
  }, []);

  // ?importar=1 (la ruta vieja /importar) abre el flujo de importar.
  const [wantsImport, setWantsImport] = useState(false);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('importar') !== '1') return;
    url.searchParams.delete('importar');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    setWantsImport(true);
  }, []);

  // ?applepay={id}: el push de Apple Pay abre la hoja para confirmar la categoría.
  const [applePayId, setApplePayId] = useState<string | null>(null);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('applepay');
    if (id) setApplePayId(id);
  }, []);
  const closeApplePay = useCallback(() => {
    setApplePayId(null);
    const url = new URL(window.location.href);
    if (url.searchParams.has('applepay')) {
      url.searchParams.delete('applepay');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    }
  }, []);
  const { showMessage } = sheets;
  const showError = useCallback((text: string) => showMessage({ text, tone: 'error' }), [showMessage]);

  // Banner verde después de importar un estado de cuenta (?importados=&banco=&mes=).
  const [banner, setBanner] = useState<ImportBanner | null>(null);
  const [dupOpen, setDupOpen] = useState(false);
  const [dupDone, setDupDone] = useState<{ count: number; undo: MergeUndo } | null>(null);
  useEffect(() => {
    function show(b: ImportBanner) {
      setBanner(b);
      if (b.month) setMonth(b.month);
    }
    const url = new URL(window.location.href);
    const fromUrl = parseImportBanner(url.searchParams);
    if (fromUrl) {
      show(fromUrl);
      for (const k of ['importados', 'banco', 'mes']) url.searchParams.delete(k);
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    }
    const onBanner = (e: Event) => show((e as CustomEvent<ImportBanner>).detail);
    window.addEventListener(IMPORT_BANNER_EVENT, onBanner);
    return () => window.removeEventListener(IMPORT_BANNER_EVENT, onBanner);
  }, []);

  // Hogar y categorías
  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.push('/login'); return; }
      const hh = await getUserHousehold(supabase, user.id);
      if (!hh) { router.push('/onboarding'); return; }
      const [{ data: cats }, effective] = await Promise.all([
        supabase.from('budget_categories').select('*').eq('household_id', hh.id),
        fetchEffectivePlan(),
      ]);
      setCategories((cats ?? []) as BudgetCategory[]);
      setHistoryStart(effective?.plan === 'free' ? freeHistoryStart(today) : null);
      setViewOnly(effective?.access === 'view');
      setHouseholdId(hh.id as string);
      const since = (hh as { family_since?: string | null }).family_since;
      setFamilySince(since ? { date: since.slice(0, 10), name: hh.name ?? 'el hogar' } : null);
      setReady(true);
    })();
  }, [supabase, router]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (wantsImport && householdId) { setImporting(true); setWantsImport(false); }
  }, [wantsImport, householdId]);

  // La búsqueda espera a que se deje de escribir.
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);

  const searchQuery = debouncedQuery.length >= 2 ? debouncedQuery : '';
  const searching = !!searchQuery;
  const scope = searching ? searchScope : month;
  const { from, to } = periodRange(scope, today);
  const browseRange = periodRange(month, today);

  const { eventos } = sheets;
  const periodo = month === 'year' ? today.slice(0, 4) : month;
  const deEventos = useMemo(() => (metricas?.periodo === periodo
    ? eventosDelMes({ txs: metricas.txs as CtfTx[], mes: periodo, mesActual: today.slice(0, 7), categories: metricas.categories as CtfCategory[], intereses: metricas.intereses, eventos, fotos: metricas.fotos })
    : null), [metricas, periodo, eventos, today]);
  // Al buscar se mira todo. En un periodo sin eventos el selector se esconde y vuelve a Todo.
  const vista: Vista = searching || (deEventos && !deEventos.mostrar) ? 'todo' : vistaElegida;
  const eventoId = vista === 'eventos' && (!deEventos || deEventos.eventos.some((e) => e.id === eventoElegido)) ? eventoElegido : null;
  const summary = useMemo(() => {
    if (!metricas) return null;
    const resumir = (txs: MetricasTx[]) => resumirMovimientos(txs, metricas.categories, metricas.intereses);
    const eventoDe = new Map(eventos.flatMap((e) => e.rubros.map((r) => [r.id, e.id] as const)));
    return {
      ...resumir(metricas.txs),
      gastado: resumir(gastosDeVista(metricas.txs, vista, eventoDe, eventoId)).consumo,
      normal: resumir(gastosDeVista(metricas.txs, 'normal')).consumo,
    };
  }, [metricas, eventos, vista, eventoId]);

  // Cada búsqueda nueva empieza en todo el año, sin importar el mes que se miraba.
  const wasSearching = useRef(false);
  useEffect(() => {
    if (searching && !wasSearching.current) setSearchScope('year');
    wasSearching.current = searching;
  }, [searching]);

  const fetchPage = useCallback(async (after: { date: string; id: string } | null, signal?: AbortSignal, limit: number = PAGE_SIZE) => {
    const res = await fetch('/api/transactions/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: searchQuery || undefined,
        from,
        to,
        type: typeFilter === 'all' ? undefined : typeFilter,
        paidBy: personFilter !== 'all' && personFilter !== 'personal' ? personFilter : undefined,
        scope: personFilter === 'personal' ? 'personal' : undefined,
        vista: vista === 'todo' ? undefined : vista,
        eventoId: eventoId ?? undefined,
        limit,
        cursorDate: after?.date,
        cursorId: after?.id,
      }),
      signal,
    });
    if (!res.ok) throw new Error('search');
    const data = await res.json();
    return {
      rows: (data.rows ?? []) as SearchTransaction[],
      totals: (data.totals ?? null) as MonthTotal[] | null,
      hidden: (data.hidden ?? null) as { count: number; before: string } | null,
    };
  }, [searchQuery, from, to, typeFilter, personFilter, vista, eventoId]);

  // Lo ya desplegado con "Ver más" y la época de la lista: una recarga nueva
  // invalida cualquier "Ver más" que siga en vuelo.
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const lastFilterKey = useRef<string | null>(null);
  const epoch = useRef(0);
  const currentFilterKey = filterKey([searchQuery, from, to, typeFilter, personFilter, vista, eventoId ?? '']);

  // Primera página: al entrar, al cambiar un filtro y después de cada cambio.
  // Si solo hubo un cambio (no cambió ningún filtro) la recarga es silenciosa:
  // vuelve a pedir todo lo que ya estaba desplegado, sin esqueleto, para que la
  // lista no se acorte ni salte.
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const target = rowsRef.current.length;
    const silent = lastFilterKey.current === currentFilterKey && target > 0;
    lastFilterKey.current = currentFilterKey;
    epoch.current += 1;
    if (!silent) setLoading((was) => was || rowsRef.current.length === 0);

    (async () => {
      const firstLimit = silent ? nextReloadLimit(target, 0, 0) : PAGE_SIZE;
      let res = await fetchPage(null, controller.signal, firstLimit);
      const totalsNow = res.totals;
      const hiddenNow = res.hidden;
      let acc = res.rows;
      let calls = 1;
      let more = res.rows.length === firstLimit;
      while (silent && more) {
        const limit = nextReloadLimit(target, acc.length, calls);
        if (!limit) break;
        const last = acc[acc.length - 1];
        res = await fetchPage({ date: last.date, id: last.id }, controller.signal, limit);
        acc = appendUnique(acc, res.rows);
        calls += 1;
        more = res.rows.length === limit;
      }
      return { page: acc, totals: totalsNow, hidden: hiddenNow, more };
    })()
      .then(({ page, totals: t, hidden: h, more }) => {
        const pendingId = sheets.getPendingDeleteId();
        setRows(pendingId ? page.filter((r) => r.id !== pendingId) : page);
        setTotals(t);
        setHidden(h);
        setHasMore(more);
        const last = page[page.length - 1];
        cursor.current = last ? { date: last.date, id: last.id } : null;
        setLoading(false);
      })
      .catch((err) => {
        if (err?.name === 'AbortError') return;
        if (silent) {
          // Una recarga que falla no borra lo que el usuario ya estaba viendo.
          sheets.showMessage({ text: 'No pudimos actualizar tus movimientos.', tone: 'error' });
          return;
        }
        setRows([]);
        setTotals(null);
        setHasMore(false);
        setLoading(false);
        sheets.showMessage({ text: 'No pudimos cargar tus movimientos. Intenta de nuevo.', tone: 'error' });
      });
    return () => controller.abort();
  }, [ready, fetchPage, reloadGen]); // eslint-disable-line react-hooks/exhaustive-deps

  // Totales del periodo: no dependen de la búsqueda ni de las filas cargadas.
  // Misma cuenta que Cómo te fue y el puntaje (lib/metricas-mes).
  useEffect(() => {
    if (!ready || !householdId) return;
    let cancelled = false;
    const summaryFrom = historyStart && browseRange.from < historyStart ? historyStart : browseRange.from;
    Promise.all([
      loadMetricasInput(supabase, householdId, summaryFrom, browseRange.to),
      periodo.length === 7 && periodo < today.slice(0, 7) ? loadFotosEventos(supabase, householdId, periodo) : [],
    ])
      .then(([input, fotos]) => { if (!cancelled) setMetricas({ periodo, ...input, fotos }); })
      .catch(() => { if (!cancelled) setMetricas(null); });
    return () => { cancelled = true; };
  }, [ready, supabase, householdId, browseRange.from, browseRange.to, reloadGen, historyStart, periodo, today]);

  const loadMore = useCallback(async () => {
    if (!hasMore || loadingMore || loading || !cursor.current) return;
    setLoadingMore(true);
    const startedAt = epoch.current;
    try {
      const { rows: page } = await fetchPage(cursor.current);
      // Si la lista se recargó mientras tanto, esta página ya no corresponde.
      if (startedAt !== epoch.current) { setLoadingMore(false); return; }
      const pendingId = sheets.getPendingDeleteId();
      setRows((prev) => appendUnique(prev, page, pendingId));
      setHasMore(page.length === PAGE_SIZE);
      const last = page[page.length - 1];
      if (last) cursor.current = { date: last.date, id: last.id };
    } catch {
      sheets.showMessage({ text: 'No pudimos cargar más movimientos.', tone: 'error' });
    }
    setLoadingMore(false);
  }, [hasMore, loadingMore, loading, fetchPage, sheets]);

  // Movimientos agregados desde el botón +: recarga y resalta el nuevo.
  const { flash } = sheets;
  useEffect(() => {
    function onChanged(e: Event) {
      const detail = (e as CustomEvent<TxChangedDetail | undefined>).detail;
      if (detail?.date) setMonth(detail.date.slice(0, 7));
      if (detail?.id) flash(detail.id, true);
      reload();
    }
    window.addEventListener(TRANSACTIONS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(TRANSACTIONS_CHANGED_EVENT, onChanged);
  }, [reload, flash]);

  function markSwiped() {
    const next = swipeCount + 1;
    setSwipeCount(next);
    try { localStorage.setItem(SWIPE_HINT_KEY, String(next)); } catch { /* sin almacenamiento */ }
  }

  const byMonth = scope === 'year';
  const monthGroups = groupByMonth(rows, today);
  const filtered = searching || typeFilter !== 'all' || personFilter !== 'all' || vista !== 'todo';
  const personOf = household.shared ? household.byId : undefined;
  const personOptions = household.shared
    ? [{ value: 'all', label: 'Todos' }, ...household.people.filter((p) => p.access === 'full').map((p) => ({ value: p.id, label: p.name })), { value: 'personal', label: 'Personal' }]
    : undefined;
  const year = today.slice(0, 4);
  const totalCount = totals ? totals.reduce((n, t) => n + t.count, 0) : null;
  const remaining = totalCount !== null ? Math.max(0, totalCount - rows.length) : null;
  const totalOf = (m: string) => totals?.find((t) => t.month === m);

  // Gratis: los meses antes de los últimos 3 llevan 👑 y abren el aviso.
  const lockedMonth = (m: Period) => !!historyStart && m !== 'year' && m < historyStart.slice(0, 7);
  const choosePeriod = (m: Period, apply: (m: Period) => void) => {
    setPeriodSheet(null);
    if (lockedMonth(m)) { setPremiumOpen(true); return; }
    apply(m);
  };
  // Hasta dónde busca de verdad (gratis: los últimos 3 meses, no todo el año).
  const scopeText = searchScopeText(searchScope, today, historyStart);
  const yearText = searchScopeText('year', today, historyStart);
  const hiddenText = hidden ? hiddenHistoryText(hidden.count, hidden.before, today) : null;
  const hiddenNotice = hiddenText && (
    <PremiumInline action="Ver todo ›" onClick={() => setPremiumOpen(true)}>
      <b>{hiddenText.strong}</b> {hiddenText.rest}
    </PremiumInline>
  );

  const periodOptions = (current: Period) => [
    { value: 'year', label: yearText.charAt(0).toUpperCase() + yearText.slice(1) },
    ...yearMonths(today).map((m, i) => ({ value: m, label: monthLabel(m, today) + (i === 0 ? ' (este mes)' : '') + (lockedMonth(m) ? ' 👑' : '') })),
    // Un mes de otro año (p. ej. tras importar un estado de cuenta viejo) sigue en la lista.
    ...(current !== 'year' && !current.startsWith(year) ? [{ value: current, label: monthLabel(current, today) }] : []),
  ];

  const monthPill = (
    <button
      type="button"
      onClick={() => setPeriodSheet('browse')}
      aria-label={`Periodo: ${periodLabel(month, today)}. Cambiar`}
      className={`flex-none flex items-center gap-1 h-9 px-3 min-[390px]:px-3.5 rounded-full border text-sm font-semibold text-navy dark:text-ink-100 transition-opacity ${searching ? 'opacity-50' : ''} ${BORDER} ${CARD_BG}`}
    >
      {/* En pantallas angostas, "Oct": deja lugar para "Importar" junto al título. */}
      <span className="min-[430px]:hidden">{shortPeriod(month, today)}</span>
      <span className="hidden min-[430px]:inline">{periodLabel(month, today)}</span>
      <ChevronDown size={14} aria-hidden />
    </button>
  );

  // Resumen de búsqueda: total de gastos (o de ingresos si solo hay ingresos).
  const found = totals ?? [];
  const foundSpent = found.reduce((s, t) => s + t.sum_expense, 0);
  const foundReceived = found.reduce((s, t) => s + t.sum_income, 0);
  const foundMonths = found.filter((t) => t.count > 0).length || 1;
  const onlyIncome = foundSpent === 0 && foundReceived > 0;
  const searchSummary = (
    <div className={`flex flex-col gap-1 p-4 ${CARD}`}>
      <span className={`text-[13px] ${TEXT_MUTED}`}>“{searchQuery}” en {scopeText}</span>
      <span className="flex flex-wrap items-baseline gap-x-2.5">
        <span className={`font-outfit text-[30px] font-extrabold tracking-[-0.02em] ${onlyIncome ? GREEN_TEXT : TEXT_STRONG}`}>
          {totals ? (onlyIncome ? `+${fmt(foundReceived)}` : fmt(foundSpent)) : '—'}
        </span>
        {totalCount !== null && (
          <span className={`text-sm ${TEXT_MUTED}`}>{totalCount} {totalCount === 1 ? 'movimiento' : 'movimientos'}</span>
        )}
      </span>
      {searchScope === 'year' && foundSpent > 0 && (
        <span className={`text-[13px] ${TEXT_MUTED}`}>Promedio {fmt(foundSpent / foundMonths)} al mes</span>
      )}
    </div>
  );

  const scopeChip = searching ? (
    <button
      type="button"
      onClick={() => setPeriodSheet('search')}
      className="flex h-8 flex-none items-center gap-1.5 rounded-full bg-electric-ghost px-3 text-[13px] font-bold text-electric-dark dark:bg-[#1B2B4D] dark:text-electric-soft"
    >
      <Calendar size={14} aria-hidden />
      En {scopeText} ▾
    </button>
  ) : undefined;

  const headerActions = (
    <div className="flex flex-none items-center gap-1.5">
      <button
        type="button"
        onClick={() => (viewOnly ? openViewOnlySheet() : setImporting(true))}
        disabled={!householdId}
        className="flex-none flex items-center h-9 px-3 min-[390px]:px-3.5 rounded-full bg-navy text-white text-sm font-semibold dark:bg-electric"
      >
        Importar
      </button>
      {monthPill}
    </div>
  );

  const dupFrom = historyStart && browseRange.from < historyStart ? historyStart : browseRange.from;
  const dupText = searchScopeText(month, today, historyStart);
  const notifyChanged = () => window.dispatchEvent(new CustomEvent(TRANSACTIONS_CHANGED_EVENT));
  async function undoDuplicates() {
    const done = dupDone;
    if (!done) return;
    setDupDone(null);
    try {
      await undoMerges(supabase, done.undo);
    } catch {
      sheets.showMessage({ text: 'No pudimos deshacer. Revisa tus movimientos.', tone: 'error' });
    }
    notifyChanged();
  }

  if (!ready) return <PageSkeleton variant="list" />;

  const bannerText = banner ? importBannerText(banner, today) : null;

  return (
    <AppShell title="Movimientos" currentPath="/transacciones" titleRight={headerActions} headerRight={headerActions}>
      <div className="max-w-3xl flex flex-col zafi-stagger">
        <div className="mt-3.5">
          {searching ? searchSummary : (
            <MonthSummary
              spent={summary ? fmt(summary.gastado) : null}
              received={summary ? fmt(summary.ingresos) : null}
              missingIncome={!!summary && !summary.tieneIngresos}
              apartado={summary ? summary.apartado + summary.abonosDeuda : 0}
              onRegisterIncome={viewOnly ? undefined : () => openAddSheet({ type: 'income' })}
              spentLabel={vista === 'normal' ? 'Gastaste sin eventos' : vista === 'eventos' ? 'Gastaste en eventos' : month === 'year' ? `Gastaste en ${year}` : 'Gastaste'}
              fmt={fmt}
            />
          )}
        </div>

        {!searching && deEventos?.mostrar && (
          <div className="mt-3 flex flex-col gap-2">
            <SelectorVista
              vista={vista}
              onVista={(v) => { setVistaElegida(v); setEventoElegido(null); setOpenRowId(null); }}
              eventos={deEventos.eventos}
              eventoId={eventoId}
              onEvento={(id) => { setEventoElegido(id); setOpenRowId(null); }}
            />
            {vista === 'todo' && summary && <NotaEventos eventos={deEventos.gastado} normal={summary.normal} fmt={fmt} className="px-1" />}
          </div>
        )}

        {bannerText && (
          <div role="status" className="mt-3 flex items-center gap-2.5 rounded-[14px] bg-success-light dark:bg-[var(--zafi-success-bg)] px-3.5 py-3 animate-fade-up">
            <span aria-hidden className="text-lg leading-none">✅</span>
            <span className="flex-1 text-sm text-success-text dark:text-[var(--zafi-success-text)]">
              <b>{bannerText.strong}</b> {bannerText.rest}
            </span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              aria-label="Cerrar aviso"
              className="flex-none -my-2 -mr-2 flex h-11 w-11 items-center justify-center text-success-text dark:text-[var(--zafi-success-text)]"
            >
              <X size={16} aria-hidden />
            </button>
          </div>
        )}

        <div className="mt-3">
          <MovimientosSearch
            query={query}
            onQueryChange={(q) => { setQuery(q); setOpenRowId(null); }}
            type={typeFilter}
            onTypeChange={(t) => { setTypeFilter(t); setOpenRowId(null); }}
            placeholder={`Buscar en ${searching ? scopeText : yearText}…`}
            scope={scopeChip}
            personOptions={personOptions}
            person={personFilter}
            onPersonChange={(v) => { setPersonFilter(v); setOpenRowId(null); }}
            onFindDuplicates={() => (viewOnly ? openViewOnlySheet() : setDupOpen(true))}
          />
        </div>

        {sheets.deleteError && (
          <div role="alert" className="mt-3 p-3 bg-danger-light rounded-xl text-sm text-danger-text">
            {sheets.deleteError}
          </div>
        )}

        <div className="pt-3.5 flex flex-col gap-3.5">
          {loading ? (
            <SkeletonRows count={6} />
          ) : rows.length === 0 && hiddenNotice ? (
            hiddenNotice
          ) : rows.length === 0 ? (
            <div className={`rounded-2xl px-6 py-10 text-center ${CARD_BG}`}>
              {filtered ? (
                <>
                  <p className={`font-semibold ${TEXT_STRONG}`}>
                    {searching ? `Nada con “${searchQuery}” en ${scopeText}` : 'Nada por aquí'}
                  </p>
                  {searching && searchScope !== 'year' ? (
                    <div className="mt-2 flex justify-center">
                      <PillButton onClick={() => setSearchScope('year')}>Buscar en {yearText}</PillButton>
                    </div>
                  ) : (
                    <p className={`text-sm mt-1 ${TEXT_MUTED}`}>Prueba con otra palabra o quita el filtro.</p>
                  )}
                </>
              ) : (
                <>
                  <Receipt className="w-10 h-10 text-ink-400 mx-auto mb-3" aria-hidden />
                  <p className={`font-semibold ${TEXT_STRONG}`}>Aún no hay movimientos</p>
                  <p className={`text-sm mt-1 mb-4 ${TEXT_MUTED}`}>Empieza a registrar tus gastos para llevar el control.</p>
                  <button type="button" onClick={() => openAddSheet()} className="btn-primary" style={{ borderRadius: 14 }}>
                    Agregar el primero
                  </button>
                </>
              )}
            </div>
          ) : (
            <>
              {/* Arriba, para que se vea antes de recorrer la lista (C17). */}
              {hiddenNotice}
              {monthGroups.map((mg) => {
                const t = totalOf(mg.month);
                const sinceShort = familySince ? `${Number(familySince.date.slice(8, 10))} ${monthLabel(familySince.date.slice(0, 7), today).split(' ')[0].slice(0, 3).toLowerCase()}` : '';
                return (
                  <section key={mg.month} className="flex flex-col gap-3.5">
                    {byMonth && (
                      <div className="flex items-baseline justify-between pr-1 pt-1.5">
                        <GroupTitle className="">{monthLabel(mg.month, today)}</GroupTitle>
                        {t && (
                          <span className={`text-[13px] ${TEXT_MUTED}`}>
                            {t.count} mov. · <b className={`font-outfit ${TEXT_STRONG}`}>{fmt(t.sum_expense)}</b>
                          </span>
                        )}
                      </div>
                    )}
                    {mg.days.map((g, gi) => {
                      // Primer día antes de la unión: separador una sola vez.
                      const prevDate = gi > 0 ? mg.days[gi - 1].date : monthGroups[monthGroups.indexOf(mg) - 1]?.days.at(-1)?.date;
                      const cut = !!familySince && g.date < familySince.date && (!prevDate || prevDate >= familySince.date) && rows.some((r) => r.date >= familySince.date);
                      return (
                      <div key={g.date} className="flex flex-col gap-3.5">
                      {cut && (
                        <>
                          <div className="flex items-center gap-2.5 px-1 py-1">
                            <span className="h-px flex-1 bg-[var(--zafi-border)]" />
                            <span className="flex items-center gap-1.5 text-[13px] font-semibold text-electric-dark dark:text-electric-soft">
                              <span aria-hidden>👪</span>{sinceShort} · Empieza {familySince!.name}
                            </span>
                            <span className="h-px flex-1 bg-[var(--zafi-border)]" />
                          </div>
                          <div className="flex items-baseline justify-between px-1">
                            <GroupTitle className="">Antes del hogar</GroupTitle>
                            <span className={`text-[13px] ${TEXT_MUTED}`}>no se reparte</span>
                          </div>
                        </>
                      )}
                      <TxDayGroup label={g.label} total={dayTotalText(g, typeFilter === 'income', fmt)}>
                        {g.rows.map((tx) => (
                          <SwipeRow
                            key={tx.id}
                            row={txRowData(tx, fmt, personOf, recurringTag(tx), sheets.eventoDe(tx))}
                            isOpen={openRowId === tx.id}
                            anyOpen={openRowId !== null}
                            flash={sheets.flashFor(tx.id)}
                            onOpenChange={(open) => setOpenRowId(open ? tx.id : null)}
                            onSelect={() => { setOpenRowId(null); sheets.openDetail(tx.id); }}
                            onChange={() => { setOpenRowId(null); sheets.openCategory(tx.id); }}
                            onDelete={() => { setOpenRowId(null); sheets.deleteTx(tx); }}
                            onSwiped={markSwiped}
                          />
                        ))}
                      </TxDayGroup>
                      </div>
                      );
                    })}
                  </section>
                );
              })}
              {loadingMore ? (
                <SkeletonRows count={2} />
              ) : hasMore && (
                <button type="button" onClick={() => void loadMore()} className="btn-outline w-full">
                  Ver más{remaining ? ` (${remaining})` : ''}
                </button>
              )}
              {swipeCount < 3 && (
                <p className="lg:hidden text-center text-[13px] px-4 text-ink-400">
                  Toca un movimiento para verlo · desliza a la izquierda para cambiar o borrar
                </p>
              )}
            </>
          )}
        </div>
      </div>

      {importing && householdId && (
        <StatementImportFlow
          householdId={householdId}
          onDone={() => setImporting(false)}
          onChanged={reload}
        />
      )}

      <BottomSheet themed open={!!periodSheet} onClose={() => setPeriodSheet(null)} label={periodSheet === 'search' ? 'Dónde buscar' : 'Elegir periodo'}>
        {periodSheet === 'browse' && (
          <OptionSheet
            title="¿Qué periodo quieres ver?"
            options={periodOptions(month)}
            selected={month}
            onSelect={(m) => choosePeriod(m, setMonth)}
          />
        )}
        {periodSheet === 'search' && (
          <OptionSheet
            title="¿Dónde buscar?"
            options={periodOptions(searchScope)}
            selected={searchScope}
            onSelect={(m) => choosePeriod(m, setSearchScope)}
          />
        )}
      </BottomSheet>

      {sheets.element}

      {dupOpen && householdId && (
        <DuplicatesReview
          supabase={supabase}
          householdId={householdId}
          from={dupFrom}
          to={browseRange.to}
          scope={personFilter === 'personal' ? { personal: true } : personFilter !== 'all' ? { paidBy: personFilter } : {}}
          categories={categories}
          fmt={fmt}
          periodText={dupText}
          onClose={() => setDupOpen(false)}
          onApplied={(count, undo) => {
            setDupDone({ count, undo });
            setBanner(null);
            notifyChanged();
          }}
        />
      )}

      <UndoToast
        visible={!!dupDone}
        title={dupDone ? `Borraste ${dupDone.count} ${dupDone.count === 1 ? 'repetido' : 'repetidos'}` : ''}
        subtitle="Tus totales ya se actualizaron."
        onUndo={undoDuplicates}
        onDismiss={() => setDupDone(null)}
        duration={DELETE_UNDO_MS}
      />

      <PremiumSheet reason="history" open={premiumOpen} onClose={() => setPremiumOpen(false)} />

      <ApplePaySheet
        txId={applePayId}
        householdId={householdId}
        categories={categories}
        onClose={closeApplePay}
        onError={showError}
        onSaved={({ id, date }) => {
          setMonth(date.slice(0, 7));
          flash(id, true);
          reload();
        }}
      />
    </AppShell>
  );
}
