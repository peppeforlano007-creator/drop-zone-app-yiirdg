import { useEffect, useState } from 'react';
import { supabase } from '@/app/integrations/supabase/client';

/**
 * Number of products ordered (non-cancelled bookings) in a drop.
 * Only fetched while `enabled` (the drop is past its maximum threshold).
 * Refetches, debounced, when `refreshKey` changes (e.g. current_value from realtime).
 * Returns null until known or if the server can't answer: callers then show nothing extra.
 */
export function useDropOrderCount(dropId: string | undefined, enabled: boolean, refreshKey?: unknown): number | null {
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    if (!dropId || !enabled) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const { data, error } = await (supabase as any).rpc('get_drop_order_counts', { drop_ids: [dropId] });
        if (cancelled || error) return;
        const row = Array.isArray(data) ? data.find((r: any) => r.drop_id === dropId) : null;
        setCount(row ? Number(row.products_count) : 0);
      } catch {
        // Silent: the count is a nice-to-have.
      }
    }, count === null ? 0 : 2000);
    return () => { cancelled = true; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dropId, enabled, refreshKey]);

  return count;
}

export function formatProductsOrdered(count: number): string {
  const n = count.toLocaleString('it-IT');
  return `${n} ${count === 1 ? 'prodotto ordinato' : 'prodotti ordinati'}`;
}
