-- Eventos con meses (20261108) y unir cuentas con eventos (20261109):
-- guardar rubros y meses, solo lectura sin Premium, familia_asocia, plan por
-- mes y su foto al cerrar, vistas de Movimientos, borrados y cambio de hogar.
\ir helpers.sql

CREATE OR REPLACE FUNCTION test_falla(p_sql TEXT, p_error TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%' || p_error || '%' THEN RAISE; END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'FALLÓ: debía dar % → %', p_error, p_sql;
END $$;
GRANT EXECUTE ON FUNCTION test_falla(TEXT, TEXT) TO authenticated;

DO $$
DECLARE
  ana UUID := test_user('ana.meses@test.gt', 'Ana');
  luis UUID := test_user('luis.meses@test.gt', 'Luis');
  hh UUID; hh2 UUID; cat UUID; cat2 UUID;
  ev UUID; ev2 UUID; r_vuelo UUID; r_hotel UUID; r_imp UUID; r2 UUID;
  tx UUID; tx2 UUID; tx_normal UUID; tx_luis UUID; tx_cruce UUID;
  res JSONB; merge_id UUID; n INT; v NUMERIC; todo NUMERIC; q TEXT;
BEGIN
  INSERT INTO households (name, owner_id) VALUES ('Ana', ana) RETURNING id INTO hh;
  INSERT INTO household_members (household_id, user_id, role) VALUES (hh, ana, 'owner');
  UPDATE users SET plan = 'premium', trial_ends_at = NOW() - INTERVAL '1 day' WHERE id = ana;
  SELECT id INTO cat FROM budget_categories WHERE household_id = hh AND name = 'Alimentación';
  INSERT INTO eventos (household_id, tipo, nombre, fecha_inicio, created_by) VALUES (hh, 'comunion', 'Viaje', '2027-07-12', ana) RETURNING id INTO ev;

  -- Guardar rubros y meses.
  PERFORM test_as(ana);
  PERFORM guardar_evento_rubros(ev, '[
    {"nombre":"Vuelos","presupuesto":100.10,"meses":[{"mes":"2026-10","monto":100.10}]},
    {"nombre":"Hotel","presupuesto":300,"meses":[{"mes":"2026-10","monto":100},{"mes":"2027-05","monto":200}]},
    {"nombre":"Imprevistos","presupuesto":50,"imprevistos":true}]', 450.10);
  SELECT id INTO r_vuelo FROM evento_conceptos WHERE evento_id = ev AND nombre = 'Vuelos';
  SELECT id INTO r_hotel FROM evento_conceptos WHERE evento_id = ev AND nombre = 'Hotel';
  SELECT id INTO r_imp FROM evento_conceptos WHERE evento_id = ev AND imprevistos;
  PERFORM assert_eq((SELECT presupuesto_total FROM eventos WHERE id = ev), 450.10::numeric, 'total guardado');
  PERFORM assert_eq((SELECT sum(monto) FROM evento_plan_mensual WHERE evento_id = ev AND mes = '2026-10-01'), 200.10::numeric, 'octubre');
  PERFORM assert_eq((SELECT sum(monto) FROM evento_plan_mensual WHERE evento_id = ev AND mes = '2027-07-01'), 50::numeric, 'sin meses: el mes del evento');
  PERFORM assert_eq((SELECT sum(monto) FROM evento_plan_mensual WHERE evento_id = ev), 450.10::numeric, 'los meses suman el total');

  -- Errores: no se guarda nada a medias.
  PERFORM test_falla(format('SELECT guardar_evento_rubros(%L, %L)', ev, '[{"nombre":"X","presupuesto":10,"meses":[{"mes":"2026-10","monto":9}]}]'), 'meses_no_cuadran');
  PERFORM test_falla(format('SELECT guardar_evento_rubros(%L, %L)', ev, format('[{"id":"%s","nombre":"X","presupuesto":10}]', gen_random_uuid())), 'rubro_no_encontrado');
  PERFORM assert_eq((SELECT count(*) FROM evento_conceptos WHERE evento_id = ev)::int, 3, 'nada a medias');

  -- Gastos: dos del evento y uno normal. Un ingreso nunca queda en un evento.
  INSERT INTO transactions (household_id, category_id, amount, description, date, type, evento_concepto_id, created_by)
    VALUES (hh, cat, 90, 'Avión', '2026-10-05', 'expense', r_vuelo, ana) RETURNING id INTO tx;
  INSERT INTO transactions (household_id, category_id, amount, description, date, type, evento_concepto_id, created_by)
    VALUES (hh, cat, 80, 'Hotel', '2026-10-06', 'expense', r_hotel, ana) RETURNING id INTO tx2;
  INSERT INTO transactions (household_id, category_id, amount, description, date, type, created_by)
    VALUES (hh, cat, 30.55, 'Paiz', '2026-10-07', 'expense', ana) RETURNING id INTO tx_normal;
  INSERT INTO transactions (household_id, amount, description, date, type, evento_concepto_id, created_by)
    VALUES (hh, 500, 'Sueldo', '2026-10-01', 'income', r_vuelo, ana);
  PERFORM assert_eq((SELECT count(*) FROM transactions WHERE evento_concepto_id IS NOT NULL)::int, 2, 'el ingreso queda sin evento');

  -- Vistas: Normal + Eventos = Todo; los parámetros viejos siguen sirviendo.
  SELECT sum_expense INTO todo FROM search_transactions_summary(p_from => '2026-10-01', p_to => '2026-10-31');
  SELECT sum(sum_expense) INTO v FROM (
    SELECT sum_expense FROM search_transactions_summary(p_from => '2026-10-01', p_to => '2026-10-31', p_vista => 'normal')
    UNION ALL SELECT sum_expense FROM search_transactions_summary(p_from => '2026-10-01', p_to => '2026-10-31', p_vista => 'eventos')) s;
  PERFORM assert_eq(todo, 200.55::numeric, 'todo');
  PERFORM assert_eq(v, todo, 'normal + eventos = todo');
  PERFORM assert_eq((SELECT count(*) FROM search_transactions(p_vista => 'eventos', p_evento_id => ev))::int, 2, 'lista del evento');
  PERFORM assert_eq((SELECT count(*) FROM search_transactions(p_vista => 'normal'))::int, 2, 'lista normal, con el ingreso');
  PERFORM assert_eq((SELECT count(*) FROM search_transactions(p_evento_id => gen_random_uuid()))::int, 0, 'otro evento');

  -- Quitar un rubro al guardar pasa su gasto a Imprevistos, sin tocar la categoría.
  PERFORM guardar_evento_rubros(ev, format('[{"id":"%s","nombre":"Vuelos","presupuesto":150},{"id":"%s","nombre":"Imprevistos","presupuesto":50,"imprevistos":true}]', r_vuelo, r_imp)::jsonb);
  PERFORM assert_eq((SELECT evento_concepto_id FROM transactions WHERE id = tx2), r_imp, 'gasto a imprevistos');
  PERFORM assert_eq((SELECT category_id FROM transactions WHERE id = tx2), cat, 'conserva su categoría');
  PERFORM test_falla(format('DELETE FROM evento_conceptos WHERE id = %L', r_imp), 'imprevistos_con_gastos');

  -- Plantillas: del hogar, con rubros en lista.
  INSERT INTO evento_plantillas (household_id, nombre, tipo, rubros) VALUES (hh, 'Mi viaje', 'vacacion', '[{"nombre":"Vuelos","pct":100}]');
  PERFORM test_falla(format('INSERT INTO evento_plantillas (household_id, nombre, tipo, rubros) VALUES (%L, %L, %L, %L)', hh, 'x', 'otro', '{}'), 'evento_plantillas_rubros_check');

  -- El cliente no toma la foto del mes ni la edita.
  PERFORM test_falla(format('SELECT snapshot_budget_month(%L, %L)', hh, '2026-10-01'), 'permission denied');
  PERFORM test_falla('DELETE FROM evento_plan_snapshots', 'permission denied');
  PERFORM test_as(NULL);

  -- Foto del mes: no cambia al editar ni al repetirla.
  PERFORM test_as(ana);
  PERFORM guardar_evento_rubros(ev, format('[{"id":"%s","nombre":"Vuelos","presupuesto":150,"meses":[{"mes":"2026-10","monto":150}]},{"id":"%s","nombre":"Imprevistos","presupuesto":50,"imprevistos":true}]', r_vuelo, r_imp)::jsonb);
  PERFORM test_as(NULL);
  PERFORM snapshot_budget_month(hh, '2026-10-01');
  UPDATE evento_concepto_meses SET monto = 1 WHERE concepto_id = r_vuelo;
  PERFORM snapshot_budget_month(hh, '2026-10-01');
  PERFORM assert_eq((SELECT sum(monto) FROM evento_plan_snapshots WHERE mes = '2026-10-01' AND household_id = hh), 150::numeric, 'foto fija');

  -- Sin Premium: se ve todo, no se edita ni se asigna; sí se quita un gasto.
  UPDATE users SET plan = 'free' WHERE id = ana;
  PERFORM test_as(ana);
  PERFORM assert_eq((SELECT count(*) FROM evento_conceptos)::int, 2, 'gratis ve sus rubros');
  PERFORM assert_eq((SELECT count(*) FROM transactions WHERE evento_concepto_id IS NOT NULL)::int, 2, 'gratis conserva lo asignado');
  UPDATE eventos SET nombre = 'Otro' WHERE id = ev;
  UPDATE evento_conceptos SET presupuesto = 1 WHERE evento_id = ev;
  PERFORM test_falla(format('SELECT guardar_evento_rubros(%L, %L)', ev, '[]'), 'eventos_premium');
  PERFORM test_falla(format('UPDATE transactions SET evento_concepto_id = %L WHERE id = %L', r_vuelo, tx_normal), 'eventos_premium');
  PERFORM test_falla(format('INSERT INTO evento_plantillas (household_id, nombre, tipo) VALUES (%L, %L, %L)', hh, 'x', 'otro'), 'row-level security');
  INSERT INTO transactions (household_id, category_id, amount, date, type, evento_concepto_id, created_by)
    VALUES (hh, cat, 5, '2026-10-08', 'expense', r_vuelo, ana);
  PERFORM assert_eq((SELECT count(*) FROM transactions WHERE evento_concepto_id IS NOT NULL)::int, 2, 'gasto nuevo entra sin evento');
  UPDATE transactions SET amount = 85 WHERE id = tx;
  PERFORM assert_eq((SELECT evento_concepto_id FROM transactions WHERE id = tx), r_vuelo, 'editar el gasto conserva el evento');
  UPDATE transactions SET evento_concepto_id = NULL WHERE id = tx2;
  PERFORM test_as(NULL);
  PERFORM assert_eq((SELECT nombre FROM eventos WHERE id = ev), 'Viaje', 'gratis no edita el evento');
  PERFORM assert_eq((SELECT presupuesto FROM evento_conceptos WHERE id = r_vuelo), 150::numeric, 'gratis no edita rubros');
  PERFORM assert_eq((SELECT evento_concepto_id FROM transactions WHERE id = tx2), NULL::uuid, 'gratis sí quita un gasto');

  -- Luis llega con su evento: al unir, viene completo.
  UPDATE users SET plan = 'family' WHERE id = ana;
  INSERT INTO households (name, owner_id) VALUES ('Luis', luis) RETURNING id INTO hh2;
  INSERT INTO household_members (household_id, user_id, role) VALUES (hh2, luis, 'owner');
  SELECT id INTO cat2 FROM budget_categories WHERE household_id = hh2 AND name = 'Alimentación';
  INSERT INTO eventos (household_id, tipo, nombre, fecha_inicio) VALUES (hh2, 'boda', 'Boda', '2027-02-01') RETURNING id INTO ev2;
  INSERT INTO evento_conceptos (evento_id, household_id, nombre, presupuesto) VALUES (ev2, hh2, 'Salón', 700) RETURNING id INTO r2;
  INSERT INTO evento_concepto_meses (concepto_id, household_id, mes, monto) VALUES (r2, hh2, '2027-01-01', 700);
  INSERT INTO evento_plantillas (household_id, nombre, tipo) VALUES (hh2, 'De Luis', 'boda');
  INSERT INTO transactions (household_id, category_id, amount, date, type, evento_concepto_id, created_by)
    VALUES (hh2, cat2, 70, CURRENT_DATE, 'expense', r2, luis) RETURNING id INTO tx_luis;
  INSERT INTO household_invites (household_id, invite_code, created_by) VALUES (hh, 'EVENTO01', ana);
  PERFORM test_as(luis);
  res := merge_households('EVENTO01');
  merge_id := (res->>'merge_id')::uuid;
  PERFORM assert_eq((SELECT count(*) FROM eventos)::int, 2, 'Luis ve los dos eventos');
  PERFORM assert_eq((SELECT evento_concepto_id FROM transactions WHERE id = tx_luis), r2, 'el gasto conserva su rubro');
  PERFORM assert_eq((SELECT sum(monto) FROM evento_plan_mensual WHERE evento_id = ev2), 700::numeric, 'los meses vienen con el evento');
  PERFORM assert_eq((SELECT count(*) FROM evento_plantillas)::int, 2, 'las plantillas también');

  -- familia_asocia apagado: Luis no asigna al evento, Ana sí.
  INSERT INTO transactions (household_id, category_id, amount, date, type, created_by, paid_by)
    VALUES (hh, cat, 11, CURRENT_DATE, 'expense', luis, luis) RETURNING id INTO tx_cruce;
  PERFORM test_as(ana);
  UPDATE eventos SET familia_asocia = false WHERE id = ev;
  PERFORM test_as(luis);
  PERFORM test_falla(format('UPDATE transactions SET evento_concepto_id = %L WHERE id = %L', r_vuelo, tx_cruce), 'evento_sin_familia');
  PERFORM test_as(ana);
  UPDATE transactions SET evento_concepto_id = r_vuelo WHERE id = tx_cruce;
  UPDATE transactions SET evento_concepto_id = r2 WHERE id = tx_normal;

  -- Deshacer: cada quien con sus eventos y ningún gasto en un evento ajeno.
  PERFORM test_as(luis);
  PERFORM unmerge_household(merge_id);
  PERFORM test_as(NULL);
  PERFORM assert_eq((SELECT household_id FROM eventos WHERE id = ev2), hh2, 'la boda vuelve');
  PERFORM assert_eq((SELECT household_id FROM evento_concepto_meses WHERE concepto_id = r2), hh2, 'sus meses vuelven');
  PERFORM assert_eq((SELECT evento_concepto_id FROM transactions WHERE id = tx_luis), r2, 'su gasto vuelve con su rubro');
  PERFORM assert_eq((SELECT count(*) FROM evento_plantillas WHERE household_id = hh2)::int, 1, 'su plantilla vuelve');
  PERFORM assert_eq((SELECT household_id FROM transactions WHERE id = tx_cruce), hh2, 'lo que pagó Luis se va con él');
  SELECT count(*) INTO n FROM transactions t JOIN evento_conceptos c ON c.id = t.evento_concepto_id WHERE c.household_id <> t.household_id;
  PERFORM assert_eq(n, 0, 'ningún gasto en un evento de otro hogar');

  -- Aislamiento entre hogares en las tablas nuevas.
  PERFORM test_as(luis);
  PERFORM assert_eq((SELECT count(*) FROM evento_plan_mensual WHERE household_id = hh)::int, 0, 'Luis ya no ve el plan de Ana');
  PERFORM assert_eq((SELECT count(*) FROM evento_plan_snapshots)::int, 0, 'ni su foto del mes');
  PERFORM test_as(NULL);

  -- Borrar el hogar completo no choca con los controles.
  DELETE FROM households WHERE id = hh;
  PERFORM assert_eq((SELECT count(*) FROM evento_conceptos WHERE household_id = hh)::int, 0, 'todo se va con el hogar');
END $$;
