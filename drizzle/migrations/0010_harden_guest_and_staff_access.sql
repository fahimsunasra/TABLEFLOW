ALTER TABLE public.reservations ADD COLUMN IF NOT EXISTS guest_token uuid NOT NULL DEFAULT gen_random_uuid();

DROP FUNCTION IF EXISTS public.guest_track(uuid);
DROP FUNCTION IF EXISTS public.guest_update_eta(uuid, timestamptz);
DROP FUNCTION IF EXISTS public.guest_set_initial_eta(uuid, timestamptz);
DROP FUNCTION IF EXISTS public.guest_verify_proximity(uuid, double precision, double precision);

CREATE FUNCTION public.guest_track(_reservation_id uuid, _token uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE res public.reservations; o record;
BEGIN
  SELECT * INTO res FROM public.reservations WHERE id = _reservation_id AND guest_token = _token;
  IF res.id IS NULL THEN RAISE EXCEPTION 'Reservation not found'; END IF;
  SELECT o.order_number, o.status::text AS order_status, o.total_amount,
    (SELECT jsonb_agg(jsonb_build_object('name', oi.name, 'quantity', oi.quantity, 'status', oi.item_status::text) ORDER BY oi.name)
       FROM public.order_items oi WHERE oi.order_id = o.id) AS items
  INTO o FROM public.orders o WHERE o.reservation_id = res.id ORDER BY o.created_at DESC LIMIT 1;
  RETURN jsonb_build_object('status', res.status::text, 'customer_name', res.customer_name, 'booking_date', res.booking_date,
    'arrival_time', res.arrival_time, 'eta_time', res.eta_time, 'eta_change_count', res.eta_change_count,
    'is_proximity_verified', res.is_proximity_verified, 'pre_order_paid_amount', res.pre_order_paid_amount,
    'order_number', o.order_number, 'order_status', o.order_status, 'order_total', o.total_amount,
    'order_items', coalesce(o.items, '[]'::jsonb));
END $$;

CREATE FUNCTION public.guest_set_initial_eta(_reservation_id uuid, _token uuid, _eta timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r public.reservations;
BEGIN
  SELECT * INTO r FROM public.reservations WHERE id = _reservation_id AND guest_token = _token FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'Reservation not found'; END IF;
  IF r.eta_time IS NOT NULL OR r.created_at < now() - interval '10 minutes' THEN RAISE EXCEPTION 'ETA already set'; END IF;
  IF abs(extract(epoch FROM _eta - (r.booking_date + r.arrival_time)::timestamptz)) > 86400 THEN RAISE EXCEPTION 'ETA must be on the booking day'; END IF;
  UPDATE public.reservations SET eta_time = _eta WHERE id = _reservation_id;
END $$;

CREATE FUNCTION public.guest_update_eta(_reservation_id uuid, _token uuid, _new_eta timestamptz)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r public.reservations; base timestamptz;
BEGIN
  SELECT * INTO r FROM public.reservations WHERE id = _reservation_id AND guest_token = _token FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'Reservation not found'; END IF;
  IF r.status IN ('completed','cancelled','no_show') THEN RAISE EXCEPTION 'Reservation unavailable'; END IF;
  IF r.eta_change_count >= 1 THEN RAISE EXCEPTION 'ETA can only be updated once'; END IF;
  base := coalesce(r.eta_time, (r.booking_date + r.arrival_time)::timestamptz);
  IF _new_eta > base + interval '15 minutes' THEN RAISE EXCEPTION 'ETA can be extended by at most 15 minutes'; END IF;
  IF _new_eta < base THEN RAISE EXCEPTION 'ETA can only be pushed later'; END IF;
  UPDATE public.reservations SET eta_time = _new_eta, eta_change_count = eta_change_count + 1
  WHERE id = _reservation_id RETURNING eta_time INTO _new_eta;
  RETURN _new_eta;
END $$;

CREATE FUNCTION public.guest_verify_proximity(_reservation_id uuid, _token uuid, _lat double precision, _lng double precision)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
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
RETURN true;
END $$;

GRANT EXECUTE ON FUNCTION public.guest_track(uuid,uuid), public.guest_set_initial_eta(uuid,uuid,timestamptz),
  public.guest_update_eta(uuid,uuid,timestamptz), public.guest_verify_proximity(uuid,uuid,double precision,double precision) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.place_guest_preorder(_slug text, _name text, _phone text, _email text, _party_size integer, _booking_date date, _arrival_time time without time zone, _items jsonb, _notes text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE r public.restaurants; res_id uuid; tok uuid; oid uuid; num int; pr jsonb; ln jsonb; sub numeric; total numeric; dep numeric;
BEGIN
SELECT * INTO r FROM public.restaurants WHERE slug=_slug FOR UPDATE;
IF r.id IS NULL THEN RAISE EXCEPTION 'Restaurant not found'; END IF;
IF _name IS NULL OR length(btrim(_name)) NOT BETWEEN 1 AND 80 OR _phone IS NULL OR length(btrim(_phone)) NOT BETWEEN 3 AND 30 THEN RAISE EXCEPTION 'Name and phone required'; END IF;
IF _party_size IS NULL OR _party_size NOT BETWEEN 1 AND 30 OR _booking_date IS NULL OR _booking_date<current_date OR _arrival_time IS NULL THEN RAISE EXCEPTION 'Invalid booking details'; END IF;
pr:=public._guest_price(r.id,_items); sub:=(pr->>'subtotal')::numeric;
total:=round(sub*(1+r.tax_rate/100+r.service_charge_pct/100),2);
dep:=round(total*(CASE WHEN r.settings_json->>'preorder_deposit_pct'='100' THEN 1 ELSE 0.5 END),2);
INSERT INTO public.reservations(restaurant_id,customer_name,customer_phone,customer_email,party_size,booking_date,arrival_time,special_requests,status,deposit_paid,pre_order_paid_amount)
VALUES(r.id,btrim(_name),btrim(_phone),nullif(left(_email,120),''),_party_size,_booking_date,_arrival_time,left(_notes,500),'pending',false,0) RETURNING id, guest_token INTO res_id, tok;
SELECT coalesce(max(order_number),1000)+1 INTO num FROM public.orders WHERE restaurant_id=r.id;
INSERT INTO public.orders(restaurant_id,reservation_id,order_number,order_type,status,subtotal,tax_amount,service_charge,total_amount,payment_status,customer_notes,scheduled_fire_at)
VALUES(r.id,res_id,num,'eta_preorder','incoming',sub,round(sub*r.tax_rate/100,2),round(sub*r.service_charge_pct/100,2),total,'unpaid',left(_notes,500),'infinity') RETURNING id INTO oid;
FOR ln IN SELECT * FROM jsonb_array_elements(pr->'lines') LOOP
INSERT INTO public.order_items(order_id,restaurant_id,menu_item_id,name,quantity,unit_price,station,modifiers_selected_json,special_instructions)
VALUES(oid,r.id,(ln->>'id')::uuid,ln->>'name',(ln->>'q')::int,(ln->>'unit')::numeric,(ln->>'station')::public.kitchen_station,ln->'mods',ln->>'notes');
END LOOP;
RETURN jsonb_build_object('reservation_id',res_id,'guest_token',tok,'order_id',oid,'order_number',num,'deposit_amount',dep,'payment_status','unpaid');
END $function$;

-- Demo takeover
REVOKE EXECUTE ON FUNCTION public.claim_demo_restaurant() FROM public, anon, authenticated;

-- Menu prices: only owner/manager edit; staff toggle availability via RPC
DROP POLICY IF EXISTS "members update menu" ON public.menu_items;
CREATE POLICY "admins update menu" ON public.menu_items FOR UPDATE TO authenticated
  USING (has_staff_role(restaurant_id, ARRAY['owner','manager']::staff_role[]))
  WITH CHECK (has_staff_role(restaurant_id, ARRAY['owner','manager']::staff_role[]));
CREATE OR REPLACE FUNCTION public.set_menu_item_availability(_item_id uuid, _available boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE rid uuid;
BEGIN
  SELECT restaurant_id INTO rid FROM public.menu_items WHERE id = _item_id;
  IF rid IS NULL OR NOT public.is_member(rid) THEN RAISE EXCEPTION 'Access denied'; END IF;
  UPDATE public.menu_items SET is_available = coalesce(_available, false) WHERE id = _item_id;
END $$;
REVOKE EXECUTE ON FUNCTION public.set_menu_item_availability(uuid, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_menu_item_availability(uuid, boolean) TO authenticated;

-- Game rewards: created only by the games
DROP POLICY IF EXISTS "members manage rewards" ON public.game_rewards;
CREATE POLICY "members read rewards" ON public.game_rewards FOR SELECT TO authenticated USING (is_member(restaurant_id));
CREATE POLICY "admins delete rewards" ON public.game_rewards FOR DELETE TO authenticated
  USING (has_staff_role(restaurant_id, ARRAY['owner','manager']::staff_role[]));

-- Orders: money fields only via trusted functions
CREATE OR REPLACE FUNCTION public.protect_order_money()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF current_user IN ('authenticated','anon') THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.payment_status <> 'unpaid' OR NEW.subtotal <> 0 OR NEW.total_amount <> 0 OR NEW.discount_amount <> 0 OR NEW.tip_amount <> 0 OR NEW.tax_amount <> 0 OR NEW.service_charge <> 0 THEN
        RAISE EXCEPTION 'Orders must be priced and paid through the app';
      END IF;
    ELSIF NEW.payment_status IS DISTINCT FROM OLD.payment_status OR NEW.subtotal IS DISTINCT FROM OLD.subtotal
       OR NEW.total_amount IS DISTINCT FROM OLD.total_amount OR NEW.discount_amount IS DISTINCT FROM OLD.discount_amount
       OR NEW.tip_amount IS DISTINCT FROM OLD.tip_amount OR NEW.tax_amount IS DISTINCT FROM OLD.tax_amount
       OR NEW.service_charge IS DISTINCT FROM OLD.service_charge OR NEW.promo_code IS DISTINCT FROM OLD.promo_code THEN
      RAISE EXCEPTION 'Payments and totals can only change through the bill actions';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER order_money_guard BEFORE INSERT OR UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION public.protect_order_money();

-- Staff: only owners manage owner rows
CREATE OR REPLACE FUNCTION public.protect_owner_role()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF current_user IN ('authenticated','anon') THEN
    IF (NEW.role = 'owner' OR (TG_OP = 'UPDATE' AND OLD.role = 'owner'))
       AND NOT public.has_staff_role(NEW.restaurant_id, ARRAY['owner']::staff_role[]) THEN
      RAISE EXCEPTION 'Only owners can grant or change owner access';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.protect_owner_delete()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF current_user IN ('authenticated','anon') AND OLD.role = 'owner'
     AND NOT public.has_staff_role(OLD.restaurant_id, ARRAY['owner']::staff_role[]) THEN
    RAISE EXCEPTION 'Only owners can remove owner access';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER staff_owner_guard BEFORE INSERT OR UPDATE ON public.staff_members FOR EACH ROW EXECUTE FUNCTION public.protect_owner_role();
CREATE TRIGGER staff_owner_delete_guard BEFORE DELETE ON public.staff_members FOR EACH ROW EXECUTE FUNCTION public.protect_owner_delete();