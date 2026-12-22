alter table public.restaurants
 add unique(stripe_account_id), add stripe_onboarding_complete boolean not null default false,
 add stripe_customer_id text unique, add subscription_status text not null default 'trialing',
 add subscription_plan text, add trial_ends_at timestamptz not null default (now()+interval '30 days');
create function public.guard_billing() returns trigger language plpgsql set search_path=public as $$
begin
 if current_user in ('authenticated','anon') and (tg_op='INSERT' or
 row(new.stripe_account_id,new.stripe_onboarding_complete,new.stripe_customer_id,new.subscription_status,new.subscription_plan,new.trial_ends_at)
 is distinct from row(old.stripe_account_id,old.stripe_onboarding_complete,old.stripe_customer_id,old.subscription_status,old.subscription_plan,old.trial_ends_at))
 then raise exception 'Server managed billing'; end if;
 return new;
end $$;
create trigger billing_guard before insert or update on public.restaurants for each row execute function public.guard_billing();

create table public.checkout_attempts(
 id text primary key,restaurant_id uuid not null references public.restaurants,
 reservation_id uuid not null references public.reservations, account text, kind text not null,
 cents integer not null, expires_at timestamptz not null, settled boolean not null default false);
alter table public.checkout_attempts enable row level security;
create table public.payment_ledger(
 id uuid primary key default gen_random_uuid(),restaurant_id uuid not null references public.restaurants,
 reservation_id uuid, table_id uuid, method text not null check(method in ('Deposit','Online Card','EFTPOS','Cash','Rounding Adjustment')),
 amount numeric(12,2) not null check(amount>0), session_id text unique, staff_id uuid, created_at timestamptz not null default now());
alter table public.payment_ledger enable row level security;
create index on public.payment_ledger(restaurant_id,created_at);
create policy ledger_read on public.payment_ledger for select to authenticated using(public.has_staff_role(restaurant_id,array['owner','manager']::public.staff_role[]));
grant select on public.payment_ledger to authenticated;
grant all on public.checkout_attempts,public.payment_ledger to service_role;

create function public.log_receipt() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.deposit_session_id is distinct from old.deposit_session_id and new.deposit_session_id is not null then
 insert into payment_ledger(restaurant_id,reservation_id,table_id,method,amount,session_id)
 values(new.restaurant_id,new.id,new.table_id,'Deposit',new.pre_order_paid_amount,new.deposit_session_id);
 end if;
 if new.balance_session_id is distinct from old.balance_session_id and new.balance_session_id is not null then
 insert into payment_ledger(restaurant_id,reservation_id,table_id,method,amount,session_id)
 values(new.restaurant_id,new.id,new.table_id,'Online Card',new.balance_paid_amount-old.balance_paid_amount,new.balance_session_id);
 end if;
 if new.balance_adjustment>old.balance_adjustment then
 insert into payment_ledger(restaurant_id,reservation_id,table_id,method,amount,staff_id)
 values(new.restaurant_id,new.id,new.table_id,'Rounding Adjustment',new.balance_adjustment-old.balance_adjustment,auth.uid());
 end if;
 return new;
end $$;
create trigger reservation_receipt after update on public.reservations for each row execute function public.log_receipt();

create function public.capture_checkout(_id text) returns void language plpgsql security definer set search_path=public as $$
declare a checkout_attempts;
begin
 select * into strict a from checkout_attempts where id=_id for update;
 if a.settled then return; end if;
 perform 1 from reservations where id=a.reservation_id and restaurant_id=a.restaurant_id and status not in ('completed','cancelled','no_show') and (a.kind<>'deposit' or not deposit_paid) for update;
 if not found then raise exception 'Review duplicate or late payment'; end if;
 if a.kind='deposit' then perform settle_deposit(a.reservation_id,a.cents/100.0,a.id);
 else perform settle_balance(a.reservation_id,a.cents/100.0,a.id); end if;
 update checkout_attempts set settled=true where id=_id;
end $$;
revoke all on function public.capture_checkout(text) from public,anon,authenticated;
grant execute on function public.capture_checkout(text) to service_role;

create function public.counter_payment(_table uuid,_visit uuid,_expected numeric,_method text) returns void
language plpgsql security definer set search_path=public as $$
declare t tables; b reservations; due numeric;
begin
 select * into strict t from tables where id=_table for update;
 if not has_staff_role(t.restaurant_id,array['owner','manager','foh']::staff_role[]) or _method is null or _method not in ('EFTPOS','Cash','Rounding Adjustment') then raise exception 'Access denied'; end if;
 if _visit is not null then
 select * into strict b from reservations where id=_visit and table_id=t.id and restaurant_id=t.restaurant_id and status='seated' for update;
 if exists(select from checkout_attempts where reservation_id=b.id and not settled and expires_at>now()) then raise exception 'Online checkout still open'; end if;
 perform _recalc_balance(b.id);
 select balance_due into due from reservations where id=b.id;
 else
 if exists(select from reservations where table_id=t.id and status='seated') then raise exception 'Refresh active visit'; end if;
 perform 1 from orders where table_id=t.id and restaurant_id=t.restaurant_id for update;
 select sum(total_amount) into due from orders where table_id=t.id and restaurant_id=t.restaurant_id and reservation_id is null and status<>'cancelled' and payment_status<>'paid';
 end if;
 if due is null or due<=0 or due is distinct from _expected then raise exception 'Bill changed. Refresh before collecting'; end if;
 if _method='Rounding Adjustment' then
 if due>=0.50 or _visit is null then raise exception 'Invalid waiver'; end if;
 update reservations set balance_adjustment=balance_adjustment+due where id=b.id;
 else
 insert into payment_ledger(restaurant_id,reservation_id,table_id,method,amount,staff_id) values(t.restaurant_id,b.id,t.id,_method,due,auth.uid());
 update reservations set balance_paid_amount=balance_paid_amount+due where id=b.id;
 end if;
 if _visit is not null then perform _recalc_balance(b.id); perform _close_visit(b.id);
 else
 update orders set payment_status='paid' where restaurant_id=t.restaurant_id and table_id=t.id and reservation_id is null and status<>'cancelled' and payment_status<>'paid';
 update tables set status='cleaning' where id=t.id;
 end if;
end $$;
revoke all on function public.counter_payment(uuid,uuid,numeric,text) from public,anon;
grant execute on function public.counter_payment(uuid,uuid,numeric,text) to authenticated;
create table public.connect_states(state uuid primary key default gen_random_uuid(),restaurant_id uuid not null references public.restaurants,user_id uuid not null,expires_at timestamptz default now()+interval '10 minutes');
alter table public.connect_states enable row level security;
grant all on public.connect_states to service_role;
