CREATE OR REPLACE FUNCTION public.guest_set_initial_eta(_reservation_id uuid, _eta timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.reservations;
BEGIN
  SELECT * INTO r FROM public.reservations WHERE id = _reservation_id;
  IF r.id IS NULL THEN RAISE EXCEPTION 'Reservation not found'; END IF;
  IF r.eta_time IS NOT NULL OR r.created_at < now() - interval '10 minutes' THEN RAISE EXCEPTION 'ETA already set'; END IF;
  IF abs(extract(epoch FROM _eta - (r.booking_date + r.arrival_time)::timestamptz)) > 86400 THEN RAISE EXCEPTION 'ETA must be on the booking day'; END IF;
  UPDATE public.reservations SET eta_time = _eta WHERE id = _reservation_id;
END $$;