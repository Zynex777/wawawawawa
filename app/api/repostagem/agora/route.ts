import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getOrCreateUsuario } from "@/lib/usuario";
import { respostaErro } from "@/lib/api-utils";
import { LIMITE_POR_TIPO } from "@/lib/agenda";
import { escolherModelo, gerarTexto } from "@/lib/textos";
import { codificarMetodo, processarRepost, type ModoRepost } from "@/lib/repostagem";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const REDES = ["facebook", "instagram", "telegram", "threads"];

// "Repostar agora": só roda com confirmação explícita do usuário.
// Cria as tarefas, executa as primeiras na hora e deixa o resto pro agendador (a cada 10 min).
export async function POST(req: Request) {
  try {
    const inicio = Date.now();
    const body = await req.json();
    if (body.confirmar !== true) {
      return NextResponse.json({ erro: "Confirme a repostagem antes de enviar." }, { status: 400 });
    }
    const videoIds: string[] = Array.isArray(body.videoIds) ? body.videoIds : [];
    const redes: string[] = (Array.isArray(body.redes) ? body.redes : []).filter((r: string) => REDES.includes(r));
    const legendas: Record<string, string> = body.legendas && typeof body.legendas === "object" ? body.legendas : {};
    const modo: ModoRepost = {
      threads: body.modoThreads === "nativo" ? "nativo" : "novo",
      telegram: body.modoTelegram === "novo" ? "novo" : "copia",
    };
    if (videoIds.length === 0 || redes.length === 0) {
      return NextResponse.json({ erro: "Escolha ao menos um vídeo e uma rede." }, { status: 400 });
    }

    const usuario = await getOrCreateUsuario();
    const canais = await prisma.canal.findMany({
      where: { usuarioId: usuario.id, rede: { in: redes }, conectado: true, suporte: "automatico" },
    });
    if (canais.length === 0) return NextResponse.json({ erro: "Nenhuma das redes escolhidas está conectada." }, { status: 400 });
    const videos = await prisma.video.findMany({ where: { id: { in: videoIds }, usuarioId: usuario.id } });

    // A legenda editada precisa manter o link de afiliado e caber em cada rede
    const menorLimite = Math.min(...canais.map((c: { rede: string }) => LIMITE_POR_TIPO[c.rede as keyof typeof LIMITE_POR_TIPO] ?? LIMITE_POR_TIPO.default));
    for (const v of videos as any[]) {
      const l = legendas[v.id]?.trim();
      if (!l) continue;
      if (!l.includes(v.linkAfiliado)) {
        return NextResponse.json({ erro: `A legenda de "${v.produtoNome}" precisa conter o link de afiliado.` }, { status: 400 });
      }
      if (l.length > menorLimite) {
        return NextResponse.json({ erro: `A legenda de "${v.produtoNome}" passa do limite de ${menorLimite} caracteres das redes escolhidas.` }, { status: 400 });
      }
    }

    const lote = Date.now().toString(36);
    const agora = new Date();
    const dados: any[] = [];
    const ignorados: { produto: string; rede: string; motivo: string }[] = [];

    for (const v of videos as any[]) {
      for (const canal of canais as any[]) {
        const anterior = await prisma.postagem.findFirst({
          where: { canalId: canal.id, videoId: v.id, status: "publicado" },
          orderBy: { dataPostada: "desc" },
          select: { textoGerado: true, dataPostada: true, modeloTexto: true },
        });
        if (!anterior) {
          ignorados.push({ produto: v.produtoNome, rede: canal.rede, motivo: "ainda não foi publicado nessa rede" });
          continue;
        }
        // Proteção contra clique duplo / repostagem repetida
        const emAndamento = await prisma.postagem.findFirst({
          where: {
            canalId: canal.id,
            videoId: v.id,
            OR: [
              { status: { in: ["agendada", "em_execucao", "pendente", "aguardando_aprovacao"] } },
              { status: "publicado", dataPostada: { gte: new Date(Date.now() - 10 * 60e3) } },
            ],
          },
          select: { id: true },
        });
        if (emAndamento) {
          ignorados.push({ produto: v.produtoNome, rede: canal.rede, motivo: "já está em andamento ou saiu há poucos minutos" });
          continue;
        }

        const editada = legendas[v.id]?.trim();
        const limite = LIMITE_POR_TIPO[canal.rede as keyof typeof LIMITE_POR_TIPO] ?? LIMITE_POR_TIPO.default;
        let texto = editada || anterior.textoGerado || null;
        if (!texto || texto.length > limite) texto = gerarTexto(v, escolherModelo(anterior.modeloTexto), limite);
        if (!texto) {
          ignorados.push({ produto: v.produtoNome, rede: canal.rede, motivo: "não consegui montar o texto" });
          continue;
        }
        dados.push({
          videoId: v.id,
          canalId: canal.id,
          status: "agendada",
          dataAgendada: agora,
          agendadaPara: agora,
          chave: `repost|${lote}|${canal.id}|${v.id}`,
          textoGerado: texto,
          metodo: codificarMetodo(modo, editada ? "nova" : "manter"),
        });
      }
    }

    if (dados.length > 0) await prisma.postagem.createMany({ data: dados, skipDuplicates: true });

    // Executa as primeiras agora (o resto fica na fila do agendador)
    let feitas = 0;
    const tarefas = await prisma.postagem.findMany({
      where: { chave: { startsWith: `repost|${lote}|` }, status: "agendada" },
      orderBy: { dataAgendada: "asc" },
    });
    for (const t of tarefas as any[]) {
      if (feitas >= 3 || Date.now() - inicio > 35000) break;
      const trava = await prisma.postagem.updateMany({ where: { id: t.id, status: "agendada" }, data: { status: "em_execucao" } });
      if (trava.count === 0) continue;
      await processarRepost(t);
      feitas++;
    }

    return NextResponse.json(
      { criadas: dados.length, executadasAgora: feitas, naFila: Math.max(dados.length - feitas, 0), ignorados },
      { status: 201 }
    );
  } catch (e) {
    return respostaErro(e, "POST /api/repostagem/agora");
  }
}
