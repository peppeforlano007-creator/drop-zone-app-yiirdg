// Invia a LogiFlow i clienti in coda (logiflow_customer_sync), a gruppi di massimo 200.
// Chiamata dal cron ogni 2 minuti. Senza LOGIFLOW_IMPORT_KEY non invia nulla.
import { createClient } from 'npm:@supabase/supabase-js@2';

const LOGIFLOW_URL = 'https://qblqwlponnpqragrkncl.supabase.co/functions/v1/import-app-customer';
const BATCH = 200;
// ~23s per gruppo da LogiFlow: 3 gruppi stanno dentro il giro da 2 minuti senza sovrapporsi.
const MAX_BATCHES_PER_RUN = 3;

type Row = {
  user_id: string;
  full_name: string | null;
  phone: string | null;
  email: string | null;
  punto_ritiro: string | null;
  registrato_at: string | null;
};

function splitName(full: string) {
  const clean = full.trim();
  if (!clean || clean.toUpperCase() === 'N/A') return { nome: '', cognome: '' };
  const parts = clean.split(/\s+/);
  return { nome: parts[0] ?? '', cognome: parts.slice(1).join(' ') };
}

function splitPhone(raw: string) {
  const digits = raw.replace(/\D/g, '').replace(/^00/, '');
  if (digits.startsWith('39') && digits.length >= 11) {
    return { telefono: digits.slice(2), prefisso: '+39' };
  }
  if (digits.length === 10 && digits.startsWith('3')) {
    return { telefono: digits, prefisso: '+39' };
  }
  // Numero estero o non standard: lo mandiamo intero con il "+".
  return { telefono: digits, prefisso: '+' };
}

function toPayload(r: Row) {
  const { nome, cognome } = splitName(r.full_name ?? '');
  const { telefono, prefisso } = splitPhone(r.phone ?? '');
  const c: Record<string, unknown> = {
    app_user_id: r.user_id,
    nome,
    cognome,
    telefono,
    prefisso,
    registrato_at: r.registrato_at ? new Date(r.registrato_at).toISOString() : new Date().toISOString(),
  };
  if (r.email && r.email.includes('@')) c.email = r.email.trim();
  if (r.punto_ritiro) c.punto_ritiro = r.punto_ritiro;
  return c;
}

function backoffMinutes(attempts: number) {
  return Math.min(2 * 2 ** attempts, 360);
}

Deno.serve(async () => {
  const key = Deno.env.get('LOGIFLOW_IMPORT_KEY');
  if (!key) return Response.json({ skipped: 'LOGIFLOW_IMPORT_KEY mancante' });

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const summary: unknown[] = [];

  for (let b = 0; b < MAX_BATCHES_PER_RUN; b++) {
    const startedAt = new Date().toISOString();
    const { data: queue, error: qErr } = await supabase
      .from('logiflow_customer_sync')
      .select('user_id, attempts')
      .eq('pending', true)
      .lte('next_attempt_at', startedAt)
      .order('next_attempt_at', { ascending: true })
      .limit(BATCH);
    if (qErr) return Response.json({ error: qErr.message }, { status: 500 });
    if (!queue || queue.length === 0) break;

    const ids = queue.map((q) => q.user_id);
    const { data: rows, error: pErr } = await supabase.rpc('logiflow_customer_payloads', { p_user_ids: ids });
    if (pErr) return Response.json({ error: pErr.message }, { status: 500 });

    const found = new Set((rows as Row[]).map((r) => r.user_id));
    const missing = ids.filter((id) => !found.has(id));
    if (missing.length) {
      await supabase.from('logiflow_customer_sync')
        .update({ pending: false, last_error: 'profilo non trovato' }).in('user_id', missing);
    }
    const clienti = (rows as Row[]).filter((r) => r.phone && r.phone.replace(/\D/g, '').length > 0).map(toPayload);
    const sentIds = clienti.map((c) => c.app_user_id as string);
    if (clienti.length === 0) continue;

    const body = clienti.length === 1 ? clienti[0] : { clienti };
    let status = 0;
    let text = '';
    try {
      const res = await fetch(LOGIFLOW_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-import-key': key },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(45000),
      });
      status = res.status;
      text = await res.text();
    } catch (e) {
      text = `errore di rete: ${e instanceof Error ? e.message : String(e)}`;
    }
    const ok = status >= 200 && status < 300;

    await supabase.from('logiflow_sync_runs').insert({
      batch_size: clienti.length, http_status: status || null, ok, response: text.slice(0, 200000),
    });

    if (ok) {
      // Non azzera chi è stato rimesso in coda (modificato) durante l'invio.
      await supabase.from('logiflow_customer_sync')
        .update({ pending: false, last_sent_at: new Date().toISOString(), last_error: null, attempts: 0 })
        .in('user_id', sentIds).lte('queued_at', startedAt);
    } else {
      const attempts = Math.max(...queue.filter((q) => sentIds.includes(q.user_id)).map((q) => q.attempts)) + 1;
      const next = new Date(Date.now() + backoffMinutes(attempts) * 60000).toISOString();
      await supabase.from('logiflow_customer_sync')
        .update({ attempts, next_attempt_at: next, last_error: `${status} ${text.slice(0, 500)}` })
        .in('user_id', sentIds);
      summary.push({ batch: clienti.length, ok, status, response: text.slice(0, 500) });
      break; // LogiFlow non risponde: riprova al prossimo giro.
    }
    summary.push({ batch: clienti.length, ok, status, response: text.slice(0, 500) });
  }

  return Response.json({ runs: summary });
});
