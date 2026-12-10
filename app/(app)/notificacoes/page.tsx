"use client";

import { useState, useEffect } from "react";
import { Bell, Check, CheckCircle2, Clock, AlertCircle, Info, Calendar, XCircle, ChevronRight } from "lucide-react";
import { fetchMyNotifications, markAsRead, markAllAsRead, fetchPixAvisosAbertos } from "@/app/actions/notification.actions";
import { settlePaymentManually } from "../agenda/actions";
import { formatDateTimeBR, moeda } from "@/lib/utils";

type AvisoPix = { id: string; idstudent_fk: string; amount: number; notes: string | null; aluno_avisou_em: string };

const ehAvisoPix = (n: any) => (n?.title || '').toLowerCase().includes('avisou que pagou por pix');

export default function NotificacoesPage() {
  const [notifications, setNotifications] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [markingAll, setMarkingAll] = useState(false);
  const [avisos, setAvisos] = useState<AvisoPix[]>([]);
  const [baixando, setBaixando] = useState<string | null>(null);
  const [baixados, setBaixados] = useState<Record<string, boolean>>({});
  const [erroBaixa, setErroBaixa] = useState<Record<string, string>>({});

  useEffect(() => {
    Promise.all([fetchMyNotifications(), fetchPixAvisosAbertos().catch(() => [])]).then(([n, a]) => {
      setNotifications(n);
      setAvisos(a);
      setLoading(false);
    });
  }, []);

  // Fatura que corresponde ao aviso: mesmo aluno e o horário do aviso mais próximo
  // da notificação (um aluno pode ter mais de uma fatura aberta).
  const faturaDoAviso = (n: any): AvisoPix | null => {
    if (!ehAvisoPix(n) || !n.idstudent_fk) return null;
    const t = new Date(n.created_at || n.createdAt || 0).getTime();
    const candidatas = avisos.filter(a => a.idstudent_fk === n.idstudent_fk);
    if (candidatas.length === 0) return null;
    return candidatas.reduce((melhor, a) =>
      Math.abs(new Date(a.aluno_avisou_em).getTime() - t) < Math.abs(new Date(melhor.aluno_avisou_em).getTime() - t) ? a : melhor
    );
  };

  const handleConfirmarPix = async (n: any, fatura: AvisoPix) => {
    const ok = window.confirm(`Confirmar que você recebeu R$ ${moeda(fatura.amount)} por Pix? Isso dá baixa na fatura.`);
    if (!ok) return;
    setBaixando(n.id);
    setErroBaixa(prev => ({ ...prev, [n.id]: '' }));
    const r = await settlePaymentManually(fatura.id, { method: 'pix', notes: 'Baixa pela notificação — aluno avisou o Pix e o professor conferiu' });
    setBaixando(null);
    if (!r.success) {
      setErroBaixa(prev => ({ ...prev, [n.id]: r.error || 'Não foi possível dar baixa.' }));
      return;
    }
    setBaixados(prev => ({ ...prev, [n.id]: true }));
    setAvisos(prev => prev.filter(a => a.id !== fatura.id));
    if (!n.read) await handleMarkAsRead(n.id);
  };

  const handleMarkAsRead = async (id: string) => {
    const ok = await markAsRead(id);
    if (ok) setNotifications(prev => prev.map(n => n.id === id ? { ...n, read: true } : n));
  };

  const handleMarkAllAsRead = async () => {
    setMarkingAll(true);
    const ok = await markAllAsRead();
    if (ok) setNotifications(prev => prev.map(n => ({ ...n, read: true })));
    setMarkingAll(false);
  };

  const iconMap: Record<string, any> = {
    confirmacao: <CheckCircle2 className="w-5 h-5 text-green-400" />,
    lembrete: <Clock className="w-5 h-5 text-amber-400" />,
    cancelamento: <XCircle className="w-5 h-5 text-red-400" />,
    cobranca: <AlertCircle className="w-5 h-5 text-red-400" />,
    sistema: <Info className="w-5 h-5 text-blue-400" />,
    manual: <Bell className="w-5 h-5 text-amber-400" />,
  };

  const bgMap: Record<string, string> = {
    confirmacao: 'bg-green-500/10 border-green-500/20',
    lembrete: 'bg-amber-500/10 border-amber-500/20',
    cancelamento: 'bg-red-500/10 border-red-500/20',
    cobranca: 'bg-red-500/10 border-red-500/20',
    sistema: 'bg-blue-500/10 border-blue-500/20',
    manual: 'bg-amber-500/10 border-amber-500/20',
  };

  const getAction = (n: any) => {
    const title = (n.title || '').toLowerCase();
    if (title.includes('solicitação') || title.includes('remarca') || title.includes('cancelamento')) return '/solicitacoes';
    if (title.includes('pagamento') || title.includes('fatura')) return '/financeiro';
    return null;
  };

  const unreadCount = notifications.filter(n => !n.read).length;

  if (loading) return (
    <div className="flex items-center justify-center h-full">
      <div className="animate-pulse text-amber-500 font-bold">Carregando notificações...</div>
    </div>
  );

  return (
    <div className="flex flex-col h-full w-full text-gray-100 bg-gray-900 p-4 md:p-8 rounded-tl-2xl space-y-6 animate-fade-in">

      {/* Header */}
      <div className="shrink-0 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-extrabold text-white tracking-tight flex items-center gap-3">
            <Bell className="w-7 h-7 text-amber-500" />
            Notificações
          </h1>
          <p className="text-gray-400 text-sm mt-1">Atualizações sobre solicitações de alunos e movimentações da agenda.</p>
        </div>
        {unreadCount > 0 && (
          <button
            onClick={handleMarkAllAsRead}
            disabled={markingAll}
            className="flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold text-gray-300 bg-gray-800 hover:bg-gray-700 border border-gray-700 transition-all disabled:opacity-50 shrink-0"
          >
            <Check className="w-3.5 h-3.5" />
            {markingAll ? 'Marcando...' : `Marcar todas como lidas (${unreadCount})`}
          </button>
        )}
      </div>

      {/* Stats */}
      {notifications.length > 0 && (
        <div className="shrink-0 grid grid-cols-2 sm:grid-cols-3 gap-3">
          <div className="bg-gray-800/60 rounded-2xl border border-gray-700/50 p-4 text-center">
            <p className="text-2xl font-black text-white">{notifications.length}</p>
            <p className="text-xs text-gray-500 mt-0.5 uppercase tracking-widest font-bold">Total</p>
          </div>
          <div className={`rounded-2xl border p-4 text-center ${unreadCount > 0 ? 'bg-amber-500/10 border-amber-500/20' : 'bg-gray-800/60 border-gray-700/50'}`}>
            <p className={`text-2xl font-black ${unreadCount > 0 ? 'text-amber-400' : 'text-white'}`}>{unreadCount}</p>
            <p className="text-xs text-gray-500 mt-0.5 uppercase tracking-widest font-bold">Não lidas</p>
          </div>
          <div className="bg-gray-800/60 rounded-2xl border border-gray-700/50 p-4 text-center">
            <p className="text-2xl font-black text-green-400">{notifications.length - unreadCount}</p>
            <p className="text-xs text-gray-500 mt-0.5 uppercase tracking-widest font-bold">Lidas</p>
          </div>
        </div>
      )}

      {/* Lista */}
      <div className="flex-1 min-h-0 bg-gray-800 rounded-3xl border border-gray-700 shadow-xl overflow-hidden">
        {notifications.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full py-24 text-gray-500">
            <Bell className="w-14 h-14 mb-4 opacity-15" />
            <p className="font-semibold text-gray-400">Tudo limpo por aqui!</p>
            <p className="text-sm text-gray-600 mt-1">Nenhuma notificação por enquanto.</p>
          </div>
        ) : (
          <div className="h-full overflow-y-auto divide-y divide-gray-700/50 scrollbar-thin scrollbar-thumb-gray-700">
            {notifications.map((n) => {
              const action = getAction(n);
              return (
                <div
                  key={n.id}
                  className={`p-5 flex gap-4 transition-all hover:bg-gray-700/10 ${!n.read ? 'bg-amber-500/[0.02]' : ''}`}
                >
                  <div className={`w-11 h-11 rounded-2xl flex items-center justify-center flex-shrink-0 border ${!n.read ? (bgMap[n.type] || 'bg-amber-500/10 border-amber-500/20') : 'bg-gray-700/50 border-gray-600/50'}`}>
                    {iconMap[n.type] || <Bell className="w-5 h-5 text-gray-400" />}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2 mb-0.5">
                      <h3 className={`font-bold text-sm leading-tight ${!n.read ? 'text-white' : 'text-gray-300'}`}>
                        {n.title}
                      </h3>
                      <span className="text-[10px] text-gray-500 font-medium whitespace-nowrap shrink-0">
                        {n.created_at
                          ? formatDateTimeBR(n.created_at)
                          : n.createdAt
                            ? formatDateTimeBR(n.createdAt)
                            : '—'}
                      </span>
                    </div>
                    <p className="text-xs text-gray-400 leading-relaxed">{n.message?.replace(/(\d{4})-(\d{2})-(\d{2})/g, '$3/$2/$1')}</p>

                    {(() => {
                      if (!ehAvisoPix(n)) return null;
                      if (baixados[n.id]) {
                        return (
                          <p className="mt-3 inline-flex items-center gap-1.5 text-xs font-bold text-green-400">
                            <CheckCircle2 className="w-4 h-4" /> Recebimento confirmado — baixa dada
                          </p>
                        );
                      }
                      const fatura = faturaDoAviso(n);
                      if (!fatura) return null;
                      return (
                        <div className="mt-3">
                          <button
                            onClick={() => handleConfirmarPix(n, fatura)}
                            disabled={baixando === n.id}
                            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-black text-gray-900 bg-green-400 hover:bg-green-300 active:scale-[0.98] transition-all disabled:opacity-60"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            {baixando === n.id ? 'Dando baixa...' : `Confirmar recebimento · R$ ${moeda(fatura.amount)}`}
                          </button>
                          {erroBaixa[n.id] && <p className="mt-2 text-xs text-red-400">{erroBaixa[n.id]}</p>}
                        </div>
                      );
                    })()}

                    <div className="flex items-center gap-3 mt-3">
                      {action && (
                        <a
                          href={action}
                          className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-400 hover:text-amber-300 transition-colors"
                        >
                          <Calendar className="w-3.5 h-3.5" />
                          {action.includes('financeiro') ? 'Ver Financeiro' : 'Ver Solicitações'}
                          <ChevronRight className="w-3 h-3" />
                        </a>
                      )}
                      {!n.read && (
                        <button
                          onClick={() => handleMarkAsRead(n.id)}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-gray-500 hover:text-green-400 transition-colors ml-auto"
                        >
                          <Check className="w-3 h-3" />
                          Marcar como lida
                        </button>
                      )}
                    </div>
                  </div>

                  {!n.read && (
                    <div className="w-2 h-2 bg-amber-400 rounded-full mt-2 shrink-0 animate-pulse" />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
