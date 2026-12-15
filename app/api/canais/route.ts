import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getOrCreateUsuario } from "@/lib/usuario";
import { respostaErro } from "@/lib/api-utils";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const usuario = await getOrCreateUsuario();
    const canais = await prisma.canal.findMany({
      where: { usuarioId: usuario.id },
      orderBy: { rede: "asc" },
    });
    // Nunca manda access_token / refresh_token pro navegador
    return NextResponse.json(
      canais.map(({ accessToken, refreshToken, ...resto }: { accessToken: string | null; refreshToken: string | null }) => ({
        ...resto,
        temToken: Boolean(accessToken),
      }))
    );
  } catch (e) {
    return respostaErro(e, "GET /api/canais");
  }
}
