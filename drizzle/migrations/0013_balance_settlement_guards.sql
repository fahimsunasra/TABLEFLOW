ALTER TABLE public.reservations ADD COLUMN IF NOT EXISTS balance_adjustment numeric NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public._recalc_balance(_res uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$
  UPDATE public.reservations r SET balance_due = greatest(0, round(coalesce((SELECT sum(total_amount) FROM public.orders o WHERE o.reservation_id=r.id AND o.status<>'cancelled'),0) - r.pre_order_paid_amount - r.balance_paid_amount - r.balance_adjustment, 2))
  WHERE r.id=_res;
$$;

CREATE OR REPLACE FUNCTION public._close_visit(_res uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE tid uuid;
BEGIN
  UPDATE public.reservations SET status='completed' WHERE id=_res RETURNING table_id INTO tid;
  UPDATE public.orders SET payment_status='paid' WHERE reservation_id=_res AND status<>'cancelled';
  IF tid IS NOT NULL THEN UPDATE public.tables SET status='cleaning' WHERE id=tid; END IF;
END $$;
REVOKE EXECUTE ON FUNCTION public._close_visit(uuid) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.settle_balance(_reservation_id uuid, _amount numeric, _session_id text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE b public.reservations; due numeric;
BEGIN
  SELECT * INTO b FROM public.reservations WHERE id=_reservation_id FOR UPDATE;
  IF b.id IS NULL THEN RAISE EXCEPTION 'Reservation not found'; END IF;
  IF b.balance_session_id = _session_id THEN RETURN; END IF;
  IF _amount IS NULL OR _amount <= 0 THEN RAISE EXCEPTION 'Invalid amount'; END IF;
  UPDATE public.reservations SET balance_paid_amount = balance_paid_amount + _amount, balance_session_id=_session_id WHERE id=_reservation_id;
  PERFORM public._recalc_balance(_reservation_id);
  SELECT balance_due INTO due FROM public.reservations WHERE id=_reservation_id;
  IF due <= 0.01 THEN PERFORM public._close_visit(_reservation_id); END IF;
END $$;
REVOKE EXECUTE ON FUNCTION public.settle_balance(uuid, numeric, text) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.guest_close_micro_balance(_reservation_id uuid, _token uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE b public.reservations;
BEGIN
  PERFORM public._recalc_balance(_reservation_id);
  SELECT * INTO b FROM public.reservations WHERE id=_reservation_id AND guest_token=_token FOR UPDATE;
  IF b.id IS NULL THEN RAISE EXCEPTION 'Reservation not found'; END IF;
  IF b.status <> 'seated' THEN RAISE EXCEPTION 'This visit is not open'; END IF;
  IF b.balance_due >= 0.5 THEN RAISE EXCEPTION 'Please pay the remaining balance by card'; END IF;
  UPDATE public.reservations SET balance_adjustment = balance_adjustment + b.balance_due WHERE id=b.id;
  PERFORM public._recalc_balance(b.id);
  PERFORM public._close_visit(b.id);
  RETURN jsonb_build_object('waived', b.balance_due);
END $$;
GRANT EXECUTE ON FUNCTION public.guest_close_micro_balance(uuid, uuid) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.guest_bill(_reservation_id uuid, _token uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE b public.reservations; lines jsonb; t record;
BEGIN
  SELECT * INTO b FROM public.reservations WHERE id=_reservation_id AND guest_token=_token;
  IF b.id IS NULL THEN RAISE EXCEPTION 'Reservation not found'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('name',oi.name,'quantity',oi.quantity,'unit_price',oi.unit_price,'order_number',o.order_number) ORDER BY o.created_at, oi.name),'[]'::jsonb)
    INTO lines FROM public.order_items oi JOIN public.orders o ON o.id=oi.order_id WHERE o.reservation_id=b.id AND o.status<>'cancelled';
  SELECT coalesce(sum(subtotal),0) sub, coalesce(sum(discount_amount),0) disc, coalesce(sum(tax_amount),0) tax, coalesce(sum(service_charge),0) svc, coalesce(sum(total_amount),0) tot
    INTO t FROM public.orders WHERE reservation_id=b.id AND status<>'cancelled';
  RETURN jsonb_build_object('lines',lines,'subtotal',t.sub,'discount',t.disc,'tax',t.tax,'service',t.svc,'total',t.tot,
    'deposit_paid',b.pre_order_paid_amount,'balance_paid',b.balance_paid_amount,'adjustment',b.balance_adjustment,
    'balance_due',greatest(0,round(t.tot-b.pre_order_paid_amount-b.balance_paid_amount-b.balance_adjustment,2)),'status',b.status::text);
END $$;