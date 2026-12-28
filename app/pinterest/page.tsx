"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ExternalLink, RefreshCw, Check } from "lucide-react";

type Estado = {
  canalId: string;
  conectado: boolean;
  conta: string | null;
  boardId: string | null;
  boardNome: string | null;
  auto: boolean;
  expiraEm: string | null;
  credenciais: boolean;
  sandbox: boolean;
};
type Pasta = { id: string; nome: string; privacidade: string };
type Rotina = { id: string; horarios: string; frequencia: string; diasSemana: string | null; intervaloDias: number; ativa: boolean };
type Linha = {
  id: string;
  status: string;
  erro?: string | null;
  dataAgendada: string;
  dataPostada?: string | null;
  publicadoId?: string | null;
  video: { produtoNome: string };
  canal: { rede: string };
};

const urlDoPin = (id: string) => `https://www.pinterest.com/pin/${id}/`;
const DIAS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const ROTULO: Record<string, string> = {
  publicado: "Concluído",
  pendente: "Processando no Pinterest…",
  falhou: "Erro",
  em_execucao: "Publicando…",
  agendada: "Na fila",
  pausada: "Pausado (automático desligado)",
  manual: "Manual",
};
const COR: Record<string, string> = {
  publicado: "text-success bg-success/10",
  falhou: "text-coral bg-coral/10",
  pendente: "text-muted bg-line/60",
  em_execucao: "text-cobalt bg-cobalt/10",
  agendada: "text-ink bg-line/60",
  pausada: "text-muted bg-line/60",
};

const fmt = (d?: string | null) =>
  d ? new Date(d).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";

function Tela() {
  const params = useSearchParams();
  const erroUrl = params.get("erro");
  const [st, setSt] = useState<Estado | null>(null);
  const [pastas, setPastas] = useState<Pasta[]>([]);
  const [novaPasta, setNovaPasta] = useState("");
  const [rotina, setRotina] = useState<Rotina | null>(null);
  const [elegiveis, setElegiveis] = useState<number | null>(null);
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [msg, setMsg] = useState("");
  const [ocupado, setOcupado] = useState<string | null>(null);

  const [horarios, setHorarios] = useState("09:00, 18:00");
  const [freq, setFreq] = useState("diaria");
  const [dias, setDias] = useState<number[]>([1, 3, 5]);
  const [intervalo, setIntervalo] = useState(30);

  const carregar = useCallback(async () => {
    const r = await fetch("/api/pinterest");
    const s: Estado = await r.json();
    setSt(s);
    if (s.conectado) {
      fetch("/api/pinterest/pastas")
        .then(async (x) => (x.ok ? setPastas(await x.json()) : setMsg((await x.json()).erro ?? "")))
        .catch(() => {});
    }
    fetch("/api/pinterest/rotina")
      .then((x) => x.json())
      .then((d) => {
        setRotina(d.rotina ?? null);
        setElegiveis(d.elegiveis ?? null);
        if (d.rotina) {
          setHorarios(d.rotina.horarios.split(",").join(", "));
          setFreq(d.rotina.frequencia);
          setIntervalo(d.rotina.intervaloDias);
          if (d.rotina.diasSemana) setDias(d.rotina.diasSemana.split(",").map(Number));
        }
      })
      .catch(() => {});
    fetch("/api/postagens")
      .then((x) => x.json())
      .then((l: Linha[]) => Array.isArray(l) && setLinhas(l.filter((p) => p.canal?.rede === "pinterest")))
      .catch(() => {});
  }, []);

  useEffect(() => {
    carregar();
  }, [carregar]);

  async function chamar(chave: string, url: string, init?: RequestInit) {
    setOcupado(chave);
    setMsg("");
    try {
      const r = await fetch(url, init);
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.erro ?? "Falha na operação");
      return d;
    } catch (e: any) {
      setMsg(e.message ?? "Falha na operação");
      return null;
    } finally {
      setOcupado(null);
    }
  }
  const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  async function escolherPasta(id: string) {
    const p = pastas.find((x) => x.id === id);
    if (!p) return;
    if (await chamar("pasta", "/api/pinterest", json("PATCH", { boardId: p.id, boardNome: p.nome }))) {
      setSt((s) => (s ? { ...s, boardId: p.id, boardNome: p.nome } : s));
    }
  }
  async function criarPasta() {
    if (!novaPasta.trim()) return;
    const p = await chamar("criar", "/api/pinterest/pastas", json("POST", { nome: novaPasta }));
    if (p) {
      setNovaPasta("");
      setPastas((l) => [...l, p]);
      await chamar("pasta", "/api/pinterest", json("PATCH", { boardId: p.id, boardNome: p.nome }));
      setSt((s) => (s ? { ...s, boardId: p.id, boardNome: p.nome } : s));
    }
  }
  async function alternarAuto() {
    if (!st) return;
    const novo = !st.auto;
    if (await chamar("auto", "/api/pinterest", json("PATCH", { auto: novo }))) setSt({ ...st, auto: novo });
  }
  async function salvarRotina() {
    const lista = horarios.split(/[,\s]+/).filter(Boolean);
    const r = await chamar("rotina", "/api/pinterest/rotina", json("POST", { horarios: lista, frequencia: freq, diasSemana: dias, intervaloDias: intervalo }));
    if (r) {
      setMsg("Rotina salva.");
      carregar();
    }
  }
  async function pausarRotina(ativa: boolean) {
    if (!rotina) return;
    if (await chamar("rotina", `/api/rotinas/${rotina.id}`, json("PATCH", { ativa }))) setRotina({ ...rotina, ativa });
  }
  async function apagarRotina() {
    if (await chamar("rotina", "/api/pinterest/rotina", { method: "DELETE" })) {
      setRotina(null);
      setElegiveis(null);
    }
  }
  async function republicar(id: string) {
    const r = await chamar(`re-${id}`, "/api/pinterest/republicar", json("POST", { postagemId: id }));
    if (r?.estado === "falhou") setMsg(r.erro ?? "Falhou de novo");
    carregar();
  }
  async function desconectar() {
    if (!confirm("Desconectar o Pinterest? Os tokens guardados serão apagados.")) return;
    if (await chamar("desc", "/api/pinterest/desconectar", { method: "POST" })) carregar();
  }

  if (!st) return <p className="text-sm text-muted">Carregando…</p>;

  const mostraDias = freq === "semanal" || freq === "personalizada";

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold">Pinterest</h1>
        <p className="mt-1 text-muted">Publica Pins de foto e de vídeo dos seus produtos, com título, descrição, hashtags e o link de afiliado.</p>
      </div>

      {(erroUrl || msg) && <div className="rounded-md bg-coral/10 px-3 py-2 text-sm text-coral">{erroUrl || msg}</div>}

      <section className="rounded-md border border-line p-4">
        <h2 className="font-bold">1. Conta</h2>
        {st.conectado ? (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-2 text-sm">
              <span className="flex items-center gap-1 rounded-md bg-success/10 px-2 py-1 text-xs font-semibold text-success"><Check size={12} /> Conectado</span>
              {st.conta}
            </p>
            <div className="flex gap-2">
              <a href="/api/auth/pinterest" className="rounded-md border border-line px-3 py-1.5 text-xs font-semibold">Reconectar</a>
              <button onClick={desconectar} className="rounded-md border border-line px-3 py-1.5 text-xs font-semibold text-coral">Desconectar</button>
            </div>
          </div>
        ) : (
          <div className="mt-2">
            {!st.credenciais && (
              <p className="mb-2 rounded-md bg-cobalt/10 px-3 py-2 text-xs text-cobalt">
                Faltam PINTEREST_APP_ID e PINTEREST_APP_SECRET na Vercel (veja o passo a passo no README).
              </p>
            )}
            <a href="/api/auth/pinterest" className="inline-block rounded-md bg-ink px-4 py-2 text-sm font-semibold text-paper">Conectar com o Pinterest</a>
            <p className="mt-2 text-xs text-muted">Você autoriza no site do Pinterest. O app nunca vê sua senha.</p>
          </div>
        )}
        {st.sandbox && <p className="mt-2 text-xs text-muted">Modo de testes (sandbox) ligado: os Pins só aparecem para você.</p>}
      </section>

      {st.conectado && (
        <>
          <section className="rounded-md border border-line p-4">
            <h2 className="font-bold">2. Pasta (Board) onde os Pins vão</h2>
            <select
              value={st.boardId ?? ""}
              onChange={(e) => escolherPasta(e.target.value)}
              className="mt-2 w-full rounded-md border border-line px-3 py-2 text-sm"
            >
              <option value="">{pastas.length ? "Escolha uma pasta…" : "Nenhuma pasta encontrada"}</option>
              {pastas.map((p) => (
                <option key={p.id} value={p.id}>{p.nome}{p.privacidade !== "PUBLIC" ? " (privada)" : ""}</option>
              ))}
              {st.boardId && !pastas.some((p) => p.id === st.boardId) && <option value={st.boardId}>{st.boardNome ?? st.boardId}</option>}
            </select>
            <div className="mt-2 flex gap-2">
              <input
                value={novaPasta}
                onChange={(e) => setNovaPasta(e.target.value)}
                placeholder="Ou crie uma pasta nova"
                className="flex-1 rounded-md border border-line px-3 py-2 text-sm outline-none focus:border-cobalt"
              />
              <button onClick={criarPasta} disabled={ocupado === "criar"} className="rounded-md bg-ink px-3 py-2 text-sm font-semibold text-paper disabled:opacity-50">Criar</button>
            </div>
          </section>

          <section className="rounded-md border border-line p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="font-bold">3. Publicação automática</h2>
                <p className="mt-1 text-xs text-muted">Desligada, a rotina e a Agenda não publicam no Pinterest. Postar na mão continua funcionando.</p>
              </div>
              <button
                onClick={alternarAuto}
                className={`shrink-0 rounded-md px-3 py-1.5 text-xs font-semibold ${st.auto ? "bg-success/10 text-success" : "bg-line/60 text-muted"}`}
              >
                {st.auto ? "Ligada" : "Desligada"}
              </button>
            </div>

            <div className="mt-4 space-y-3 border-t border-line pt-4">
              <p className="text-sm font-semibold">Horários e frequência</p>
              <div>
                <label className="text-xs font-semibold text-muted">Horários (Brasília), separados por vírgula</label>
                <input value={horarios} onChange={(e) => setHorarios(e.target.value)} placeholder="09:00, 18:00" className="mt-1 w-full rounded-md border border-line px-3 py-2 text-sm outline-none focus:border-cobalt" />
              </div>
              <div className="flex flex-wrap gap-3">
                <div>
                  <label className="text-xs font-semibold text-muted">Frequência</label>
                  <select value={freq} onChange={(e) => setFreq(e.target.value)} className="mt-1 block rounded-md border border-line px-2 py-2 text-sm">
                    <option value="diaria">Todo dia</option>
                    <option value="semanal">Dias da semana</option>
                    <option value="quinzenal">A cada 15 dias</option>
                    <option value="mensal">Uma vez por mês</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-semibold text-muted">Repetir o mesmo produto após (dias)</label>
                  <input type="number" min={1} max={365} value={intervalo} onChange={(e) => setIntervalo(Number(e.target.value))} className="mt-1 block w-28 rounded-md border border-line px-2 py-2 text-sm" />
                </div>
              </div>
              {mostraDias && (
                <div className="flex flex-wrap gap-1.5">
                  {DIAS.map((d, i) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setDias((a) => (a.includes(i) ? a.filter((x) => x !== i) : [...a, i]))}
                      className={`rounded-md border px-2.5 py-1 text-xs font-semibold ${dias.includes(i) ? "border-cobalt bg-cobalt/10 text-cobalt" : "border-line text-muted"}`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              )}
              <p className="text-xs text-muted">
                A rotina publica primeiro os produtos que ainda não foram pro Pinterest e, depois, repete os mais antigos. Usa o vídeo do produto; sem vídeo, usa a foto principal.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button onClick={salvarRotina} disabled={ocupado === "rotina"} className="rounded-md bg-cobalt px-4 py-2 text-sm font-semibold text-paper disabled:opacity-50">
                  {rotina ? "Atualizar rotina" : "Criar rotina"}
                </button>
                {rotina && (
                  <>
                    <button onClick={() => pausarRotina(!rotina.ativa)} className="rounded-md border border-line px-3 py-2 text-xs font-semibold">
                      {rotina.ativa ? "Pausar rotina" : "Retomar rotina"}
                    </button>
                    <button onClick={apagarRotina} className="rounded-md border border-line px-3 py-2 text-xs font-semibold text-coral">Excluir rotina</button>
                  </>
                )}
              </div>
              {rotina && (
                <p className="text-xs text-muted">
                  {rotina.ativa ? "Rotina ativa" : "Rotina pausada"} · {elegiveis ?? "?"} produto(s) prontos para publicar agora
                </p>
              )}
            </div>
          </section>
        </>
      )}

      <section>
        <div className="flex items-center justify-between">
          <h2 className="font-bold">Histórico do Pinterest</h2>
          <button onClick={carregar} className="flex items-center gap-1 text-xs text-muted"><RefreshCw size={12} /> Atualizar</button>
        </div>
        {linhas.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Nenhum Pin ainda. Publique pela tela Postar escolhendo o canal Pinterest, ou crie a rotina acima.</p>
        ) : (
          <ul className="mt-3 divide-y divide-line rounded-md border border-line">
            {linhas.map((p) => (
              <li key={p.id} className="px-3 py-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{p.video.produtoNome}</p>
                    <p className="text-xs text-muted">{fmt(p.dataPostada ?? p.dataAgendada)}</p>
                  </div>
                  <span className={`shrink-0 rounded-md px-2 py-1 text-xs font-semibold ${COR[p.status] ?? "bg-line/60 text-muted"}`}>{ROTULO[p.status] ?? p.status}</span>
                </div>
                {p.erro && <p className="mt-1 text-xs text-coral">{p.erro}</p>}
                <div className="mt-2 flex gap-2">
                  {p.status === "publicado" && p.publicadoId && (
                    <a href={urlDoPin(p.publicadoId)} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs font-semibold text-cobalt">
                      Ver Pin <ExternalLink size={12} />
                    </a>
                  )}
                  {(p.status === "falhou" || p.status === "pausada") && (
                    <button onClick={() => republicar(p.id)} disabled={ocupado === `re-${p.id}`} className="rounded-md border border-line px-2.5 py-1 text-xs font-semibold disabled:opacity-50">
                      {ocupado === `re-${p.id}` ? "Publicando…" : "Publicar de novo"}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default function PinterestPage() {
  return (
    <Suspense fallback={<p className="text-sm text-muted">Carregando…</p>}>
      <Tela />
    </Suspense>
  );
}
