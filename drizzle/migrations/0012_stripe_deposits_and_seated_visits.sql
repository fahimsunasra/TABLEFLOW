ALTER TABLE public.reservations
  ADD COLUMN IF NOT EXISTS balance_due numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS balance_paid_amount numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS deposit_session_id text,
  ADD COLUMN IF NOT EXISTS balance_session_id text;

CREATE OR REPLACE FUNCTION public._recalc_balance(_res uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$
  UPDATE public.reservations r SET balance_due = greatest(0, coalesce((SELECT sum(total_amount) FROM public.orders o WHERE o.reservation_id=r.id AND o.status<>'cancelled'),0) - r.pre_order_paid_amount - r.balance_paid_amount)
  WHERE r.id=_res;
$$;
REVOKE EXECUTE ON FUNCTION public._recalc_balance(uuid) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public._orders_recalc_balance() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NEW.reservation_id IS NOT NULL THEN PERFORM public._recalc_balance(NEW.reservation_id); END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS orders_recalc_balance ON public.orders;
CREATE TRIGGER orders_recalc_balance AFTER INSERT OR UPDATE OF total_amount, status ON public.orders FOR EACH ROW EXECUTE FUNCTION public._orders_recalc_balance();

-- Fire a paid + verified pre-order to the kitchen now.
CREATE OR REPLACE FUNCTION public._autofire_preorder(_res uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE b public.reservations;
BEGIN
  SELECT * INTO b FROM public.reservations WHERE id=_res;
  IF b.id IS NULL OR NOT b.deposit_paid OR b.pre_order_paid_amount<=0 OR NOT b.is_proximity_verified THEN RETURN; END IF;
  UPDATE public.orders SET status='accepted', scheduled_fire_at=NULL WHERE reservation_id=_res AND order_type='eta_preorder' AND status='incoming';
  UPDATE public.reservations SET status='arriving_soon' WHERE id=_res AND status IN ('pending','confirmed');
END $$;
REVOKE EXECUTE ON FUNCTION public._autofire_preorder(uuid) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.guest_verify_proximity(_reservation_id uuid, _token uuid, _lat double precision, _lng double precision)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE r record; lat double precision; lng double precision; a double precision; km double precision;
BEGIN
SELECT res.id,res.status,res.booking_date,rest.settings_json INTO r FROM public.reservations res JOIN public.restaurants rest ON rest.id=res.restaurant_id
  WHERE res.id=_reservation_id AND res.guest_token=_token FOR UPDATE OF res;
IF NOT FOUND OR r.status IN ('completed','cancelled','no_show') THEN RAISE EXCEPTION 'Reservation unavailable'; END IF;
IF r.booking_date <> current_date THEN RAISE EXCEPTION 'Location can only be confirmed on the day of your booking'; END IF;
IF _lat IS NULL OR _lng IS NULL OR _lat NOT BETWEEN -90 AND 90 OR _lng NOT BETWEEN -180 AND 180 THEN RAISE EXCEPTION 'Invalid location'; END IF;
IF jsonb_typeof(r.settings_json->'latitude') IS DISTINCT FROM 'number' OR jsonb_typeof(r.settings_json->'longitude') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'Restaurant location is not configured; contact the restaurant'; END IF;
lat:=(r.settings_json->>'latitude')::double precision; lng:=(r.settings_json->>'longitude')::double precision;
a:=power(sin(radians(_lat-lat)/2),2)+cos(radians(lat))*cos(radians(_lat))*power(sin(radians(_lng-lng)/2),2);
km:=6371*2*atan2(sqrt(greatest(0,least(1,a))),sqrt(greatest(0,1-a)));
IF km>2.0 THEN RAISE EXCEPTION 'You are % km away; move within 2 km and try again',round(km::numeric,2); END IF;
PERFORM set_config('app.proximity_verified','on',true);
UPDATE public.reservations SET is_proximity_verified=true WHERE id=_reservation_id;
PERFORM set_config('app.proximity_verified','off',true);
PERFORM public._autofire_preorder(_reservation_id);
RETURN true;
END $function$;

-- Called only by the server after Stripe confirms payment.
CREATE OR REPLACE FUNCTION public.settle_deposit(_reservation_id uuid, _amount numeric, _session_id text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE b public.reservations; tot numeric;
BEGIN
  SELECT * INTO b FROM public.reservations WHERE id=_reservation_id FOR UPDATE;
  IF b.id IS NULL THEN RAISE EXCEPTION 'Reservation not found'; END IF;
  IF b.deposit_paid THEN RETURN; END IF;
  IF _amount IS NULL OR _amount<=0 THEN RAISE EXCEPTION 'Invalid amount'; END IF;
  UPDATE public.reservations SET deposit_paid=true, pre_order_paid_amount=_amount, deposit_session_id=_session_id,
    status = CASE WHEN status='pending' THEN 'confirmed'::reservation_status ELSE status END WHERE id=_reservation_id;
  SELECT total_amount INTO tot FROM public.orders WHERE reservation_id=_reservation_id AND order_type='eta_preorder' ORDER BY created_at LIMIT 1;
  UPDATE public.orders SET payment_status = CASE WHEN _amount>=total_amount THEN 'paid'::payment_status ELSE 'partial'::payment_status END
    WHERE reservation_id=_reservation_id AND order_type='eta_preorder';
  PERFORM public._recalc_balance(_reservation_id);
  PERFORM public._autofire_preorder(_reservation_id);
END $$;
REVOKE EXECUTE ON FUNCTION public.settle_deposit(uuid, numeric, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_deposit(uuid, numeric, text) TO service_role;

CREATE OR REPLACE FUNCTION public.settle_balance(_reservation_id uuid, _amount numeric, _session_id text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE b public.reservations;
BEGIN
  SELECT * INTO b FROM public.reservations WHERE id=_reservation_id FOR UPDATE;
  IF b.id IS NULL THEN RAISE EXCEPTION 'Reservation not found'; END IF;
  IF b.balance_session_id = _session_id THEN RETURN; END IF;
  UPDATE public.reservations SET balance_paid_amount = balance_paid_amount + _amount, balance_session_id=_session_id, status='completed' WHERE id=_reservation_id;
  UPDATE public.orders SET payment_status='paid' WHERE reservation_id=_reservation_id AND status<>'cancelled';
  IF b.table_id IS NOT NULL THEN UPDATE public.tables SET status='cleaning' WHERE id=b.table_id; END IF;
  PERFORM public._recalc_balance(_reservation_id);
END $$;
REVOKE EXECUTE ON FUNCTION public.settle_balance(uuid, numeric, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_balance(uuid, numeric, text) TO service_role;

-- Seated guests add dishes to their visit; they go straight to the kitchen.
CREATE OR REPLACE FUNCTION public.guest_seated_order(_reservation_id uuid, _token uuid, _items jsonb, _notes text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE b public.reservations; r public.restaurants; pr jsonb; ln jsonb; sub numeric; oid uuid; num int;
BEGIN
  SELECT * INTO b FROM public.reservations WHERE id=_reservation_id AND guest_token=_token FOR UPDATE;
  IF b.id IS NULL THEN RAISE EXCEPTION 'Reservation not found'; END IF;
  IF b.status<>'seated' OR b.table_id IS NULL THEN RAISE EXCEPTION 'You can order once you are seated'; END IF;
  SELECT * INTO r FROM public.restaurants WHERE id=b.restaurant_id;
  pr := public._guest_price(r.id, _items); sub := (pr->>'subtotal')::numeric;
  SELECT coalesce(max(order_number),1000)+1 INTO num FROM public.orders WHERE restaurant_id=r.id;
  INSERT INTO public.orders(restaurant_id,table_id,reservation_id,order_number,order_type,customer_notes,subtotal,tax_amount,service_charge,total_amount)
  VALUES (r.id,b.table_id,b.id,num,'qr_table',left(_notes,500),sub,round(sub*r.tax_rate/100,2),round(sub*r.service_charge_pct/100,2),round(sub*(1+r.tax_rate/100+r.service_charge_pct/100),2)) RETURNING id INTO oid;
  FOR ln IN SELECT * FROM jsonb_array_elements(pr->'lines') LOOP
    INSERT INTO public.order_items(order_id,restaurant_id,menu_item_id,name,quantity,unit_price,station,modifiers_selected_json,special_instructions)
    VALUES (oid,r.id,(ln->>'id')::uuid,ln->>'name',(ln->>'q')::int,(ln->>'unit')::numeric,(ln->>'station')::public.kitchen_station,ln->'mods',ln->>'notes');
  END LOOP;
  UPDATE public.tables SET status='waiting_food' WHERE id=b.table_id AND status IN ('available','occupied','reserved');
  RETURN jsonb_build_object('order_number', num);
END $$;
REVOKE EXECUTE ON FUNCTION public.guest_seated_order(uuid, uuid, jsonb, text) FROM public;
GRANT EXECUTE ON FUNCTION public.guest_seated_order(uuid, uuid, jsonb, text) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.guest_bill(_reservation_id uuid, _token uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE b public.reservations; lines jsonb; t record;
BEGIN
  SELECT * INTO b FROM public.reservations WHERE id=_reservation_id AND guest_token=_token;
  IF b.id IS NULL THEN RAISE EXCEPTION 'Reservation not found'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('name',oi.name,'quantity',oi.quantity,'unit_price',oi.unit_price,'order_number',o.order_number) ORDER BY o.created_at, oi.name),'[]'::jsonb)
    INTO lines FROM public.order_items oi JOIN public.orders o ON o.id=oi.order_id WHERE o.reservation_id=b.id AND o.status<>'cancelled';
  SELECT coalesce(sum(subtotal),0) sub, coalesce(sum(discount_amount),0) disc, coalesce(sum(tax_amount),0) tax, coalesce(sum(service_charge),0) svc, coalesce(sum(total_amount),0) tot
    INTO t FROM public.orders WHERE reservation_id=b.id AND status<>'cancelled';
  RETURN jsonb_build_object('lines',lines,'subtotal',t.sub,'discount',t.disc,'tax',t.tax,'service',t.svc,'total',t.tot,
    'deposit_paid',b.pre_order_paid_amount,'balance_paid',b.balance_paid_amount,
    'balance_due',greatest(0,t.tot-b.pre_order_paid_amount-b.balance_paid_amount),'status',b.status::text);
END $$;
REVOKE EXECUTE ON FUNCTION public.guest_bill(uuid, uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.guest_bill(uuid, uuid) TO anon, authenticated, service_role;

-- Track: include balance info
CREATE OR REPLACE FUNCTION public.guest_track(_reservation_id uuid, _token uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE res public.reservations; o record; tn text;
BEGIN
  SELECT * INTO res FROM public.reservations WHERE id = _reservation_id AND guest_token = _token;
  IF res.id IS NULL THEN RAISE EXCEPTION 'Reservation not found'; END IF;
  SELECT table_number INTO tn FROM public.tables WHERE id=res.table_id;
  SELECT o.order_number, o.status::text AS order_status, o.total_amount, o.payment_status::text AS payment_status,
    (SELECT jsonb_agg(jsonb_build_object('name', oi.name, 'quantity', oi.quantity, 'status', oi.item_status::text) ORDER BY oi.name)
       FROM public.order_items oi WHERE oi.order_id = o.id) AS items
  INTO o FROM public.orders o WHERE o.reservation_id = res.id AND o.order_type='eta_preorder' ORDER BY o.created_at DESC LIMIT 1;
  RETURN jsonb_build_object('status', res.status::text, 'customer_name', res.customer_name, 'booking_date', res.booking_date,
    'arrival_time', res.arrival_time, 'party_size', res.party_size, 'table_number', tn, 'deposit_paid', res.deposit_paid,
    'eta_time', res.eta_time, 'eta_change_count', res.eta_change_count,
    'is_proximity_verified', res.is_proximity_verified, 'pre_order_paid_amount', res.pre_order_paid_amount,
    'balance_due', res.balance_due, 'balance_paid_amount', res.balance_paid_amount,
    'order_number', o.order_number, 'order_status', o.order_status, 'order_total', o.total_amount, 'payment_status', o.payment_status,
    'order_items', coalesce(o.items, '[]'::jsonb));
END $function$;

UPDATE public.reservations r SET balance_due = greatest(0, coalesce((SELECT sum(total_amount) FROM public.orders o WHERE o.reservation_id=r.id AND o.status<>'cancelled'),0) - r.pre_order_paid_amount - r.balance_paid_amount);