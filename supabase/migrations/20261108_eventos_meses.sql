-- ══════════════════════════════════════════════
-- Eventos, segunda parte: meses de gasto, borradores, plantillas y vistas
-- ══════════════════════════════════════════════
-- Amplía 20261105_eventos.sql (no crea tablas paralelas). Un "rubro" es una
-- fila de evento_conceptos. Idempotente.
-- · eventos: personas, presupuesto total, borrador y los interruptores.
--   Estado: cerrado = archived_at, borrador = borrador, abierto = lo demás.
-- · evento_concepto_meses: en qué meses se espera gastar cada rubro.
--   Un rubro sin meses cuenta en el mes del evento (evento_plan_mensual).
-- · evento_plantillas: "Mis plantillas" del hogar.
-- · evento_plan_snapshots: lo esperado de cada rubro al cerrar el mes.
-- · Escribir en eventos es de Premium también en la base: si el dueño deja de
--   serlo, los eventos quedan de solo lectura. Aún se puede quitar un gasto
--   del evento, y eliminarlo o terminarlo.
-- · Un gasto sigue en un solo evento: transactions.evento_concepto_id apunta
--   al rubro y el rubro a su evento. Borrar un rubro pasa sus gastos a
--   Imprevistos; borrar el evento los deja sin evento.

-- ── eventos ──
ALTER TABLE eventos ADD COLUMN IF NOT EXISTS personas INT;
ALTER TABLE eventos ADD COLUMN IF NOT EXISTS presupuesto_total NUMERIC(14,2);
ALTER TABLE eventos ADD COLUMN IF NOT EXISTS borrador BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE eventos ADD COLUMN IF NOT EXISTS sumar_al_plan BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE eventos ADD COLUMN IF NOT EXISTS avisar_80 BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE eventos ADD COLUMN IF NOT EXISTS familia_asocia BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE eventos ADD COLUMN IF NOT EXISTS reajustar_meses BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE eventos ADD COLUMN IF NOT EXISTS ajustar_imprevistos BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE eventos DROP CONSTRAINT IF EXISTS eventos_personas_check;
ALTER TABLE eventos ADD CONSTRAINT eventos_personas_check CHECK (personas BETWEEN 1 AND 100000);
ALTER TABLE eventos DROP CONSTRAINT IF EXISTS eventos_presupuesto_total_check;
ALTER TABLE eventos ADD CONSTRAINT eventos_presupuesto_total_check CHECK (presupuesto_total >= 0);
ALTER TABLE eventos DROP CONSTRAINT IF EXISTS eventos_tipo_check;
ALTER TABLE eventos ADD CONSTRAINT eventos_tipo_check
  CHECK (tipo IN ('cumpleanos', 'graduacion', 'vacacion', 'boda', 'comunion', 'otro'));

-- ── Rubros: cuál es Imprevistos (uno por evento) ──
ALTER TABLE evento_conceptos ADD COLUMN IF NOT EXISTS imprevistos BOOLEAN NOT NULL DEFAULT false;
UPDATE evento_conceptos c SET imprevistos = true
WHERE c.id IN (
  SELECT DISTINCT ON (evento_id) id FROM evento_conceptos
  WHERE lower(trim(nombre)) = 'imprevistos'
  ORDER BY evento_id, orden, created_at
) AND NOT EXISTS (SELECT 1 FROM evento_conceptos x WHERE x.evento_id = c.evento_id AND x.imprevistos);
CREATE UNIQUE INDEX IF NOT EXISTS idx_evento_conceptos_imprevistos ON evento_conceptos(evento_id) WHERE imprevistos;

-- ── Meses esperados de cada rubro ──
CREATE TABLE IF NOT EXISTS evento_concepto_meses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  concepto_id UUID NOT NULL REFERENCES evento_conceptos(id) ON DELETE CASCADE,
  household_id UUID NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  mes DATE NOT NULL CHECK (EXTRACT(DAY FROM mes) = 1),
  monto NUMERIC(14,2) NOT NULL CHECK (monto >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (concepto_id, mes)
);
CREATE INDEX IF NOT EXISTS idx_evento_concepto_meses_hogar ON evento_concepto_meses(household_id, mes);

-- ── Mis plantillas ──
-- rubros: [{ nombre, pct, imprevistos, meses: [{ antes, pct }] }]; `antes` es
-- cuántos meses antes del evento se gasta (0 = el mes del evento).
CREATE TABLE IF NOT EXISTS evento_plantillas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id UUID NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL CHECK (length(trim(nombre)) > 0),
  tipo TEXT NOT NULL CHECK (tipo IN ('cumpleanos', 'graduacion', 'vacacion', 'boda', 'comunion', 'otro')),
  rubros JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT evento_plantillas_rubros_check
    CHECK (CASE WHEN jsonb_typeof(rubros) = 'array' THEN jsonb_array_length(rubros) <= 40 ELSE false END)
);
CREATE INDEX IF NOT EXISTS idx_evento_plantillas_hogar ON evento_plantillas(household_id, created_at);

-- ── Lo esperado al cerrar el mes ──
CREATE TABLE IF NOT EXISTS evento_plan_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id UUID NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  evento_id UUID NOT NULL REFERENCES eventos(id) ON DELETE CASCADE,
  -- Si el rubro se borra después, lo que se esperaba ese mes no cambia.
  concepto_id UUID REFERENCES evento_conceptos(id) ON DELETE SET NULL,
  nombre TEXT NOT NULL,
  mes DATE NOT NULL,
  monto NUMERIC(14,2) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (concepto_id, mes)
);
CREATE INDEX IF NOT EXISTS idx_evento_plan_snapshots_hogar ON evento_plan_snapshots(household_id, mes);

-- ── Lo esperado por rubro y mes ──
CREATE OR REPLACE VIEW evento_plan_mensual WITH (security_invoker = true) AS
  SELECT e.household_id, e.id AS evento_id, c.id AS concepto_id, c.nombre, m.mes, m.monto,
         e.sumar_al_plan, e.borrador, e.archived_at
  FROM evento_concepto_meses m
  JOIN evento_conceptos c ON c.id = m.concepto_id
  JOIN eventos e ON e.id = c.evento_id
  UNION ALL
  -- Rubros sin meses definidos: todo en el mes del evento.
  SELECT e.household_id, e.id, c.id, c.nombre, date_trunc('month', e.fecha_inicio)::date, c.presupuesto,
         e.sumar_al_plan, e.borrador, e.archived_at
  FROM evento_conceptos c
  JOIN eventos e ON e.id = c.evento_id
  WHERE e.fecha_inicio IS NOT NULL AND c.presupuesto > 0
    AND NOT EXISTS (SELECT 1 FROM evento_concepto_meses m WHERE m.concepto_id = c.id);

-- ── Premium en la base ──
-- ¿El dueño del hogar tiene Premium, Familiar o su prueba? (como ownPlan en lib/plans.ts)
CREATE OR REPLACE FUNCTION hogar_es_premium(p_household UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM households h JOIN users o ON o.id = h.owner_id
    WHERE h.id = p_household AND (o.plan IN ('premium', 'family') OR o.trial_ends_at > NOW())
  )
$$;
REVOKE ALL ON FUNCTION hogar_es_premium(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION hogar_es_premium(UUID) TO service_role;

-- Hogares donde la persona puede escribir y que son Premium.
CREATE OR REPLACE FUNCTION get_my_premium_household_ids()
RETURNS SETOF UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT w.id FROM get_my_writable_household_ids() AS w(id) WHERE hogar_es_premium(w.id)
$$;
REVOKE ALL ON FUNCTION get_my_premium_household_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION get_my_premium_household_ids() TO authenticated, service_role;

-- ── Mismo hogar ──
CREATE OR REPLACE FUNCTION evento_mes_mismo_hogar()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM evento_conceptos c WHERE c.id = NEW.concepto_id AND c.household_id = NEW.household_id) THEN
    RAISE EXCEPTION 'concepto_de_otro_hogar';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_evento_mes_hogar ON evento_concepto_meses;
CREATE TRIGGER trg_evento_mes_hogar
  BEFORE INSERT OR UPDATE OF concepto_id, household_id ON evento_concepto_meses
  FOR EACH ROW EXECUTE FUNCTION evento_mes_mismo_hogar();

-- Si un evento cambia de hogar (unir cuentas), lo suyo va con él.
CREATE OR REPLACE FUNCTION evento_cambia_hogar()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE evento_conceptos SET household_id = NEW.household_id WHERE evento_id = NEW.id;
  UPDATE evento_concepto_meses SET household_id = NEW.household_id
  WHERE concepto_id IN (SELECT id FROM evento_conceptos WHERE evento_id = NEW.id);
  UPDATE evento_plan_snapshots SET household_id = NEW.household_id WHERE evento_id = NEW.id;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_evento_cambia_hogar ON eventos;
CREATE TRIGGER trg_evento_cambia_hogar
  AFTER UPDATE OF household_id ON eventos
  FOR EACH ROW WHEN (OLD.household_id IS DISTINCT FROM NEW.household_id)
  EXECUTE FUNCTION evento_cambia_hogar();

-- ── Asignar un gasto a un rubro ──
-- · Solo gastos, y solo rubros del mismo hogar.
-- · Si el movimiento cambia de hogar y su evento no, queda sin evento.
-- · Asignar es de Premium. Un movimiento nuevo de una cuenta gratis entra sin
--   evento (así "Deshacer" un borrado no falla); cambiar el rubro da error.
-- · familia_asocia = false: solo el dueño del hogar asigna.
CREATE OR REPLACE FUNCTION transaccion_evento_mismo_hogar()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hogar UUID;
  v_evento UUID;
  v_familia BOOLEAN;
  v_dueno UUID;
BEGIN
  IF NEW.evento_concepto_id IS NULL THEN RETURN NEW; END IF;
  IF NEW.type = 'income' THEN NEW.evento_concepto_id := NULL; RETURN NEW; END IF;

  SELECT c.household_id, c.evento_id, e.familia_asocia, h.owner_id
  INTO v_hogar, v_evento, v_familia, v_dueno
  FROM evento_conceptos c
  JOIN eventos e ON e.id = c.evento_id
  JOIN households h ON h.id = e.household_id
  WHERE c.id = NEW.evento_concepto_id;

  IF v_hogar IS DISTINCT FROM NEW.household_id THEN
    IF TG_OP = 'UPDATE' AND NEW.household_id IS DISTINCT FROM OLD.household_id
       AND NEW.evento_concepto_id IS NOT DISTINCT FROM OLD.evento_concepto_id THEN
      NEW.evento_concepto_id := NULL;
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'concepto_de_otro_hogar';
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.evento_concepto_id IS NOT DISTINCT FROM OLD.evento_concepto_id THEN RETURN NEW; END IF;

  IF NOT hogar_es_premium(NEW.household_id) THEN
    IF TG_OP = 'INSERT' THEN NEW.evento_concepto_id := NULL; RETURN NEW; END IF;
    RAISE EXCEPTION 'eventos_premium';
  END IF;

  IF NOT v_familia AND auth.uid() IS NOT NULL AND auth.uid() IS DISTINCT FROM v_dueno THEN
    -- Mover entre rubros del mismo evento sí se puede.
    IF TG_OP = 'UPDATE' AND EXISTS (SELECT 1 FROM evento_conceptos c WHERE c.id = OLD.evento_concepto_id AND c.evento_id = v_evento) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'evento_sin_familia';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_transaccion_evento_hogar ON transactions;
CREATE TRIGGER trg_transaccion_evento_hogar
  BEFORE INSERT OR UPDATE OF evento_concepto_id, household_id, type ON transactions
  FOR EACH ROW EXECUTE FUNCTION transaccion_evento_mismo_hogar();

-- ── Borrar un rubro: sus gastos pasan a Imprevistos ──
CREATE OR REPLACE FUNCTION evento_concepto_borrado()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_destino UUID;
BEGIN
  -- Se está borrando el evento o el hogar completo: no hay nada que mover.
  IF NOT EXISTS (SELECT 1 FROM eventos e JOIN households h ON h.id = e.household_id WHERE e.id = OLD.evento_id) THEN RETURN OLD; END IF;
  IF NOT EXISTS (SELECT 1 FROM transactions WHERE evento_concepto_id = OLD.id) THEN RETURN OLD; END IF;
  IF OLD.imprevistos THEN RAISE EXCEPTION 'imprevistos_con_gastos'; END IF;

  SELECT id INTO v_destino FROM evento_conceptos WHERE evento_id = OLD.evento_id AND imprevistos;
  IF v_destino IS NULL THEN
    INSERT INTO evento_conceptos (evento_id, household_id, nombre, presupuesto, orden, imprevistos)
    VALUES (OLD.evento_id, OLD.household_id, 'Imprevistos', 0,
            (SELECT COALESCE(max(orden), 0) + 1 FROM evento_conceptos WHERE evento_id = OLD.evento_id), true)
    RETURNING id INTO v_destino;
  END IF;
  UPDATE transactions SET evento_concepto_id = v_destino WHERE evento_concepto_id = OLD.id;
  RETURN OLD;
END;
$$;
DROP TRIGGER IF EXISTS trg_evento_concepto_borrado ON evento_conceptos;
CREATE TRIGGER trg_evento_concepto_borrado
  BEFORE DELETE ON evento_conceptos
  FOR EACH ROW EXECUTE FUNCTION evento_concepto_borrado();

-- ── Guardar rubros y meses de una vez ──
-- p_rubros: [{ id?, nombre, presupuesto, imprevistos?, meses: [{ mes: 'YYYY-MM', monto }] }]
-- en su orden. Los rubros que no vienen se borran. Los meses de cada rubro
-- deben sumar su presupuesto. Corre con los permisos de quien llama (RLS).
CREATE OR REPLACE FUNCTION guardar_evento_rubros(p_evento UUID, p_rubros JSONB, p_total NUMERIC DEFAULT NULL)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_hogar UUID;
  v_id UUID;
  v_ids UUID[] := '{}';
  v_presupuesto NUMERIC(14,2);
  v_meses JSONB;
  r RECORD;
BEGIN
  SELECT household_id INTO v_hogar FROM eventos WHERE id = p_evento;
  IF v_hogar IS NULL THEN RAISE EXCEPTION 'evento_no_encontrado'; END IF;
  IF auth.uid() IS NOT NULL AND v_hogar NOT IN (SELECT get_my_premium_household_ids()) THEN
    RAISE EXCEPTION 'eventos_premium';
  END IF;
  IF p_rubros IS NULL OR jsonb_typeof(p_rubros) <> 'array' OR jsonb_array_length(p_rubros) > 40 THEN
    RAISE EXCEPTION 'rubros_invalidos';
  END IF;

  -- Bloquea el evento: dos personas guardando a la vez no se mezclan.
  UPDATE eventos SET presupuesto_total = COALESCE(p_total, presupuesto_total), updated_at = NOW() WHERE id = p_evento;
  UPDATE evento_conceptos SET imprevistos = false WHERE evento_id = p_evento AND imprevistos;

  FOR r IN SELECT value AS v, ordinality AS n FROM jsonb_array_elements(p_rubros) WITH ORDINALITY LOOP
    v_presupuesto := COALESCE((r.v->>'presupuesto')::numeric, 0);
    v_id := NULLIF(r.v->>'id', '')::uuid;
    IF v_id IS NULL THEN
      INSERT INTO evento_conceptos (evento_id, household_id, nombre, presupuesto, orden, imprevistos)
      VALUES (p_evento, v_hogar, trim(r.v->>'nombre'), v_presupuesto, r.n - 1, COALESCE((r.v->>'imprevistos')::boolean, false))
      RETURNING id INTO v_id;
    ELSE
      UPDATE evento_conceptos SET
        nombre = trim(r.v->>'nombre'), presupuesto = v_presupuesto, orden = r.n - 1,
        imprevistos = COALESCE((r.v->>'imprevistos')::boolean, false)
      WHERE id = v_id AND evento_id = p_evento;
      IF NOT FOUND THEN RAISE EXCEPTION 'rubro_no_encontrado'; END IF;
    END IF;
    v_ids := v_ids || v_id;

    v_meses := COALESCE(NULLIF(r.v->'meses', 'null'::jsonb), '[]'::jsonb);
    IF jsonb_array_length(v_meses) > 0
       AND (SELECT sum((m->>'monto')::numeric(14,2)) FROM jsonb_array_elements(v_meses) m) IS DISTINCT FROM v_presupuesto THEN
      RAISE EXCEPTION 'meses_no_cuadran';
    END IF;
    DELETE FROM evento_concepto_meses WHERE concepto_id = v_id;
    INSERT INTO evento_concepto_meses (concepto_id, household_id, mes, monto)
      SELECT v_id, v_hogar, to_date(m->>'mes', 'YYYY-MM'), (m->>'monto')::numeric(14,2) FROM jsonb_array_elements(v_meses) m;
  END LOOP;

  DELETE FROM evento_conceptos WHERE evento_id = p_evento AND NOT (id = ANY (v_ids));
END;
$$;
REVOKE ALL ON FUNCTION guardar_evento_rubros(UUID, JSONB, NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION guardar_evento_rubros(UUID, JSONB, NUMERIC) TO authenticated, service_role;

-- ── RLS y permisos ──
-- En producción la política de rubros está dividida por operación
-- ("… - insert", "… - update", "… - delete"): se quitan todas las de escritura.
DO $$
DECLARE p RECORD;
BEGIN
  FOR p IN
    SELECT tablename, policyname FROM pg_policies
    WHERE schemaname = 'public'
      AND ((tablename = 'evento_conceptos' AND cmd <> 'SELECT') OR (tablename = 'eventos' AND cmd IN ('ALL', 'INSERT', 'UPDATE')))
  LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, p.tablename);
  END LOOP;
END $$;
CREATE POLICY "Premium writers can update eventos" ON eventos
  FOR UPDATE USING (household_id IN (SELECT get_my_premium_household_ids()))
  WITH CHECK (household_id IN (SELECT get_my_premium_household_ids()));
GRANT UPDATE (personas, presupuesto_total, borrador, sumar_al_plan, avisar_80, familia_asocia, reajustar_meses, ajustar_imprevistos)
  ON eventos TO authenticated;

CREATE POLICY "Premium writers can manage evento conceptos" ON evento_conceptos
  FOR ALL USING (household_id IN (SELECT get_my_premium_household_ids()))
  WITH CHECK (household_id IN (SELECT get_my_premium_household_ids()));

ALTER TABLE evento_concepto_meses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Members can view evento meses" ON evento_concepto_meses;
CREATE POLICY "Members can view evento meses" ON evento_concepto_meses
  FOR SELECT USING (household_id IN (SELECT get_my_household_ids()));
DROP POLICY IF EXISTS "Premium writers can manage evento meses" ON evento_concepto_meses;
CREATE POLICY "Premium writers can manage evento meses" ON evento_concepto_meses
  FOR ALL USING (household_id IN (SELECT get_my_premium_household_ids()))
  WITH CHECK (household_id IN (SELECT get_my_premium_household_ids()));
REVOKE ALL ON evento_concepto_meses FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON evento_concepto_meses TO authenticated;

ALTER TABLE evento_plantillas ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Members can view evento plantillas" ON evento_plantillas;
CREATE POLICY "Members can view evento plantillas" ON evento_plantillas
  FOR SELECT USING (household_id IN (SELECT get_my_household_ids()));
DROP POLICY IF EXISTS "Premium writers can insert evento plantillas" ON evento_plantillas;
CREATE POLICY "Premium writers can insert evento plantillas" ON evento_plantillas
  FOR INSERT WITH CHECK (household_id IN (SELECT get_my_premium_household_ids()));
DROP POLICY IF EXISTS "Premium writers can update evento plantillas" ON evento_plantillas;
CREATE POLICY "Premium writers can update evento plantillas" ON evento_plantillas
  FOR UPDATE USING (household_id IN (SELECT get_my_premium_household_ids()))
  WITH CHECK (household_id IN (SELECT get_my_premium_household_ids()));
DROP POLICY IF EXISTS "Writers can delete evento plantillas" ON evento_plantillas;
CREATE POLICY "Writers can delete evento plantillas" ON evento_plantillas
  FOR DELETE USING (household_id IN (SELECT get_my_writable_household_ids()));
REVOKE ALL ON evento_plantillas FROM anon, authenticated;
GRANT SELECT, DELETE ON evento_plantillas TO authenticated;
GRANT INSERT (household_id, nombre, tipo, rubros) ON evento_plantillas TO authenticated;
GRANT UPDATE (nombre, rubros) ON evento_plantillas TO authenticated;

ALTER TABLE evento_plan_snapshots ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Members can view evento snapshots" ON evento_plan_snapshots;
CREATE POLICY "Members can view evento snapshots" ON evento_plan_snapshots
  FOR SELECT USING (household_id IN (SELECT get_my_household_ids()));
REVOKE ALL ON evento_plan_snapshots FROM anon, authenticated;
GRANT SELECT ON evento_plan_snapshots TO authenticated;

REVOKE ALL ON evento_plan_mensual FROM anon, authenticated;
GRANT SELECT ON evento_plan_mensual TO authenticated;

-- ── Cierre de mes: también lo esperado de los eventos ──
CREATE OR REPLACE FUNCTION snapshot_budget_month(
  p_household UUID,
  p_month DATE,
  p_backfilled BOOLEAN DEFAULT false
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  rows_inserted INTEGER;
BEGIN
  INSERT INTO budget_snapshots (household_id, category_id, month, amount, pace_mode, expected_day, is_backfilled)
  SELECT p_household, bc.id, p_month, bc.budgeted_amount, bc.pace_mode, bc.expected_day, p_backfilled
  FROM budget_categories bc
  WHERE bc.household_id = p_household
    AND bc.budgeted_amount > 0
  ON CONFLICT (household_id, category_id, month) DO NOTHING;
  GET DIAGNOSTICS rows_inserted = ROW_COUNT;

  INSERT INTO evento_plan_snapshots (household_id, evento_id, concepto_id, nombre, mes, monto)
  SELECT v.household_id, v.evento_id, v.concepto_id, v.nombre, v.mes, v.monto
  FROM evento_plan_mensual v
  WHERE v.household_id = p_household AND v.mes = p_month AND v.sumar_al_plan AND NOT v.borrador
  ON CONFLICT (concepto_id, mes) DO NOTHING;

  RETURN rows_inserted;
END;
$$;
-- Solo la llaman el cron y el script de respaldo (service role).
REVOKE ALL ON FUNCTION snapshot_budget_month(UUID, DATE, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION snapshot_budget_month(UUID, DATE, BOOLEAN) TO service_role;

-- ── Aviso de un rubro al 80 % ──
DO $$
BEGIN
  IF to_regclass('public.notification_log') IS NOT NULL THEN
    ALTER TABLE notification_log DROP CONSTRAINT IF EXISTS notification_log_type_check;
    ALTER TABLE notification_log ADD CONSTRAINT notification_log_type_check CHECK (type IN ('inactivity', 'month_close', 'month_start', 'due', 'cap', 'month_end', 'income', 'apple_pay', 'household', 'trial', 'bill', 'weekly',
                      'recurring_reminder', 'price_alert', 'weekly_snapshot', 'evento'));
  END IF;
END $$;

-- ── Movimientos: Todo / Normal / Eventos ──
-- p_vista: 'normal' (sin eventos), 'eventos' (solo eventos) o NULL (todo).
-- p_evento_id: solo ese evento.
DROP FUNCTION IF EXISTS search_transactions(TEXT, DATE, DATE, UUID, NUMERIC, NUMERIC, TEXT, INT, DATE, UUID, TEXT, UUID, TEXT);

CREATE OR REPLACE FUNCTION search_transactions(
  p_query TEXT DEFAULT NULL,
  p_from DATE DEFAULT NULL,
  p_to DATE DEFAULT NULL,
  p_category_id UUID DEFAULT NULL,
  p_min_amount NUMERIC DEFAULT NULL,
  p_max_amount NUMERIC DEFAULT NULL,
  p_transaction_type TEXT DEFAULT NULL,
  p_limit INT DEFAULT 30,
  p_cursor_date DATE DEFAULT NULL,
  p_cursor_id UUID DEFAULT NULL,
  p_type TEXT DEFAULT NULL,
  p_paid_by UUID DEFAULT NULL,
  p_scope TEXT DEFAULT NULL,
  p_vista TEXT DEFAULT NULL,
  p_evento_id UUID DEFAULT NULL
)
RETURNS TABLE (
  id UUID,
  household_id UUID,
  category_id UUID,
  amount NUMERIC,
  description TEXT,
  date DATE,
  source TEXT,
  payment_method TEXT,
  voice_raw_text TEXT,
  category_source TEXT,
  transaction_type TEXT,
  created_at TIMESTAMPTZ,
  category_name TEXT,
  category_bucket TEXT,
  category_icon TEXT,
  type TEXT,
  note TEXT,
  original_amount NUMERIC,
  original_currency TEXT,
  paid_by UUID,
  scope TEXT
)
LANGUAGE sql STABLE
SECURITY INVOKER
SET search_path = public, extensions
AS $$
  WITH q AS (
    SELECT '%' || extensions.unaccent(lower(
      replace(replace(replace(p_query, '\', '\\'), '%', '\%'), '_', '\_')
    )) || '%' AS pattern
  )
  SELECT
    t.id,
    t.household_id,
    t.category_id,
    t.amount,
    t.description,
    t.date,
    t.source,
    t.payment_method,
    t.voice_raw_text,
    t.category_source,
    t.transaction_type,
    t.created_at,
    bc.name AS category_name,
    bc.bucket AS category_bucket,
    bc.icon AS category_icon,
    t.type,
    t.note,
    t.original_amount,
    t.original_currency,
    t.paid_by,
    t.scope
  FROM transactions t
  LEFT JOIN budget_categories bc ON bc.id = t.category_id
  CROSS JOIN q
  WHERE
    (p_query IS NULL OR p_query = '' OR
      extensions.unaccent(lower(coalesce(t.description, ''))) LIKE q.pattern OR
      extensions.unaccent(lower(coalesce(bc.name, ''))) LIKE q.pattern
    )
    AND (p_from IS NULL OR t.date >= p_from)
    AND (p_to IS NULL OR t.date <= p_to)
    AND (p_category_id IS NULL OR t.category_id = p_category_id)
    AND (p_min_amount IS NULL OR t.amount >= p_min_amount)
    AND (p_max_amount IS NULL OR t.amount <= p_max_amount)
    AND (p_transaction_type IS NULL OR t.transaction_type = p_transaction_type)
    AND (p_type IS NULL OR t.type = p_type)
    AND (p_paid_by IS NULL OR t.paid_by = p_paid_by)
    AND (p_scope IS NULL OR t.scope = p_scope)
    AND (p_vista IS DISTINCT FROM 'normal' OR t.evento_concepto_id IS NULL)
    AND (p_vista IS DISTINCT FROM 'eventos' OR t.evento_concepto_id IS NOT NULL)
    AND (p_evento_id IS NULL OR t.evento_concepto_id IN (SELECT c.id FROM evento_conceptos c WHERE c.evento_id = p_evento_id))
    AND (
      p_cursor_date IS NULL OR p_cursor_id IS NULL
      OR (t.date, t.id) < (p_cursor_date, p_cursor_id)
    )
  ORDER BY t.date DESC, t.id DESC
  LIMIT LEAST(p_limit, 100);
$$;

REVOKE ALL ON FUNCTION search_transactions FROM PUBLIC;
GRANT EXECUTE ON FUNCTION search_transactions TO authenticated;

DROP FUNCTION IF EXISTS search_transactions_summary(TEXT, DATE, DATE, UUID, NUMERIC, NUMERIC, TEXT, TEXT, UUID, TEXT);

CREATE OR REPLACE FUNCTION search_transactions_summary(
  p_query TEXT DEFAULT NULL,
  p_from DATE DEFAULT NULL,
  p_to DATE DEFAULT NULL,
  p_category_id UUID DEFAULT NULL,
  p_min_amount NUMERIC DEFAULT NULL,
  p_max_amount NUMERIC DEFAULT NULL,
  p_transaction_type TEXT DEFAULT NULL,
  p_type TEXT DEFAULT NULL,
  p_paid_by UUID DEFAULT NULL,
  p_scope TEXT DEFAULT NULL,
  p_vista TEXT DEFAULT NULL,
  p_evento_id UUID DEFAULT NULL
)
RETURNS TABLE (
  month TEXT,
  count BIGINT,
  sum_expense NUMERIC,
  sum_income NUMERIC
)
LANGUAGE sql STABLE
SECURITY INVOKER
SET search_path = public, extensions
AS $$
  WITH q AS (
    SELECT '%' || extensions.unaccent(lower(
      replace(replace(replace(p_query, '\', '\\'), '%', '\%'), '_', '\_')
    )) || '%' AS pattern
  )
  SELECT
    to_char(t.date, 'YYYY-MM') AS month,
    count(*)::BIGINT AS count,
    coalesce(sum(CASE WHEN t.type = 'expense' THEN t.amount ELSE 0 END), 0) AS sum_expense,
    coalesce(sum(CASE WHEN t.type = 'income' THEN t.amount ELSE 0 END), 0) AS sum_income
  FROM transactions t
  LEFT JOIN budget_categories bc ON bc.id = t.category_id
  CROSS JOIN q
  WHERE
    (p_query IS NULL OR p_query = '' OR
      extensions.unaccent(lower(coalesce(t.description, ''))) LIKE q.pattern OR
      extensions.unaccent(lower(coalesce(bc.name, ''))) LIKE q.pattern
    )
    AND (p_from IS NULL OR t.date >= p_from)
    AND (p_to IS NULL OR t.date <= p_to)
    AND (p_category_id IS NULL OR t.category_id = p_category_id)
    AND (p_min_amount IS NULL OR t.amount >= p_min_amount)
    AND (p_max_amount IS NULL OR t.amount <= p_max_amount)
    AND (p_transaction_type IS NULL OR t.transaction_type = p_transaction_type)
    AND (p_type IS NULL OR t.type = p_type)
    AND (p_paid_by IS NULL OR t.paid_by = p_paid_by)
    AND (p_scope IS NULL OR t.scope = p_scope)
    AND (p_vista IS DISTINCT FROM 'normal' OR t.evento_concepto_id IS NULL)
    AND (p_vista IS DISTINCT FROM 'eventos' OR t.evento_concepto_id IS NOT NULL)
    AND (p_evento_id IS NULL OR t.evento_concepto_id IN (SELECT c.id FROM evento_conceptos c WHERE c.evento_id = p_evento_id))
  GROUP BY to_char(t.date, 'YYYY-MM')
  ORDER BY month DESC;
$$;

REVOKE ALL ON FUNCTION search_transactions_summary FROM PUBLIC;
GRANT EXECUTE ON FUNCTION search_transactions_summary TO authenticated;
