import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getOrCreateUsuario } from "@/lib/usuario";
import { respostaErro } from "@/lib/api-utils";

export const dynamic = "force-dynamic";

// Apaga os tokens guardados. A autorização também pode ser removida em pinterest.com > Configurações > Apps autorizados.
export async function POST() {
  try {
    const usuario = await getOrCreateUsuario();
    await prisma.canal.updateMany({
      where: { usuarioId: usuario.id, rede: "pinterest" },
      data: { conectado: false, contaConectada: null, contaId: null, accessToken: null, refreshToken: null, expiraEm: null },
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return respostaErro(e, "POST /api/pinterest/desconectar");
  }
}
