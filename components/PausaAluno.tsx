"use client";

import { useState } from "react";
import { PauseCircle, PlayCircle } from "lucide-react";
import type { Student } from "@/app/(app)/AppContext";
import { pausarAluno, retornarAluno } from "@/app/(app)/alunos/pausa-actions";
import { getLocalISODate } from "@/lib/utils";

/** "fev/2027" a partir de "2027-02-01". */
export function mesDaVolta(data: string): string {
  const meses = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  return `${meses[Number(data.slice(5, 7)) - 1]}/${data.slice(0, 4)}`;
}

export const estaPausado = (s: Student) => s.status === "inativo" && !!s.pausedUntil;

export function SeloPausado({ student }: { student: Student }) {
  const chegou = student.pausedUntil! <= getLocalISODate();
  return (
    <div className="flex items-center gap-1.5 px-3 py-1 bg-violet-500/10 text-violet-300 rounded-full border border-violet-500/30" title={student.pauseNote || undefined}>
      <PauseCircle className="w-3 h-3" />
      <span className="text-[10px] font-black uppercase tracking-widest">
        {chegou ? "Pausado · confirmar volta" : `Pausado · volta ${mesDaVolta(student.pausedUntil!)}`}
      </span>
    </div>
  );
}

export function BotaoPausa({ student, onDone }: { student: Student; onDone: (msg: string, tipo: "success" | "error") => void }) {
  const pausado = estaPausado(student);
  const [aberto, setAberto] = useState(false);
  const [valor, setValor] = useState("");
  const [nota, setNota] = useState("");
  const [salvando, setSalvando] = useState(false);

  const confirmar = async (e: React.FormEvent) => {
    e.preventDefault();
    setSalvando(true);
    try {
      const r = pausado ? await retornarAluno(student.id, valor) : await pausarAluno(student.id, valor, nota);
      if (!r.ok) return onDone(r.error, "error");
      setAberto(false);
      onDone(
        pausado
          ? `${student.name} voltou. A mensalidade será gerada para o novo vencimento.`
          : `${student.name} pausado${r.canceladas ? ` e ${r.canceladas} cobrança(s) em aberto cancelada(s)` : ""}.`,
        "success",
      );
    } finally {
      setSalvando(false);
    }
  };

  const campo = "w-full bg-gray-900/50 border border-gray-700/50 rounded-xl p-3.5 text-white focus:border-violet-500/50 outline-none font-bold";
  const rotulo = "block text-[10px] font-black text-gray-500 mb-2 uppercase tracking-widest";

  return (
    <>
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); setValor(""); setNota(""); setAberto(true); }}
        className="p-2.5 text-gray-500 hover:text-violet-300 hover:bg-violet-500/10 rounded-xl transition-all"
        title={pausado ? "Retornou" : "Pausar aluno"}
        aria-label={pausado ? `Registrar retorno de ${student.name}` : `Pausar ${student.name}`}
      >
        {pausado ? <PlayCircle className="w-5 h-5" /> : <PauseCircle className="w-5 h-5" />}
      </button>
      {aberto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/90 text-left" onClick={(e) => e.stopPropagation()}>
          <form onSubmit={confirmar} className="bg-gray-800 rounded-[2rem] w-full max-w-md border border-gray-700/50 p-8 space-y-5">
            <div>
              <h2 className="text-xl font-black text-white uppercase tracking-tight">{pausado ? "Aluno retornou" : "Pausar aluno"}</h2>
              <p className="text-sm text-gray-400 mt-1">{student.name}</p>
              {pausado && student.pauseNote && <p className="text-sm text-violet-300 mt-2">{student.pauseNote}</p>}
            </div>
            <div>
              <label className={rotulo}>{pausado ? "Novo vencimento" : "Previsão de volta"}</label>
              <input type={pausado ? "date" : "month"} required value={valor} onChange={(e) => setValor(e.target.value)} className={campo} />
            </div>
            {!pausado && (
              <div>
                <label className={rotulo}>Observação</label>
                <input type="text" value={nota} maxLength={300} onChange={(e) => setNota(e.target.value)} className={campo} placeholder="Ex.: avisou que volta em fevereiro" />
              </div>
            )}
            <p className="text-xs text-gray-500">
              {pausado
                ? "Ele volta a ficar ativo e as próximas mensalidades seguem o dia escolhido."
                : "Param a cobrança e os lembretes, e mensalidades ainda no prazo são canceladas. As aulas na agenda não mudam."}
            </p>
            <div className="flex gap-3">
              <button type="button" onClick={() => setAberto(false)} className="flex-1 py-3 rounded-xl bg-gray-900 text-gray-400 text-xs font-black uppercase tracking-widest">Cancelar</button>
              <button type="submit" disabled={salvando} className="flex-1 py-3 rounded-xl bg-violet-500 text-white text-xs font-black uppercase tracking-widest disabled:opacity-50">
                {salvando ? "Salvando..." : pausado ? "Confirmar retorno" : "Pausar"}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
