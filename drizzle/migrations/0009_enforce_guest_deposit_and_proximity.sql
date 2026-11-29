CREATE OR REPLACE FUNCTION public.place_guest_preorder(_slug text,_name text,_phone text,_email text,_party_size int,_booking_date date,_arrival_time time,_items jsonb,_notes text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r public.restaurants; res_id uuid; oid uuid; num int; pr jsonb; ln jsonb; sub numeric; total numeric; dep numeric;
BEGIN
SELECT * INTO r FROM public.restaurants WHERE slug=_slug FOR UPDATE;
IF r.id IS NULL THEN RAISE EXCEPTION 'Restaurant not found'; END IF;
IF _name IS NULL OR length(btrim(_name)) NOT BETWEEN 1 AND 80 OR _phone IS NULL OR length(btrim(_phone)) NOT BETWEEN 3 AND 30 THEN RAISE EXCEPTION 'Name and phone required'; END IF;
IF _party_size IS NULL OR _party_size NOT BETWEEN 1 AND 30 OR _booking_date IS NULL OR _booking_date<current_date OR _arrival_time IS NULL THEN RAISE EXCEPTION 'Invalid booking details'; END IF;
pr:=public._guest_price(r.id,_items); sub:=(pr->>'subtotal')::numeric;
total:=round(sub*(1+r.tax_rate/100+r.service_charge_pct/100),2);
dep:=round(total*(CASE WHEN r.settings_json->>'preorder_deposit_pct'='100' THEN 1 ELSE 0.5 END),2);
INSERT INTO public.reservations(restaurant_id,customer_name,customer_phone,customer_email,party_size,booking_date,arrival_time,special_requests,status,deposit_paid,pre_order_paid_amount)
VALUES(r.id,btrim(_name),btrim(_phone),nullif(left(_email,120),''),_party_size,_booking_date,_arrival_time,left(_notes,500),'pending',false,0) RETURNING id INTO res_id;
SELECT coalesce(max(order_number),1000)+1 INTO num FROM public.orders WHERE restaurant_id=r.id;
INSERT INTO public.orders(restaurant_id,reservation_id,order_number,order_type,status,subtotal,tax_amount,service_charge,total_amount,payment_status,customer_notes,scheduled_fire_at)
VALUES(r.id,res_id,num,'eta_preorder','incoming',sub,round(sub*r.tax_rate/100,2),round(sub*r.service_charge_pct/100,2),total,'unpaid',left(_notes,500),'infinity') RETURNING id INTO oid;
FOR ln IN SELECT * FROM jsonb_array_elements(pr->'lines') LOOP
INSERT INTO public.order_items(order_id,restaurant_id,menu_item_id,name,quantity,unit_price,station,modifiers_selected_json,special_instructions)
VALUES(oid,r.id,(ln->>'id')::uuid,ln->>'name',(ln->>'q')::int,(ln->>'unit')::numeric,(ln->>'station')::public.kitchen_station,ln->'mods',ln->>'notes');
END LOOP;
RETURN jsonb_build_object('reservation_id',res_id,'order_id',oid,'order_number',num,'deposit_amount',dep,'payment_status','unpaid');
END $$;

CREATE OR REPLACE FUNCTION public.guest_verify_proximity(_reservation_id uuid,_lat double precision,_lng double precision) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r record; lat double precision; lng double precision; a double precision; km double precision;
BEGIN
SELECT res.id,res.status,rest.settings_json INTO r FROM public.reservations res JOIN public.restaurants rest ON rest.id=res.restaurant_id WHERE res.id=_reservation_id FOR UPDATE OF res;
IF NOT FOUND OR r.status IN ('completed','cancelled','no_show') THEN RAISE EXCEPTION 'Reservation unavailable'; END IF;
IF _lat IS NULL OR _lng IS NULL OR _lat NOT BETWEEN -90 AND 90 OR _lng NOT BETWEEN -180 AND 180 THEN RAISE EXCEPTION 'Invalid location'; END IF;
IF jsonb_typeof(r.settings_json->'latitude') IS DISTINCT FROM 'number' OR jsonb_typeof(r.settings_json->'longitude') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'Restaurant location is not configured; contact the restaurant'; END IF;
lat:=(r.settings_json->>'latitude')::double precision; lng:=(r.settings_json->>'longitude')::double precision;
IF lat NOT BETWEEN -90 AND 90 OR lng NOT BETWEEN -180 AND 180 THEN RAISE EXCEPTION 'Restaurant location is invalid'; END IF;
a:=power(sin(radians(_lat-lat)/2),2)+cos(radians(lat))*cos(radians(_lat))*power(sin(radians(_lng-lng)/2),2);
km:=6371*2*atan2(sqrt(greatest(0,least(1,a))),sqrt(greatest(0,1-a)));
IF km>2.0 THEN RAISE EXCEPTION 'You are % km away; move within 2 km and try again',round(km::numeric,2); END IF;
PERFORM set_config('app.proximity_verified','on',true);
UPDATE public.reservations SET is_proximity_verified=true WHERE id=_reservation_id;
PERFORM set_config('app.proximity_verified','off',true);
RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.protect_reservation_settlement() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
IF coalesce(auth.role(),'')<>'service_role' THEN
IF TG_OP='INSERT' THEN
IF NEW.deposit_paid OR NEW.pre_order_paid_amount<>0 OR NEW.is_proximity_verified THEN RAISE EXCEPTION 'Payment and proximity confirmation are verified automatically'; END IF;
ELSE
IF NEW.deposit_paid IS DISTINCT FROM OLD.deposit_paid OR NEW.pre_order_paid_amount IS DISTINCT FROM OLD.pre_order_paid_amount THEN RAISE EXCEPTION 'Only verified Stripe settlement can change a deposit'; END IF;
IF NEW.is_proximity_verified IS DISTINCT FROM OLD.is_proximity_verified AND coalesce(current_setting('app.proximity_verified',true),'')<>'on' THEN RAISE EXCEPTION 'Verify location using the proximity check'; END IF;
END IF;
END IF;
IF NEW.status IN ('checked_in','seated') AND (TG_OP='INSERT' OR NEW.status IS DISTINCT FROM OLD.status) AND NOT NEW.is_proximity_verified AND EXISTS(SELECT 1 FROM public.orders WHERE reservation_id=NEW.id AND order_type='eta_preorder') THEN RAISE EXCEPTION 'Verify the guest within 2 km before check-in or seating'; END IF;
IF length(btrim(NEW.customer_name)) NOT BETWEEN 1 AND 80 OR NEW.party_size NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION 'Invalid name or party size'; END IF;
RETURN NEW;
END $$;
CREATE TRIGGER reservation_settlement_guard BEFORE INSERT OR UPDATE ON public.reservations FOR EACH ROW EXECUTE FUNCTION public.protect_reservation_settlement();

CREATE OR REPLACE FUNCTION public.protect_preorder_fire() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE b public.reservations;
BEGIN
IF NEW.order_type='eta_preorder' THEN
IF NEW.payment_status IS DISTINCT FROM OLD.payment_status AND coalesce(auth.role(),'')<>'service_role' THEN RAISE EXCEPTION 'Pre-order payments require verified Stripe settlement'; END IF;
IF (NEW.fired_manually AND NOT OLD.fired_manually) OR (NEW.status IN ('preparing','ready','served') AND NEW.status IS DISTINCT FROM OLD.status) THEN
SELECT * INTO b FROM public.reservations WHERE id=NEW.reservation_id AND restaurant_id=NEW.restaurant_id;
IF b.id IS NULL OR b.pre_order_paid_amount<=0 OR NOT b.deposit_paid OR NOT b.is_proximity_verified THEN RAISE EXCEPTION 'Confirmed Stripe deposit and verification within 2 km are required before kitchen firing'; END IF;
END IF;
END IF;
RETURN NEW;
END $$;
CREATE TRIGGER preorder_fire_guard BEFORE UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION public.protect_preorder_fire();

CREATE OR REPLACE FUNCTION public.protect_preorder_items() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
IF NEW.item_status IN ('preparing','ready','served') AND NEW.item_status IS DISTINCT FROM OLD.item_status AND EXISTS(SELECT 1 FROM public.orders o JOIN public.reservations r ON r.id=o.reservation_id WHERE o.id=NEW.order_id AND o.order_type='eta_preorder' AND (r.pre_order_paid_amount<=0 OR NOT r.deposit_paid OR NOT r.is_proximity_verified)) THEN RAISE EXCEPTION 'Deposit and nearby verification required before preparing items'; END IF;
RETURN NEW;
END $$;
CREATE TRIGGER preorder_item_guard BEFORE UPDATE ON public.order_items FOR EACH ROW EXECUTE FUNCTION public.protect_preorder_items();

CREATE OR REPLACE FUNCTION public.protect_preorder_seating() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
IF NEW.status IN ('occupied','waiting_food') AND NEW.status IS DISTINCT FROM OLD.status AND EXISTS(SELECT 1 FROM public.reservations r JOIN public.orders o ON o.reservation_id=r.id WHERE r.table_id=NEW.id AND r.status NOT IN ('completed','cancelled','no_show') AND o.order_type='eta_preorder' AND NOT r.is_proximity_verified) THEN RAISE EXCEPTION 'Guest must verify within 2 km before seating'; END IF;
RETURN NEW;
END $$;
CREATE TRIGGER preorder_seating_guard BEFORE UPDATE ON public.tables FOR EACH ROW EXECUTE FUNCTION public.protect_preorder_seating();

DROP POLICY "guests create reservations" ON public.reservations;
CREATE POLICY "guests and staff create reservations" ON public.reservations FOR INSERT TO anon,authenticated WITH CHECK ((public.has_staff_role(restaurant_id,ARRAY['owner','manager','foh']::public.staff_role[]) OR (status='pending' AND table_id IS NULL)) AND NOT deposit_paid AND pre_order_paid_amount=0 AND NOT is_proximity_verified AND eta_change_count=0 AND party_size BETWEEN 1 AND 30);
REVOKE ALL ON FUNCTION public.protect_reservation_settlement(),public.protect_preorder_fire(),public.protect_preorder_items(),public.protect_preorder_seating() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.place_guest_preorder(text,text,text,text,int,date,time,jsonb,text),public.guest_verify_proximity(uuid,double precision,double precision) TO anon,authenticated;