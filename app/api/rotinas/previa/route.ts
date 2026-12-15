import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getOrCreateUsuario } from "@/lib/usuario";
import { respostaErro } from "@/lib/api-utils";
import { elegiveisParaCanal } from "@/lib/rotina";

export const dynamic = "force-dynamic";

// Quantos vídeos já postados estão liberados pra republicar em cada rede, antes de ativar a rotina
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const redes = (url.searchParams.get("redes") ?? "").split(",").filter(Boolean);
    const intervalo = Math.max(1, Number(url.searchParams.get("intervalo") ?? 20));
    const usuario = await getOrCreateUsuario();
    const canais = await prisma.canal.findMany({ where: { usuarioId: usuario.id, rede: { in: redes } } });

    const resultado = [];
    for (const canal of canais as { id: string; rede: string }[]) {
      const lista = await elegiveisParaCanal(canal.id, usuario.id, intervalo);
      resultado.push({ rede: canal.rede, elegiveis: lista.length });
    }
    return NextResponse.json(resultado);
  } catch (e) {
    return respostaErro(e, "GET /api/rotinas/previa");
  }
}
