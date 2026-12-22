alter table public.customers add last_visit_at timestamptz, add reward_visits int not null default 0;
alter table public.promotions add valid_days int[] default '{0,1,2,3,4,5,6}',add starts time default '00:00',add ends time default '24:00',add automatic boolean default false;
drop policy if exists "members manage promotions" on public.promotions;
drop policy if exists "members manage customers" on public.customers;
create policy manage_discounts on public.promotions for all to authenticated using(public.has_staff_role(restaurant_id,array['owner','manager']::public.staff_role[]));
create policy manage_contacts on public.customers for all to authenticated using(public.has_staff_role(restaurant_id,array['owner','manager']::public.staff_role[]));
create table public.retention(
 restaurant_id uuid primary key references public.restaurants,
 points_rate numeric not null default 0 check(points_rate between 0 and 100),
 threshold int not null default 100 check(threshold>0),reward numeric(10,2) not null default 0 check(reward>=0),
 events text[] not null default '{}',pos_url text);
alter table public.retention enable row level security;
create policy manage_retention on public.retention for all to authenticated using(public.has_staff_role(restaurant_id,array['owner']::public.staff_role[]));
grant select,insert,update on public.retention to authenticated;
create table public.delivery_queue(id uuid primary key default gen_random_uuid(),restaurant_id uuid not null references public.restaurants,
 reservation_id uuid references public.reservations on delete cascade,receipt uuid references public.payment_ledger,
 event text not null,due timestamptz not null, sent timestamptz, unique(reservation_id,event));
alter table public.delivery_queue enable row level security;
grant all on public.delivery_queue,public.retention to service_role;

create function public.contact_for(rid uuid,n text,e text,p text,d text) returns uuid language plpgsql security definer set search_path=public as $$
declare cid uuid;
begin
 e=nullif(lower(trim(e)),''); p=nullif(regexp_replace(p,'[^0-9]','','g'),'');
 if e is null and p is null then return null; end if;
 perform pg_advisory_xact_lock(hashtextextended(rid::text,0));
 select id into cid from customers where restaurant_id=rid and
 (lower(email)=e or (email is null and regexp_replace(phone,'[^0-9]','','g')=p and e is null)) order by id limit 1;
 if cid is null then
 insert into customers(restaurant_id,full_name,email,phone,notes) values(rid,n,e,p,d) returning id into cid;
 elsif nullif(d,'') is not null then update customers set notes=d where id=cid;
 end if;
 return cid;
end $$;
revoke all on function public.contact_for(uuid,text,text,text,text) from public,anon,authenticated;

create function public.visit_events() returns trigger language plpgsql security definer set search_path=public as $$
declare cid uuid; paid numeric; zone text; cfg retention;
begin
 select * into cfg from retention where restaurant_id=new.restaurant_id;
 cid=contact_for(new.restaurant_id,new.customer_name,new.customer_email,new.customer_phone,new.dietary_notes);
 if new.status='completed' and old.status is distinct from new.status then
 paid=new.balance_paid_amount+new.pre_order_paid_amount;
 update customers set lifetime_spend=lifetime_spend+paid,total_visits=total_visits+1,last_visit_at=now(),
 loyalty_points=loyalty_points+floor(paid*coalesce(cfg.points_rate,0))::int,reward_visits=reward_visits+1 where id=cid;
 end if;
 select coalesce(settings_json->>'timezone','Australia/Adelaide') into zone from restaurants where id=new.restaurant_id;
 insert into delivery_queue(restaurant_id,reservation_id,event,due)
 select new.restaurant_id,new.id,k,case when k='reminder' then ((new.booking_date+new.arrival_time) at time zone zone)-interval '2 hours' else now() end
 from unnest(cfg.events) k where (k='booking' and tg_op='INSERT') or (k='deposit' and new.deposit_paid and not coalesce(old.deposit_paid,false))
 or (k='thanks' and new.status='completed') or (k='reminder' and new.status in ('pending','confirmed'))
 on conflict(reservation_id,event) do update set due=excluded.due where delivery_queue.sent is null;
 return new;
end $$;
create trigger visit_events after insert or update of status,deposit_paid,customer_email,customer_phone,dietary_notes,booking_date,arrival_time on public.reservations for each row execute function public.visit_events();
create function public.queue_pos() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if exists(select from retention where restaurant_id=new.restaurant_id and pos_url is not null) then
 insert into delivery_queue(restaurant_id,receipt,event,due) values(new.restaurant_id,new.id,'pos',now()); end if;
 return new;
end $$;
create trigger queue_pos after insert on public.payment_ledger for each row execute function public.queue_pos();

alter table public.orders add contact_id uuid references public.customers;
create function public.qr_contact(_slug text,_table_number text,_items jsonb,_notes text,_email text) returns int language plpgsql security definer set search_path=public as $$
declare rid uuid; num int; cid uuid;
begin
 select id into strict rid from restaurants where slug=_slug for update;
 cid=contact_for(rid,'QR guest',left(_email,254),null,null);
 num=place_guest_order(_slug,_table_number,_items,_notes);
 update orders set contact_id=cid where restaurant_id=rid and order_number=num and reservation_id is null and order_type='qr_table';
 return num;
end $$;
create function public.qr_spend() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.reservation_id is null and new.payment_status='paid' and old.payment_status<>'paid' then
 update customers set total_visits=total_visits+1,lifetime_spend=lifetime_spend+new.total_amount,last_visit_at=now(),
 reward_visits=reward_visits+1,loyalty_points=loyalty_points+floor(new.total_amount*coalesce((select points_rate from retention where restaurant_id=new.restaurant_id),0))::int
 where id=new.contact_id and restaurant_id=new.restaurant_id;
 end if;
 return new;
end $$;
create trigger qr_spend after update of payment_status on public.orders for each row execute function public.qr_spend();

create function public.offer_valid(p public.promotions) returns boolean language sql stable security definer set search_path=public as $$
 select extract(dow from localtime_at)::int=any(p.valid_days) and localtime_at::time>=p.starts and localtime_at::time<p.ends
 from (select now() at time zone coalesce(settings_json->>'timezone','Australia/Adelaide') localtime_at from restaurants where id=p.restaurant_id) z
$$;
revoke all on function public.offer_valid(public.promotions) from public,anon,authenticated;
create function public.apply_offer(_res uuid,_token uuid,_code text,_reward boolean default false) returns numeric language plpgsql security definer set search_path=public as $$
declare b reservations; p promotions; o orders; cfg retention; cut numeric; available numeric;
begin
 select * into strict b from reservations where id=_res and guest_token=_token and status not in ('completed','cancelled','no_show') for update;
 if exists(select from checkout_attempts where reservation_id=b.id and not settled and expires_at>now()) or exists(select from orders where reservation_id=b.id and discount_amount>0) then raise exception 'Offer already applied or payment in progress'; end if;
 select * into strict o from orders where reservation_id=b.id and restaurant_id=b.restaurant_id and status<>'cancelled' and payment_status<>'paid' order by subtotal desc limit 1 for update;
 available=least(o.subtotal,b.balance_due);
 if _reward then
 select * into strict cfg from retention where restaurant_id=b.restaurant_id and reward>0;
 update customers set loyalty_points=loyalty_points-case when cfg.points_rate>0 then cfg.threshold else 0 end,
 reward_visits=reward_visits-case when cfg.points_rate=0 then cfg.threshold else 0 end
 where restaurant_id=b.restaurant_id and lower(email)=lower(trim(b.customer_email)) and
 case when cfg.points_rate>0 then loyalty_points else reward_visits end>=cfg.threshold;
 if not found then raise exception 'Insufficient balance'; end if;
 cut=cfg.reward;
 else
 select * into strict p from promotions where restaurant_id=b.restaurant_id and is_active and not is_qr_exclusive and offer_valid(promotions)
 and promo_type in ('percentage','fixed') and min_order_amount<=o.subtotal
 and (case when _code is null then automatic else not automatic and upper(code)=upper(trim(_code)) end)
 order by discount_value desc limit 1;
 cut=case when p.promo_type='percentage' then round(o.subtotal*p.discount_value/100,2) else p.discount_value end;
 update promotions set usage_count=usage_count+1 where id=p.id;
 end if;
 cut=least(available,cut);
 if cut<=0 or (b.status<>'seated' and o.total_amount-cut<1) then raise exception 'Offer unavailable for this bill'; end if;
 update orders set discount_amount=cut,total_amount=total_amount-cut,promo_code=coalesce(p.code,'Reward') where id=o.id;
 return cut;
end $$;
revoke all on function public.apply_offer(uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.apply_offer(uuid,uuid,text,boolean) to service_role;
create function public.auto_offer() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.reservation_id is not null and new.total_amount>0 and exists(select from promotions where restaurant_id=new.restaurant_id and automatic and is_active) then
 begin
 perform apply_offer(new.reservation_id,(select guest_token from reservations where id=new.reservation_id),null,false);
 exception when no_data_found or raise_exception then null;
 end;
 end if;
 return new;
end $$;
create trigger z_auto_offer after insert on public.orders for each row execute function public.auto_offer();
CREATE OR REPLACE FUNCTION public._guest_discount(_rid uuid, _code text, _sub numeric, _cheapest numeric, _is_qr boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE p public.promotions; g public.game_rewards; d numeric := 0; c text := upper(btrim(coalesce(_code,'')));
BEGIN
  IF c = '' THEN RETURN jsonb_build_object('ok', false, 'discount', 0); END IF;
  SELECT * INTO p FROM public.promotions WHERE restaurant_id = _rid AND upper(code) = c AND is_active AND offer_valid(promotions) LIMIT 1;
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
