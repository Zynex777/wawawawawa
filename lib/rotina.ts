import { prisma } from "@/lib/db";
import { diaSP, horarioSP, LIMITE_POR_TIPO } from "@/lib/agenda";
import { escolherModelo, gerarTexto, TOTAL_MODELOS } from "@/lib/textos";
import { publicarNoCanal } from "@/lib/publicar";

const DIA_MS = 24 * 3600e3;
const JANELA_MS = 60 * 60e3; // um horário perdido só é recuperado por até 1 hora

const STATUS_EM_ANDAMENTO = ["em_execucao", "pendente", "agendada", "aguardando_aprovacao", "pausada"];

// Vídeos que já foram publicados nesse canal há pelo menos `intervaloDias`, do mais antigo pro mais novo.
// Só republica o que já saiu antes (nunca produto novo) e nunca o que está em andamento.
export async function elegiveisParaCanal(
  canalId: string,
  usuarioId: string,
  intervaloDias: number,
  agora = new Date()
) {
  // YouTube só aceita vídeo; as outras redes aceitam vídeo ou foto
  const canalInfo = await prisma.canal.findUnique({ where: { id: canalId }, select: { rede: true } });
  const soVideo = Boolean(canalInfo?.rede?.startsWith("youtube"));
  const videos = await prisma.video.findMany({
    where: {
      usuarioId,
      ...(soVideo ? { urlArquivo: { not: null } } : { OR: [{ urlArquivo: { not: null } }, { urlImagem: { not: null } }] }),
    },
  });
  const historico = await prisma.postagem.findMany({
    where: { canalId, status: { in: ["publicado", ...STATUS_EM_ANDAMENTO] } },
    select: { videoId: true, status: true, dataPostada: true },
  });

  const ultimo = new Map<string, Date>();
  const ocupados = new Set<string>();
  for (const h of historico as { videoId: string; status: string; dataPostada: Date | null }[]) {
    if (h.status === "publicado" && h.dataPostada) {
      const atual = ultimo.get(h.videoId);
      if (!atual || h.dataPostada > atual) ultimo.set(h.videoId, h.dataPostada);
    } else if (h.status !== "publicado") {
      ocupados.add(h.videoId);
    }
  }

  const limite = new Date(agora.getTime() - intervaloDias * DIA_MS);
  return videos
    .filter((v: { id: string }) => !ocupados.has(v.id) && ultimo.has(v.id) && ultimo.get(v.id)! <= limite)
    .sort((a: { id: string }, b: { id: string }) => ultimo.get(a.id)!.getTime() - ultimo.get(b.id)!.getTime());
}

export type ResumoRotina = { iniciadas: number; publicadas: number; pendentes: number; falhas: number; adiadas: number };

// Chamada pelo agendador a cada 10 minutos. Cria e publica as postagens da hora.
export async function executarRotinas(agora: Date, maxPosts: number, prazo: number): Promise<ResumoRotina> {
  const resumo: ResumoRotina = { iniciadas: 0, publicadas: 0, pendentes: 0, falhas: 0, adiadas: 0 };
  const rotinas = await prisma.rotina.findMany({ where: { ativa: true } });
  const hoje = diaSP(agora);

  for (const r of rotinas as { id: string; usuarioId: string; redes: string; horarios: string; intervaloDias: number }[]) {
    const canais = await prisma.canal.findMany({
      where: { usuarioId: r.usuarioId, rede: { in: r.redes.split(",") }, conectado: true, suporte: "automatico" },
    });
    const slots = r.horarios
      .split(",")
      .map((h) => horarioSP(hoje, h.trim()))
      .filter((s) => agora.getTime() >= s.getTime() && agora.getTime() - s.getTime() <= JANELA_MS)
      .sort((a, b) => a.getTime() - b.getTime());

    for (const slot of slots) {
      for (const canal of canais) {
        if (resumo.iniciadas >= maxPosts || Date.now() > prazo) return resumo;

        const chave = `rotina|${r.id}|${canal.id}|${slot.toISOString()}`;
        if (await prisma.postagem.findUnique({ where: { chave }, select: { id: true } })) continue;

        const lista = await elegiveisParaCanal(canal.id, r.usuarioId, r.intervaloDias, agora);
        const video = lista[0];
        if (!video) continue; // nada elegível agora: o horário passa em branco

        const anterior = await prisma.postagem.findFirst({
          where: { canalId: canal.id, modeloTexto: { not: null } },
          orderBy: { dataAgendada: "desc" },
          select: { modeloTexto: true },
        });
        const limiteTexto = LIMITE_POR_TIPO[canal.rede as keyof typeof LIMITE_POR_TIPO] ?? LIMITE_POR_TIPO.default;
        let modelo = escolherModelo(anterior?.modeloTexto);
        let texto = gerarTexto(video, modelo, limiteTexto);
        for (let t = 0; !texto && t < TOTAL_MODELOS; t++) {
          modelo = (modelo + 1) % TOTAL_MODELOS;
          texto = gerarTexto(video, modelo, limiteTexto);
        }
        if (!texto) continue;

        // Reserva o horário. Se outra execução já reservou, a chave única barra a duplicata.
        let reservada: { id: string };
        try {
          reservada = await prisma.postagem.create({
            data: {
              videoId: video.id,
              canalId: canal.id,
              status: "em_execucao",
              dataAgendada: slot,
              agendadaPara: slot,
              programacaoId: r.id, // aqui identifica a rotina de origem
              chave,
              textoGerado: texto,
              modeloTexto: modelo,
            },
            select: { id: true },
          });
        } catch {
          continue;
        }
        resumo.iniciadas++;

        const res = await publicarNoCanal(canal, video, texto, { aguardar: false });

        if (res.estado === "publicado") {
          await prisma.postagem.update({ where: { id: reservada.id }, data: { status: "publicado", dataPostada: new Date() } });
          resumo.publicadas++;
        } else if (res.estado === "pendente") {
          await prisma.postagem.update({ where: { id: reservada.id }, data: { status: "pendente", externoId: res.externoId } });
          resumo.pendentes++;
        } else if (res.temporario) {
          // Serviço fora do ar (ex.: cota do Supabase): libera o horário pra tentar de novo na próxima execução
          await prisma.postagem.delete({ where: { id: reservada.id } });
          resumo.adiadas++;
        } else {
          await prisma.postagem.update({ where: { id: reservada.id }, data: { status: "falhou", erro: res.erro } });
          resumo.falhas++;
        }
      }
    }
  }
  return resumo;
}
