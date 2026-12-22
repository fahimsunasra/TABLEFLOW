create table public.reward_codes(
 reservation_id uuid primary key references public.reservations on delete cascade,
 restaurant_id uuid not null references public.restaurants,
 email text not null, code uuid not null default gen_random_uuid(),created_at timestamptz not null default now());
alter table public.reward_codes enable row level security;
grant all on public.reward_codes to service_role;
alter table public.delivery_queue add attempts int not null default 0;
create function public.claim_delivery() returns setof public.delivery_queue language sql security definer set search_path=public as $$
 update delivery_queue set due=now()+interval '5 minutes',attempts=attempts+1
 where id in(select id from delivery_queue where sent is null and due<=now() and attempts<10 order by due limit 25 for update skip locked)
 returning *
$$;
revoke all on function public.claim_delivery() from public,anon,authenticated;
grant execute on function public.claim_delivery() to service_role;

-- Associate new counter and QR orders with an already seated party.
create function public.attach_seated() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.reservation_id is null and new.table_id is not null and new.order_type in ('foh_pos','qr_table') then
 select id into new.reservation_id from reservations where restaurant_id=new.restaurant_id and table_id=new.table_id and status='seated' order by seated_at desc limit 1 for update;
 end if;
 return new;
end $$;
create trigger attach_seated before insert on public.orders for each row execute function public.attach_seated();
revoke execute on function public.foh_pay_bill(uuid,uuid) from public,anon,authenticated;

-- Block client-side writes to settlement fields even for members with reservation update access.
create function public.guard_visit_money() returns trigger language plpgsql set search_path=public as $$
begin
 if current_user in ('anon','authenticated') and
 ((tg_op='INSERT' and (new.balance_due<>0 or new.balance_paid_amount<>0 or new.balance_adjustment<>0 or new.balance_session_id is not null or new.deposit_session_id is not null))
 or (tg_op='UPDATE' and row(new.restaurant_id,new.balance_due,new.balance_paid_amount,new.balance_adjustment,new.balance_session_id,new.deposit_session_id)
 is distinct from row(old.restaurant_id,old.balance_due,old.balance_paid_amount,old.balance_adjustment,old.balance_session_id,old.deposit_session_id)))
 then raise exception 'Settlement fields are server managed'; end if;
 return new;
end $$;
create trigger guard_visit_money before insert or update on public.reservations for each row execute function public.guard_visit_money();

create function public.check_attempt() returns trigger language plpgsql security definer set search_path=public as $$
declare b reservations;
begin
 select * into strict b from reservations where id=new.reservation_id and restaurant_id=new.restaurant_id for update;
 if b.status in ('cancelled','completed','no_show') or
 (new.kind='deposit' and b.deposit_paid) or
 (new.kind='balance' and (b.status<>'seated' or b.balance_due*100<>new.cents)) or
 exists(select from checkout_attempts where reservation_id=b.id and expires_at>now() and not settled)
 then raise exception 'Bill changed or checkout already open'; end if;
 return new;
end $$;
create trigger check_attempt before insert on public.checkout_attempts for each row execute function public.check_attempt();
CREATE OR REPLACE FUNCTION public.protect_preorder_fire() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE b public.reservations;
BEGIN
IF NEW.order_type='eta_preorder' THEN
IF NEW.payment_status IS DISTINCT FROM OLD.payment_status AND coalesce(auth.role(),'')<>'service_role' AND NOT (current_user NOT IN ('authenticated','anon') AND NEW.payment_status='paid' AND EXISTS(SELECT 1 FROM public.reservations WHERE id=NEW.reservation_id AND restaurant_id=NEW.restaurant_id AND status='completed' AND balance_due=0 AND deposit_paid)) THEN RAISE EXCEPTION 'Pre-order payments require verified Stripe settlement'; END IF;
IF (NEW.fired_manually AND NOT OLD.fired_manually) OR (NEW.status IN ('preparing','ready','served') AND NEW.status IS DISTINCT FROM OLD.status) THEN
SELECT * INTO b FROM public.reservations WHERE id=NEW.reservation_id AND restaurant_id=NEW.restaurant_id;
IF b.id IS NULL OR b.pre_order_paid_amount<=0 OR NOT b.deposit_paid OR NOT b.is_proximity_verified THEN RAISE EXCEPTION 'Confirmed Stripe deposit and verification within 2 km are required before kitchen firing'; END IF;
END IF;
END IF;
RETURN NEW;
END $$;

-- Orders entered by FOH can receive their total after the initial insert.
create trigger z_priced_offer after update of total_amount on public.orders for each row
 when (old.total_amount=0 and new.total_amount>0 and new.reservation_id is not null)
 execute function public.auto_offer();

create function public.check_order_tenant() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if (new.reservation_id is not null and not exists(select from reservations where id=new.reservation_id and restaurant_id=new.restaurant_id))
 or (new.table_id is not null and not exists(select from tables where id=new.table_id and restaurant_id=new.restaurant_id))
 or (new.contact_id is not null and not exists(select from customers where id=new.contact_id and restaurant_id=new.restaurant_id))
 then raise exception 'Invalid order reference'; end if;
 return new;
end $$;
create trigger check_order_tenant before insert or update of restaurant_id,table_id,reservation_id,contact_id on public.orders for each row execute function public.check_order_tenant();
