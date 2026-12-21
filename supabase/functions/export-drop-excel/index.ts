// Scarica l'Excel completo degli ordini di un drop, generato dal server.
// Si apre con un link temporaneo (?t=token) creato via SQL in drop_export_links:
// scade e ha un numero massimo di download. Stesse colonne dell'export dell'app,
// più EAN e ASIN, con tutti i dati prodotto (nessun limite di righe).
import { createClient } from 'npm:@supabase/supabase-js@2';
import * as XLSX from 'npm:xlsx@0.18.5';

const eur = (n: unknown) => Math.round(Number(n ?? 0) * 100) / 100;

function pickupCheck(b: string | null, d: string | null) {
  if (!b) return 'DA VERIFICARE: punto prenotazione mancante';
  if (!d) return 'DA VERIFICARE: punto drop mancante';
  return b === d ? 'OK' : 'DA VERIFICARE: punto prenotazione diverso dal drop';
}

async function all<T>(q: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>) {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await q(from, from + 999);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

async function byIds<T>(sb: any, table: string, cols: string, key: string, ids: string[]) {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await sb.from(table).select(cols).in(key, ids.slice(i, i + 150));
    if (error) throw error;
    out.push(...(data ?? []));
  }
  return out;
}

Deno.serve(async (req) => {
  const token = new URL(req.url).searchParams.get('t') ?? '';
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });
  const html = (msg: string, status: number) =>
    new Response(`<html><body style="font-family:sans-serif;padding:40px"><h2>${msg}</h2></body></html>`, {
      status, headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });

  if (!/^[a-f0-9]{64}$/.test(token)) return html('Link non valido.', 400);
  const { data: dropId, error: tErr } = await sb.rpc('use_drop_export_link', { p_token: token });
  if (tErr || !dropId) return html('Link scaduto o già usato troppe volte. Chiedine uno nuovo.', 403);

  try {
    const { data: drop } = await sb.from('drops')
      .select('id, name, pickup_point_id, current_discount, final_discount_percentage, completed_at, updated_at, supplier_list_id')
      .eq('id', dropId).single();

    const bookings = await all<any>((f, t) => sb.from('bookings')
      .select('id, product_id, original_price, final_price, user_id, selected_size, selected_color, discount_percentage, loyalty_discount, pickup_point_id, payment_method, payment_status, created_at')
      .eq('drop_id', dropId).in('status', ['confirmed', 'completed'])
      .order('created_at').order('id').range(f, t));

    const { count: pending } = await sb.from('bookings').select('id', { count: 'exact', head: true })
      .eq('drop_id', dropId).eq('status', 'active');

    const products = await byIds<any>(sb, 'products',
      'id, name, lot, sku, ean, asin, description, image_url, additional_images, original_price, condition, category, brand',
      'id', [...new Set(bookings.map((b) => b.product_id))]);
    const users = await byIds<any>(sb, 'profiles', 'user_id, full_name, phone, email, pickup_point_id',
      'user_id', [...new Set(bookings.map((b) => b.user_id))]);
    const pointIds = [...new Set([drop.pickup_point_id, ...bookings.map((b) => b.pickup_point_id), ...users.map((u) => u.pickup_point_id)].filter(Boolean))];
    const points = await byIds<any>(sb, 'pickup_points', 'id, name, city', 'id', pointIds as string[]);

    const { data: list } = await sb.from('supplier_lists').select('supplier_id').eq('id', drop.supplier_list_id).maybeSingle();
    const { data: supplier } = list
      ? await sb.from('profiles').select('full_name, email').eq('user_id', list.supplier_id).maybeSingle()
      : { data: null };

    const pMap = new Map(products.map((p) => [p.id, p]));
    const uMap = new Map(users.map((u) => [u.user_id, u]));
    const ptMap = new Map(points.map((p) => [p.id, p]));
    const dropDisc = Number(drop.final_discount_percentage ?? drop.current_discount ?? 0);

    const rows = bookings.map((b, i) => {
      const p = pMap.get(b.product_id) ?? {};
      const u = uMap.get(b.user_id) ?? {};
      return {
        '#': i + 1,
        'SKU': p.sku ?? '',
        'Lotto': p.lot ?? '',
        'EAN': p.ean ?? '',
        'ASIN': p.asin ?? '',
        'Nome Prodotto': p.name ?? 'Prodotto Sconosciuto',
        'Descrizione': p.description ?? '',
        'Immagine URL': p.image_url ?? '',
        'Immagini Aggiuntive': Array.isArray(p.additional_images) ? p.additional_images.join(', ') : (p.additional_images ?? ''),
        'Taglia': b.selected_size || 'N/A',
        'Colore': b.selected_color || 'N/A',
        'Condizione': p.condition ?? '',
        'Categoria': p.category ?? '',
        'Brand': p.brand ?? '',
        'Quantità': 1,
        'Prezzo Lordo': eur(b.original_price),
        'Sconto Drop %': Number(b.discount_percentage ?? dropDisc),
        'Sconto Fedeltà %': Number(b.loyalty_discount ?? 0),
        'Prezzo Netto al Ritiro': eur(b.final_price),
        'Metodo di Pagamento': b.payment_method === 'card' ? (b.payment_status === 'captured' ? 'Carta (pagato)' : 'Carta') : 'Al ritiro',
        'Da Incassare al Ritiro': b.payment_method === 'card' ? 0 : eur(b.final_price),
        'Cliente': u.full_name || 'N/A',
        'Telefono': u.phone || 'N/A',
        'Email': u.email || 'N/A',
        'ID Prenotazione': b.id,
        'Punto di Ritiro Prenotazione': b.pickup_point_id ? (ptMap.get(b.pickup_point_id)?.name ?? b.pickup_point_id) : 'NON REGISTRATO — DA VERIFICARE',
        'Punto di Ritiro Drop': ptMap.get(drop.pickup_point_id)?.name ?? 'NON DISPONIBILE',
        'Verifica Punto di Ritiro': pickupCheck(b.pickup_point_id, drop.pickup_point_id),
        'Punto Preferito Attuale Cliente (non destinazione ordine)': u.pickup_point_id ? (ptMap.get(u.pickup_point_id)?.name ?? 'N/A') : 'N/A',
      };
    });

    const lordo = rows.reduce((s, r) => s + r['Prezzo Lordo'], 0);
    const netto = rows.reduce((s, r) => s + r['Prezzo Netto al Ritiro'], 0);
    const cardRows = rows.filter((r) => r['Metodo di Pagamento'] !== 'Al ritiro');
    const nettoCarta = cardRows.reduce((s, r) => s + r['Prezzo Netto al Ritiro'], 0);
    const pt = ptMap.get(drop.pickup_point_id);
    const date = drop.completed_at || drop.updated_at;
    const summary = [
      ...((pending ?? 0) > 0 ? [{ Campo: '⚠️ ATTENZIONE', Valore: `${pending} prenotazioni non ancora confermate: file incompleto.` }] : []),
      { Campo: 'Drop', Valore: drop.name },
      { Campo: 'Fornitore', Valore: supplier?.full_name ?? 'N/A' },
      { Campo: 'Email Fornitore', Valore: supplier?.email ?? 'N/A' },
      { Campo: 'Punto di Ritiro', Valore: pt ? `${pt.name} - ${pt.city}` : 'N/A' },
      { Campo: 'Sconto Finale', Valore: `${Math.floor(dropDisc)}%` },
      { Campo: 'Data Completamento', Valore: date ? new Date(date).toLocaleDateString('it-IT', { timeZone: 'Europe/Rome' }) : 'N/A' },
      { Campo: 'Totale Articoli', Valore: String(rows.length) },
      { Campo: 'Clienti', Valore: String(new Set(bookings.map((b) => b.user_id)).size) },
      { Campo: 'Prenotazioni non ancora confermate', Valore: String(pending ?? 0) },
      { Campo: 'Prenotazioni con punto da verificare', Valore: String(rows.filter((r) => r['Verifica Punto di Ritiro'] !== 'OK').length) },
      { Campo: 'Valore Totale (lordo, prezzi originali)', Valore: `€${lordo.toFixed(2)}` },
      { Campo: 'Valore Netto Totale al Ritiro', Valore: `€${netto.toFixed(2)}` },
      { Campo: 'Di cui pagato con carta', Valore: `€${nettoCarta.toFixed(2)} (${cardRows.length} articoli)` },
      { Campo: 'Di cui da incassare al ritiro', Valore: `€${(netto - nettoCarta).toFixed(2)} (${rows.length - cardRows.length} articoli)` },
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Ordini');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary), 'Riepilogo');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    const fileName = `ordini_${String(drop.name).replace(/[^a-z0-9]/gi, '_')}.xlsx`;
    return new Response(buf, {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${fileName}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (e) {
    console.error('export-drop-excel', e);
    return html('Errore nella generazione del file. Riprova tra poco.', 500);
  }
});
