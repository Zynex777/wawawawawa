import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getOrCreateUsuario } from "@/lib/usuario";
import { respostaErro } from "@/lib/api-utils";

export const dynamic = "force-dynamic";

const REDES_REPOSTAGEM = ["facebook", "instagram", "telegram", "threads"];

// Vídeos já publicados (por rede) + relatório dos últimos 30 dias
export async function GET() {
  try {
    const usuario = await getOrCreateUsuario();
    const canais = await prisma.canal.findMany({ where: { usuarioId: usuario.id, rede: { in: REDES_REPOSTAGEM } } });
    const idCanais = canais.map((c: { id: string }) => c.id);
    const redeDe = new Map<string, string>(canais.map((c: { id: string; rede: string }) => [c.id, c.rede]));

    const pubs = await prisma.postagem.findMany({
      where: { canalId: { in: idCanais }, status: "publicado", dataPostada: { not: null } },
      select: { videoId: true, canalId: true, dataPostada: true, publicadoId: true, textoGerado: true },
      orderBy: { dataPostada: "desc" },
    });

    const idsVideos = [...new Set(pubs.map((p: { videoId: string }) => p.videoId))] as string[];
    const videos = await prisma.video.findMany({ where: { id: { in: idsVideos }, usuarioId: usuario.id } });

    const itens = videos.map((v: any) => {
      const redes: Record<string, { ultimo: Date; total: number; temId: boolean }> = {};
      let ultimaLegenda: string | null = null;
      for (const p of pubs as any[]) {
        if (p.videoId !== v.id) continue;
        const rede = redeDe.get(p.canalId)!;
        const atual = redes[rede];
        if (!atual) redes[rede] = { ultimo: p.dataPostada, total: 1, temId: Boolean(p.publicadoId) };
        else {
          atual.total++;
          atual.temId = atual.temId || Boolean(p.publicadoId);
        }
        if (!ultimaLegenda && p.textoGerado) ultimaLegenda = p.textoGerado;
      }
      return {
        id: v.id,
        produtoNome: v.produtoNome,
        urlImagem: v.urlImagem,
        temVideo: Boolean(v.urlArquivo),
        linkAfiliado: v.linkAfiliado,
        redes,
        ultimaLegenda,
      };
    });

    // Relatório: tudo que o app republicou nos últimos 30 dias
    const desde = new Date(Date.now() - 30 * 24 * 3600e3);
    const acoes = await prisma.postagem.findMany({
      where: { canalId: { in: idCanais }, metodo: { not: null }, dataAgendada: { gte: desde } },
      orderBy: { dataAgendada: "desc" },
      take: 300,
      select: { id: true, canalId: true, videoId: true, status: true, metodo: true, erro: true, dataPostada: true, dataAgendada: true },
    });
    const nomes = new Map<string, string>(videos.map((v: any) => [v.id, v.produtoNome]));
    const resumo: Record<string, { concluidas: number; falhas: number; pendentes: number }> = {};
    for (const a of acoes as any[]) {
      const rede = redeDe.get(a.canalId)!;
      resumo[rede] ??= { concluidas: 0, falhas: 0, pendentes: 0 };
      if (a.status === "publicado") resumo[rede].concluidas++;
      else if (a.status === "falhou") resumo[rede].falhas++;
      else resumo[rede].pendentes++;
    }
    const recentes = (acoes as any[]).slice(0, 15).map((a) => ({
      id: a.id,
      rede: redeDe.get(a.canalId),
      produto: nomes.get(a.videoId) ?? "Produto",
      status: a.status,
      metodo: a.metodo?.startsWith("repost|") ? "aguardando" : a.metodo,
      erro: a.erro,
      quando: a.dataPostada ?? a.dataAgendada,
    }));

    return NextResponse.json({ videos: itens, relatorio: { resumo, recentes } });
  } catch (e) {
    return respostaErro(e, "GET /api/repostagem");
  }
}
