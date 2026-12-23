-- Read-only: number of products ordered (non-cancelled bookings) per drop.
-- Returns counts only, no personal data. Used to show "N prodotti ordinati"
-- once a drop goes past its maximum threshold.
create or replace function public.get_drop_order_counts(drop_ids uuid[])
returns table (drop_id uuid, products_count bigint)
language sql
stable
security definer
set search_path = public
as $$
  select b.drop_id, count(*)::bigint
  from public.bookings b
  where b.drop_id = any(drop_ids)
    and b.status <> 'cancelled'
  group by b.drop_id;
$$;

revoke all on function public.get_drop_order_counts(uuid[]) from public;
grant execute on function public.get_drop_order_counts(uuid[]) to anon, authenticated;
