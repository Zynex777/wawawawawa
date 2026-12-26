"use client";

import Link from "next/link";
import { useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useApp } from "@/components/store";
import { Send, Film, ExternalLink, Share2, Folder, ChevronLeft } from "lucide-react";
import { gerarTexto, escolherModelo } from "@/lib/textos";

function nFotos(v: { urlImagem?: string | null; detalhes?: string | null }): number {
  let lista: string[] = [];
  try {
    const d = v.detalhes ? JSON.parse(v.detalhes) : {};
    if (Array.isArray(d.imagens)) lista = d.imagens;
  } catch {}
  return Math.min(5, new Set([v.urlImagem, ...lista].filter(Boolean)).size) || 1;
}

async function compartilhar(v: { produtoNome: string; urlArquivo?: string | null; urlImagem?: string | null; linkAfiliado: string; detalhes?: string | null }) {
  const midia = v.urlArquivo ?? v.urlImagem;
  const texto = gerarTexto(v, escolherModelo(null), 2000) ?? `${v.produtoNome}\n\n🔗 Link de afiliado\n${v.linkAfiliado}`;

  try {
    if (midia && navigator.share) {
      const blob = await (await fetch(midia)).blob();
      const ext = v.urlArquivo ? "mp4" : "jpg";
      const file = new File([blob], `${v.produtoNome.slice(0, 40).replace(/[^a-zA-Z0-9 ]/g, "")}.${ext}`, { type: blob.type || (v.urlArquivo ? "video/mp4" : "image/jpeg") });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], text: texto });
        return;
      }
    }
    if (navigator.share) {
      await navigator.share({ text: texto });
      return;
    }
    await navigator.clipboard.writeText(texto);
    alert("Texto copiado. Este celular não permite compartilhar arquivos daqui.");
  } catch (e: any) {
    if (e?.name === "AbortError") return; // usuário cancelou
    // Falhou ao baixar a mídia (ex.: site de origem bloqueia): manda só o texto
    try {
      await navigator.clipboard.writeText(texto);
      alert("Não consegui anexar a foto aqui. O texto foi copiado — baixe a foto pela galeria do produto.");
    } catch {
      alert("Não consegui compartilhar. Tenta de novo.");
    }
  }
}

function VideosConteudo() {
  const params = useSearchParams();
  const pasta = params.get("pasta");
  const { videos, lojas, recarregar } = useApp();
  const [gerandoId, setGerandoId] = useState<string | null>(null);
  const [duracao, setDuracao] = useState(15);

  async function gerarVideo(id: string) {
    setGerandoId(id);
    try {
      const res = await fetch("/api/videos/gerar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ videoId: id, duracao }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.erro ?? "Não consegui gerar o vídeo");
      await recarregar();
    } catch (e: any) {
      alert(e.message);
    } finally {
      setGerandoId(null);
    }
  }

  function renderItem(v: (typeof videos)[number]) {
    const loja = lojas.find((l) => l.id === v.lojaId);
    return (
      <div key={v.id} className="flex items-center justify-between gap-4 py-4">
        <div className="flex items-center gap-3">
          {v.urlImagem ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={v.urlImagem} alt="" className="h-12 w-12 shrink-0 rounded-md bg-line object-cover" />
          ) : (
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md bg-line/60">
              <Film size={18} className="text-muted" />
            </span>
          )}
          <div>
            <p className="text-sm font-semibold">{v.produtoNome}</p>
            <p className="text-xs text-muted">
              {v.urlArquivo ? (v.origem === "gerado" ? "vídeo gerado" : "vídeo") : v.urlImagem ? "foto" : "sem mídia"}
              {loja ? "" : ""}
            </p>
            {!v.urlArquivo && v.urlImagem && (
              <div className="mt-1 flex items-center gap-2">
                <select value={duracao} onChange={(e) => setDuracao(Number(e.target.value))} className="rounded-md border border-line px-1.5 py-1 text-xs">
                  {[10, 15, 20, 30, 45, 60].map((s) => <option key={s} value={s}>{s}s</option>)}
                </select>
                <button
                  onClick={() => gerarVideo(v.id)}
                  disabled={gerandoId !== null}
                  className="rounded-md bg-cobalt px-2.5 py-1 text-xs font-semibold text-paper disabled:opacity-50"
                >
                  {gerandoId === v.id ? "Gerando… (até 1 min)" : `Gerar vídeo (${nFotos(v)} foto${nFotos(v) === 1 ? "" : "s"})`}
                </button>
              </div>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button onClick={() => compartilhar(v)} aria-label="Compartilhar foto e texto" className="flex items-center rounded-md border border-line p-1.5 text-cobalt hover:border-ink">
            <Share2 size={14} />
          </button>
          <a href={v.linkAfiliado} target="_blank" rel="noopener noreferrer" aria-label="Abrir página do produto" className="flex items-center rounded-md border border-line p-1.5 text-cobalt hover:border-ink">
            <ExternalLink size={14} />
          </a>
          <Link href={`/postar?video=${v.id}`} className="flex items-center gap-1.5 rounded-md border border-line px-3 py-1.5 text-xs font-semibold hover:border-ink">
            <Send size={14} /> Postar
          </Link>
        </div>
      </div>
    );
  }

  // Ordem das pastas: as principais primeiro, depois as outras lojas em ordem alfabética
  const ordem = ["mercado livre", "shopee", "temu", "shein", "amazon"];
  const pastas = [...lojas].sort((x, y) => {
    const ix = ordem.indexOf(x.nome.toLowerCase());
    const iy = ordem.indexOf(y.nome.toLowerCase());
    if (ix !== -1 || iy !== -1) return (ix === -1 ? 99 : ix) - (iy === -1 ? 99 : iy);
    return x.nome.localeCompare(y.nome);
  });
  const orfaos = videos.filter((v) => !lojas.some((l) => l.id === v.lojaId));

  // Dentro de uma pasta
  if (pasta) {
    const loja = lojas.find((l) => l.id === pasta);
    const nome = pasta === "outras" ? "Outras lojas" : loja?.nome ?? "Pasta";
    const lista = pasta === "outras" ? orfaos : videos.filter((v) => v.lojaId === pasta);
    return (
      <div>
        <Link href="/videos" className="flex items-center gap-1 text-xs font-semibold text-cobalt">
          <ChevronLeft size={14} /> Todas as pastas
        </Link>
        <h1 className="mt-3 text-2xl font-bold">{nome}</h1>
        <p className="mt-1 text-sm text-muted">{lista.length} produto(s)</p>
        {lista.length === 0 ? (
          <div className="mt-8 flex flex-col items-center gap-3 rounded-md border border-dashed border-line py-12 text-center">
            <Folder size={26} className="text-muted" />
            <p className="text-sm text-muted">Nenhum produto nessa pasta ainda.</p>
            <Link href="/produtos/importar" className="rounded-md bg-ink px-4 py-2 text-sm font-semibold text-paper">
              Importar produto
            </Link>
          </div>
        ) : (
          <div className="mt-4 divide-y divide-line border-y border-line">{lista.map((v) => renderItem(v))}</div>
        )}
      </div>
    );
  }

  // Tela das pastas
  return (
    <div>
      <h1 className="text-2xl font-bold">Vídeos</h1>
      <p className="mt-1 text-muted">Uma pasta por loja. Toque numa pasta pra ver os produtos dela.</p>
      <Link href="/repostagem" className="mt-1 inline-block text-sm font-semibold text-cobalt">Central de Repostagem →</Link>

      <div className="mt-6 grid grid-cols-2 gap-3">
        {pastas.map((loja) => {
          const total = videos.filter((v) => v.lojaId === loja.id).length;
          return (
            <Link
              key={loja.id}
              href={`/videos?pasta=${loja.id}`}
              className="flex flex-col gap-3 rounded-md border border-line p-4 hover:border-ink"
            >
              <Folder size={28} className={total > 0 ? "text-cobalt" : "text-muted"} />
              <div>
                <p className="text-sm font-bold">{loja.nome}</p>
                <p className="text-xs text-muted">{total === 0 ? "vazia" : `${total} produto(s)`}</p>
              </div>
            </Link>
          );
        })}
        {orfaos.length > 0 && (
          <Link href="/videos?pasta=outras" className="flex flex-col gap-3 rounded-md border border-line p-4 hover:border-ink">
            <Folder size={28} className="text-cobalt" />
            <div>
              <p className="text-sm font-bold">Outras lojas</p>
              <p className="text-xs text-muted">{orfaos.length} produto(s)</p>
            </div>
          </Link>
        )}
      </div>

      {videos.length === 0 && (
        <div className="mt-8 flex flex-col items-center gap-3 rounded-md border border-dashed border-line py-10 text-center">
          <Film size={26} className="text-muted" />
          <p className="text-sm text-muted">Nenhum produto ainda. Importe um pra ele aparecer na pasta da loja.</p>
          <Link href="/produtos/importar" className="rounded-md bg-ink px-4 py-2 text-sm font-semibold text-paper">
            Importar produto
          </Link>
        </div>
      )}
    </div>
  );
}

export default function Videos() {
  return (
    <Suspense fallback={null}>
      <VideosConteudo />
    </Suspense>
  );
}
