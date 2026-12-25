'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { createClient } from '@/lib/supabase';
import type { BudgetCategory, SearchTransaction } from '@/types';
import { useReclassifyFlow } from '@/lib/transactions/useReclassifyFlow';
import { useUndoableDelete } from '@/lib/transactions/useUndoableDelete';
import { DELETE_UNDO_MS } from '@/lib/transactions/undo-delete';
import { deriveTransactionType } from '@/lib/transactions/transaction-type';
import { PAYMENT_OPTIONS, type PaymentMethod } from '@/lib/categories-ui';
import { sameMerchantOthers } from '@/lib/movimientos';
import { UndoToast } from '@/components/transactions/UndoToast';
import { BottomSheet } from '@/components/transactions/BottomSheet';
import { TxDetailSheet } from './TxDetailSheet';
import { useHouseholdPeople } from '@/lib/hooks/useHouseholdPeople';
import { CategorySheet } from './CategorySheet';
import { DateSheet, OptionSheet } from './OptionSheet';
import { StatusToast, type StatusMessage } from './StatusToast';
import type { SubItemOption } from './SubItemPicker';
import { etiquetaEvento, etiquetaRubro, loadEventosParaAsignar, type EventosParaAsignar } from '@/lib/eventos-data';
import { textoErrorAsignar } from '@/lib/eventos/asociar';
import { EventoDeGasto } from '@/components/eventos/AsignarEvento';
import { useEffectivePlan } from '@/lib/hooks/useEffectivePlan';
import { isPremium } from '@/lib/plans';

type SheetView = 'detail' | 'category' | 'date' | 'payment' | 'evento';

interface SheetState {
  view: SheetView;
  txId: string;
  /** Vista a la que vuelven "Escape" o tocar fuera (null cierra la hoja). */
  back: SheetView | null;
}

const SHEET_LABEL: Record<SheetView, string> = {
  detail: 'Detalle del movimiento',
  category: 'Elegir categoría',
  date: 'Elegir fecha',
  payment: 'Forma de pago',
  evento: 'Elegir evento',
};

const FLASH_MS = 1600;

function byDateDesc(a: SearchTransaction, b: SearchTransaction): number {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  return a.id < b.id ? 1 : -1;
}

interface UseTxSheetsOptions {
  rows: SearchTransaction[];
  setRows: Dispatch<SetStateAction<SearchTransaction[]>>;
  categories: BudgetCategory[];
  fmt: (n: number) => string;
  today: string;
  /** Algo cambió en la base (reclasificación, deshacer o borrado confirmado). */
  onChanged: () => void;
  /** Mientras la hoja carga datos nuevos no se cierra por "movimiento no encontrado". */
  loading?: boolean;
}

/**
 * Detalle de un movimiento y sus sub-hojas (categoría, fecha, forma de
 * pago), con borrado y reclasificación con "Deshacer". Lo usan Movimientos
 * e Inicio; `element` va una vez en la página.
 */
export function useTxSheets({ rows, setRows, categories, fmt, today, onChanged, loading = false }: UseTxSheetsOptions) {
  const supabase = useMemo(() => createClient(), []);
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [message, setMessage] = useState<StatusMessage | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  const [flashNew, setFlashNew] = useState(false);

  const flow = useReclassifyFlow(categories, onChanged);

  // Partes del Plan del mes de estas categorías (para "¿De qué parte?" y el detalle).
  const [subItems, setSubItems] = useState<SubItemOption[]>([]);
  const catIds = categories.map((c) => c.id).sort().join(',');
  useEffect(() => {
    if (!catIds) return;
    let cancelled = false;
    supabase
      .from('budget_sub_items')
      .select('id, category_id, name')
      .in('category_id', catIds.split(','))
      .order('created_at', { ascending: true })
      .then(({ data }: { data: SubItemOption[] | null }) => { if (!cancelled) setSubItems(data ?? []); });
    return () => { cancelled = true; };
  }, [supabase, catIds]);
  const deletion = useUndoableDelete(setRows, onChanged);

  // Plan › Eventos: los del hogar y el rubro del movimiento abierto.
  const plan = useEffectivePlan();
  const [eventos, setEventos] = useState<EventosParaAsignar>({ todos: [], asignables: [] });
  const asignables = plan && isPremium(plan.plan) && plan.access !== 'view' ? eventos.asignables : [];
  const [savingEvento, setSavingEvento] = useState(false);
  const [txEvento, setTxEvento] = useState<{ txId: string; conceptoId: string | null } | null>(null);
  useEffect(() => {
    let cancelled = false;
    void loadEventosParaAsignar(supabase).then((e) => { if (!cancelled) setEventos(e); });
    return () => { cancelled = true; };
  }, [supabase]);
  const detailId = sheet?.view === 'detail' ? sheet.txId : null;
  useEffect(() => {
    if (!detailId || eventos.todos.length === 0 || txEvento?.txId === detailId) return;
    let cancelled = false;
    supabase.from('transactions').select('evento_concepto_id').eq('id', detailId).maybeSingle()
      .then(({ data }: { data: { evento_concepto_id: string | null } | null }) => {
        if (!cancelled) setTxEvento({ txId: detailId, conceptoId: data?.evento_concepto_id ?? null });
      });
    return () => { cancelled = true; };
  }, [supabase, detailId, eventos.todos.length, txEvento?.txId]);

  async function saveEvento(id: string, conceptoId: string | null) {
    setSavingEvento(true);
    const { error } = await supabase.from('transactions').update({ evento_concepto_id: conceptoId }).eq('id', id);
    setSavingEvento(false);
    if (error) {
      setMessage({ text: textoErrorAsignar(error.message), tone: 'error' });
      return;
    }
    setTxEvento({ txId: id, conceptoId });
    setSheet({ view: 'detail', txId: id, back: null });
    flash(id);
    // Lo gastado y los comercios del evento cambiaron.
    setEventos(await loadEventosParaAsignar(supabase));
    onChanged();
  }

  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Resalta una fila; `isNew`: además entra deslizando (recién agregada, llega al recargar). */
  const flash = useCallback((id: string, isNew = false) => {
    setFlashId(id);
    setFlashNew(isNew);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashId(null), isNew ? FLASH_MS + 1000 : FLASH_MS);
  }, []);
  const flashFor = useCallback(
    (id: string): boolean | 'new' => (flashId === id ? (flashNew ? 'new' : true) : false),
    [flashId, flashNew],
  );

  const selected = sheet ? rows.find((r) => r.id === sheet.txId) ?? null : null;

  // Si el movimiento abierto desaparece (se borró o cambió de filtro), se cierra la hoja.
  useEffect(() => {
    if (sheet && !loading && !selected) setSheet(null);
  }, [sheet, selected, loading]);

  function closeSheet() {
    setSheet((s) => (s?.back ? { ...s, view: s.back, back: null } : null));
    flow.clearError();
  }

  const openDetail = useCallback((id: string) => setSheet({ view: 'detail', txId: id, back: null }), []);

  const openCategory = useCallback((id: string, fromDetail = false) => {
    flow.clearError();
    setSheet({ view: 'category', txId: id, back: fromDetail ? 'detail' : null });
  }, [flow]);

  function deleteTx(tx: SearchTransaction) {
    const index = rows.findIndex((r) => r.id === tx.id);
    if (index === -1) return;
    setSheet(null);
    if (flow.undoVisible) flow.dismissUndo();
    deletion.remove(tx, index);
  }

  /** Cambio optimista de un campo; si Supabase falla, se revierte. */
  const household = useHouseholdPeople();

  async function updateTx(id: string, patch: Partial<Pick<SearchTransaction, 'date' | 'payment_method' | 'description' | 'note' | 'paid_by' | 'scope' | 'amount'>>) {
    const prev = rows.find((r) => r.id === id);
    if (!prev) return;
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)).sort(byDateDesc));
    const { error } = await supabase.from('transactions').update(patch).eq('id', id);
    if (error) {
      setRows((rs) => rs.map((r) => (r.id === id ? prev : r)).sort(byDateDesc));
      setMessage({ text: 'No se pudo guardar el cambio. Intenta de nuevo.', tone: 'error' });
      return;
    }
    flash(id);
    // Fecha o monto cambian los totales del periodo.
    if (patch.date || patch.amount !== undefined) onChanged();
  }

  async function saveCategory(
    tx: SearchTransaction, categoryId: string, type: 'expense' | 'income', applyToOthers: boolean, subItemId: string | null,
  ) {
    const subChanged = subItemId !== (tx.budget_sub_item_id ?? null);
    if (categoryId === tx.category_id && type === tx.type && !subChanged) {
      setSheet({ view: 'detail', txId: tx.id, back: null });
      return;
    }
    if (flow.undoVisible) flow.dismissUndo();
    // Sin partes en juego no se toca la columna (funciona aunque falte la migración).
    const sub = subItemId !== null || tx.budget_sub_item_id ? subItemId : undefined;
    const ok = await flow.reclassifyDirect(tx, categoryId, type, applyToOthers, sub);
    if (!ok) return;
    const cat = categories.find((c) => c.id === categoryId);
    setRows((rs) => rs.map((r) => (r.id === tx.id ? {
      ...r,
      category_id: categoryId,
      category_name: cat?.name ?? r.category_name,
      category_bucket: (cat?.bucket ?? r.category_bucket) as SearchTransaction['category_bucket'],
      category_icon: cat?.icon ?? null,
      type,
      transaction_type: deriveTransactionType(type, cat?.bucket),
      budget_sub_item_id: subItemId,
    } : r)));
    flash(tx.id);
    setSheet({ view: 'detail', txId: tx.id, back: null });
  }

  const element = (
    <>
      <BottomSheet themed open={!!sheet && !!selected} onClose={closeSheet} label={sheet ? SHEET_LABEL[sheet.view] : undefined}>
        {sheet?.view === 'detail' && selected && (
          <TxDetailSheet
            tx={selected}
            today={today}
            fmt={fmt}
            onOpenCategory={() => openCategory(selected.id, true)}
            onOpenDate={() => setSheet({ view: 'date', txId: selected.id, back: 'detail' })}
            onOpenPayment={() => setSheet({ view: 'payment', txId: selected.id, back: 'detail' })}
            onSaveText={(id, patch) => { void updateTx(id, patch); }}
            onSaveAmount={(id, amount) => { void updateTx(id, { amount }); }}
            onDelete={() => deleteTx(selected)}
            onDone={() => setSheet(null)}
            subItemName={subItems.find((p) => p.id === selected.budget_sub_item_id)?.name}
            people={household.shared ? household.people : undefined}
            onSaveHousehold={(id, patch) => { void updateTx(id, patch); }}
            eventoLabel={txEvento?.txId !== selected.id || (!txEvento.conceptoId && asignables.length === 0) ? undefined
              : etiquetaRubro(eventos.todos, txEvento.conceptoId)}
            onOpenEvento={() => setSheet({ view: 'evento', txId: selected.id, back: 'detail' })}
          />
        )}
        {sheet?.view === 'evento' && selected && (
          <EventoDeGasto
            key={selected.id}
            eventos={asignables}
            rubroActual={txEvento?.txId === selected.id ? txEvento.conceptoId : null}
            etiquetaActual={txEvento?.txId === selected.id ? etiquetaRubro(eventos.todos, txEvento.conceptoId) : null}
            gasto={{ descripcion: selected.description, fecha: selected.date, categoria: selected.category_name }}
            monto={txEvento?.conceptoId ? 0 : Number(selected.amount)}
            fmt={fmt}
            saving={savingEvento}
            onSave={(rubroId) => { void saveEvento(selected.id, rubroId); }}
          />
        )}
        {sheet?.view === 'category' && selected && (
          <CategorySheet
            key={selected.id}
            categories={categories}
            type={selected.type}
            subtitle={`${selected.description || selected.category_name} · ${fmt(Number(selected.amount))}`}
            initialCategoryId={selected.category_id}
            othersCount={(catId) => sameMerchantOthers(rows, selected, catId).length}
            merchantName={selected.description ?? ''}
            saving={flow.saving}
            error={flow.error}
            subItems={subItems}
            initialSubItemId={selected.budget_sub_item_id ?? null}
            onMissingSubItem={() => setMessage({ text: 'Elige de qué parte.', tone: 'error' })}
            onSave={(catId, type, applyAll, subId) => { void saveCategory(selected, catId, type, applyAll, subId); }}
          />
        )}
        {sheet?.view === 'date' && selected && (
          <DateSheet
            today={today}
            selected={selected.date}
            onSelect={(date) => {
              void updateTx(selected.id, { date });
              setSheet({ view: 'detail', txId: selected.id, back: null });
            }}
          />
        )}
        {sheet?.view === 'payment' && selected && (
          <OptionSheet<PaymentMethod>
            title={selected.type === 'income' ? '¿Cómo lo recibiste?' : '¿Con qué pagaste?'}
            options={PAYMENT_OPTIONS}
            selected={selected.payment_method}
            onSelect={(pm) => {
              void updateTx(selected.id, { payment_method: pm });
              setSheet({ view: 'detail', txId: selected.id, back: null });
            }}
          />
        )}
      </BottomSheet>

      <UndoToast
        visible={flow.undoVisible}
        title={flow.undoTitle}
        subtitle={flow.undoSubtitle || undefined}
        onUndo={flow.doUndo}
        onDismiss={flow.dismissUndo}
        duration={DELETE_UNDO_MS}
      />

      <UndoToast
        key={deletion.pending?.id}
        visible={!!deletion.pending}
        title={deletion.pending
          ? `Borraste ${deletion.pending.description || deletion.pending.category_name} · ${fmt(Number(deletion.pending.amount))}`
          : ''}
        onUndo={deletion.undo}
        onDismiss={deletion.commit}
        duration={DELETE_UNDO_MS}
      />

      <StatusToast message={message} onDone={() => setMessage(null)} />
    </>
  );

  return {
    element,
    openDetail,
    openCategory,
    deleteTx,
    flash,
    flashId,
    /** Valor de `flash` para la fila `id` (TxRow / SwipeRow). */
    flashFor,
    /** Id con borrado pendiente: hay que filtrarlo al recargar. */
    getPendingDeleteId: deletion.getPendingId,
    deleteError: deletion.error,
    showMessage: setMessage,
    /** Eventos del hogar (también los terminados). */
    eventos: eventos.todos,
    /** "🏖️ Viaje familiar" si el gasto es de un evento. */
    eventoDe: (tx: SearchTransaction) => etiquetaEvento(eventos.todos, tx.evento_concepto_id),
  };
}
