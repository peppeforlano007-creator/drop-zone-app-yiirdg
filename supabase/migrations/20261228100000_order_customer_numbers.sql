-- Fixed per-customer number inside each order (= drop + pickup point).
-- Assigned once (1, 2, 3… in booking order) and never changed afterwards,
-- so pickup-point operators can label boxes with it.

alter table public.order_items add column if not exists customer_number integer;

create index if not exists order_items_order_customer_number_idx
  on public.order_items (order_id, customer_number);

-- Backfill existing orders: customers ordered by their first booking time.
with firsts as (
  select oi.order_id, oi.user_id,
         min(coalesce(b.created_at, oi.created_at)) as first_at
  from public.order_items oi
  left join public.bookings b on b.id = oi.booking_id
  group by oi.order_id, oi.user_id
), numbered as (
  select order_id, user_id,
         row_number() over (partition by order_id order by first_at, user_id) as n
  from firsts
)
update public.order_items oi
set customer_number = numbered.n
from numbered
where oi.order_id = numbered.order_id
  and oi.user_id = numbered.user_id
  and oi.customer_number is null;

create or replace function public.assign_order_customer_number()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  existing integer;
begin
  if tg_op = 'UPDATE' then
    -- Keep the number stable; only reassign when the item moves order/customer.
    if new.order_id is not distinct from old.order_id
       and new.user_id is not distinct from old.user_id then
      new.customer_number := old.customer_number;
      if new.customer_number is not null then
        return new;
      end if;
    end if;
  end if;

  if new.order_id is null or new.user_id is null then
    new.customer_number := null;
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtext('order_customer_number:' || new.order_id::text));

  select customer_number into existing
  from public.order_items
  where order_id = new.order_id
    and user_id = new.user_id
    and customer_number is not null
    and id <> new.id
  limit 1;

  if existing is not null then
    new.customer_number := existing;
  else
    select coalesce(max(customer_number), 0) + 1 into new.customer_number
    from public.order_items
    where order_id = new.order_id;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_assign_order_customer_number on public.order_items;
create trigger trg_assign_order_customer_number
  before insert or update of order_id, user_id, customer_number on public.order_items
  for each row execute function public.assign_order_customer_number();
