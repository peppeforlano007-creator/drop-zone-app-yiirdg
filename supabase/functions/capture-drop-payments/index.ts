// Chiusura di un drop: conferma le prenotazioni COD con lo sconto finale + fedeltà,
// crea gli ordini per fornitore/punto ritiro e invia una notifica per cliente.
// Tutto il lavoro lo fa la funzione SQL finalize_drop_completion, a blocchi da 400:
// qui la richiamiamo finché ha finito (o fino a ~100s). Se si ferma, il cron
// resume-unfinished-drops la riprende ogni 5 minuti; rieseguirla non crea doppioni.
//
// Accesso: un drop già chiuso o scaduto si può completare da chiunque (è quello che
// farebbe comunque il cron); chiudere in anticipo un drop ancora attivo richiede un admin.
import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const BATCH = 400;
const TIME_BUDGET_MS = 100_000;

function reply(body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

async function isAdminCaller(req: Request, url: string, serviceKey: string): Promise<boolean> {
  const auth = req.headers.get('Authorization') ?? '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  if (!token) return false;
  if (token === serviceKey) return true;
  const anon = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false },
  });
  const { data: u } = await userClient.auth.getUser(token);
  if (!u?.user) return false;
  const { data } = await userClient.rpc('is_admin');
  return data === true;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) {
    return reply({ success: false, error: 'Server configuration error: Missing environment variables' });
  }
  const supabase = createClient(url, serviceKey, { auth: { persistSession: false } });

  let dropId: string | undefined;
  try {
    dropId = (await req.json())?.dropId;
  } catch {
    return reply({ success: false, error: 'Invalid request body' });
  }
  if (!dropId) return reply({ success: false, error: 'dropId is required' });

  const { data: drop, error: dropErr } = await supabase
    .from('drops').select('id, name, status, end_time').eq('id', dropId).maybeSingle();
  if (dropErr || !drop) return reply({ success: false, error: 'Drop not found' });

  const expired = drop.status === 'completed' || (drop.end_time && new Date(drop.end_time) <= new Date());
  if (!expired && !(await isAdminCaller(req, url, serviceKey))) {
    return reply({ success: false, error: 'Solo un amministratore può chiudere un drop ancora attivo.' });
  }

  const started = Date.now();
  let confirmed = 0;
  let orders = 0;
  let notifications = 0;
  let last: Record<string, unknown> | null = null;

  while (Date.now() - started < TIME_BUDGET_MS) {
    const { data, error } = await supabase.rpc('finalize_drop_completion', { p_drop_id: dropId, p_limit: BATCH });
    if (error) {
      console.error('finalize_drop_completion error', error);
      return reply({ success: false, error: `Chiusura interrotta: ${error.message}. Verrà ripresa in automatico.` });
    }
    last = data as Record<string, unknown>;
    if (last?.success === false) return reply({ success: false, error: String(last.error ?? 'Errore sconosciuto') });
    confirmed += Number(last.confirmedNow ?? 0);
    orders += Number(last.ordersCreated ?? 0);
    notifications += Number(last.notificationsSent ?? 0);
    if (last.done) break;
  }

  const done = Boolean(last?.done);
  const disc = Number(last?.finalDiscount ?? 0);

  const rows: { original_price: number; final_price: number }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data: page } = await supabase
      .from('bookings').select('original_price, final_price')
      .eq('drop_id', dropId).eq('status', 'confirmed').eq('payment_method', 'cod')
      .order('id').range(from, from + 999);
    rows.push(...(page ?? []));
    if (!page || page.length < 1000) break;
  }
  const totOrig = (rows ?? []).reduce((s, r) => s + Number(r.original_price ?? 0), 0);
  const totFinal = (rows ?? []).reduce((s, r) => s + Number(r.final_price ?? 0), 0);

  return reply({
    success: true,
    done,
    message: done
      ? 'Drop completato'
      : `Drop in chiusura: restano ${last?.remaining ?? '?'} prenotazioni, verranno completate in automatico entro pochi minuti.`,
    dropId,
    dropName: drop.name,
    finalDiscount: `${disc.toFixed(1)}%`,
    summary: {
      totalBookings: rows?.length ?? 0,
      confirmedCount: rows?.length ?? 0,
      confirmedNow: confirmed,
      failedCount: 0,
      remaining: Number(last?.remaining ?? 0),
      finalDiscount: `${disc.toFixed(1)}%`,
      totalAmount: totFinal.toFixed(2),
      totalSavings: (totOrig - totFinal).toFixed(2),
      ordersCreated: orders,
      notificationsSent: notifications,
      notificationsFailed: 0,
    },
  });
});
