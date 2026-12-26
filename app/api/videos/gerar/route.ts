import { NextResponse } from "next/server";
import fs from "fs";
import { prisma } from "@/lib/db";
import { respostaErro } from "@/lib/api-utils";
import { gerarVideoDoProduto } from "@/lib/gerar-video";
import { supabaseAdmin, BUCKET_VIDEOS, garantirBucketVideos } from "@/lib/supabase-admin";
import { traduzirErroStorage } from "@/lib/erros-storage";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Gera um vídeo vertical a partir das fotos do produto e salva no Storage.
export async function POST(req: Request) {
  let dir: string | undefined;
  try {
    const body = await req.json();
    const videoId = String(body.videoId ?? "");
    const duracao = Number(body.duracao ?? 15);

    const video = await prisma.video.findUnique({ where: { id: videoId } });
    if (!video) return NextResponse.json({ erro: "Produto não encontrado" }, { status: 404 });

    let d: any = {};
    try {
      d = video.detalhes ? JSON.parse(video.detalhes) : {};
    } catch {
      d = {};
    }
    // A foto escolhida por você vem primeiro; depois as outras fotos do anúncio
    const imagens = Array.from(
      new Set([video.urlImagem, ...(Array.isArray(d.imagens) ? d.imagens : [])].filter(Boolean) as string[])
    );
    imagens.splice(5); // no máximo 5 fotos por vídeo
    if (imagens.length === 0) {
      return NextResponse.json({ erro: "Esse produto não tem foto pra criar o vídeo." }, { status: 400 });
    }

    const gerado = await gerarVideoDoProduto({
      imagens,
      nome: video.produtoNome,
      preco: d.precoTexto || undefined, // só entra no vídeo se a loja informou
      desconto: d.desconto || undefined,
      duracao,
    });
    dir = gerado.dir;

    await garantirBucketVideos().catch(() => {});
    const caminho = `gerado-${Date.now()}-${video.id.slice(0, 8)}.mp4`;
    const { error } = await supabaseAdmin()
      .storage.from(BUCKET_VIDEOS)
      .upload(caminho, fs.readFileSync(gerado.arquivo), { contentType: "video/mp4" });
    if (error) {
      return NextResponse.json({ erro: traduzirErroStorage(error.message) }, { status: 502 });
    }
    const { data } = supabaseAdmin().storage.from(BUCKET_VIDEOS).getPublicUrl(caminho);

    const atualizado = await prisma.video.update({
      where: { id: video.id },
      data: { urlArquivo: data.publicUrl, origem: "gerado" },
    });
    return NextResponse.json(atualizado);
  } catch (e) {
    return respostaErro(e, "POST /api/videos/gerar");
  } finally {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
}
