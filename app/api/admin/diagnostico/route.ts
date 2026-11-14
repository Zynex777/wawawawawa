import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { garantirBucketVideos } from "@/lib/supabase-admin";
import { verificarMidia } from "@/lib/midia";
import { respostaErro } from "@/lib/api-utils";
import { traduzirErroStorage } from "@/lib/erros-storage";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Protegida pelo middleware (/api/admin). Conserta o bucket e testa os últimos links de mídia.
export async function GET() {
  try {
    let bucket: { criado: boolean; tornouPublico: boolean } | { erro: string };
    try {
      bucket = await garantirBucketVideos();
    } catch (e: any) {
      bucket = { erro: traduzirErroStorage(e?.message ?? "Não consegui acessar o Storage") };
    }

    const videos = await prisma.video.findMany({
      where: { OR: [{ urlArquivo: { not: null } }, { urlImagem: { not: null } }] },
      orderBy: { criadoEm: "desc" },
      take: 20,
    });

    const testes = await Promise.all(
      videos.map(async (v: { id: string; produtoNome: string; urlArquivo: string | null; urlImagem: string | null }) => {
        const url = (v.urlArquivo ?? v.urlImagem)!;
        const r = await verificarMidia(url);
        return {
          produto: v.produtoNome,
          tipo: v.urlArquivo ? "vídeo" : "foto",
          ok: r.ok,
          detalhe: r.ok ? r.contentType || "sem tipo" : r.erro,
        };
      })
    );

    return NextResponse.json({ bucket, testes });
  } catch (e) {
    return respostaErro(e, "GET /api/admin/diagnostico");
  }
}
