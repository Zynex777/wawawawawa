"use client";

import Link from "next/link";
import { useState } from "react";
import { useApp } from "@/components/store";
import { Send, Film, ExternalLink, Share2 } from "lucide-react";
import { gerarTexto, escolherModelo } from "@/lib/textos";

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

export default function Videos() {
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

  if (videos.length === 0) {
    return (
      <div>
        <h1 className="text-2xl font-bold">Vídeos</h1>
        <div className="mt-10 flex flex-col items-center gap-3 rounded-md border border-dashed border-line py-16 text-center">
          <Film size={28} className="text-muted" />
          <p className="text-sm text-muted">Nenhum vídeo ainda. Importe um produto pra começar.</p>
          <Link href="/produtos/importar" className="mt-2 rounded-md bg-ink px-4 py-2 text-sm font-semibold text-paper">
            Importar produto
          </Link>
        </div>
      </div>
    );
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
                  {gerandoId === v.id ? "Gerando… (até 1 min)" : "Gerar vídeo"}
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

  return (
    <div>
      <h1 className="text-2xl font-bold">Vídeos</h1>
      <p className="mt-1 text-muted">Banco de vídeos prontos para postar, organizados por loja.</p>

      <div className="mt-8 divide-y divide-line border-y border-line">
        {lojas.map((loja) => {
          const dessaLoja = videos.filter((v) => v.lojaId === loja.id);
          if (dessaLoja.length === 0) return null;
          return (
            <div key={loja.id} className="mt-6">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold">{loja.nome}</h2>
                <span className="text-xs text-muted">{dessaLoja.length} produto(s)</span>
              </div>
              <div className="mt-2 divide-y divide-line border-y border-line">
                {dessaLoja.map((v) => renderItem(v))}
              </div>
            </div>
          );
        })}
        {videos.filter((v) => !lojas.some((l) => l.id === v.lojaId)).length > 0 && (
          <div className="mt-6">
            <h2 className="text-sm font-bold">Outras lojas</h2>
            <div className="mt-2 divide-y divide-line border-y border-line">
              {videos.filter((v) => !lojas.some((l) => l.id === v.lojaId)).map((v) => renderItem(v))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
