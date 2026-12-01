CREATE OR REPLACE FUNCTION public._free_table(_rid uuid, _date date, _time time, _party int, _exclude uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE t uuid; unassigned int; free_count int;
BEGIN
  SELECT count(*) INTO unassigned FROM public.reservations x
   WHERE x.restaurant_id=_rid AND x.booking_date=_date AND x.table_id IS NULL AND x.id IS DISTINCT FROM _exclude
     AND x.status NOT IN ('cancelled','no_show','completed') AND x.party_size <= _party + 2 AND x.party_size >= _party - 2
     AND abs(extract(epoch FROM (x.arrival_time - _time))) < 5400;
  SELECT count(*) INTO free_count FROM public.tables tb WHERE tb.restaurant_id=_rid AND tb.merged_into IS NULL AND tb.capacity >= _party
     AND NOT EXISTS (SELECT 1 FROM public.reservations x WHERE x.table_id=tb.id AND x.booking_date=_date AND x.id IS DISTINCT FROM _exclude
        AND x.status NOT IN ('cancelled','no_show','completed') AND abs(extract(epoch FROM (x.arrival_time - _time))) < 5400);
  IF free_count - unassigned <= 0 THEN RETURN NULL; END IF;
  SELECT tb.id INTO t FROM public.tables tb WHERE tb.restaurant_id=_rid AND tb.merged_into IS NULL AND tb.capacity >= _party
     AND NOT EXISTS (SELECT 1 FROM public.reservations x WHERE x.table_id=tb.id AND x.booking_date=_date AND x.id IS DISTINCT FROM _exclude
        AND x.status NOT IN ('cancelled','no_show','completed') AND abs(extract(epoch FROM (x.arrival_time - _time))) < 5400)
   ORDER BY tb.capacity, tb.table_number LIMIT 1;
  RETURN t;
END $$;
REVOKE EXECUTE ON FUNCTION public._free_table(uuid,date,time,int,uuid) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public._open_hours(_settings jsonb, _date date)
RETURNS TABLE(open_at time, close_at time) LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE v text;
BEGIN
  v := _settings->'hours'->>(ARRAY['mon','tue','wed','thu','fri','sat','sun'])[extract(isodow FROM _date)::int];
  IF v IS NULL OR v !~ '^\d\d:\d\d-\d\d:\d\d$' THEN RETURN; END IF;
  open_at := split_part(v,'-',1)::time; close_at := split_part(v,'-',2)::time; RETURN NEXT;
END $$;

CREATE OR REPLACE FUNCTION public.guest_available_slots(_slug text, _date date, _party int)
RETURNS TABLE(slot text, available boolean) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r public.restaurants; h record; s time; last_s time;
BEGIN
  SELECT * INTO r FROM public.restaurants WHERE slug=_slug;
  IF r.id IS NULL THEN RAISE EXCEPTION 'Restaurant not found'; END IF;
  IF _party IS NULL OR _party NOT BETWEEN 1 AND 30 OR _date IS NULL OR _date < current_date OR _date > current_date + 180 THEN RETURN; END IF;
  SELECT * INTO h FROM public._open_hours(r.settings_json, _date);
  IF h.open_at IS NULL OR h.close_at <= h.open_at THEN RETURN; END IF;
  s := h.open_at; last_s := h.close_at - interval '60 minutes';
  WHILE s <= last_s LOOP
    IF NOT (_date = current_date AND s < (now() AT TIME ZONE coalesce(r.settings_json->>'timezone','Australia/Adelaide'))::time) THEN
      slot := to_char(s,'HH24:MI'); available := public._free_table(r.id,_date,s,_party) IS NOT NULL; RETURN NEXT;
    END IF;
    s := s + interval '30 minutes';
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public._check_slot(_r public.restaurants, _date date, _time time, _party int, _exclude uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE h record; t uuid;
BEGIN
  SELECT * INTO h FROM public._open_hours(_r.settings_json, _date);
  IF h.open_at IS NULL THEN RAISE EXCEPTION 'The restaurant is closed on that day'; END IF;
  IF _time < h.open_at OR _time > h.close_at - interval '60 minutes' OR extract(minute FROM _time)::int % 30 <> 0 THEN RAISE EXCEPTION 'Please choose one of the listed times'; END IF;
  t := public._free_table(_r.id,_date,_time,_party,_exclude);
  IF t IS NULL THEN RAISE EXCEPTION 'Sorry, that time is fully booked for your party size'; END IF;
  RETURN t;
END $$;
REVOKE EXECUTE ON FUNCTION public._check_slot(public.restaurants,date,time,int,uuid) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.guest_book(_slug text, _name text, _phone text, _email text, _party_size int, _booking_date date, _arrival_time time, _requests text, _dietary text, _seating text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r public.restaurants; t uuid; rid uuid; tok uuid;
BEGIN
  SELECT * INTO r FROM public.restaurants WHERE slug=_slug FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'Restaurant not found'; END IF;
  IF _name IS NULL OR length(btrim(_name)) NOT BETWEEN 1 AND 80 OR _phone IS NULL OR length(btrim(_phone)) NOT BETWEEN 3 AND 30 THEN RAISE EXCEPTION 'Name and phone required'; END IF;
  IF _email IS NOT NULL AND btrim(_email) <> '' AND _email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'Enter a valid email'; END IF;
  IF _party_size IS NULL OR _party_size NOT BETWEEN 1 AND 30 OR _booking_date IS NULL OR _booking_date < current_date OR _arrival_time IS NULL THEN RAISE EXCEPTION 'Invalid booking details'; END IF;
  t := public._check_slot(r,_booking_date,_arrival_time,_party_size);
  INSERT INTO public.reservations(restaurant_id,table_id,customer_name,customer_phone,customer_email,party_size,booking_date,arrival_time,special_requests,dietary_notes,seating_preference,status)
  VALUES(r.id,t,btrim(_name),btrim(_phone),nullif(left(btrim(_email),120),''),_party_size,_booking_date,_arrival_time,left(_requests,500),left(_dietary,300),left(_seating,80),'confirmed')
  RETURNING id, guest_token INTO rid, tok;
  RETURN jsonb_build_object('reservation_id',rid,'guest_token',tok);
END $$;

CREATE OR REPLACE FUNCTION public.guest_modify_booking(_reservation_id uuid, _token uuid, _booking_date date, _arrival_time time, _party_size int)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE b public.reservations; r public.restaurants; t uuid;
BEGIN
  SELECT * INTO b FROM public.reservations WHERE id=_reservation_id AND guest_token=_token FOR UPDATE;
  IF b.id IS NULL THEN RAISE EXCEPTION 'Reservation not found'; END IF;
  IF b.status NOT IN ('pending','confirmed') THEN RAISE EXCEPTION 'This booking can no longer be changed online'; END IF;
  IF b.deposit_paid THEN RAISE EXCEPTION 'Paid pre-orders can only be changed by the restaurant'; END IF;
  IF _party_size IS NULL OR _party_size NOT BETWEEN 1 AND 30 OR _booking_date IS NULL OR _booking_date < current_date OR _arrival_time IS NULL THEN RAISE EXCEPTION 'Invalid booking details'; END IF;
  SELECT * INTO r FROM public.restaurants WHERE id=b.restaurant_id FOR UPDATE;
  t := public._check_slot(r,_booking_date,_arrival_time,_party_size,b.id);
  UPDATE public.reservations SET booking_date=_booking_date, arrival_time=_arrival_time, party_size=_party_size, table_id=t, eta_time=NULL WHERE id=b.id;
END $$;

CREATE OR REPLACE FUNCTION public.guest_cancel_booking(_reservation_id uuid, _token uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE b public.reservations;
BEGIN
  SELECT * INTO b FROM public.reservations WHERE id=_reservation_id AND guest_token=_token FOR UPDATE;
  IF b.id IS NULL THEN RAISE EXCEPTION 'Reservation not found'; END IF;
  IF b.status NOT IN ('pending','confirmed','arriving_soon') THEN RAISE EXCEPTION 'This booking can no longer be cancelled online'; END IF;
  UPDATE public.reservations SET status='cancelled', table_id=NULL WHERE id=b.id;
  UPDATE public.orders SET status='cancelled' WHERE reservation_id=b.id AND status IN ('incoming','accepted');
  UPDATE public.tables SET status='available' WHERE id=b.table_id AND status='reserved';
END $$;

CREATE OR REPLACE FUNCTION public.guest_track(_reservation_id uuid, _token uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE res public.reservations; o record; tn text;
BEGIN
  SELECT * INTO res FROM public.reservations WHERE id = _reservation_id AND guest_token = _token;
  IF res.id IS NULL THEN RAISE EXCEPTION 'Reservation not found'; END IF;
  SELECT table_number INTO tn FROM public.tables WHERE id=res.table_id;
  SELECT o.order_number, o.status::text AS order_status, o.total_amount, o.payment_status::text AS payment_status,
    (SELECT jsonb_agg(jsonb_build_object('name', oi.name, 'quantity', oi.quantity, 'status', oi.item_status::text) ORDER BY oi.name)
       FROM public.order_items oi WHERE oi.order_id = o.id) AS items
  INTO o FROM public.orders o WHERE o.reservation_id = res.id ORDER BY o.created_at DESC LIMIT 1;
  RETURN jsonb_build_object('status', res.status::text, 'customer_name', res.customer_name, 'booking_date', res.booking_date,
    'arrival_time', res.arrival_time, 'party_size', res.party_size, 'table_number', tn, 'deposit_paid', res.deposit_paid,
    'eta_time', res.eta_time, 'eta_change_count', res.eta_change_count,
    'is_proximity_verified', res.is_proximity_verified, 'pre_order_paid_amount', res.pre_order_paid_amount,
    'order_number', o.order_number, 'order_status', o.order_status, 'order_total', o.total_amount, 'payment_status', o.payment_status,
    'order_items', coalesce(o.items, '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.place_guest_preorder(_slug text, _name text, _phone text, _email text, _party_size integer, _booking_date date, _arrival_time time without time zone, _items jsonb, _notes text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE r public.restaurants; res_id uuid; tok uuid; tid uuid; oid uuid; num int; pr jsonb; ln jsonb; sub numeric; total numeric; dep numeric;
BEGIN
SELECT * INTO r FROM public.restaurants WHERE slug=_slug FOR UPDATE;
IF r.id IS NULL THEN RAISE EXCEPTION 'Restaurant not found'; END IF;
IF _name IS NULL OR length(btrim(_name)) NOT BETWEEN 1 AND 80 OR _phone IS NULL OR length(btrim(_phone)) NOT BETWEEN 3 AND 30 THEN RAISE EXCEPTION 'Name and phone required'; END IF;
IF _party_size IS NULL OR _party_size NOT BETWEEN 1 AND 30 OR _booking_date IS NULL OR _booking_date<current_date OR _arrival_time IS NULL THEN RAISE EXCEPTION 'Invalid booking details'; END IF;
tid := public._check_slot(r,_booking_date,_arrival_time,_party_size);
pr:=public._guest_price(r.id,_items); sub:=(pr->>'subtotal')::numeric;
total:=round(sub*(1+r.tax_rate/100+r.service_charge_pct/100),2);
dep:=round(total*(CASE WHEN r.settings_json->>'preorder_deposit_pct'='100' THEN 1 ELSE 0.5 END),2);
INSERT INTO public.reservations(restaurant_id,table_id,customer_name,customer_phone,customer_email,party_size,booking_date,arrival_time,special_requests,status,deposit_paid,pre_order_paid_amount)
VALUES(r.id,tid,btrim(_name),btrim(_phone),nullif(left(_email,120),''),_party_size,_booking_date,_arrival_time,left(_notes,500),'pending',false,0) RETURNING id, guest_token INTO res_id, tok;
SELECT coalesce(max(order_number),1000)+1 INTO num FROM public.orders WHERE restaurant_id=r.id;
INSERT INTO public.orders(restaurant_id,reservation_id,order_number,order_type,status,subtotal,tax_amount,service_charge,total_amount,payment_status,customer_notes,scheduled_fire_at)
VALUES(r.id,res_id,num,'eta_preorder','incoming',sub,round(sub*r.tax_rate/100,2),round(sub*r.service_charge_pct/100,2),total,'unpaid',left(_notes,500),'infinity') RETURNING id INTO oid;
FOR ln IN SELECT * FROM jsonb_array_elements(pr->'lines') LOOP
INSERT INTO public.order_items(order_id,restaurant_id,menu_item_id,name,quantity,unit_price,station,modifiers_selected_json,special_instructions)
VALUES(oid,r.id,(ln->>'id')::uuid,ln->>'name',(ln->>'q')::int,(ln->>'unit')::numeric,(ln->>'station')::public.kitchen_station,ln->'mods',ln->>'notes');
END LOOP;
RETURN jsonb_build_object('reservation_id',res_id,'guest_token',tok,'order_id',oid,'order_number',num,'deposit_amount',dep,'payment_status','unpaid');
END $function$;

GRANT EXECUTE ON FUNCTION public.guest_available_slots(text,date,int), public.guest_book(text,text,text,text,int,date,time,text,text,text),
  public.guest_modify_booking(uuid,uuid,date,time,int), public.guest_cancel_booking(uuid,uuid) TO anon, authenticated;

-- Guests now book only through guest_book; staff keep direct inserts
DROP POLICY IF EXISTS "guests and staff create reservations" ON public.reservations;
CREATE POLICY "staff create reservations" ON public.reservations FOR INSERT TO authenticated
  WITH CHECK (has_staff_role(restaurant_id, ARRAY['owner','manager','foh']::staff_role[]) AND NOT deposit_paid AND pre_order_paid_amount = 0 AND NOT is_proximity_verified);
REVOKE INSERT ON public.reservations FROM anon;