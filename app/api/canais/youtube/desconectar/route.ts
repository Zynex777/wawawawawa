import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getOrCreateUsuario } from "@/lib/usuario";
import { respostaErro } from "@/lib/api-utils";
import { revogar } from "@/lib/youtube";

export const dynamic = "force-dynamic";

// Desconecta o YouTube e o YouTube Shorts e revoga a autorização no Google.
export async function POST() {
  try {
    const usuario = await getOrCreateUsuario();
    const linhas = await prisma.canal.findMany({
      where: { usuarioId: usuario.id, rede: { in: ["youtube", "youtube_shorts"] } },
    });
    const token = linhas.find((c: { refreshToken: string | null }) => c.refreshToken)?.refreshToken;
    if (token) await revogar(token);

    await prisma.canal.updateMany({
      where: { usuarioId: usuario.id, rede: { in: ["youtube", "youtube_shorts"] } },
      data: { conectado: false, contaConectada: null, contaId: null, accessToken: null, refreshToken: null, expiraEm: null },
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return respostaErro(e, "POST /api/canais/youtube/desconectar");
  }
}
