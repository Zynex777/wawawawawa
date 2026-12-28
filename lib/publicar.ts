import { prisma } from "@/lib/db";
import { publicarVideoNaPagina, publicarFotoNaPagina, publicarVideoNaPaginaPorArquivo } from "@/lib/facebook";
import { checarEReparar } from "@/lib/midia";
import { publicarVideoTikTok } from "@/lib/tiktok";
import { publicarVideoTelegram, publicarFotoTelegram } from "@/lib/telegram";
import { publicarReel, publicarFoto, renovarToken as renovarIG } from "@/lib/instagram";
import { publicarPost as publicarThreads, renovarToken as renovarTh } from "@/lib/threads";
import * as pin from "@/lib/pinterest";
import {
  enviarVideo as enviarVideoYoutube,
  gerarMetadados as metadadosYoutube,
  tokenValido as tokenValidoYoutube,
  verificarProcessamento as verificarYoutube,
  ErroYoutube,
  type Privacidade,
} from "@/lib/youtube";

export type CanalPublicacao = {
  id: string;
  rede: string;
  conectado: boolean;
  accessToken: string | null;
  contaId: string | null;
  expiraEm: Date | null;
  refreshToken?: string | null;
  config?: string | null;
};

export type VideoPublicacao = {
  urlArquivo: string | null;
  urlImagem: string | null;
  produtoNome?: string;
  lojaId?: string | null;
  linkAfiliado?: string | null;
};

export type ResultadoPublicacao =
  | { estado: "publicado"; externoId?: string; publicadoId?: string }
  | { estado: "pendente"; externoId: string }
  | { estado: "falhou"; erro: string; temporario?: boolean };

const SETE_DIAS = 7 * 24 * 3600 * 1000;

// Renova token de Instagram/Threads quando faltar menos de 7 dias
export async function tokenAtual(canal: CanalPublicacao): Promise<string> {
  const token = canal.accessToken!;
  if (!canal.expiraEm || canal.expiraEm.getTime() - Date.now() >= SETE_DIAS) return token;
  if (canal.rede !== "instagram" && canal.rede !== "threads") return token;
  try {
    const novo = canal.rede === "instagram" ? await renovarIG(token) : await renovarTh(token);
    await prisma.canal.update({
      where: { id: canal.id },
      data: { accessToken: novo.accessToken, expiraEm: new Date(Date.now() + novo.expiresIn * 1000) },
    });
    return novo.accessToken;
  } catch {
    return token;
  }
}

const ehYT = (rede: string) => rede === "youtube" || rede === "youtube_shorts";

function privacidadeDoCanal(config?: string | null): Privacidade {
  try {
    const p = config ? JSON.parse(config).privacidade : null;
    return p === "unlisted" || p === "private" ? p : "public";
  } catch {
    return "public";
  }
}

// Token do Google dura ~1h: renova sozinho com o refresh_token e salva o novo.
// Se não der pra salvar agora, segue com o token novo mesmo assim.
async function tokenYoutube(canal: CanalPublicacao): Promise<string> {
  return tokenValidoYoutube(
    { accessToken: canal.accessToken, refreshToken: canal.refreshToken ?? null, expiraEm: canal.expiraEm },
    async (novo) => {
      await prisma.canal.update({ where: { id: canal.id }, data: novo }).catch(() => {});
    }
  );
}

// Token do Pinterest (~30 dias): renova sozinho com o refresh_token
export async function tokenPinterest(canal: CanalPublicacao): Promise<string> {
  return pin.tokenValido(
    { accessToken: canal.accessToken, refreshToken: canal.refreshToken ?? null, expiraEm: canal.expiraEm },
    async (novo) => {
      await prisma.canal.update({ where: { id: canal.id }, data: novo }).catch(() => {});
    }
  );
}

async function nomeLoja(lojaId?: string | null) {
  if (!lojaId) return null;
  return (await prisma.loja.findUnique({ where: { id: lojaId }, select: { nome: true } }).catch(() => null))?.nome ?? null;
}

// Pin de vídeo que estava processando: se o Pinterest já terminou, cria o Pin.
export async function finalizarPendentePinterest(p: {
  id: string;
  externoId: string | null;
  textoGerado: string | null;
  dataAgendada: Date;
  canal: CanalPublicacao;
  video: { produtoNome: string; urlImagem: string | null; linkAfiliado: string; lojaId: string | null };
}): Promise<"publicado" | "processando" | "falhou"> {
  // Trava: só uma execução (cron ou tela) cria o Pin, pra não duplicar
  const trava = await prisma.postagem.updateMany({ where: { id: p.id, status: "pendente" }, data: { status: "em_execucao" } });
  if (trava.count === 0) return "processando";
  const voltar = () => prisma.postagem.update({ where: { id: p.id }, data: { status: "pendente" } }).catch(() => {});
  try {
    const token = await tokenPinterest(p.canal);
    const cfg = pin.lerConfig(p.canal.config);
    if (!cfg.boardId) {
      await prisma.postagem.update({ where: { id: p.id }, data: { status: "falhou", erro: "Nenhuma pasta (Board) escolhida no Pinterest." } });
      return "falhou";
    }
    const m = await pin.estadoMidia(token, p.externoId!);
    if (m.estado === "processando") {
      if (Date.now() - p.dataAgendada.getTime() > 3 * 3600e3) {
        await prisma.postagem.update({ where: { id: p.id }, data: { status: "falhou", erro: "O Pinterest não terminou de processar o vídeo em 3 horas. Publique de novo." } });
        return "falhou";
      }
      await voltar();
      return "processando";
    }
    if (m.estado === "falhou") {
      await prisma.postagem.update({ where: { id: p.id }, data: { status: "falhou", erro: m.erro } });
      return "falhou";
    }
    const montado = pin.montarPin({
      nome: p.video.produtoNome,
      texto: p.textoGerado ?? "",
      linkAfiliado: p.video.linkAfiliado,
      loja: await nomeLoja(p.video.lojaId),
    });
    const criado = await pin.criarPin(token, cfg.boardId, montado, { tipo: "video", mediaId: p.externoId!, capaUrl: p.video.urlImagem });
    await prisma.postagem.update({
      where: { id: p.id },
      data: { status: "publicado", dataPostada: new Date(), publicadoId: criado.id, erro: null },
    });
    return "publicado";
  } catch (e: any) {
    if (e instanceof pin.ErroPinterest && e.temporario) {
      await voltar();
      return "processando";
    }
    await prisma.postagem.update({ where: { id: p.id }, data: { status: "falhou", erro: e?.message ?? "Falha ao criar o Pin" } });
    return "falhou";
  }
}

// Confere no YouTube se o vídeo já terminou de processar. Atualiza a postagem sozinho.
export async function finalizarPendenteYoutube(p: {
  id: string;
  externoId: string | null;
  canal: CanalPublicacao;
}): Promise<"publicado" | "processando" | "falhou"> {
  try {
    const token = await tokenYoutube(p.canal);
    const r = await verificarYoutube(token, p.externoId!);
    if (r.estado === "publicado") {
      const pedida = privacidadeDoCanal(p.canal.config);
      const aviso =
        r.privacidadeReal && r.privacidadeReal !== pedida
          ? `Aviso: o YouTube deixou o vídeo como "${r.privacidadeReal}". Projetos do Google sem auditoria enviam sempre como privado.`
          : null;
      await prisma.postagem.update({ where: { id: p.id }, data: { status: "publicado", dataPostada: new Date(), erro: aviso } });
      return "publicado";
    }
    if (r.estado === "falhou") {
      await prisma.postagem.update({ where: { id: p.id }, data: { status: "falhou", erro: r.erro } });
      return "falhou";
    }
    return "processando";
  } catch (e: any) {
    // Erro temporário de rede/cota: continua pendente e confere de novo no próximo ciclo
    if (e instanceof ErroYoutube && e.reconectar) {
      await prisma.postagem.update({ where: { id: p.id }, data: { status: "falhou", erro: e.message } });
      return "falhou";
    }
    return "processando";
  }
}

// Publica o texto já pronto no canal, usando foto ou vídeo do produto.
// Vídeo tem prioridade; sem vídeo, usa a foto. Canal sem mídia não publica.
export async function publicarNoCanal(
  canal: CanalPublicacao,
  video: VideoPublicacao,
  texto: string,
  opcoes: { aguardar?: boolean } = { aguardar: true }
): Promise<ResultadoPublicacao> {
  // Agendador não espera o processamento: senão estoura o tempo da função e trava o post
  const limiteMs = opcoes.aguardar === false ? 0 : undefined;
  if (!canal.conectado || !canal.accessToken) {
    return { estado: "falhou", erro: "Canal desconectado" };
  }
  const tipo: "video" | "foto" | null = video.urlArquivo ? "video" : video.urlImagem ? "foto" : null;

  try {
    // Antes de chamar qualquer rede, confere se o arquivo abre. Se estiver bloqueado,
    // tenta consertar o bucket; se não der, avisa o motivo real em vez de um erro vago.
    if (tipo) {
      const check = await checarEReparar(tipo === "video" ? video.urlArquivo! : video.urlImagem!);
      if (!check.ok) return { estado: "falhou", erro: check.erro, temporario: check.temporario };
    }

    // YouTube / YouTube Shorts: só vídeo, envio retomável, depois acompanha o processamento
    if (ehYT(canal.rede)) {
      if (tipo !== "video") {
        return { estado: "falhou", erro: "O YouTube só aceita vídeo. Gere ou envie um vídeo pra esse produto." };
      }
      const token = await tokenYoutube(canal);
      const loja = video.lojaId
        ? await prisma.loja.findUnique({ where: { id: video.lojaId }, select: { nome: true } }).catch(() => null)
        : null;
      const meta = metadadosYoutube({
        nome: video.produtoNome ?? "Oferta",
        texto,
        shorts: canal.rede === "youtube_shorts",
        loja: loja?.nome,
      });
      const r = await enviarVideoYoutube({
        token,
        urlVideo: video.urlArquivo!,
        ...meta,
        privacidade: privacidadeDoCanal(canal.config),
      });
      return { estado: "pendente", externoId: r.videoId };
    }

    // Pinterest: Pin de foto na hora; vídeo é enviado, processado e só então vira Pin
    if (canal.rede === "pinterest") {
      if (!tipo) return { estado: "falhou", erro: "O Pinterest precisa de uma foto ou de um vídeo do produto." };
      const cfg = pin.lerConfig(canal.config);
      if (!cfg.boardId) return { estado: "falhou", erro: "Escolha a pasta (Board) do Pinterest na tela Pinterest antes de publicar." };
      const token = await tokenPinterest(canal);
      const montado = pin.montarPin({
        nome: video.produtoNome ?? "Oferta",
        texto,
        linkAfiliado: video.linkAfiliado,
        loja: await nomeLoja(video.lojaId),
      });
      if (tipo === "foto") {
        const criado = await pin.criarPin(token, cfg.boardId, montado, { tipo: "imagem", url: video.urlImagem! });
        return { estado: "publicado", publicadoId: criado.id };
      }
      const mediaId = await pin.enviarVideo(token, video.urlArquivo!);
      if (opcoes.aguardar === false) return { estado: "pendente", externoId: mediaId };
      const m = await pin.esperarMidia(token, mediaId, 20000);
      if (m.estado === "falhou") return { estado: "falhou", erro: m.erro ?? "O Pinterest recusou o vídeo" };
      if (m.estado === "processando") return { estado: "pendente", externoId: mediaId };
      const criado = await pin.criarPin(token, cfg.boardId, montado, { tipo: "video", mediaId, capaUrl: video.urlImagem });
      return { estado: "publicado", publicadoId: criado.id };
    }

    if (canal.rede === "facebook" && canal.contaId && tipo) {
      if (tipo === "video") {
        try {
          await publicarVideoNaPagina(canal.contaId, canal.accessToken, video.urlArquivo!, texto);
        } catch (e: any) {
          // O Facebook não conseguiu baixar pelo link: envia o arquivo direto
          if (!/fetch video|file from url/i.test(e?.message ?? "")) throw e;
          await publicarVideoNaPaginaPorArquivo(canal.contaId, canal.accessToken, video.urlArquivo!, texto);
        }
      } else await publicarFotoNaPagina(canal.contaId, canal.accessToken, video.urlImagem!, texto);
      return { estado: "publicado" };
    }

    if (canal.rede === "telegram" && canal.contaId && tipo) {
      const msg =
        tipo === "video"
          ? await publicarVideoTelegram(canal.accessToken, canal.contaId, video.urlArquivo!, texto)
          : await publicarFotoTelegram(canal.accessToken, canal.contaId, video.urlImagem!, texto);
      return { estado: "publicado", publicadoId: msg?.message_id != null ? String(msg.message_id) : undefined };
    }

    if (canal.rede === "instagram" && canal.contaId && tipo) {
      const token = await tokenAtual(canal);
      const r =
        tipo === "video"
          ? await publicarReel(canal.contaId, token, video.urlArquivo!, texto, limiteMs)
          : await publicarFoto(canal.contaId, token, video.urlImagem!, texto, limiteMs);
      return r.resultado === "publicado"
        ? { estado: "publicado" }
        : { estado: "pendente", externoId: r.containerId };
    }

    if (canal.rede === "threads" && canal.contaId) {
      const token = await tokenAtual(canal);
      const r = await publicarThreads({
        userId: canal.contaId,
        token,
        texto,
        urlVideo: tipo === "video" ? video.urlArquivo! : undefined,
        urlImagem: tipo === "foto" ? video.urlImagem! : undefined,
        limiteMs,
      });
      return r.resultado === "publicado"
        ? { estado: "publicado", publicadoId: r.publicadoId }
        : { estado: "pendente", externoId: r.containerId };
    }

    if (canal.rede === "tiktok" && tipo === "video") {
      await publicarVideoTikTok(canal.accessToken, video.urlArquivo!, texto);
      return { estado: "publicado" };
    }

    return { estado: "falhou", erro: "Essa rede não recebe este tipo de conteúdo automaticamente" };
  } catch (e: any) {
    return { estado: "falhou", erro: e?.message ?? "Falha ao publicar", temporario: Boolean(e?.temporario) };
  }
}
