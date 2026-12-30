'use server';

// Pausa de aluno: fica fora de cobrança, lembretes e geração de mensalidade (status 'inativo'),
// com o mês previsto de volta em paused_until. O retorno define o novo vencimento.

import { alunoDoProfessor, type Falha } from '@/lib/professor-ctx';
import { proximoDiaUtil } from '@/lib/dias-uteis';
import { getLocalISODate, nowInSaoPaulo } from '@/lib/utils';

type Resultado = { ok: true; canceladas?: number } | Falha;
const SEM_ACESSO: Falha = { ok: false, error: 'Aluno não encontrado. Atualize a página.' };

export async function pausarAluno(idstudent: string, mesVolta: string, nota: string): Promise<Resultado> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mesVolta)) return { ok: false, error: 'Escolha o mês previsto de volta.' };
  const ctx = await alunoDoProfessor(idstudent);
  if (!ctx) return SEM_ACESSO;
  const { supabase } = ctx;

  const { error } = await supabase
    .from('student')
    .update({ status: 'inativo', paused_until: `${mesVolta}-01`, pause_note: String(nota || '').trim().slice(0, 300) || null })
    .eq('idstudent', idstudent);
  if (error) {
    console.error('Pausar aluno:', error.message);
    return { ok: false, error: 'Não foi possível pausar o aluno.' };
  }

  // Só mensalidades ainda no prazo; débito vencido continua devido.
  const { data, error: erroFaturas } = await supabase
    .from('payment')
    .update({ status: 'cancelado' })
    .eq('idstudent_fk', idstudent)
    .eq('status', 'pendente')
    .is('lesson_fk', null)
    .or('credits_qty.is.null,credits_qty.eq.0')
    .gte('duedate', getLocalISODate(nowInSaoPaulo()))
    .select('id');
  if (erroFaturas) {
    console.error('Pausar aluno (faturas):', erroFaturas.message);
    return { ok: false, error: 'Aluno pausado, mas confira as cobranças em aberto no Financeiro.' };
  }
  return { ok: true, canceladas: data?.length ?? 0 };
}

export async function retornarAluno(idstudent: string, vencimento: string): Promise<Resultado> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(vencimento) || vencimento <= getLocalISODate(nowInSaoPaulo())) {
    return { ok: false, error: 'O novo vencimento precisa ser uma data futura.' };
  }
  const ctx = await alunoDoProfessor(idstudent);
  if (!ctx) return SEM_ACESSO;
  const { supabase } = ctx;

  const { data: aluno } = await supabase.from('student').select('packagetype').eq('idstudent', idstudent).single();
  const recorrente = ['mensal', 'trimestral', 'semestral'].includes((aluno?.packagetype || '').toLowerCase());

  // A mensalidade nasce pelo cron diário de cobrança, até 7 dias antes deste vencimento.
  const { error } = await supabase
    .from('student')
    .update({
      status: 'ativo',
      paused_until: null,
      pause_note: null,
      ...(recorrente ? { expirationdate: proximoDiaUtil(vencimento), billing_day: Number(vencimento.slice(8, 10)) } : {}),
    })
    .eq('idstudent', idstudent);
  if (error) {
    console.error('Retorno do aluno:', error.message);
    return { ok: false, error: 'Não foi possível registrar o retorno.' };
  }
  return { ok: true };
}
