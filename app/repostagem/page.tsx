"use client";

import { useEffect, useState } from "react";
import { nomeCanal } from "@/lib/canais-meta";

const REDES = ["facebook", "instagram", "telegram", "threads"];
const DIAS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const METODO: Record<string, string> = {
  "repost-nativo": "repost nativo",
  copia: "cópia da mensagem",
  "novo-envio": "novo envio do arquivo",
  aguardando: "aguardando",
};
const FREQUENCIAS = [
  { v: "diaria", t: "Todos os dias" },
  { v: "semanal", t: "Toda semana" },
  { v: "quinzenal", t: "A cada 15 dias" },
  { v: "mensal", t: "Todo mês" },
  { v: "personalizada", t: "Dias da semana que eu escolher" },
];

type Item = {
  id: string;
  produtoNome: string;
  urlImagem: string | null;
  temVideo: boolean;
  redes: Record<string, { ultimo: string; total: number; temId: boolean }>;
  ultimaLegenda: string | null;
};
type Relatorio = {
  resumo: Record<string, { concluidas: number; falhas: number; pendentes: number }>;
  recentes: { id: string; rede: string; produto: string; status: string; metodo: string | null; erro: string | null; quando: string }[];
};
type Rotina = {
  id: string;
  redes: string;
  horarios: string;
  intervaloDias: number;
  frequencia: string;
  diasSemana: string | null;
  diaDoMes: number | null;
  ativa: boolean;
  videosIds: string | null;
  redesInfo: { rede: string; elegiveis: number }[];
};

const dataCurta = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });

function descreverFrequencia(r: Rotina) {
  const dias = (r.diasSemana ?? "").split(",").filter(Boolean).map((d) => DIAS[Number(d)]).join(", ");
  if (r.frequencia === "semanal") return `toda semana (${dias})`;
  if (r.frequencia === "personalizada") return `às ${dias}`;
  if (r.frequencia === "quinzenal") return "a cada 15 dias";
  if (r.frequencia === "mensal") return `todo dia ${r.diaDoMes} do mês`;
  return "todos os dias";
}

export default function CentralRepostagem() {
  const [conectados, setConectados] = useState<string[]>([]);
  const [videos, setVideos] = useState<Item[]>([]);
  const [relatorio, setRelatorio] = useState<Relatorio | null>(null);
  const [rotinas, setRotinas] = useState<Rotina[]>([]);
  const [redes, setRedes] = useState<string[]>([]);
  const [modoThreads, setModoThreads] = useState("nativo");
  const [modoTelegram, setModoTelegram] = useState("copia");
  const [sel, setSel] = useState<string[]>([]);
  const [editar, setEditar] = useState(false);
  const [legendas, setLegendas] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);

  // programação automática
  const [frequencia, setFrequencia] = useState("diaria");
  const [diasSemana, setDiasSemana] = useState<number[]>([]);
  const [diaDoMes, setDiaDoMes] = useState(1);
  const [horarios, setHorarios] = useState("09:00, 19:00");
  const [intervalo, setIntervalo] = useState(1);
  const [legendaModo, setLegendaModo] = useState("nova");
  const [soSelecionados, setSoSelecionados] = useState(false);

  async function carregar() {
    const [c, g, r] = await Promise.all([
      fetch("/api/canais").then((x) => x.json()),
      fetch("/api/repostagem").then((x) => x.json()),
      fetch("/api/rotinas").then((x) => x.json()),
    ]);
    setConectados(c.filter((x: any) => x.conectado && x.suporte === "automatico" && REDES.includes(x.rede)).map((x: any) => x.rede));
    setVideos(g.videos ?? []);
    setRelatorio(g.relatorio ?? null);
    setRotinas(Array.isArray(r) ? r.filter((x: Rotina) => x.redes.split(",").some((rr) => REDES.includes(rr))) : []);
  }
  useEffect(() => {
    carregar();
  }, []);

  const alternar = (lista: string[], valor: string) => (lista.includes(valor) ? lista.filter((x) => x !== valor) : [...lista, valor]);

  // Só mostra vídeos já publicados em pelo menos uma das redes escolhidas
  const visiveis = videos.filter((v) => redes.length === 0 || redes.some((r) => v.redes[r]));

  async function repostarAgora() {
    setErro("");
    setMsg("");
    const editadas: Record<string, string> = {};
    if (editar) for (const id of sel) if (legendas[id] && legendas[id] !== videos.find((v) => v.id === id)?.ultimaLegenda) editadas[id] = legendas[id];
    if (
      !confirm(
        `Repostar agora ${sel.length} vídeo(s) em ${redes.map(nomeCanal).join(", ")}?\n\n` +
          `Threads: ${modoThreads === "nativo" ? "repost nativo" : "post novo"}. Telegram: ${modoTelegram === "copia" ? "cópia da mensagem" : "novo envio"}. ` +
          `Facebook e Instagram: o arquivo guardado é publicado de novo.`
      )
    )
      return;
    setOcupado(true);
    try {
      const res = await fetch("/api/repostagem/agora", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmar: true, videoIds: sel, redes, modoThreads, modoTelegram, legendas: editadas }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.erro ?? "Não consegui repostar");
      const ign = d.ignorados?.length ? ` ${d.ignorados.length} ignorado(s): ${d.ignorados.map((i: any) => `${i.produto} (${nomeCanal(i.rede)}: ${i.motivo})`).join("; ")}.` : "";
      setMsg(`${d.criadas} repostagem(ns) criada(s): ${d.executadasAgora} enviada(s) agora, ${d.naFila} na fila (sai em até 10 minutos).${ign}`);
      setSel([]);
      await carregar();
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setOcupado(false);
    }
  }

  async function ativar() {
    setErro("");
    setMsg("");
    const lista = horarios.split(",").map((h) => h.trim()).filter(Boolean);
    if (
      !confirm(
        `Ativar a repostagem automática?\n\n${FREQUENCIAS.find((f) => f.v === frequencia)?.t}, às ${lista.join(", ")}, em ${redes.map(nomeCanal).join(", ")}.\n` +
          `Vídeos: ${soSelecionados ? `os ${sel.length} escolhidos` : "todos os já publicados"}. Espera mínima: ${intervalo} dia(s).\n\nSai sozinho, sem pedir aprovação. Nada é apagado.`
      )
    )
      return;
    setOcupado(true);
    try {
      const res = await fetch("/api/rotinas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          redes,
          horarios: lista,
          intervaloDias: intervalo,
          frequencia,
          diasSemana,
          diaDoMes,
          videosIds: soSelecionados ? sel : [],
          modoThreads,
          modoTelegram,
          legendaModo,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.erro ?? "Não consegui ativar");
      setMsg("Repostagem automática ativada.");
      await carregar();
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setOcupado(false);
    }
  }

  async function recuperarIds() {
    setErro("");
    setMsg("");
    setOcupado(true);
    try {
      const res = await fetch("/api/repostagem/recuperar-ids", { method: "POST" });
      const d = await res.json();
      if (!res.ok) throw new Error(d.erro ?? "Falha");
      setMsg(`Threads: ${d.recuperadas} de ${d.semId} publicação(ões) antigas liberadas pro repost nativo.`);
      await carregar();
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setOcupado(false);
    }
  }

  async function mudar(id: string, ativa: boolean) {
    await fetch(`/api/rotinas/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ativa }) });
    carregar();
  }
  async function excluir(id: string) {
    if (!confirm("Excluir essa programação? O que ela já repostou continua no Histórico.")) return;
    await fetch(`/api/rotinas/${id}`, { method: "DELETE" });
    carregar();
  }

  const campo = "mt-1 w-full rounded-md border border-line px-3 py-2 text-sm";
  const podeAtivar = redes.length > 0 && (frequencia !== "semanal" && frequencia !== "personalizada" ? true : diasSemana.length > 0) && (!soSelecionados || sel.length > 0);

  return (
    <div>
      <h1 className="text-2xl font-bold">Central de Repostagem Automática</h1>
      <p className="mt-1 text-sm text-muted">
        Reposta o que já foi publicado, sem enviar o vídeo de novo quando a rede permite. <b>Threads:</b> repost nativo.{" "}
        <b>Telegram:</b> cópia da mensagem. <b>Facebook e Instagram:</b> não têm repost pela API, então o app publica de novo o
        arquivo guardado. Nada sai sem a sua confirmação.
      </p>

      {msg && <p className="mt-4 rounded-md bg-success/10 px-3 py-2 text-xs text-success">{msg}</p>}
      {erro && <p className="mt-4 rounded-md bg-coral/10 px-3 py-2 text-xs text-coral">{erro}</p>}

      <h2 className="mt-8 font-bold">1. Redes</h2>
      <div className="mt-2 flex flex-wrap gap-2">
        {REDES.map((r) => (
          <button
            key={r}
            disabled={!conectados.includes(r)}
            onClick={() => setRedes(alternar(redes, r))}
            className={`rounded-md border px-3 py-1.5 text-xs font-semibold disabled:opacity-40 ${redes.includes(r) ? "border-cobalt bg-cobalt text-paper" : "border-line"}`}
          >
            {nomeCanal(r)}
            {!conectados.includes(r) ? " (não conectado)" : ""}
          </button>
        ))}
      </div>
      {redes.includes("threads") && (
        <div className="mt-3">
          <label className="text-xs font-semibold text-muted">Threads</label>
          <select value={modoThreads} onChange={(e) => setModoThreads(e.target.value)} className={campo}>
            <option value="nativo">Repost nativo (aparece na aba Reposts, legenda igual)</option>
            <option value="novo">Post novo (volta ao feed, pode ter legenda nova)</option>
          </select>
          <button onClick={recuperarIds} disabled={ocupado} className="mt-1 text-xs font-semibold text-cobalt">
            Liberar o repost nativo nas publicações antigas do Threads
          </button>
        </div>
      )}
      {redes.includes("telegram") && (
        <div className="mt-3">
          <label className="text-xs font-semibold text-muted">Telegram</label>
          <select value={modoTelegram} onChange={(e) => setModoTelegram(e.target.value)} className={campo}>
            <option value="copia">Copiar a mensagem (não reenvia o arquivo)</option>
            <option value="novo">Enviar de novo</option>
          </select>
          <p className="mt-1 text-xs text-muted">A cópia só vale pra mensagens postadas depois da atualização; as antigas são reenviadas.</p>
        </div>
      )}

      <h2 className="mt-8 font-bold">2. Vídeos já publicados</h2>
      <div className="mt-1 flex items-center justify-between">
        <p className="text-xs text-muted">{visiveis.length} vídeo(s) · {sel.length} selecionado(s)</p>
        <button onClick={() => setSel(sel.length === visiveis.length ? [] : visiveis.map((v) => v.id))} className="text-xs font-semibold text-cobalt">
          {sel.length === visiveis.length && visiveis.length > 0 ? "Limpar" : "Selecionar todos"}
        </button>
      </div>
      {visiveis.length === 0 && <p className="mt-3 text-sm text-muted">Nenhum vídeo publicado nessas redes ainda.</p>}
      <div className="mt-2 divide-y divide-line border-y border-line">
        {visiveis.map((v) => (
          <div key={v.id} className="py-3">
            <label className="flex items-start gap-3">
              <input type="checkbox" checked={sel.includes(v.id)} onChange={() => setSel(alternar(sel, v.id))} className="mt-1" />
              {v.urlImagem ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={v.urlImagem} alt="" className="h-11 w-11 shrink-0 rounded-md bg-line object-cover" />
              ) : (
                <span className="h-11 w-11 shrink-0 rounded-md bg-line/60" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">{v.produtoNome}</span>
                <span className="mt-0.5 block text-xs text-muted">
                  {Object.entries(v.redes).map(([r, i]) => `${nomeCanal(r)} ${dataCurta(i.ultimo)}${i.temId ? " ✓" : ""}`).join(" · ")}
                </span>
              </span>
            </label>
            {editar && sel.includes(v.id) && (
              <textarea
                value={legendas[v.id] ?? v.ultimaLegenda ?? ""}
                onChange={(e) => setLegendas({ ...legendas, [v.id]: e.target.value })}
                rows={4}
                className="mt-2 w-full rounded-md border border-line px-3 py-2 text-xs"
              />
            )}
          </div>
        ))}
      </div>
      <p className="mt-1 text-xs text-muted">✓ = a rede guardou o identificador, então dá pra repostar sem reenviar.</p>

      <label className="mt-3 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={editar} onChange={(e) => setEditar(e.target.checked)} />
        Editar a legenda antes de repostar (o link de afiliado precisa continuar nela)
      </label>
      <button
        onClick={repostarAgora}
        disabled={ocupado || sel.length === 0 || redes.length === 0}
        className="mt-3 w-full rounded-md bg-ink py-2.5 text-sm font-semibold text-paper disabled:opacity-40"
      >
        {ocupado ? "Enviando…" : `Repostar agora (${sel.length} vídeo(s) × ${redes.length} rede(s))`}
      </button>

      <h2 className="mt-10 font-bold">3. Repostagem automática</h2>
      <div className="mt-2 space-y-3 rounded-md border border-line p-4">
        <div>
          <label className="text-xs font-semibold text-muted">Frequência</label>
          <select value={frequencia} onChange={(e) => setFrequencia(e.target.value)} className={campo}>
            {FREQUENCIAS.map((f) => <option key={f.v} value={f.v}>{f.t}</option>)}
          </select>
        </div>
        {(frequencia === "semanal" || frequencia === "personalizada") && (
          <div className="flex flex-wrap gap-2">
            {DIAS.map((d, i) => (
              <button key={d} onClick={() => setDiasSemana(alternar(diasSemana.map(String), String(i)).map(Number))} className={`rounded-md border px-2.5 py-1 text-xs font-semibold ${diasSemana.includes(i) ? "border-cobalt bg-cobalt text-paper" : "border-line"}`}>
                {d}
              </button>
            ))}
          </div>
        )}
        {frequencia === "mensal" && (
          <div>
            <label className="text-xs font-semibold text-muted">Dia do mês</label>
            <input type="number" min={1} max={31} value={diaDoMes} onChange={(e) => setDiaDoMes(Number(e.target.value))} className={campo} />
          </div>
        )}
        <div>
          <label className="text-xs font-semibold text-muted">Horários (São Paulo)</label>
          <input value={horarios} onChange={(e) => setHorarios(e.target.value)} className={campo} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-semibold text-muted">Esperar no mínimo (dias)</label>
            <input type="number" min={1} max={365} value={intervalo} onChange={(e) => setIntervalo(Math.max(1, Number(e.target.value) || 1))} className={campo} />
          </div>
          <div>
            <label className="text-xs font-semibold text-muted">Legenda</label>
            <select value={legendaModo} onChange={(e) => setLegendaModo(e.target.value)} className={campo}>
              <option value="nova">Texto novo a cada vez</option>
              <option value="mesma">Manter a última legenda</option>
            </select>
          </div>
        </div>
        <p className="text-xs text-muted">Com 1 dia de espera, o que foi postado hoje já fica liberado amanhã.</p>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={soSelecionados} onChange={(e) => setSoSelecionados(e.target.checked)} />
          Só os vídeos que selecionei acima (senão, todos os já publicados)
        </label>
        <button
          onClick={ativar}
          disabled={ocupado || !podeAtivar}
          className="w-full rounded-md bg-success py-2.5 text-sm font-semibold text-paper disabled:opacity-40"
        >
          ATIVAR REPOSTAGEM AUTOMÁTICA
        </button>
      </div>

      {rotinas.length > 0 && (
        <div className="mt-4 divide-y divide-line border-y border-line">
          {rotinas.map((r) => (
            <div key={r.id} className="space-y-1 py-3">
              <p className="text-sm font-semibold">
                {r.redes.split(",").map(nomeCanal).join(", ")} <span className={r.ativa ? "text-success" : "text-muted"}>· {r.ativa ? "ativa" : "pausada"}</span>
              </p>
              <p className="text-xs text-muted">
                {descreverFrequencia(r)} · {r.horarios.replace(/,/g, ", ")} · espera {r.intervaloDias} dia(s) · {r.videosIds ? `${r.videosIds.split(",").length} vídeo(s) escolhidos` : "todos os já publicados"}
              </p>
              <p className="text-xs">{r.redesInfo.map((i) => `${nomeCanal(i.rede)}: ${i.elegiveis} liberado(s) hoje`).join(" · ")}</p>
              <div className="flex gap-2 pt-1">
                <button onClick={() => mudar(r.id, !r.ativa)} className="rounded-md border border-line px-3 py-1.5 text-xs font-semibold">
                  {r.ativa ? "PAUSAR REPOSTAGEM" : "Retomar"}
                </button>
                <button onClick={() => excluir(r.id)} className="rounded-md px-3 py-1.5 text-xs font-semibold text-coral">Excluir</button>
              </div>
            </div>
          ))}
        </div>
      )}

      <h2 className="mt-10 font-bold">Relatório (últimos 30 dias)</h2>
      {!relatorio || Object.keys(relatorio.resumo).length === 0 ? (
        <p className="mt-2 text-sm text-muted">Nenhuma repostagem ainda.</p>
      ) : (
        <>
          <div className="mt-2 space-y-1 text-xs">
            {Object.entries(relatorio.resumo).map(([r, n]) => (
              <p key={r}>
                <b>{nomeCanal(r)}</b>: {n.concluidas} concluída(s) · <span className={n.falhas ? "text-coral" : ""}>{n.falhas} com falha</span> · {n.pendentes} pendente(s)
              </p>
            ))}
          </div>
          <div className="mt-3 divide-y divide-line border-y border-line">
            {relatorio.recentes.map((a) => (
              <div key={a.id} className="py-2 text-xs">
                <p className="font-semibold">{a.produto}</p>
                <p className="text-muted">
                  {nomeCanal(a.rede)} · {new Date(a.quando).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} ·{" "}
                  {a.status === "publicado" ? "concluída" : a.status === "falhou" ? "falhou" : a.status} · {METODO[a.metodo ?? ""] ?? a.metodo ?? "—"}
                </p>
                {a.erro && <p className={a.status === "falhou" ? "text-coral" : "text-muted"}>{a.erro}</p>}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
