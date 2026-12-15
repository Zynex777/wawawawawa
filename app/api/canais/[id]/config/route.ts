import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { respostaErro } from "@/lib/api-utils";

export const dynamic = "force-dynamic";

const PRIVACIDADES = ["public", "unlisted", "private"];

// Privacidade padrão dos vídeos enviados pro YouTube / YouTube Shorts
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  try {
    const { privacidade } = await req.json();
    if (!PRIVACIDADES.includes(privacidade)) {
      return NextResponse.json({ erro: "Privacidade inválida" }, { status: 400 });
    }
    const canal = await prisma.canal.findUnique({ where: { id: params.id } });
    if (!canal || (canal.rede !== "youtube" && canal.rede !== "youtube_shorts")) {
      return NextResponse.json({ erro: "Canal não encontrado" }, { status: 404 });
    }
    await prisma.canal.update({ where: { id: canal.id }, data: { config: JSON.stringify({ privacidade }) } });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return respostaErro(e, "PATCH /api/canais/[id]/config");
  }
}
