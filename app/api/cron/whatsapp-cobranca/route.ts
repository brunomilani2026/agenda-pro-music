import { NextRequest, NextResponse } from 'next/server';
import { dispararWhatsapp, rodarCobrancaWhatsapp, MODELO_ALUNO, MODELO_RESPONSAVEL, normalizarTelefoneWhatsapp } from '@/lib/whatsapp-cobranca';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Cobrança de atraso por WhatsApp, todo dia às 11h (ver vercel.json).
 * Só ENVIA de verdade quando WHATSAPP_COBRANCA_ATIVO = "sim" no ambiente; sem isso, apenas simula (lista quem receberia).
 * ?simular=1  → força a simulação, mesmo com o envio ligado.
 * ?teste=<telefone>&modelo=aluno|responsavel → manda UMA mensagem de exemplo a esse número (dados fictícios), sem registrar nada.
 */
export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return NextResponse.json({ error: 'Cron not configured' }, { status: 503 });
  if (request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const params = new URL(request.url).searchParams;

    const teste = params.get('teste');
    if (teste) {
      const tel = normalizarTelefoneWhatsapp(teste);
      if (!tel) return NextResponse.json({ error: 'Telefone de teste inválido.' }, { status: 400 });
      const responsavel = params.get('modelo') === 'responsavel';
      const r = await dispararWhatsapp(
        tel,
        responsavel ? MODELO_RESPONSAVEL : MODELO_ALUNO,
        responsavel ? ['Maria', 'Pedro', '27/11/2026', 'R$ 450,00', '3 dias'] : ['Maria', '27/11/2026', 'R$ 450,00', '3 dias'],
      );
      return NextResponse.json({ teste: true, para: tel, ...r });
    }

    const real = process.env.WHATSAPP_COBRANCA_ATIVO === 'sim' && params.get('simular') !== '1';
    return NextResponse.json(await rodarCobrancaWhatsapp(real));
  } catch (err: any) {
    console.error('Cron whatsapp-cobranca: erro inesperado:', err?.message || err);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}
