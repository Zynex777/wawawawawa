import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getOrCreateUsuario } from "@/lib/usuario";
import { respostaErro } from "@/lib/api-utils";

export const dynamic = "force-dynamic";

// Liga/desliga a rotina
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  try {
    const usuario = await getOrCreateUsuario();
    const { ativa } = await req.json();
    const r = await prisma.rotina.updateMany({
      where: { id: params.id, usuarioId: usuario.id },
      data: { ativa: Boolean(ativa) },
    });
    if (r.count === 0) return NextResponse.json({ erro: "Rotina não encontrada" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return respostaErro(e, "PATCH /api/rotinas/[id]");
  }
}

// Exclui a rotina. As postagens que ela já fez continuam no Histórico.
export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  try {
    const usuario = await getOrCreateUsuario();
    await prisma.rotina.deleteMany({ where: { id: params.id, usuarioId: usuario.id } });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return respostaErro(e, "DELETE /api/rotinas/[id]");
  }
}
