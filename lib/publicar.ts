import { prisma } from "@/lib/db";
import { publicarVideoNaPagina, publicarFotoNaPagina, publicarVideoNaPaginaPorArquivo } from "@/lib/facebook";
import { checarEReparar } from "@/lib/midia";
import { publicarVideoTikTok } from "@/lib/tiktok";
import { publicarVideoTelegram, publicarFotoTelegram } from "@/lib/telegram";
import { publicarReel, publicarFoto, renovarToken as renovarIG } from "@/lib/instagram";
import { publicarPost as publicarThreads, renovarToken as renovarTh } from "@/lib/threads";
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
