import { NextRequest, NextResponse } from 'next/server';
import { sincronizarGoogleAgenda } from '@/lib/google-agenda-sync';

export const dynamic = 'force-dynamic';

/**
 * Google Agenda → horários bloqueados (eventos de cor tomate, com horário). Roda 12h e 20h (BRT).
 * `?simular=1` só mostra o que faria, sem gravar.
 */
export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return NextResponse.json({ error: 'Cron not configured' }, { status: 503 });
  if (request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const r = await sincronizarGoogleAgenda(request.nextUrl.searchParams.get('simular') === '1');
    return NextResponse.json(r);
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'falha' }, { status: 500 });
  }
}
