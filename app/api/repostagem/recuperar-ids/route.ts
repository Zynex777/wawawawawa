import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getOrCreateUsuario } from "@/lib/usuario";
import { respostaErro } from "@/lib/api-utils";
import { tokenAtual } from "@/lib/publicar";
import { listarPostsThreads } from "@/lib/threads";
import { casarPostsThreads } from "@/lib/repostagem";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Threads: lista os posts do perfil e casa com as publicações antigas (pelo link de afiliado e pela data)
// pra liberar o repost nativo nelas. Telegram não dá: o bot não consegue listar o histórico do canal.
export async function POST() {
  try {
    const usuario = await getOrCreateUsuario();
    const canal = await prisma.canal.findFirst({
      where: { usuarioId: usuario.id, rede: "threads", conectado: true },
    });
    if (!canal || !canal.contaId || !canal.accessToken) {
      return NextResponse.json({ erro: "O Threads não está conectado." }, { status: 400 });
    }

    const semId = await prisma.postagem.findMany({
      where: { canalId: canal.id, status: "publicado", publicadoId: null, dataPostada: { not: null } },
      include: { video: { select: { linkAfiliado: true } } },
      take: 500,
    });
    if (semId.length === 0) return NextResponse.json({ recuperadas: 0, semId: 0 });

    const token = await tokenAtual(canal);
    const posts = await listarPostsThreads(canal.contaId, token);
    const achados = casarPostsThreads(
      posts,
      (semId as any[]).map((p) => ({ id: p.id, linkAfiliado: p.video.linkAfiliado, dataPostada: p.dataPostada }))
    );
    for (const [idPostagem, idThreads] of achados) {
      await prisma.postagem.update({ where: { id: idPostagem }, data: { publicadoId: idThreads } });
    }
    return NextResponse.json({ recuperadas: achados.size, semId: semId.length, postsLidos: posts.length });
  } catch (e) {
    return respostaErro(e, "POST /api/repostagem/recuperar-ids");
  }
}
