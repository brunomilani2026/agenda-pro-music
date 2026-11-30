// Sincroniza eventos da Google Agenda do professor (cor TOMATE, com horário) como horários bloqueados.
// Acesso por conta de serviço (somente o robô lê; a agenda é compartilhada com ele). Sem tela de login, sem expirar.
import crypto from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/server';
import { getLocalISODate } from '@/lib/utils';

// Tomate (11) = compromissos do professor; Tangerina (6) = shows criados pelo app financeiro.
const CORES_QUE_BLOQUEIAM = new Set(['11', '6']);
const DIAS_A_FRENTE = 365;
const TZ = 'America/Sao_Paulo';

type Chave = { client_email: string; private_key: string };
type Alvo = { key: string; date: string; starttime: string; endtime: string; reason: string; color: string };

function lerChave(): Chave {
  const b64 = process.env.GOOGLE_SERVICE_ACCOUNT_B64;
  if (!b64) throw new Error('GOOGLE_SERVICE_ACCOUNT_B64 não configurada');
  return JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
}

async function tokenGoogle(chave: Chave): Promise<string> {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const agora = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'RS256', typ: 'JWT' });
  const claim = b64({ iss: chave.client_email, scope: 'https://www.googleapis.com/auth/calendar.readonly', aud: 'https://oauth2.googleapis.com/token', iat: agora, exp: agora + 3600 });
  const sig = crypto.createSign('RSA-SHA256').update(`${head}.${claim}`).sign(chave.private_key, 'base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claim}.${sig}` }),
  });
  const j = await r.json();
  if (!r.ok || !j.access_token) throw new Error(`token Google: ${j.error_description || j.error || r.status}`);
  return j.access_token;
}

/** Data (YYYY-MM-DD) e hora (HH:MM) no horário de Brasília. */
function emSaoPaulo(iso: string) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso));
  const g = (t: string) => p.find(x => x.type === t)!.value;
  return { date: `${g('year')}-${g('month')}-${g('day')}`, hm: `${g('hour')}:${g('minute')}` };
}

/** Eventos tomate com horário → um bloqueio por dia (evento que vira a noite é dividido). */
export async function lerBloqueiosDoGoogle(): Promise<Alvo[]> {
  const chave = lerChave();
  const token = await tokenGoogle(chave);
  const calId = encodeURIComponent(process.env.GOOGLE_AGENDA_ID || 'musicobrunomilani@gmail.com');
  const agora = new Date();
  const alvos: Alvo[] = [];
  let pageToken: string | undefined;
  do {
    const u = new URL(`https://www.googleapis.com/calendar/v3/calendars/${calId}/events`);
    u.search = new URLSearchParams({
      timeMin: new Date(agora.getTime() - 86400000).toISOString(),
      timeMax: new Date(agora.getTime() + DIAS_A_FRENTE * 86400000).toISOString(),
      singleEvents: 'true', orderBy: 'startTime', maxResults: '250', ...(pageToken ? { pageToken } : {}),
    }).toString();
    const r = await fetch(u, { headers: { Authorization: `Bearer ${token}` } });
    const j = await r.json();
    if (!r.ok) throw new Error(`agenda Google: ${j?.error?.message || r.status}`);
    for (const ev of j.items ?? []) {
      if (ev.status === 'cancelled' || !CORES_QUE_BLOQUEIAM.has(ev.colorId)) continue;
      if (!ev.start?.dateTime || !ev.end?.dateTime) continue; // só eventos com horário (dia inteiro não entra)
      const ini = emSaoPaulo(ev.start.dateTime), fim = emSaoPaulo(ev.end.dateTime);
      const titulo = String(ev.summary || 'Compromisso').slice(0, 120);
      if (ini.date === fim.date) {
        if (fim.hm > ini.hm) alvos.push({ key: `${ev.id}|${ini.date}`, date: ini.date, starttime: ini.hm, endtime: fim.hm, reason: titulo, color: ev.colorId });
      } else {
        // vira a noite: primeiro dia até 23:59, dias do meio inteiros, último dia a partir de 00:00
        for (let d = ini.date; d <= fim.date; d = getLocalISODate(new Date(new Date(`${d}T12:00:00Z`).getTime() + 86400000))) {
          const s = d === ini.date ? ini.hm : '00:00';
          const e = d === fim.date ? fim.hm : '23:59';
          if (e > s) alvos.push({ key: `${ev.id}|${d}`, date: d, starttime: s, endtime: e, reason: titulo, color: ev.colorId });
        }
      }
    }
    pageToken = j.nextPageToken;
  } while (pageToken);
  return alvos;
}

export async function sincronizarGoogleAgenda(simular: boolean) {
  const db = createAdminClient();
  const professorId = process.env.ICS_TEACHER_ID?.trim();
  if (!professorId) throw new Error('ICS_TEACHER_ID não configurado');

  const alvos = await lerBloqueiosDoGoogle(); // se falhar, lança antes de apagar qualquer coisa
  const hoje = getLocalISODate(new Date(new Date().toLocaleString('en-US', { timeZone: TZ })));

  const { data: existentes, error } = await db.from('blocked_slot')
    .select('id, date, starttime, endtime, reason, google_event_key, google_color')
    .eq('idusers_fk', professorId).not('google_event_key', 'is', null).gte('date', hoje);
  if (error) throw new Error(`bloqueios: ${error.message}`);

  const porChave = new Map((existentes ?? []).map(b => [b.google_event_key as string, b]));
  const desejados = new Map(alvos.filter(a => a.date >= hoje).map(a => [a.key, a]));

  const criar = [...desejados.values()].filter(a => !porChave.has(a.key));
  const atualizar = [...desejados.values()].filter(a => {
    const b = porChave.get(a.key);
    return b && (b.date !== a.date || b.starttime !== a.starttime || b.endtime !== a.endtime || (b.reason ?? '') !== a.reason || (b.google_color ?? '') !== a.color);
  });
  const apagar = (existentes ?? []).filter(b => !desejados.has(b.google_event_key as string));

  // Bloqueios que o professor criou à mão no mesmo horário de um evento do Google: o evento passa a ser o dono do horário.
  //  - bloqueio inteiro dentro do evento → apagado; - sobreposição parcial → encurtado; - bloqueio MAIOR que o evento
  //    (ex.: fim de semana todo) → mantido, para não liberar o resto do dia sem querer.
  const mudados = [...criar, ...atualizar];
  const datasMud = [...new Set(mudados.map(a => a.date))];
  const manuais = datasMud.length
    ? ((await db.from('blocked_slot').select('id, date, starttime, endtime')
        .eq('idusers_fk', professorId).is('google_event_key', null).in('date', datasMud)).data ?? [])
    : [];
  const manApagar = new Map<string, string>();
  const manAjustar = new Map<string, { starttime: string; endtime: string }>();
  const manMantidos: string[] = [];
  for (const a of mudados) for (const m of manuais) {
    if (manApagar.has(m.id) || m.date !== a.date) continue;
    const ini = manAjustar.get(m.id)?.starttime ?? m.starttime, fim = manAjustar.get(m.id)?.endtime ?? m.endtime;
    if (!(ini < a.endtime && fim > a.starttime)) continue;
    if (ini >= a.starttime && fim <= a.endtime) manApagar.set(m.id, `${m.date} ${ini}-${fim} (coberto por "${a.reason}")`);
    else if (ini < a.starttime && fim > a.endtime) manMantidos.push(`${m.date} ${ini}-${fim} (maior que "${a.reason}")`);
    else if (ini < a.starttime) manAjustar.set(m.id, { starttime: ini, endtime: a.starttime });
    else manAjustar.set(m.id, { starttime: a.endtime, endtime: fim });
  }

  if (!simular) {
    if (manApagar.size) {
      const { error: e } = await db.from('blocked_slot').delete().in('id', [...manApagar.keys()]);
      if (e) throw new Error(`apagar manuais: ${e.message}`);
    }
    for (const [id, h] of manAjustar) {
      if (manApagar.has(id)) continue;
      const { error: e } = await db.from('blocked_slot').update(h).eq('id', id);
      if (e) throw new Error(`ajustar manual: ${e.message}`);
    }
    if (criar.length) {
      const { error: e } = await db.from('blocked_slot').insert(criar.map(a => ({ idusers_fk: professorId, date: a.date, starttime: a.starttime, endtime: a.endtime, reason: a.reason, google_event_key: a.key, google_color: a.color })));
      if (e) throw new Error(`criar: ${e.message}`);
    }
    for (const a of atualizar) {
      const { error: e } = await db.from('blocked_slot').update({ date: a.date, starttime: a.starttime, endtime: a.endtime, reason: a.reason, google_color: a.color }).eq('idusers_fk', professorId).eq('google_event_key', a.key);
      if (e) throw new Error(`atualizar: ${e.message}`);
    }
    if (apagar.length) {
      const { error: e } = await db.from('blocked_slot').delete().in('id', apagar.map(b => b.id));
      if (e) throw new Error(`apagar: ${e.message}`);
    }
  }

  // Aviso: aulas já marcadas que caem dentro de um bloqueio novo (o bloqueio não cancela aula sozinho).
  const conflitos: string[] = [];
  const datas = [...new Set(criar.map(a => a.date))];
  if (datas.length) {
    const { data: aulas } = await db.from('lesson').select('date, starttime, endtime, studentname, lessonstatus')
      .eq('idusers_fk', professorId).in('date', datas).in('lessonstatus', ['agendada', 'aguardando_pagamento']);
    for (const a of criar) for (const l of aulas ?? []) {
      if (l.date === a.date && l.starttime < a.endtime && l.endtime > a.starttime) conflitos.push(`${a.date} ${a.starttime}-${a.endtime} "${a.reason}" × aula de ${l.studentname} ${l.starttime}`);
    }
  }

  return {
    simulacao: simular,
    eventosNoGoogle: desejados.size,
    bloqueiosManuaisApagados: [...manApagar.values()],
    bloqueiosManuaisEncurtados: [...manAjustar.entries()].filter(([id]) => !manApagar.has(id)).map(([id, h]) => `${manuais.find(m => m.id === id)?.date} → ${h.starttime}-${h.endtime}`),
    bloqueiosManuaisMantidos: manMantidos,
    criados: criar.map(a => `${a.date} ${a.starttime}-${a.endtime} ${a.reason}`),
    atualizados: atualizar.map(a => `${a.date} ${a.starttime}-${a.endtime} ${a.reason}`),
    apagados: apagar.map(b => `${b.date} ${b.starttime}-${b.endtime} ${b.reason ?? ''}`),
    conflitosComAulas: conflitos,
  };
}
