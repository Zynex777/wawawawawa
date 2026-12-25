import { prisma } from "@/lib/db";
import { publicarNoCanal, tokenAtual, type CanalPublicacao, type VideoPublicacao } from "@/lib/publicar";
import { copiarMensagemTelegram } from "@/lib/telegram";
import { repostarPost } from "@/lib/threads";

// Repostar de verdade, pelos recursos oficiais de cada rede, sem reenviar o arquivo quando dá:
//  - Threads: repost nativo (POST /{id}/repost). Aparece na aba "Reposts" e não troca a legenda.
//  - Telegram: copyMessage (copia a mensagem, com legenda nova opcional). Sem "encaminhado de".
//  - Facebook e Instagram: não existe repost pela API; publica de novo o arquivo guardado.

export type ModoRepost = { threads: "nativo" | "novo"; telegram: "copia" | "novo" };
export type Origem = { publicadoId: string } | null;

export type ResultadoRepost =
  | { estado: "publicado"; publicadoId?: string; metodo: string; nota?: string }
  | { estado: "pendente"; externoId: string; metodo: string; nota?: string }
  | { estado: "falhou"; erro: string; temporario?: boolean; metodo: string };

// Erros de rede/servidor: vale tentar de novo depois em vez de cair pra "post novo" e duplicar
const TEMPORARIO = /Erro 5\d\d|fetch failed|ECONN|ETIMEDOUT|timeout|socket|network/i;

// Publicação anterior mais recente desse vídeo nessa rede, que tenha identificador guardado.
// Ignora reposts nativos (o id deles é do "repost", não do post original).
export async function buscarOrigem(canalId: string, videoId: string): Promise<Origem> {
  const p = await prisma.postagem.findFirst({
    where: {
      canalId,
      videoId,
      status: "publicado",
      publicadoId: { not: null },
      OR: [{ metodo: null }, { metodo: { not: "repost-nativo" } }],
    },
    orderBy: { dataPostada: "desc" },
    select: { publicadoId: true },
  });
  return p?.publicadoId ? { publicadoId: p.publicadoId } : null;
}

export async function repostarNoCanal(
  canal: CanalPublicacao,
  video: VideoPublicacao,
  texto: string,
  opcoes: { modo: ModoRepost; origem: Origem; legendaParaCopia: string | null }
): Promise<ResultadoRepost> {
  const { modo, origem, legendaParaCopia } = opcoes;
  let nota: string | undefined;

  if (canal.rede === "threads" && modo.threads === "nativo" && origem && canal.accessToken) {
    try {
      const token = await tokenAtual(canal);
      const r = await repostarPost(token, origem.publicadoId);
      return { estado: "publicado", publicadoId: r.id, metodo: "repost-nativo" };
    } catch (e: any) {
      const msg = e?.message ?? "erro";
      if (TEMPORARIO.test(msg)) return { estado: "falhou", erro: `Threads: ${msg}`, temporario: true, metodo: "repost-nativo" };
      nota = `O Threads não aceitou o repost (${msg}). Publicado como post novo.`;
    }
  }

  if (canal.rede === "telegram" && modo.telegram === "copia" && origem && canal.accessToken && canal.contaId) {
    try {
      const r = await copiarMensagemTelegram(canal.accessToken, canal.contaId, origem.publicadoId, legendaParaCopia);
      return { estado: "publicado", publicadoId: String(r.message_id), metodo: "copia" };
    } catch (e: any) {
      const msg = e?.message ?? "erro";
      if (TEMPORARIO.test(msg)) return { estado: "falhou", erro: `Telegram: ${msg}`, temporario: true, metodo: "copia" };
      nota = `O Telegram não copiou a mensagem (${msg}). Enviado de novo.`;
    }
  }

  // Novo envio do arquivo guardado (Facebook, Instagram, YouTube, ou quando não há repost possível)
  const r = await publicarNoCanal(canal, video, texto, { aguardar: false });
  if (r.estado === "publicado") return { estado: "publicado", publicadoId: r.publicadoId, metodo: "novo-envio", nota };
  if (r.estado === "pendente") return { estado: "pendente", externoId: r.externoId, metodo: "novo-envio", nota };
  return { estado: "falhou", erro: r.erro, temporario: r.temporario, metodo: "novo-envio" };
}

// ---- Tarefas "repostar agora": o método e a legenda ficam codificados em `metodo` ----
// formato: repost|<threads: nativo|novo>|<telegram: copia|novo>|<legenda: manter|nova>
export function codificarMetodo(modo: ModoRepost, legenda: "manter" | "nova"): string {
  return `repost|${modo.threads}|${modo.telegram}|${legenda}`;
}
export function decodificarMetodo(m: string | null): { modo: ModoRepost; legenda: "manter" | "nova" } {
  const [, th, tg, lg] = (m ?? "").split("|");
  return {
    modo: { threads: th === "nativo" ? "nativo" : "novo", telegram: tg === "novo" ? "novo" : "copia" },
    legenda: lg === "nova" ? "nova" : "manter",
  };
}
export const ehTarefaRepost = (m: string | null | undefined) => Boolean(m && m.startsWith("repost|"));

const MAX_TENTATIVAS = 3;

// Executa uma tarefa de repostagem já reservada (status em_execucao). Usada pelo agendador e pelo "repostar agora".
export async function processarRepost(t: {
  id: string;
  canalId: string;
  videoId: string;
  metodo: string | null;
  textoGerado: string | null;
  tentativas: number;
  dataAgendada: Date;
}): Promise<"publicado" | "pendente" | "falhou" | "adiada"> {
  const canal = await prisma.canal.findUnique({ where: { id: t.canalId } });
  const video = await prisma.video.findUnique({ where: { id: t.videoId } });
  if (!canal || !video || !t.textoGerado) {
    await prisma.postagem.update({ where: { id: t.id }, data: { status: "falhou", erro: "Canal, produto ou texto não encontrado" } });
    return "falhou";
  }

  const cfg = decodificarMetodo(t.metodo);
  const origem = await buscarOrigem(canal.id, video.id);
  const r = await repostarNoCanal(canal, video, t.textoGerado, {
    modo: cfg.modo,
    origem,
    legendaParaCopia: cfg.legenda === "nova" ? t.textoGerado : null,
  });

  if (r.estado === "publicado") {
    await prisma.postagem.update({
      where: { id: t.id },
      data: { status: "publicado", dataPostada: new Date(), publicadoId: r.publicadoId ?? null, metodo: r.metodo, erro: r.nota ?? null },
    });
    return "publicado";
  }
  if (r.estado === "pendente") {
    await prisma.postagem.update({ where: { id: t.id }, data: { status: "pendente", externoId: r.externoId, metodo: r.metodo, erro: r.nota ?? null } });
    return "pendente";
  }
  // Falha temporária: tenta de novo em 1 hora (por até 24h) sem gastar tentativa
  if (r.temporario && Date.now() - t.dataAgendada.getTime() < 24 * 3600e3) {
    await prisma.postagem.update({ where: { id: t.id }, data: { status: "agendada", agendadaPara: new Date(Date.now() + 60 * 60e3), erro: r.erro } });
    return "adiada";
  }
  const tentativas = t.tentativas + 1;
  if (tentativas < MAX_TENTATIVAS) {
    await prisma.postagem.update({
      where: { id: t.id },
      data: { status: "agendada", tentativas, agendadaPara: new Date(Date.now() + 15 * 60e3), erro: r.erro },
    });
    return "adiada";
  }
  await prisma.postagem.update({ where: { id: t.id }, data: { status: "falhou", tentativas, erro: r.erro } });
  return "falhou";
}

// Casa os posts do perfil do Threads com as publicações antigas do app (que não tinham id guardado)
// pelo link de afiliado no texto e pela data (até 12h de diferença).
export function casarPostsThreads(
  posts: { id: string; text?: string; timestamp?: string }[],
  publicacoes: { id: string; linkAfiliado: string; dataPostada: Date }[]
): Map<string, string> {
  const achados = new Map<string, string>();
  const usados = new Set<string>();
  for (const pub of publicacoes) {
    let melhor: { id: string; diff: number } | null = null;
    for (const post of posts) {
      if (usados.has(post.id) || !post.text || !post.timestamp) continue;
      if (!post.text.includes(pub.linkAfiliado)) continue;
      const diff = Math.abs(new Date(post.timestamp).getTime() - pub.dataPostada.getTime());
      if (diff <= 12 * 3600e3 && (!melhor || diff < melhor.diff)) melhor = { id: post.id, diff };
    }
    if (melhor) {
      achados.set(pub.id, melhor.id);
      usados.add(melhor.id);
    }
  }
  return achados;
}
