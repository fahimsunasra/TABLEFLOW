ALTER TABLE public.game_rewards
  ADD COLUMN IF NOT EXISTS table_number text,
  ADD COLUMN IF NOT EXISTS discount_type text NOT NULL DEFAULT 'percentage',
  ADD COLUMN IF NOT EXISTS discount_value numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS promo_code text;

CREATE OR REPLACE FUNCTION public._guest_price(_rid uuid, _items jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE it jsonb; mi public.menu_items; q int; sub numeric := 0; cheapest numeric; unit numeric; m jsonb; g jsonb; o jsonb; lines jsonb := '[]';
BEGIN
  IF _items IS NULL OR jsonb_array_length(_items) = 0 OR jsonb_array_length(_items) > 50 THEN RAISE EXCEPTION 'Invalid cart'; END IF;
  FOR it IN SELECT * FROM jsonb_array_elements(_items) LOOP
    SELECT * INTO mi FROM public.menu_items WHERE id = (it->>'menu_item_id')::uuid AND restaurant_id = _rid AND is_available;
    IF mi.id IS NULL THEN RAISE EXCEPTION 'Item unavailable'; END IF;
    q := greatest(1, least(20, coalesce((it->>'quantity')::int,1)));
    unit := mi.price;
    FOR m IN SELECT * FROM jsonb_array_elements(coalesce(it->'modifiers','[]')) LOOP
      SELECT x INTO g FROM jsonb_array_elements(mi.modifiers_json) x WHERE x->>'name' = m->>'group' LIMIT 1;
      IF g IS NULL THEN RAISE EXCEPTION 'Invalid option'; END IF;
      SELECT y INTO o FROM jsonb_array_elements(coalesce(g->'options','[]')) y WHERE y->>'name' = m->>'option' LIMIT 1;
      IF o IS NULL THEN RAISE EXCEPTION 'Invalid option'; END IF;
      unit := unit + coalesce((o->>'price')::numeric, 0);
    END LOOP;
    sub := sub + unit * q;
    cheapest := least(coalesce(cheapest, unit), unit);
    lines := lines || jsonb_build_object('id', mi.id, 'name', mi.name, 'q', q, 'unit', unit, 'station', mi.station,
      'mods', coalesce(it->'modifiers','[]'), 'notes', left(it->>'notes', 200));
  END LOOP;
  RETURN jsonb_build_object('subtotal', sub, 'cheapest', cheapest, 'lines', lines);
END $$;
REVOKE ALL ON FUNCTION public._guest_price(uuid, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._guest_discount(_rid uuid, _code text, _sub numeric, _cheapest numeric, _is_qr boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE p public.promotions; g public.game_rewards; d numeric := 0; c text := upper(btrim(coalesce(_code,'')));
BEGIN
  IF c = '' THEN RETURN jsonb_build_object('ok', false, 'discount', 0); END IF;
  SELECT * INTO p FROM public.promotions WHERE restaurant_id = _rid AND upper(code) = c AND is_active LIMIT 1;
  IF p.id IS NOT NULL THEN
    IF p.is_qr_exclusive AND NOT _is_qr THEN RETURN jsonb_build_object('ok', false, 'discount', 0, 'message', 'This code only works when ordering from your table'); END IF;
    IF _sub < p.min_order_amount THEN RETURN jsonb_build_object('ok', false, 'discount', 0, 'message', 'Spend at least ' || p.min_order_amount || ' to use this code'); END IF;
    d := CASE p.promo_type WHEN 'fixed' THEN p.discount_value WHEN 'bogo' THEN coalesce(_cheapest, 0) ELSE _sub * p.discount_value / 100 END;
    RETURN jsonb_build_object('ok', true, 'kind', 'promo', 'ref', p.id, 'label', p.title, 'code', p.code, 'discount', round(least(d, _sub), 2));
  END IF;
  SELECT * INTO g FROM public.game_rewards WHERE restaurant_id = _rid AND upper(discount_code) = c LIMIT 1;
  IF g.id IS NOT NULL THEN
    IF g.is_redeemed THEN RETURN jsonb_build_object('ok', false, 'discount', 0, 'message', 'This reward has already been used'); END IF;
    IF g.expires_at IS NOT NULL AND g.expires_at < now() THEN RETURN jsonb_build_object('ok', false, 'discount', 0, 'message', 'This reward has expired'); END IF;
    d := CASE g.discount_type WHEN 'fixed' THEN g.discount_value ELSE _sub * g.discount_value / 100 END;
    RETURN jsonb_build_object('ok', true, 'kind', 'reward', 'ref', g.id, 'label', g.reward_title, 'code', g.discount_code, 'discount', round(least(d, _sub), 2));
  END IF;
  RETURN jsonb_build_object('ok', false, 'discount', 0, 'message', 'Code not recognised');
END $$;
REVOKE ALL ON FUNCTION public._guest_discount(uuid, text, numeric, numeric, boolean) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.guest_quote(_slug text, _items jsonb, _code text, _is_qr boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.restaurants; pr jsonb;
BEGIN
  SELECT * INTO r FROM public.restaurants WHERE slug = _slug;
  IF r.id IS NULL THEN RAISE EXCEPTION 'Restaurant not found'; END IF;
  pr := public._guest_price(r.id, _items);
  RETURN public._guest_discount(r.id, _code, (pr->>'subtotal')::numeric, (pr->>'cheapest')::numeric, _is_qr);
END $$;
GRANT EXECUTE ON FUNCTION public.guest_quote(text, jsonb, text, boolean) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.place_guest_order_v2(_slug text, _table_number text, _items jsonb, _notes text, _code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.restaurants; tid uuid; oid uuid; num int; pr jsonb; ln jsonb; sub numeric; disc jsonb; d numeric; net numeric;
BEGIN
  SELECT * INTO r FROM public.restaurants WHERE slug = _slug;
  IF r.id IS NULL THEN RAISE EXCEPTION 'Restaurant not found'; END IF;
  SELECT id INTO tid FROM public.tables WHERE restaurant_id = r.id AND table_number = _table_number;
  IF tid IS NULL THEN RAISE EXCEPTION 'Table not found'; END IF;
  pr := public._guest_price(r.id, _items);
  sub := (pr->>'subtotal')::numeric;
  disc := public._guest_discount(r.id, _code, sub, (pr->>'cheapest')::numeric, true);
  IF nullif(btrim(coalesce(_code,'')),'') IS NOT NULL AND NOT (disc->>'ok')::boolean THEN RAISE EXCEPTION '%', coalesce(disc->>'message','Invalid code'); END IF;
  d := coalesce((disc->>'discount')::numeric, 0);
  net := sub - d;
  SELECT coalesce(max(order_number),1000)+1 INTO num FROM public.orders WHERE restaurant_id = r.id;
  INSERT INTO public.orders(restaurant_id, table_id, order_number, order_type, customer_notes, subtotal, discount_amount,
    tax_amount, service_charge, total_amount, promo_code)
  VALUES (r.id, tid, num, 'qr_table', left(_notes, 500), sub, d,
    round(net * r.tax_rate/100, 2), round(net * r.service_charge_pct/100, 2),
    round(net * (1 + r.tax_rate/100 + r.service_charge_pct/100), 2), disc->>'code') RETURNING id INTO oid;
  FOR ln IN SELECT * FROM jsonb_array_elements(pr->'lines') LOOP
    INSERT INTO public.order_items(order_id, restaurant_id, menu_item_id, name, quantity, unit_price, station, modifiers_selected_json, special_instructions)
    VALUES (oid, r.id, (ln->>'id')::uuid, ln->>'name', (ln->>'q')::int, (ln->>'unit')::numeric, (ln->>'station')::public.kitchen_station, ln->'mods', ln->>'notes');
  END LOOP;
  IF disc->>'kind' = 'promo' THEN UPDATE public.promotions SET usage_count = usage_count + 1 WHERE id = (disc->>'ref')::uuid; END IF;
  IF disc->>'kind' = 'reward' THEN UPDATE public.game_rewards SET is_redeemed = true WHERE id = (disc->>'ref')::uuid; END IF;
  UPDATE public.tables SET status = 'waiting_food' WHERE id = tid AND status IN ('available','occupied','reserved');
  RETURN jsonb_build_object('order_number', num, 'discount', d, 'total', round(net * (1 + r.tax_rate/100 + r.service_charge_pct/100), 2));
END $$;
GRANT EXECUTE ON FUNCTION public.place_guest_order_v2(text, text, jsonb, text, text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.guest_play_game(_slug text, _table_number text, _game text, _question int, _answer int)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.restaurants; prize int; title text; dtype text := 'percentage'; dval numeric; code text;
  answers int[] := ARRAY[1, 2, 0, 3, 1];
BEGIN
  SELECT * INTO r FROM public.restaurants WHERE slug = _slug;
  IF r.id IS NULL THEN RAISE EXCEPTION 'Restaurant not found'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tables WHERE restaurant_id = r.id AND table_number = _table_number) THEN RAISE EXCEPTION 'Table not found'; END IF;
  IF _game NOT IN ('spin', 'trivia') THEN RAISE EXCEPTION 'Unknown game'; END IF;
  IF EXISTS (SELECT 1 FROM public.game_rewards WHERE restaurant_id = r.id AND table_number = _table_number AND created_at > now() - interval '2 hours') THEN
    RAISE EXCEPTION 'This table has already played — try again later';
  END IF;
  IF _game = 'trivia' THEN
    IF _question IS NULL OR _question < 0 OR _question > 4 THEN RAISE EXCEPTION 'Unknown question'; END IF;
    IF _answer IS DISTINCT FROM answers[_question + 1] THEN
      INSERT INTO public.game_rewards(restaurant_id, table_number, game_type, reward_title, is_redeemed) VALUES (r.id, _table_number, 'trivia', 'No prize', true);
      RETURN jsonb_build_object('won', false);
    END IF;
    title := '10% off your order'; dval := 10;
  ELSE
    prize := floor(random() * 6)::int;
    IF prize = 0 THEN
      INSERT INTO public.game_rewards(restaurant_id, table_number, game_type, reward_title, is_redeemed) VALUES (r.id, _table_number, 'spin', 'No prize', true);
      RETURN jsonb_build_object('won', false, 'slot', 0);
    END IF;
    SELECT t, ty, v INTO title, dtype, dval FROM (VALUES
      (1, '5% off your order', 'percentage', 5), (2, '10% off your order', 'percentage', 10), (3, '$5 off your bill', 'fixed', 5),
      (4, '15% off your order', 'percentage', 15), (5, '$10 off your bill', 'fixed', 10)) AS x(i, t, ty, v) WHERE i = prize;
  END IF;
  code := 'WIN-' || upper(encode(extensions.gen_random_bytes(3), 'hex'));
  INSERT INTO public.game_rewards(restaurant_id, table_number, game_type, reward_title, discount_code, discount_type, discount_value, expires_at)
  VALUES (r.id, _table_number, _game, title, code, dtype, dval, now() + interval '24 hours');
  RETURN jsonb_build_object('won', true, 'slot', coalesce(prize, 0), 'title', title, 'code', code);
END $$;
GRANT EXECUTE ON FUNCTION public.guest_play_game(text, text, text, int, int) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.guest_update_eta(_reservation_id uuid, _new_eta timestamptz)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.reservations; base timestamptz;
BEGIN
  SELECT * INTO r FROM public.reservations WHERE id = _reservation_id;
  IF r.id IS NULL THEN RAISE EXCEPTION 'Reservation not found'; END IF;
  IF r.eta_change_count >= 1 THEN RAISE EXCEPTION 'ETA can only be updated once'; END IF;
  base := coalesce(r.eta_time, (r.booking_date + r.arrival_time)::timestamptz);
  IF _new_eta > base + interval '15 minutes' THEN RAISE EXCEPTION 'ETA can be extended by at most 15 minutes'; END IF;
  IF _new_eta < base THEN RAISE EXCEPTION 'ETA can only be pushed later'; END IF;
  UPDATE public.reservations SET eta_time = _new_eta, eta_change_count = eta_change_count + 1
  WHERE id = _reservation_id RETURNING eta_time INTO _new_eta;
  RETURN _new_eta;
END $$;

CREATE OR REPLACE FUNCTION public.guest_set_initial_eta(_reservation_id uuid, _eta timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.reservations;
BEGIN
  SELECT * INTO r FROM public.reservations WHERE id = _reservation_id;
  IF r.id IS NULL THEN RAISE EXCEPTION 'Reservation not found'; END IF;
  IF r.eta_time IS NOT NULL OR r.created_at < now() - interval '10 minutes' THEN RAISE EXCEPTION 'ETA already set'; END IF;
  IF abs(extract(epoch FROM _eta - (r.booking_date + r.arrival_time)::timestamptz)) > 3600 THEN RAISE EXCEPTION 'ETA must be within an hour of the booking'; END IF;
  UPDATE public.reservations SET eta_time = _eta WHERE id = _reservation_id;
END $$;
GRANT EXECUTE ON FUNCTION public.guest_set_initial_eta(uuid, timestamptz) TO anon, authenticated;