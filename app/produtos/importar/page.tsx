"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useApp } from "@/components/store";
import { supabaseBrowser } from "@/lib/supabase-browser";
import { Upload, Link as LinkIcon } from "lucide-react";
import { traduzirErroStorage } from "@/lib/erros-storage";

const NOME_LOJA: Record<string, string> = {
  mercadolivre: "Mercado Livre",
  shopee: "Shopee",
  amazon: "Amazon",
  shein: "Shein",
  temu: "Temu",
};

type Resultado = {
  loja: string | null;
  encontrado: boolean;
  manual: boolean;
  nome?: string;
  imagemUrl?: string;
  precoTexto?: string;
  videoIdYoutube?: string;
  imagens?: string[];
  aviso?: string;
  linkLimpo?: string;
  nomeSugerido?: string;
  detalhes?: {
    precoOriginalTexto?: string;
    desconto?: string;
    vendas?: string;
    avaliacao?: string;
    avaliacoes?: string;
    marca?: string;
    lojaNome?: string;
    descricao?: string;
  };
};

export default function ImportarProduto() {
  const { lojas, adicionarVideo } = useApp();
  const router = useRouter();
  const [link, setLink] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [nomeManual, setNomeManual] = useState("");
  const [arquivoGaleria, setArquivoGaleria] = useState<File | null>(null);
  // Fotos para o vídeo: de 1 a 5, somando as da loja marcadas e as enviadas da galeria.
  const [fotosLoja, setFotosLoja] = useState<string[]>([]);
  const [fotosGaleria, setFotosGaleria] = useState<File[]>([]);
  const MAX_FOTOS = 5;
  const [legenda, setLegenda] = useState("Confira essa oferta 🔥");
  const [salvando, setSalvando] = useState(false);
  const [statusUpload, setStatusUpload] = useState("");

  async function enviarVideoGaleria(arquivoOriginal: File): Promise<string> {
    let arquivo = arquivoOriginal;
    const LIMITE_SUPABASE = 50 * 1024 * 1024;

    if (arquivoOriginal.size > 500 * 1024 * 1024) {
      throw new Error(
        "Esse vídeo tem mais de 500MB — muito grande pro celular processar no navegador. Corta ou reduz a " +
          "resolução dele num editor de vídeo do celular antes de enviar (um vídeo de produto de 15-30 " +
          "segundos costuma ficar bem menor que isso)."
      );
    }

    if (arquivoOriginal.size >= 10 * 1024 * 1024) {
      try {
        setStatusUpload("Compactando vídeo… 0%");
        const { comprimirVideo } = await import("@/lib/comprimir-video");
        arquivo = await comprimirVideo(arquivoOriginal, (pct) => setStatusUpload(`Compactando vídeo… ${pct}%`));
      } catch {
        arquivo = arquivoOriginal;
      }

      if (arquivo.size > LIMITE_SUPABASE) {
        throw new Error(
          "Não consegui deixar esse vídeo pequeno o suficiente (limite é 50MB). Tenta um vídeo mais curto " +
            "ou já reduzido antes de enviar."
        );
      }
    }

    setStatusUpload("Enviando vídeo…");
    const resAssinatura = await fetch("/api/upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nomeArquivo: arquivo.name }),
    });
    if (!resAssinatura.ok) {
      const erro = await resAssinatura.json().catch(() => ({}));
      throw new Error(erro.erro ?? "Falha ao preparar o envio do vídeo");
    }
    const { caminho, token } = await resAssinatura.json();

    const supabase = supabaseBrowser();
    const { error } = await supabase.storage.from("videos").uploadToSignedUrl(caminho, token, arquivo, {
      contentType: arquivo.type || (arquivo.name.match(/\.(jpe?g|png|webp)$/i) ? "image/jpeg" : "video/mp4"),
    });
    if (error) throw new Error(error.message);

    const { data } = supabase.storage.from("videos").getPublicUrl(caminho);
    setStatusUpload("");
    return data.publicUrl;
  }

  async function importar() {
    if (!link.trim()) return;
    setCarregando(true);
    setResultado(null);
    try {
      const res = await fetch("/api/produtos/importar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ link }),
      });
      const data: Resultado = await res.json();
      setResultado(data);
      setNomeManual(data.nome ?? data.nomeSugerido ?? "");
      const doProduto = Array.from(new Set([data.imagemUrl, ...(data.imagens ?? [])].filter(Boolean) as string[]));
      setFotosLoja(doProduto.slice(0, MAX_FOTOS));
      setFotosGaleria([]);
    } catch {
      setResultado({ loja: null, encontrado: false, manual: true, aviso: "Falha ao buscar o link." });
    } finally {
      setCarregando(false);
    }
  }

  function encontrarLoja() {
    if (!resultado?.loja) return undefined;
    const nomeAlvo = NOME_LOJA[resultado.loja];
    return lojas.find((l) => l.nome.toLowerCase() === nomeAlvo?.toLowerCase());
  }

  async function enviarFotoGaleria(arquivo: File): Promise<string> {
    setStatusUpload("Enviando foto…");
    const resAssinatura = await fetch("/api/upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nomeArquivo: arquivo.name }),
    });
    if (!resAssinatura.ok) {
      const erro = await resAssinatura.json().catch(() => ({}));
      throw new Error(erro.erro ?? "Falha ao preparar o envio da foto");
    }
    const { caminho, token } = await resAssinatura.json();
    const supabase = supabaseBrowser();
    const { error } = await supabase.storage.from("videos").uploadToSignedUrl(caminho, token, arquivo, {
      contentType: arquivo.type || (arquivo.name.match(/\.(jpe?g|png|webp)$/i) ? "image/jpeg" : "video/mp4"),
    });
    if (error) throw new Error(error.message);
    const { data } = supabase.storage.from("videos").getPublicUrl(caminho);
    setStatusUpload("");
    return data.publicUrl;
  }

  const totalFotos = fotosLoja.length + fotosGaleria.length;

  function alternarFotoLoja(url: string) {
    setFotosLoja((atual) => {
      if (atual.includes(url)) return atual.filter((u) => u !== url);
      if (atual.length + fotosGaleria.length >= MAX_FOTOS) {
        alert(`O máximo é ${MAX_FOTOS} fotos por produto. Desmarque uma antes de escolher outra.`);
        return atual;
      }
      return [...atual, url];
    });
  }

  function adicionarFotosGaleria(lista: FileList | null) {
    if (!lista) return;
    const novas = Array.from(lista);
    const vagas = MAX_FOTOS - totalFotos;
    if (novas.length > vagas) {
      alert(`Cabem só mais ${Math.max(vagas, 0)} foto(s) (máximo ${MAX_FOTOS}). Peguei as primeiras.`);
    }
    setFotosGaleria((atual) => [...atual, ...novas.slice(0, Math.max(vagas, 0))]);
  }

  async function finalizar() {
    if (!resultado) return;
    const nomeFinal = (resultado.manual ? nomeManual : resultado.nome ?? nomeManual).trim();
    if (!nomeFinal) {
      alert("Digite o nome do produto.");
      return;
    }
    const loja = encontrarLoja();
    if (!loja) {
      alert("Não reconheci a loja desse link. Cadastre essa loja em Lojas antes de importar.");
      return;
    }

    setSalvando(true);
    let urlArquivo: string | undefined;
    // Ordem final: primeiro as da loja marcadas, depois as da galeria. A primeira vira a foto principal.
    const listaFotos: string[] = [...fotosLoja];
    for (const f of fotosGaleria) {
      try {
        listaFotos.push(await enviarFotoGaleria(f));
      } catch (e: any) {
        setSalvando(false);
        setStatusUpload("");
        alert(traduzirErroStorage(e.message ?? "Falha ao enviar a foto. Tente de novo."));
        return;
      }
    }
    const fotosFinais = listaFotos.slice(0, MAX_FOTOS);
    const urlImagem: string | undefined = fotosFinais[0];
    if (arquivoGaleria) {
      try {
        urlArquivo = await enviarVideoGaleria(arquivoGaleria);
      } catch (e: any) {
        setSalvando(false);
        setStatusUpload("");
        alert(traduzirErroStorage(e.message ?? "Falha ao enviar o vídeo. Tente de novo."));
        return;
      }
    }

    try {
      await adicionarVideo({
        produtoNome: nomeFinal,
        lojaId: loja.id,
        origem: resultado.videoIdYoutube ? "automatico" : arquivoGaleria ? "galeria" : "automatico",
        legenda,
        linkAfiliado: resultado.linkLimpo ?? link,
        urlArquivo,
        urlImagem,
        detalhes: JSON.stringify({
          ...(resultado.detalhes ?? {}),
          precoTexto: resultado.precoTexto,
          imagens: fotosFinais,
        }),
      });
      router.push("/videos");
    } catch (e: any) {
      alert(e.message ?? "Falha ao salvar o vídeo. Tente de novo.");
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div>
      <h1 className="text-2xl font-bold">Importar produto</h1>
      <p className="mt-1 text-muted">
        Cole o link de afiliado do produto. Busco nome, preço e imagem de verdade quando a loja libera;
        senão, você confirma o nome na mão.
      </p>

      <div className="mt-8 flex gap-2">
        <div className="relative flex-1">
          <LinkIcon size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            value={link}
            onChange={(e) => setLink(e.target.value)}
            placeholder="Cole o link ou o texto de compartilhar da loja"
            className="w-full rounded-md border border-line py-2.5 pl-9 pr-3 text-sm outline-none focus:border-cobalt"
          />
        </div>
        <button
          onClick={importar}
          disabled={carregando}
          className="rounded-md bg-ink px-4 py-2.5 text-sm font-semibold text-paper disabled:opacity-50"
        >
          {carregando ? "Buscando…" : "Importar"}
        </button>
      </div>

      {resultado && (
        <div className="mt-8 space-y-5 rounded-md border border-line p-4">
          {resultado.aviso && (
            <div className="rounded-md bg-cobalt/10 px-3 py-2 text-xs text-cobalt">{resultado.aviso}</div>
          )}

          <div className="flex gap-3">
            {resultado.imagemUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={resultado.imagemUrl} alt="" className="h-16 w-16 shrink-0 rounded-md object-cover" />
            )}
            <div className="flex-1">
              {resultado.manual ? (
                <input
                  value={nomeManual}
                  onChange={(e) => setNomeManual(e.target.value)}
                  placeholder="Nome do produto"
                  className="w-full rounded-md border border-line px-3 py-2 text-sm outline-none focus:border-cobalt"
                />
              ) : (
                <p className="text-sm font-semibold">{resultado.nome}</p>
              )}
              <p className="mt-1 text-xs text-muted">
                {resultado.loja ? NOME_LOJA[resultado.loja] : "Loja não reconhecida"}
                {resultado.detalhes?.lojaNome ? ` · ${resultado.detalhes.lojaNome}` : ""}
              </p>
              {resultado.precoTexto && (
                <p className="mt-1 text-sm">
                  <span className="font-bold text-coral">{resultado.precoTexto}</span>
                  {resultado.detalhes?.precoOriginalTexto && (
                    <span className="ml-2 text-xs text-muted line-through">{resultado.detalhes.precoOriginalTexto}</span>
                  )}
                  {resultado.detalhes?.desconto && (
                    <span className="ml-2 text-xs font-semibold text-success">{resultado.detalhes.desconto}</span>
                  )}
                </p>
              )}
            </div>
          </div>

          {resultado.detalhes && (
            <div className="space-y-1 rounded-md bg-line/30 p-3 text-xs">
              {resultado.detalhes.marca && <p><span className="text-muted">Marca:</span> {resultado.detalhes.marca}</p>}
              {resultado.detalhes.avaliacao && (
                <p>
                  <span className="text-muted">Avaliação:</span> {resultado.detalhes.avaliacao}
                  {resultado.detalhes.avaliacoes ? ` (${resultado.detalhes.avaliacoes})` : ""}
                </p>
              )}
              {resultado.detalhes.vendas && <p><span className="text-muted">Vendas:</span> {resultado.detalhes.vendas}</p>}
              {resultado.detalhes.descricao && (
                <p className="pt-1 text-muted">{resultado.detalhes.descricao}</p>
              )}
            </div>
          )}

          <div>
            <label className="text-xs font-semibold text-muted">Legenda</label>
            <textarea
              value={legenda}
              onChange={(e) => setLegenda(e.target.value)}
              rows={2}
              className="mt-1 w-full rounded-md border border-line px-3 py-2 text-sm outline-none focus:border-cobalt"
            />
          </div>

          {resultado.videoIdYoutube ? (
            <div className="rounded-md bg-success/10 px-3 py-2 text-xs text-success">
              Esse anúncio já tem um vídeo vinculado — importado automaticamente.
            </div>
          ) : (
            <div>
              <label className="text-xs font-semibold text-muted">
                Esse produto ainda não tem vídeo automático — envie um vídeo da sua galeria
              </label>
              <p className="mt-0.5 text-xs text-muted">
                Vídeos grandes são compactados automaticamente antes de enviar (pode levar um tempinho).
              </p>
              <label className="mt-1 flex cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-line py-6 text-sm text-muted hover:border-ink">
                <Upload size={16} />
                {arquivoGaleria ? arquivoGaleria.name : "Escolher vídeo da galeria"}
                <input
                  type="file"
                  accept="video/*"
                  className="hidden"
                  onChange={(e) => setArquivoGaleria(e.target.files?.[0] ?? null)}
                />
              </label>
            </div>
          )}

          <div>
            <label className="text-xs font-semibold text-muted">
              Fotos do produto para o vídeo ({totalFotos}/{MAX_FOTOS}) — de 1 a 5
            </label>
            <p className="mt-0.5 text-xs text-muted">
              Toque numa foto da loja para marcar ou desmarcar. A primeira é a principal. O vídeo gerado usa estas fotos.
            </p>
            {fotosLoja.length + (resultado.imagens?.length ?? 0) > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {Array.from(new Set([resultado.imagemUrl, ...(resultado.imagens ?? [])].filter(Boolean) as string[]))
                  .slice(0, 8)
                  .map((url) => {
                    const pos = fotosLoja.indexOf(url);
                    return (
                      <button
                        type="button"
                        key={url}
                        onClick={() => alternarFotoLoja(url)}
                        className={`relative h-16 w-16 overflow-hidden rounded-md border-2 ${
                          pos >= 0 ? "border-cobalt" : "border-line opacity-60"
                        }`}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={url} alt="" className="h-full w-full object-cover" />
                        {pos >= 0 && (
                          <span className="absolute right-0.5 top-0.5 rounded bg-cobalt px-1 text-[10px] font-bold text-paper">
                            {pos + 1}
                          </span>
                        )}
                      </button>
                    );
                  })}
              </div>
            )}
            {fotosGaleria.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {fotosGaleria.map((f, i) => (
                  <div key={i} className="relative h-16 w-16 overflow-hidden rounded-md border-2 border-cobalt">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={URL.createObjectURL(f)} alt="" className="h-full w-full object-cover" />
                    <button
                      type="button"
                      onClick={() => setFotosGaleria((a) => a.filter((_, j) => j !== i))}
                      className="absolute right-0.5 top-0.5 rounded bg-ink px-1 text-[10px] font-bold text-paper"
                      aria-label="Remover foto"
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}
            <label
              className={`mt-2 flex items-center justify-center gap-2 rounded-md border border-dashed border-line py-4 text-sm text-muted ${
                totalFotos >= MAX_FOTOS ? "opacity-50" : "cursor-pointer hover:border-ink"
              }`}
            >
              <Upload size={16} />
              {totalFotos >= MAX_FOTOS ? "Limite de 5 fotos" : "Adicionar fotos da galeria"}
              <input
                type="file"
                accept="image/*"
                multiple
                disabled={totalFotos >= MAX_FOTOS}
                className="hidden"
                onChange={(e) => {
                  adicionarFotosGaleria(e.target.files);
                  e.target.value = "";
                }}
              />
            </label>
          </div>

          <p className="text-xs text-muted">
            Sem vídeo, o post sai com a foto principal (ou gere o vídeo com as fotos na tela Vídeos). Sem vídeo e sem foto, o Facebook e o Telegram não recebem nada
            e o item cai como manual.
          </p>

          <button
            onClick={finalizar}
            disabled={salvando}
            className="rounded-md bg-cobalt px-4 py-2 text-sm font-semibold text-paper disabled:opacity-50"
          >
            {statusUpload || (salvando ? "Salvando…" : "Salvar no banco de vídeos")}
          </button>
        </div>
      )}
    </div>
  );
}
