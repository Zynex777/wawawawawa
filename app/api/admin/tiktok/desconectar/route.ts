import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getOrCreateUsuario } from "@/lib/usuario";
import { respostaErro } from "@/lib/api-utils";

// O middleware protege /api/admin. A desconexão é local ao Multipost.
export async function POST(req: Request) {
  if (req.headers.get("origin") !== new URL(req.url).origin) {
    return NextResponse.json({ erro: "Origem inválida" }, { status: 403 });
  }
  try {
    const usuario = await getOrCreateUsuario();
    await prisma.canal.updateMany({
      where: { usuarioId: usuario.id, rede: "tiktok" },
      data: {
        conectado: false, contaConectada: null, contaId: null,
        accessToken: null, refreshToken: null, expiraEm: null,
      },
    });
    const res = NextResponse.json({ ok: true });
    res.cookies.delete("tiktok_oauth_state");
    return res;
  } catch (e) {
    return respostaErro(e, "POST /api/admin/tiktok/desconectar");
  }
}
