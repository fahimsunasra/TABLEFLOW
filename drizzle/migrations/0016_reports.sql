alter table public.reservations add seated_at timestamptz,add closed_at timestamptz;
create function public.visit_clock() returns trigger language plpgsql set search_path=public as $$
begin
 if new.status='seated' and old.status is distinct from new.status then new.seated_at=now(); end if;
 if new.status='completed' and old.status is distinct from new.status then new.closed_at=now(); end if;
 return new;
end $$;
create trigger visit_clock before insert or update of status on public.reservations for each row execute function public.visit_clock();

create function public.restaurant_report(_rid uuid,_start date,_end date) returns jsonb language plpgsql stable security definer set search_path=public as $$
declare zone text;
begin
 if not has_staff_role(_rid,array['owner','manager']::staff_role[]) then raise exception 'Access denied'; end if;
 select coalesce(settings_json->>'timezone','Australia/Adelaide') into zone from restaurants where id=_rid;
 return (
 with visits as (select r.*,exists(select 1 from orders o where o.reservation_id=r.id and o.order_type='eta_preorder' and o.status<>'cancelled') as preorder
 from reservations r where restaurant_id=_rid and booking_date>=_start and booking_date<_end),
 sales as (select o.* from orders o left join visits v on v.id=o.reservation_id where o.restaurant_id=_rid and o.status<>'cancelled' and
 (v.status='completed' or (o.reservation_id is null and o.payment_status='paid' and (o.created_at at time zone zone)::date>=_start and (o.created_at at time zone zone)::date<_end))),
 items as (select i.name,sum(i.quantity) qty from order_items i join sales s on s.id=i.order_id group by i.name order by qty desc limit 10),
 methods as (select case when method in ('Deposit','Online Card') then 'Stripe Online' else method end as channel,sum(amount) amount from payment_ledger
 where restaurant_id=_rid and created_at>=(_start::timestamp at time zone zone) and created_at<(_end::timestamp at time zone zone) group by 1)
 select jsonb_build_object(
 'Gross revenue (AUD)',coalesce((select sum(total_amount+discount_amount) from sales),0),
 'Spend per cover (AUD)',round((select sum(total_amount) from sales where reservation_id is not null)/nullif(sum(party_size) filter(where status='completed'),0),2),
 'Deposits collected (%)',round(100*avg(deposit_paid::int) filter(where preorder),1),
 'Turnover (minutes)',round(avg(extract(epoch from closed_at-seated_at)/60) filter(where status='completed'),1),
 'Completed (%)',round(100*avg((status='completed')::int),1),
 'Cancelled (%)',round(100*avg((status='cancelled')::int),1),
 'No-show (%)',round(100*avg((status='no_show')::int),1))
 || coalesce((select jsonb_object_agg('Payments · '||channel,amount) from methods),'{}'::jsonb)
 || coalesce((select jsonb_object_agg('Units · '||name,qty order by qty desc) from items),'{}'::jsonb)
 from visits);
end $$;
revoke all on function public.restaurant_report(uuid,date,date) from public,anon;
grant execute on function public.restaurant_report(uuid,date,date) to authenticated;
