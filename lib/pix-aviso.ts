// Aviso "Aluno avisou que pagou por Pix": liga a notificação à fatura aberta do aluno.

export type AvisoPix = { id: string; idstudent_fk: string; amount: number; notes: string | null; aluno_avisou_em: string };

export const ehAvisoPix = (n: { title?: string | null } | null | undefined): boolean =>
  (n?.title || '').toLowerCase().includes('avisou que pagou por pix');

/**
 * A notificação não guarda o id da fatura. Acha a do mesmo aluno cujo horário de
 * aviso é o mais próximo da notificação (um aluno pode ter mais de uma aberta).
 */
export function faturaDoAviso(n: any, avisos: AvisoPix[]): AvisoPix | null {
  if (!ehAvisoPix(n) || !n?.idstudent_fk) return null;
  const t = new Date(n.created_at || n.createdAt || 0).getTime();
  const candidatas = avisos.filter(a => a.idstudent_fk === n.idstudent_fk);
  if (candidatas.length === 0) return null;
  return candidatas.reduce((melhor, a) =>
    Math.abs(new Date(a.aluno_avisou_em).getTime() - t) < Math.abs(new Date(melhor.aluno_avisou_em).getTime() - t) ? a : melhor
  );
}
