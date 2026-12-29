-- ============================================================================
-- LOOK.CO Eyewear Store Management — Supabase Setup Script
-- Run this entire script in Supabase -> SQL Editor -> New Query -> Run
-- ============================================================================

-- Extensions
create extension if not exists pgcrypto;

-- Helper: Current date in Nepal Time (Asia/Kathmandu, UTC+05:45)
create or replace function public.nepal_today()
returns date
language sql
stable
as $$
  select (now() at time zone 'Asia/Kathmandu')::date;
$$;

-- ============================================================================
-- 1. TABLES
-- ============================================================================

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  brand text not null,
  model text not null,
  type text not null,
  origin text not null check (origin in ('local', 'international')),
  quality text not null check (quality in ('standard', 'premium', 'luxury')),
  cost_price numeric(12,2) not null default 0 check (cost_price >= 0),
  selling_price numeric(12,2) not null default 0 check (selling_price >= 0),
  opening_stock integer not null default 0 check (opening_stock >= 0),
  opening_cost numeric(12,2) not null default 0 check (opening_cost >= 0),
  quantity integer not null default 0 check (quantity >= 0),
  low_stock_level integer not null default 5 check (low_stock_level >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.purchases (
  id uuid primary key default gen_random_uuid(),
  purchase_date date not null default public.nepal_today(),
  supplier text not null,
  product_id uuid not null references public.products(id) on delete restrict,
  quantity integer not null check (quantity > 0),
  unit_cost numeric(12,2) not null check (unit_cost >= 0),
  total_cost numeric(12,2) generated always as (round(quantity * unit_cost, 2)) stored,
  created_at timestamptz not null default now()
);

create table if not exists public.sales (
  id uuid primary key default gen_random_uuid(),
  sale_date date not null default public.nepal_today(),
  product_id uuid not null references public.products(id) on delete restrict,
  quantity integer not null check (quantity > 0),
  selling_price numeric(12,2) not null check (selling_price >= 0),
  discount numeric(12,2) not null default 0 check (discount >= 0),
  unit_cost numeric(12,2) not null default 0 check (unit_cost >= 0),
  net_amount numeric(12,2) generated always as (round((quantity * selling_price) - discount, 2)) stored,
  total_cost numeric(12,2) generated always as (round(quantity * unit_cost, 2)) stored,
  created_at timestamptz not null default now()
);

create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  expense_date date not null default public.nepal_today(),
  category text not null,
  amount numeric(12,2) not null check (amount >= 0),
  note text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.drawings (
  id uuid primary key default gen_random_uuid(),
  drawing_date date not null default public.nepal_today(),
  drawing_type text not null check (drawing_type in ('cash', 'product')),
  cash_amount numeric(12,2) not null default 0 check (cash_amount >= 0),
  product_id uuid references public.products(id) on delete restrict,
  quantity integer not null default 0 check (quantity >= 0),
  unit_cost numeric(12,2) not null default 0 check (unit_cost >= 0),
  total_value numeric(12,2) generated always as (
    case
      when drawing_type = 'cash' then round(cash_amount, 2)
      else round(quantity * unit_cost, 2)
    end
  ) stored,
  note text not null default '',
  created_at timestamptz not null default now(),
  constraint drawings_type_check check (
    (drawing_type = 'cash' and product_id is null and quantity = 0 and cash_amount > 0)
    or
    (drawing_type = 'product' and product_id is not null and quantity > 0 and cash_amount = 0)
  )
);

-- Indexes for fast date-range & product lookups
create index if not exists idx_purchases_date on public.purchases(purchase_date);
create index if not exists idx_purchases_product on public.purchases(product_id);
create index if not exists idx_sales_date on public.sales(sale_date);
create index if not exists idx_sales_product on public.sales(product_id);
create index if not exists idx_expenses_date on public.expenses(expense_date);
create index if not exists idx_drawings_date on public.drawings(drawing_date);
create index if not exists idx_drawings_product on public.drawings(product_id);

-- ============================================================================
-- 2. ROW LEVEL SECURITY (RLS)
-- Only authenticated (logged-in) users can read or write.
-- ============================================================================

alter table public.products enable row level security;
alter table public.purchases enable row level security;
alter table public.sales enable row level security;
alter table public.expenses enable row level security;
alter table public.drawings enable row level security;

-- Drop existing policies if re-running script
drop policy if exists "Authenticated full access on products" on public.products;
drop policy if exists "Authenticated full access on purchases" on public.purchases;
drop policy if exists "Authenticated full access on sales" on public.sales;
drop policy if exists "Authenticated full access on expenses" on public.expenses;
drop policy if exists "Authenticated full access on drawings" on public.drawings;

create policy "Authenticated full access on products"
  on public.products for all
  to authenticated
  using (true)
  with check (true);

create policy "Authenticated full access on purchases"
  on public.purchases for all
  to authenticated
  using (true)
  with check (true);

create policy "Authenticated full access on sales"
  on public.sales for all
  to authenticated
  using (true)
  with check (true);

create policy "Authenticated full access on expenses"
  on public.expenses for all
  to authenticated
  using (true)
  with check (true);

create policy "Authenticated full access on drawings"
  on public.drawings for all
  to authenticated
  using (true)
  with check (true);

-- ============================================================================
-- 3. ATOMIC INVENTORY & WEIGHTED AVERAGE COST ENGINE
-- Uses FOR UPDATE row locking so concurrent devices cannot oversell.
-- ============================================================================

create or replace function public.recalculate_product_inventory(p_product_id uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_prod public.products%rowtype;
  v_qty integer;
  v_wac numeric(14,4);
  v_event record;
begin
  -- Lock product row to serialize concurrent stock modifications
  select * into v_prod
  from public.products
  where id = p_product_id
  for update;

  if not found then
    raise exception 'Product not found';
  end if;

  v_qty := v_prod.opening_stock;
  v_wac := v_prod.opening_cost;

  for v_event in (
    select
      'purchase'::text as kind,
      p.id as event_id,
      p.purchase_date as event_date,
      p.created_at,
      1 as sort_order,
      p.quantity as qty,
      p.unit_cost as unit_cost
    from public.purchases p
    where p.product_id = p_product_id

    union all

    select
      'sale'::text as kind,
      s.id as event_id,
      s.sale_date as event_date,
      s.created_at,
      2 as sort_order,
      s.quantity as qty,
      0::numeric as unit_cost
    from public.sales s
    where s.product_id = p_product_id

    union all

    select
      'drawing'::text as kind,
      d.id as event_id,
      d.drawing_date as event_date,
      d.created_at,
      3 as sort_order,
      d.quantity as qty,
      0::numeric as unit_cost
    from public.drawings d
    where d.drawing_type = 'product'
      and d.product_id = p_product_id

    order by event_date asc, created_at asc, sort_order asc
  ) loop
    if v_event.kind = 'purchase' then
      if (v_qty + v_event.qty) > 0 then
        v_wac := ((v_qty * v_wac) + (v_event.qty * v_event.unit_cost)) / (v_qty + v_event.qty);
      end if;
      v_qty := v_qty + v_event.qty;

    elsif v_event.kind = 'sale' then
      if v_qty < v_event.qty then
        raise exception 'Insufficient stock for % (% - %). Available: %, Requested: %',
          v_prod.code, v_prod.brand, v_prod.model, v_qty, v_event.qty;
      end if;
      update public.sales
      set unit_cost = round(v_wac, 2)
      where id = v_event.event_id;
      v_qty := v_qty - v_event.qty;

    elsif v_event.kind = 'drawing' then
      if v_qty < v_event.qty then
        raise exception 'Insufficient stock for % (% - %). Available: %, Requested: %',
          v_prod.code, v_prod.brand, v_prod.model, v_qty, v_event.qty;
      end if;
      update public.drawings
      set unit_cost = round(v_wac, 2)
      where id = v_event.event_id;
      v_qty := v_qty - v_event.qty;
    end if;
  end loop;

  update public.products
  set
    quantity = v_qty,
    cost_price = round(v_wac, 2)
  where id = p_product_id;
end;
$$;

-- ============================================================================
-- 4. RPC FUNCTIONS FOR PRODUCTS, PURCHASES, SALES, DRAWINGS
-- ============================================================================

-- Products: Create / Update
create or replace function public.save_product(
  p_id uuid default null,
  p_code text default null,
  p_brand text default null,
  p_model text default null,
  p_type text default null,
  p_origin text default 'international',
  p_quality text default 'standard',
  p_cost_price numeric default 0,
  p_selling_price numeric default 0,
  p_opening_stock integer default 0,
  p_low_stock_level integer default 5
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id uuid;
begin
  if p_id is null then
    insert into public.products (
      code, brand, model, type, origin, quality,
      cost_price, selling_price, opening_stock, opening_cost, quantity, low_stock_level
    ) values (
      trim(p_code), trim(p_brand), trim(p_model), trim(p_type), p_origin, p_quality,
      p_cost_price, p_selling_price, p_opening_stock, p_cost_price, p_opening_stock, p_low_stock_level
    )
    returning id into v_id;
  else
    update public.products
    set
      code = trim(p_code),
      brand = trim(p_brand),
      model = trim(p_model),
      type = trim(p_type),
      origin = p_origin,
      quality = p_quality,
      opening_cost = p_cost_price,
      selling_price = p_selling_price,
      opening_stock = p_opening_stock,
      low_stock_level = p_low_stock_level
    where id = p_id
    returning id into v_id;

    if not found then
      raise exception 'Product not found';
    end if;

    perform public.recalculate_product_inventory(v_id);
  end if;

  return v_id;
end;
$$;

-- Purchases: Create / Update
create or replace function public.save_purchase(
  p_id uuid default null,
  p_purchase_date date default null,
  p_supplier text default null,
  p_product_id uuid default null,
  p_quantity integer default null,
  p_unit_cost numeric default null
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id uuid;
  v_old_product_id uuid;
  v_date date := coalesce(p_purchase_date, public.nepal_today());
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Quantity must be greater than 0';
  end if;
  if p_unit_cost is null or p_unit_cost < 0 then
    raise exception 'Unit cost cannot be negative';
  end if;

  if p_id is null then
    insert into public.purchases (purchase_date, supplier, product_id, quantity, unit_cost)
    values (v_date, trim(p_supplier), p_product_id, p_quantity, p_unit_cost)
    returning id into v_id;

    perform public.recalculate_product_inventory(p_product_id);
  else
    select product_id into v_old_product_id
    from public.purchases
    where id = p_id
    for update;

    if not found then
      raise exception 'Purchase not found';
    end if;

    update public.purchases
    set
      purchase_date = v_date,
      supplier = trim(p_supplier),
      product_id = p_product_id,
      quantity = p_quantity,
      unit_cost = p_unit_cost
    where id = p_id
    returning id into v_id;

    if v_old_product_id <> p_product_id then
      if v_old_product_id < p_product_id then
        perform public.recalculate_product_inventory(v_old_product_id);
        perform public.recalculate_product_inventory(p_product_id);
      else
        perform public.recalculate_product_inventory(p_product_id);
        perform public.recalculate_product_inventory(v_old_product_id);
      end if;
    else
      perform public.recalculate_product_inventory(p_product_id);
    end if;
  end if;

  return v_id;
end;
$$;

-- Purchases: Delete
create or replace function public.delete_purchase(p_id uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_product_id uuid;
begin
  delete from public.purchases
  where id = p_id
  returning product_id into v_product_id;

  if not found then
    raise exception 'Purchase not found';
  end if;

  perform public.recalculate_product_inventory(v_product_id);
end;
$$;

-- Sales: Create / Update
create or replace function public.save_sale(
  p_id uuid default null,
  p_sale_date date default null,
  p_product_id uuid default null,
  p_quantity integer default null,
  p_selling_price numeric default null,
  p_discount numeric default 0
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id uuid;
  v_old_product_id uuid;
  v_date date := coalesce(p_sale_date, public.nepal_today());
  v_discount numeric := coalesce(p_discount, 0);
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Quantity must be greater than 0';
  end if;
  if p_selling_price is null or p_selling_price < 0 then
    raise exception 'Selling price cannot be negative';
  end if;
  if v_discount < 0 then
    raise exception 'Discount cannot be negative';
  end if;

  if p_id is null then
    insert into public.sales (sale_date, product_id, quantity, selling_price, discount)
    values (v_date, p_product_id, p_quantity, p_selling_price, v_discount)
    returning id into v_id;

    perform public.recalculate_product_inventory(p_product_id);
  else
    select product_id into v_old_product_id
    from public.sales
    where id = p_id
    for update;

    if not found then
      raise exception 'Sale not found';
    end if;

    update public.sales
    set
      sale_date = v_date,
      product_id = p_product_id,
      quantity = p_quantity,
      selling_price = p_selling_price,
      discount = v_discount
    where id = p_id
    returning id into v_id;

    if v_old_product_id <> p_product_id then
      if v_old_product_id < p_product_id then
        perform public.recalculate_product_inventory(v_old_product_id);
        perform public.recalculate_product_inventory(p_product_id);
      else
        perform public.recalculate_product_inventory(p_product_id);
        perform public.recalculate_product_inventory(v_old_product_id);
      end if;
    else
      perform public.recalculate_product_inventory(p_product_id);
    end if;
  end if;

  return v_id;
end;
$$;

-- Sales: Delete
create or replace function public.delete_sale(p_id uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_product_id uuid;
begin
  delete from public.sales
  where id = p_id
  returning product_id into v_product_id;

  if not found then
    raise exception 'Sale not found';
  end if;

  perform public.recalculate_product_inventory(v_product_id);
end;
$$;

-- Drawings: Create / Update
create or replace function public.save_drawing(
  p_id uuid default null,
  p_drawing_date date default null,
  p_drawing_type text default 'cash',
  p_cash_amount numeric default 0,
  p_product_id uuid default null,
  p_quantity integer default 0,
  p_note text default ''
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id uuid;
  v_old_type text;
  v_old_product_id uuid;
  v_date date := coalesce(p_drawing_date, public.nepal_today());
  v_note text := coalesce(trim(p_note), '');
begin
  if p_drawing_type not in ('cash', 'product') then
    raise exception 'Invalid drawing type';
  end if;

  if p_drawing_type = 'cash' then
    if p_cash_amount is null or p_cash_amount <= 0 then
      raise exception 'Cash amount must be greater than 0';
    end if;
  else
    if p_product_id is null then
      raise exception 'Product is required for product drawing';
    end if;
    if p_quantity is null or p_quantity <= 0 then
      raise exception 'Quantity must be greater than 0';
    end if;
  end if;

  if p_id is null then
    insert into public.drawings (
      drawing_date, drawing_type, cash_amount, product_id, quantity, note
    ) values (
      v_date,
      p_drawing_type,
      case when p_drawing_type = 'cash' then p_cash_amount else 0 end,
      case when p_drawing_type = 'product' then p_product_id else null end,
      case when p_drawing_type = 'product' then p_quantity else 0 end,
      v_note
    )
    returning id into v_id;

    if p_drawing_type = 'product' then
      perform public.recalculate_product_inventory(p_product_id);
    end if;
  else
    select drawing_type, product_id into v_old_type, v_old_product_id
    from public.drawings
    where id = p_id
    for update;

    if not found then
      raise exception 'Drawing not found';
    end if;

    update public.drawings
    set
      drawing_date = v_date,
      drawing_type = p_drawing_type,
      cash_amount = case when p_drawing_type = 'cash' then p_cash_amount else 0 end,
      product_id = case when p_drawing_type = 'product' then p_product_id else null end,
      quantity = case when p_drawing_type = 'product' then p_quantity else 0 end,
      unit_cost = 0,
      note = v_note
    where id = p_id
    returning id into v_id;

    if v_old_type = 'product' and p_drawing_type = 'product' and v_old_product_id <> p_product_id then
      if v_old_product_id < p_product_id then
        perform public.recalculate_product_inventory(v_old_product_id);
        perform public.recalculate_product_inventory(p_product_id);
      else
        perform public.recalculate_product_inventory(p_product_id);
        perform public.recalculate_product_inventory(v_old_product_id);
      end if;
    else
      if v_old_type = 'product' and v_old_product_id is not null then
        perform public.recalculate_product_inventory(v_old_product_id);
      end if;
      if p_drawing_type = 'product' and p_product_id is not null and (v_old_product_id is distinct from p_product_id) then
        perform public.recalculate_product_inventory(p_product_id);
      end if;
    end if;
  end if;

  return v_id;
end;
$$;

-- Drawings: Delete
create or replace function public.delete_drawing(p_id uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_type text;
  v_product_id uuid;
begin
  delete from public.drawings
  where id = p_id
  returning drawing_type, product_id into v_type, v_product_id;

  if not found then
    raise exception 'Drawing not found';
  end if;

  if v_type = 'product' and v_product_id is not null then
    perform public.recalculate_product_inventory(v_product_id);
  end if;
end;
$$;

-- Dashboard Summary RPC
create or replace function public.get_dashboard_summary(
  p_start_date date,
  p_end_date date
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_sales numeric(12,2);
  v_cogs numeric(12,2);
  v_gross_profit numeric(12,2);
  v_expenses numeric(12,2);
  v_net_profit numeric(12,2);
  v_drawings numeric(12,2);
  v_retained numeric(12,2);
  v_stock_value numeric(12,2);
  v_low_stock_count integer;
begin
  select
    coalesce(sum(net_amount), 0),
    coalesce(sum(total_cost), 0)
  into v_sales, v_cogs
  from public.sales
  where sale_date between p_start_date and p_end_date;

  v_gross_profit := v_sales - v_cogs;

  select coalesce(sum(amount), 0)
  into v_expenses
  from public.expenses
  where expense_date between p_start_date and p_end_date;

  v_net_profit := v_gross_profit - v_expenses;

  select coalesce(sum(total_value), 0)
  into v_drawings
  from public.drawings
  where drawing_date between p_start_date and p_end_date;

  v_retained := v_net_profit - v_drawings;

  select
    coalesce(sum(quantity * cost_price), 0),
    count(*) filter (where quantity <= low_stock_level)
  into v_stock_value, v_low_stock_count
  from public.products;

  return jsonb_build_object(
    'sales', v_sales,
    'cogs', v_cogs,
    'gross_profit', v_gross_profit,
    'expenses', v_expenses,
    'net_profit', v_net_profit,
    'drawings', v_drawings,
    'profit_retained', v_retained,
    'stock_value', v_stock_value,
    'low_stock_count', v_low_stock_count
  );
end;
$$;
