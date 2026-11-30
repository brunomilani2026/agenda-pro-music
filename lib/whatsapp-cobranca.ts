// Cobrança de atraso por WhatsApp (modelos aprovados pela Meta, disparados por um cenário do Make).
// Regra: uma mensagem por dia, às 11h, para quem tem fatura VENCIDA há 1 dia ou mais (no dia do vencimento só o e-mail).
// Aluno menor com telefone do responsável: a mensagem vai ao responsável. Sem telefone: só registra e pula.
import { createAdminClient } from '@/lib/supabase/server';
import { alunosInativos } from '@/lib/aluno-inativo';
import { getLocalISODate, nowInSaoPaulo } from '@/lib/utils';

export const WHATSAPP_MAX_DIAS_ATRASO = 30; // mesmo limite do e-mail de atraso

export const MODELO_ALUNO = 'cobranca_atraso_aluno';
export const MODELO_RESPONSAVEL = 'cobranca_atraso_responsavel';

export type EnvioWhatsapp = {
  idstudent: string;
  idusers_fk: string | null;
  payment_id: string;
  aluno: string;
  destinatario: 'aluno' | 'responsavel';
  telefone: string | null;       // só dígitos, com DDI (ex.: 5511999999999)
  modelo: string;
  parametros: string[];          // {{1}}, {{2}}… na ordem do modelo
  dias: number;
};

/** Só dígitos com DDI. Número do Brasil sem DDI (10/11 dígitos) ganha 55; o resto precisa vir já com DDI. */
export function normalizarTelefoneWhatsapp(bruto: string | null | undefined): string | null {
  const digitos = String(bruto ?? '').replace(/\D/g, '');
  if (!digitos) return null;
  if (digitos.length === 10 || digitos.length === 11) return `55${digitos}`;
  if (digitos.length >= 11 && digitos.length <= 15) return digitos;
  return null;
}

const primeiroNome = (nome: string | null | undefined) => {
  const p = String(nome ?? '').trim().split(/\s+/)[0] || '';
  return p ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : '';
};
const dataBr = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');
const valorBr = (n: number) => `R$ ${Number(n).toFixed(2).replace('.', ',')}`;
const diasEntre = (de: string, ate: string) =>
  Math.round((new Date(`${ate}T12:00:00Z`).getTime() - new Date(`${de}T12:00:00Z`).getTime()) / 86400000);

/** Quem deve receber hoje (sem enviar nada). Uma cobrança por aluno: a fatura vencida mais antiga, como no e-mail. */
export async function montarEnviosDoDia(): Promise<EnvioWhatsapp[]> {
  const db = createAdminClient();
  const hoje = getLocalISODate(nowInSaoPaulo());
  const piso = getLocalISODate(new Date(new Date(`${hoje}T12:00:00Z`).getTime() - WHATSAPP_MAX_DIAS_ATRASO * 86400000));

  const { data: faturas, error } = await db
    .from('payment')
    .select('id, idstudent_fk, idusers_fk, amount, duedate')
    .eq('status', 'vencido').gte('duedate', piso).lt('duedate', hoje)
    .order('duedate', { ascending: true });
  if (error) throw new Error(`faturas: ${error.message}`);

  const inativos = await alunosInativos((faturas ?? []).map(f => f.idstudent_fk));
  const primeiraPorAluno = new Map<string, NonNullable<typeof faturas>[number]>();
  for (const f of faturas ?? []) {
    if (!f.idstudent_fk || inativos.has(f.idstudent_fk) || primeiraPorAluno.has(f.idstudent_fk)) continue;
    primeiraPorAluno.set(f.idstudent_fk, f);
  }
  if (primeiraPorAluno.size === 0) return [];

  const { data: alunos, error: eAlunos } = await db
    .from('student')
    .select('idstudent, name, phone, is_test, guardian_name, guardian_phone')
    .in('idstudent', [...primeiraPorAluno.keys()]);
  if (eAlunos) throw new Error(`alunos: ${eAlunos.message}`);

  const envios: EnvioWhatsapp[] = [];
  for (const a of alunos ?? []) {
    if (a.is_test) continue;
    const f = primeiraPorAluno.get(a.idstudent)!;
    const dias = diasEntre(f.duedate, hoje);
    if (dias < 1) continue;
    const textoDias = `${dias} ${dias === 1 ? 'dia' : 'dias'}`;

    const telResp = normalizarTelefoneWhatsapp(a.guardian_phone);
    const paraResponsavel = !!telResp;
    const telefone = paraResponsavel ? telResp : normalizarTelefoneWhatsapp(a.phone);
    const parametros = paraResponsavel
      ? [primeiroNome(a.guardian_name) || 'responsável', primeiroNome(a.name), dataBr(f.duedate), valorBr(f.amount), textoDias]
      : [primeiroNome(a.name), dataBr(f.duedate), valorBr(f.amount), textoDias];

    envios.push({
      idstudent: a.idstudent, idusers_fk: f.idusers_fk ?? null, payment_id: f.id, aluno: a.name,
      destinatario: paraResponsavel ? 'responsavel' : 'aluno', telefone,
      modelo: paraResponsavel ? MODELO_RESPONSAVEL : MODELO_ALUNO, parametros, dias,
    });
  }
  return envios;
}

/** Entrega uma mensagem ao cenário do Make, que dispara o modelo pela API oficial do WhatsApp. */
export async function dispararWhatsapp(telefone: string, modelo: string, parametros: string[]): Promise<{ ok: boolean; id?: string; erro?: string }> {
  const url = process.env.MAKE_WHATSAPP_COBRANCA_URL;
  const segredo = process.env.MAKE_WHATSAPP_COBRANCA_SEGREDO;
  if (!url || !segredo) return { ok: false, erro: 'Make não configurado (MAKE_WHATSAPP_COBRANCA_URL/SEGREDO).' };
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ segredo, to: telefone, modelo, parametros }),
      signal: AbortSignal.timeout(25000),
    });
    const texto = await r.text();
    let corpo: any = null;
    try { corpo = JSON.parse(texto); } catch { /* resposta não-JSON */ }
    if (!r.ok || corpo?.ok === false) return { ok: false, erro: `HTTP ${r.status}: ${texto.slice(0, 300)}` };
    return { ok: true, id: corpo?.id ?? undefined };
  } catch (e: any) {
    return { ok: false, erro: e?.message || 'falha de rede' };
  }
}

/** Rotina das 11h. `real=false` só devolve a lista (simulação). */
export async function rodarCobrancaWhatsapp(real: boolean) {
  const db = createAdminClient();
  const envios = await montarEnviosDoDia();
  const resumo = { total: envios.length, enviados: 0, falhas: 0, semTelefone: 0, jaEnviados: 0 };
  const detalhes: Array<{ aluno: string; para: string; telefone: string | null; modelo: string; dias: number; situacao: string }> = [];
  if (!real) {
    return { real, resumo, detalhes: envios.map(e => ({ aluno: e.aluno, para: e.destinatario, telefone: e.telefone, modelo: e.modelo, dias: e.dias, situacao: 'simulação' })) };
  }

  const hoje = getLocalISODate(nowInSaoPaulo());
  for (const e of envios) {
    const base = { idstudent_fk: e.idstudent, idusers_fk: e.idusers_fk, payment_fk: e.payment_id, to_phone: e.telefone, destinatario: e.destinatario, template: e.modelo, params: e.parametros, sent_on: hoje };
    const linha = { aluno: e.aluno, para: e.destinatario, telefone: e.telefone, modelo: e.modelo, dias: e.dias };

    const { data: ja } = await db.from('whatsapp_log').select('id').eq('idstudent_fk', e.idstudent).eq('sent_on', hoje).eq('status', 'enviado').limit(1);
    if (ja && ja.length > 0) { resumo.jaEnviados++; detalhes.push({ ...linha, situacao: 'já enviado hoje' }); continue; }

    if (!e.telefone) {
      await db.from('whatsapp_log').insert({ ...base, status: 'sem_telefone', fail_detail: 'Aluno/responsável sem telefone válido' });
      resumo.semTelefone++; detalhes.push({ ...linha, situacao: 'sem telefone' }); continue;
    }

    const r = await dispararWhatsapp(e.telefone, e.modelo, e.parametros);
    if (r.ok) {
      await db.from('whatsapp_log').insert({ ...base, status: 'enviado', message_id: r.id ?? null });
      resumo.enviados++; detalhes.push({ ...linha, situacao: 'enviado' });
    } else {
      await db.from('whatsapp_log').insert({ ...base, status: 'falhou', fail_detail: (r.erro || '').slice(0, 500) });
      resumo.falhas++; detalhes.push({ ...linha, situacao: `falhou: ${r.erro}` });
    }
  }
  return { real, resumo, detalhes };
}
