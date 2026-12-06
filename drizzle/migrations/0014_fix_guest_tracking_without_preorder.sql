CREATE OR REPLACE FUNCTION public.guest_track(_reservation_id uuid, _token uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  booking public.reservations;
  table_num text;
  order_num integer;
  order_state text;
  order_total_value numeric;
  order_payment_state text;
  items jsonb;
BEGIN
  SELECT * INTO booking
  FROM public.reservations
  WHERE id = _reservation_id AND guest_token = _token;

  IF booking.id IS NULL THEN
    RAISE EXCEPTION 'Reservation not found';
  END IF;

  SELECT table_number INTO table_num FROM public.tables WHERE id = booking.table_id;

  -- Scalar targets remain NULL when there is no pre-order. The previous
  -- unassigned PL/pgSQL record made every booking-only lookup fail.
  SELECT
    o.order_number,
    o.status::text,
    o.total_amount,
    o.payment_status::text,
    (SELECT jsonb_agg(
      jsonb_build_object(
        'name', oi.name,
        'quantity', oi.quantity,
        'status', oi.item_status::text
      ) ORDER BY oi.name
    ) FROM public.order_items oi WHERE oi.order_id = o.id)
  INTO order_num, order_state, order_total_value, order_payment_state, items
  FROM public.orders o
  WHERE o.reservation_id = booking.id AND o.order_type = 'eta_preorder'
  ORDER BY o.created_at DESC
  LIMIT 1;

  RETURN jsonb_build_object(
    'status', booking.status::text,
    'customer_name', booking.customer_name,
    'booking_date', booking.booking_date,
    'arrival_time', booking.arrival_time,
    'party_size', booking.party_size,
    'table_number', table_num,
    'deposit_paid', booking.deposit_paid,
    'eta_time', booking.eta_time,
    'eta_change_count', booking.eta_change_count,
    'is_proximity_verified', booking.is_proximity_verified,
    'pre_order_paid_amount', booking.pre_order_paid_amount,
    'balance_due', booking.balance_due,
    'balance_paid_amount', booking.balance_paid_amount,
    'order_number', order_num,
    'order_status', order_state,
    'order_total', order_total_value,
    'payment_status', order_payment_state,
    'order_items', coalesce(items, '[]'::jsonb)
  );
END
$function$;

GRANT EXECUTE ON FUNCTION public.guest_track(uuid, uuid) TO anon, authenticated, service_role;