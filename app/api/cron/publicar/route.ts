import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { publicarNoCanal, finalizarPendenteYoutube, finalizarPendentePinterest } from "@/lib/publicar";
import { executarRotinas } from "@/lib/rotina";
import { garantirBucketVideos } from "@/lib/supabase-admin";
import { statusContainer, publicarContainer } from "@/lib/instagram";
import { finalizarPostPendenteComId } from "@/lib/threads";
import { pinterestPausado } from "@/lib/pinterest";
import { processarRepost, ehTarefaRepost } from "@/lib/repostagem";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_TENTATIVAS = 3;
const POR_EXECUCAO = 5;

// Chamada a cada 10 min pelo pg_cron do Supabase. Protegida por segredo.
async function executar(req: Request) {
  const segredo = process.env.CRON_SECRET;
  const enviado = req.headers.get("x-cron-secret") ?? req.headers.get("authorization")?.replace("Bearer ", "");
  if (!segredo || enviado !== segredo) {
    return NextResponse.json({ erro: "Não autorizado" }, { status: 401 });
  }

  const agora = new Date();
  const inicio = Date.now();
  await garantirBucketVideos().catch(() => {}); // bucket privado = links de vídeo quebrados

  // 1) Destrava posts que ficaram "Publicando…" (a função foi encerrada no meio): volta pra fila
  const presos = await prisma.postagem.updateMany({
    where: { status: "em_execucao", agendadaPara: { lt: new Date(agora.getTime() - 15 * 60e3) } },
    data: { status: "agendada" },
  });

  // 2) Termina os posts de Instagram/Threads que estavam processando a mídia
  const pendentes = await prisma.postagem.findMany({
    where: { status: "pendente", externoId: { not: null }, canal: { rede: { in: ["instagram", "threads", "youtube", "youtube_shorts", "pinterest"] } } },
    include: { canal: true, video: true },
    take: 10,
  });
  let finalizados = 0;
  for (const p of pendentes) {
    try {
      if (p.canal.rede === "youtube" || p.canal.rede === "youtube_shorts") {
        if ((await finalizarPendenteYoutube(p)) === "publicado") finalizados++;
        continue;
      }
      if (p.canal.rede === "pinterest") {
        if ((await finalizarPendentePinterest(p)) === "publicado") finalizados++;
        continue;
      }
      const token = p.canal.accessToken!;
      if (p.canal.rede === "threads") {
        const fim = await finalizarPostPendenteComId(p.canal.contaId!, token, p.externoId!);
        if (fim.estado === "publicado") {
          await prisma.postagem.update({
            where: { id: p.id },
            data: { status: "publicado", dataPostada: new Date(), publicadoId: fim.id ?? null },
          });
          finalizados++;
        }
      } else {
        const { status, detalhe } = await statusContainer(p.externoId!, token);
        if (status === "FINISHED") {
          await publicarContainer(p.canal.contaId!, token, p.externoId!);
          await prisma.postagem.update({ where: { id: p.id }, data: { status: "publicado", dataPostada: new Date() } });
          finalizados++;
        } else if (status === "ERROR" || status === "EXPIRED") {
          await prisma.postagem.update({
            where: { id: p.id },
            data: { status: "falhou", erro: `O Instagram recusou a mídia (${detalhe ?? status})` },
          });
        }
      }
    } catch (e: any) {
      await prisma.postagem.update({ where: { id: p.id }, data: { status: "falhou", erro: e.message ?? "Falha ao finalizar" } });
    }
  }

  // 3) Rotinas diárias: republica os vídeos já postados, nos horários de cada rotina
  const rotinas = await executarRotinas(agora, 3, inicio + 35000);

  // 4) Publica as tarefas agendadas da hora
  const due = await prisma.postagem.findMany({
    where: { status: "agendada", agendadaPara: { lte: agora } },
    orderBy: { agendadaPara: "asc" },
    take: POR_EXECUCAO,
  });

  const resumo = { destravadas: presos.count, finalizadas: finalizados, publicadas: 0, pendentes: 0, falhas: 0, adiadas: 0, ignoradas: 0 };

  for (const tarefa of due) {
    if (Date.now() - inicio > 48000) break; // sobra pro próximo ciclo
    // Trava: só quem conseguir mudar o status pra "em_execucao" publica. Evita duplicar.
    const trava = await prisma.postagem.updateMany({
      where: { id: tarefa.id, status: "agendada" },
      data: { status: "em_execucao" },
    });
    if (trava.count === 0) {
      resumo.ignoradas++;
      continue;
    }

    if (ehTarefaRepost(tarefa.metodo)) {
      const fim = await processarRepost(tarefa);
      if (fim === "publicado") resumo.publicadas++;
      else if (fim === "pendente") resumo.pendentes++;
      else if (fim === "adiada") resumo.adiadas++;
      else resumo.falhas++;
      continue;
    }

    const canal = await prisma.canal.findUnique({ where: { id: tarefa.canalId } });
    const video = await prisma.video.findUnique({ where: { id: tarefa.videoId } });
    if (!canal || !video || !tarefa.textoGerado) {
      await prisma.postagem.update({
        where: { id: tarefa.id },
        data: { status: "falhou", erro: "Canal, produto ou texto não encontrado" },
      });
      resumo.falhas++;
      continue;
    }

    // Pinterest com a publicação automática desligada: não publica; fica "pausada" até você publicar na tela Pinterest
    if (canal.rede === "pinterest" && pinterestPausado(canal.config)) {
      await prisma.postagem.update({
        where: { id: tarefa.id },
        data: { status: "pausada", erro: "A publicação automática do Pinterest está desligada." },
      });
      resumo.ignoradas++;
      continue;
    }

    const r = await publicarNoCanal(canal, video, tarefa.textoGerado, { aguardar: false });

    if (r.estado === "publicado") {
      await prisma.postagem.update({
        where: { id: tarefa.id },
        data: { status: "publicado", dataPostada: new Date(), erro: null, publicadoId: r.publicadoId ?? null },
      });
      resumo.publicadas++;
    } else if (r.estado === "pendente") {
      // Instagram/Threads processando: termina no próximo ciclo (ver /api/postagens)
      await prisma.postagem.update({
        where: { id: tarefa.id },
        data: { status: "pendente", externoId: r.externoId },
      });
      resumo.pendentes++;
    } else if (r.temporario && Date.now() - tarefa.dataAgendada.getTime() < 24 * 3600e3) {
      // Serviço fora do ar (ex.: cota do Supabase): tenta de novo em 1 hora, sem contar como tentativa
      await prisma.postagem.update({
        where: { id: tarefa.id },
        data: { status: "agendada", agendadaPara: new Date(Date.now() + 60 * 60e3), erro: r.erro },
      });
      resumo.adiadas++;
    } else {
      const tentativas = tarefa.tentativas + 1;
      if (tentativas < MAX_TENTATIVAS) {
        // Tenta de novo em 15 minutos
        await prisma.postagem.update({
          where: { id: tarefa.id },
          data: {
            status: "agendada",
            tentativas,
            agendadaPara: new Date(Date.now() + 15 * 60e3),
            erro: r.erro,
          },
        });
      } else {
        await prisma.postagem.update({
          where: { id: tarefa.id },
          data: { status: "falhou", tentativas, erro: r.erro },
        });
      }
      resumo.falhas++;
    }
  }

  return NextResponse.json({ ok: true, executadoEm: agora.toISOString(), ...resumo, rotinas });
}

export async function GET(req: Request) {
  return executar(req);
}

export async function POST(req: Request) {
  return executar(req);
}
