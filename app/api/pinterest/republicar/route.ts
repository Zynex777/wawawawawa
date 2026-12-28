import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getOrCreateUsuario } from "@/lib/usuario";
import { respostaErro } from "@/lib/api-utils";
import { publicarNoCanal } from "@/lib/publicar";
import { montarLegendaComLink } from "@/lib/legenda";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Publica de novo um Pin que falhou (ou ficou pausado). Reaproveita a mesma linha do Histórico.
export async function POST(req: Request) {
  try {
    const usuario = await getOrCreateUsuario();
    const { postagemId } = await req.json();
    const p = await prisma.postagem.findFirst({
      where: { id: String(postagemId ?? ""), video: { usuarioId: usuario.id }, canal: { rede: "pinterest" } },
      include: { canal: true, video: true },
    });
    if (!p) return NextResponse.json({ erro: "Publicação não encontrada" }, { status: 404 });
    if (p.status !== "falhou" && p.status !== "pausada") {
      return NextResponse.json({ erro: "Só dá pra publicar de novo o que falhou ou ficou pausado." }, { status: 400 });
    }
    // Trava: evita clique duplo gerar dois Pins
    const trava = await prisma.postagem.updateMany({ where: { id: p.id, status: p.status }, data: { status: "em_execucao", erro: null } });
    if (trava.count === 0) return NextResponse.json({ erro: "Essa publicação já está em andamento." }, { status: 409 });

    const texto = p.textoGerado || montarLegendaComLink(p.video.legenda, p.video.linkAfiliado);
    const r = await publicarNoCanal(p.canal, p.video, texto, { aguardar: true });
    if (r.estado === "publicado") {
      await prisma.postagem.update({
        where: { id: p.id },
        data: { status: "publicado", dataPostada: new Date(), publicadoId: r.publicadoId ?? null, erro: null, textoGerado: texto },
      });
    } else if (r.estado === "pendente") {
      await prisma.postagem.update({ where: { id: p.id }, data: { status: "pendente", externoId: r.externoId, textoGerado: texto, dataAgendada: new Date() } });
    } else {
      await prisma.postagem.update({ where: { id: p.id }, data: { status: "falhou", erro: r.erro, tentativas: p.tentativas + 1 } });
    }
    return NextResponse.json({ estado: r.estado, erro: r.estado === "falhou" ? r.erro : undefined });
  } catch (e) {
    return respostaErro(e, "POST /api/pinterest/republicar");
  }
}
