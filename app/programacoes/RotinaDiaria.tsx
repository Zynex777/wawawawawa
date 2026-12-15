"use client";

import { useEffect, useState } from "react";
import { nomeCanal } from "@/lib/canais-meta";

type Canal = { id: string; rede: string; conectado: boolean; suporte: string };
type Rotina = {
  id: string;
  redes: string;
  horarios: string;
  intervaloDias: number;
  ativa: boolean;
  redesInfo: { rede: string; elegiveis: number }[];
};

// Espalha N horários entre 09:00 e 21:00
function gerarHorarios(n: number): string[] {
  if (n <= 1) return ["12:00"];
  return Array.from({ length: n }, (_, i) => {
    const h = 9 + (i * 12) / (n - 1);
    let hh = Math.floor(h);
    let mm = Math.round(((h - hh) * 60) / 5) * 5;
    if (mm === 60) {
      hh += 1;
      mm = 0;
    }
    return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  });
}

export default function RotinaDiaria() {
  const [canais, setCanais] = useState<Canal[]>([]);
  const [rotinas, setRotinas] = useState<Rotina[]>([]);
  const [redes, setRedes] = useState<string[]>([]);
  const [porDia, setPorDia] = useState(5);
  const [horarios, setHorarios] = useState(gerarHorarios(5).join(", "));
  const [intervalo, setIntervalo] = useState(20);
  const [previa, setPrevia] = useState<{ rede: string; elegiveis: number }[]>([]);
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);

  async function carregar() {
    const [c, r] = await Promise.all([
      fetch("/api/canais").then((x) => x.json()),
      fetch("/api/rotinas").then((x) => x.json()),
    ]);
    setCanais(c.filter((x: Canal) => x.conectado && x.suporte === "automatico"));
    setRotinas(Array.isArray(r) ? r : []);
  }
  useEffect(() => {
    carregar();
  }, []);

  useEffect(() => {
    if (redes.length === 0) {
      setPrevia([]);
      return;
    }
    fetch(`/api/rotinas/previa?redes=${redes.join(",")}&intervalo=${intervalo}`)
      .then((r) => r.json())
      .then((d) => setPrevia(Array.isArray(d) ? d : []))
      .catch(() => setPrevia([]));
  }, [redes, intervalo]);

  function alternarRede(rede: string) {
    setRedes((prev) => (prev.includes(rede) ? prev.filter((r) => r !== rede) : [...prev, rede]));
  }

  const lista = horarios.split(",").map((h) => h.trim()).filter(Boolean);
  const necessarios = lista.length * intervalo;

  async function criar() {
    setErro("");
    const total = lista.length * redes.length;
    const ok = confirm(
      `Ativar a rotina?\n\nTodo dia, às ${lista.join(", ")}, o app vai republicar ${lista.length} vídeo(s) já postado(s) em cada rede ` +
        `(${redes.map(nomeCanal).join(", ")}) — ${total} publicações por dia, sem pedir aprovação.\n\nNada é apagado.`
    );
    if (!ok) return;
    setEnviando(true);
    try {
      const res = await fetch("/api/rotinas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ redes, horarios: lista, intervaloDias: intervalo }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.erro ?? "Não consegui criar a rotina");
      setRedes([]);
      await carregar();
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setEnviando(false);
    }
  }

  async function alternar(id: string, ativa: boolean) {
    await fetch(`/api/rotinas/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ativa }),
    });
    carregar();
  }

  async function excluir(id: string) {
    if (!confirm("Excluir essa rotina? As postagens que ela já fez continuam no Histórico.")) return;
    await fetch(`/api/rotinas/${id}`, { method: "DELETE" });
    carregar();
  }

  return (
    <div className="mt-12 border-t border-line pt-8">
      <h2 className="text-xl font-bold">Rotina diária</h2>
      <p className="mt-1 text-sm text-muted">
        Todo dia o app republica vídeos que já foram postados, escolhendo o que está parado há mais tempo e trocando
        o texto. Só republica o que já saiu antes. Não apaga nada.
      </p>

      <div className="mt-5 space-y-4 rounded-md border border-line p-4">
        <div>
          <p className="text-xs font-semibold text-muted">Redes</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {canais.length === 0 && <p className="text-xs text-muted">Nenhuma rede automática conectada ainda.</p>}
            {canais.map((c) => (
              <button
                key={c.id}
                onClick={() => alternarRede(c.rede)}
                className={`rounded-md border px-3 py-1.5 text-xs font-semibold ${
                  redes.includes(c.rede) ? "border-cobalt bg-cobalt text-paper" : "border-line"
                }`}
              >
                {nomeCanal(c.rede)}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-semibold text-muted">Vídeos por dia (em cada rede)</label>
            <select
              value={porDia}
              onChange={(e) => {
                const n = Number(e.target.value);
                setPorDia(n);
                setHorarios(gerarHorarios(n).join(", "));
              }}
              className="mt-1 w-full rounded-md border border-line px-3 py-2 text-sm"
            >
              {[1, 2, 3, 4, 5, 6, 8, 10].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs font-semibold text-muted">Esperar no mínimo (dias)</label>
            <input
              type="number"
              min={1}
              max={365}
              value={intervalo}
              onChange={(e) => setIntervalo(Math.max(1, Number(e.target.value) || 1))}
              className="mt-1 w-full rounded-md border border-line px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div>
          <label className="text-xs font-semibold text-muted">Horários (fuso de São Paulo)</label>
          <input
            value={horarios}
            onChange={(e) => setHorarios(e.target.value)}
            className="mt-1 w-full rounded-md border border-line px-3 py-2 text-sm"
          />
        </div>

        {previa.length > 0 && (
          <div className="space-y-1 rounded-md bg-line/30 p-3 text-xs">
            <p className="font-semibold">Vídeos prontos pra republicar agora</p>
            {previa.map((p) => (
              <p key={p.rede} className={p.elegiveis === 0 ? "text-coral" : ""}>
                {nomeCanal(p.rede)}: {p.elegiveis} vídeo(s)
                {p.elegiveis < necessarios ? ` — pra manter ${lista.length} por dia com ${intervalo} dias de espera, o ideal são ${necessarios}` : " — suficiente"}
              </p>
            ))}
            <p className="pt-1 text-muted">
              Se faltar vídeo, a rotina posta só os que estiverem liberados. Cada vídeo volta depois que passam os{" "}
              {intervalo} dias.
            </p>
          </div>
        )}

        {erro && <p className="rounded-md bg-coral/10 px-3 py-2 text-xs text-coral">{erro}</p>}

        <button
          onClick={criar}
          disabled={enviando || redes.length === 0 || lista.length === 0}
          className="w-full rounded-md bg-ink py-2.5 text-sm font-semibold text-paper disabled:opacity-40"
        >
          {enviando ? "Ativando…" : "Ativar rotina diária"}
        </button>
      </div>

      {rotinas.length > 0 && (
        <div className="mt-5 divide-y divide-line border-y border-line">
          {rotinas.map((r) => (
            <div key={r.id} className="space-y-2 py-4">
              <p className="text-sm font-semibold">
                {r.redes.split(",").map(nomeCanal).join(", ")}{" "}
                <span className={r.ativa ? "text-success" : "text-muted"}>· {r.ativa ? "ativa" : "pausada"}</span>
              </p>
              <p className="text-xs text-muted">
                {r.horarios.split(",").length} por dia às {r.horarios.replace(/,/g, ", ")} · espera {r.intervaloDias} dias
              </p>
              <p className="text-xs">
                {r.redesInfo.map((i) => `${nomeCanal(i.rede)}: ${i.elegiveis} liberado(s)`).join(" · ")}
              </p>
              <div className="flex gap-2 pt-1">
                <button onClick={() => alternar(r.id, !r.ativa)} className="rounded-md border border-line px-3 py-1.5 text-xs font-semibold">
                  {r.ativa ? "Pausar" : "Retomar"}
                </button>
                <button onClick={() => excluir(r.id)} className="rounded-md px-3 py-1.5 text-xs font-semibold text-coral">
                  Excluir
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
