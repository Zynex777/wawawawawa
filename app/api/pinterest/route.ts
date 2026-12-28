import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getOrCreateUsuario } from "@/lib/usuario";
import { respostaErro } from "@/lib/api-utils";
import { lerConfig } from "@/lib/pinterest";

export const dynamic = "force-dynamic";

async function canalPinterest() {
  const usuario = await getOrCreateUsuario();
  return prisma.canal.findUnique({ where: { usuarioId_rede: { usuarioId: usuario.id, rede: "pinterest" } } });
}

// Estado da integração. Os tokens nunca saem do servidor.
export async function GET() {
  try {
    const canal = await canalPinterest();
    if (!canal) return NextResponse.json({ erro: "Canal não encontrado" }, { status: 404 });
    const cfg = lerConfig(canal.config);
    return NextResponse.json({
      canalId: canal.id,
      conectado: canal.conectado && Boolean(canal.accessToken),
      conta: canal.contaConectada,
      boardId: cfg.boardId ?? null,
      boardNome: cfg.boardNome ?? null,
      auto: cfg.auto,
      expiraEm: canal.expiraEm,
      credenciais: Boolean(process.env.PINTEREST_APP_ID && process.env.PINTEREST_APP_SECRET),
      sandbox: /sandbox/i.test(process.env.PINTEREST_API_BASE ?? ""),
    });
  } catch (e) {
    return respostaErro(e, "GET /api/pinterest");
  }
}

// Salva a pasta escolhida e/ou liga/desliga a publicação automática
export async function PATCH(req: Request) {
  try {
    const canal = await canalPinterest();
    if (!canal) return NextResponse.json({ erro: "Canal não encontrado" }, { status: 404 });
    const body = await req.json();
    const cfg = lerConfig(canal.config);
    if (typeof body.auto === "boolean") cfg.auto = body.auto;
    if (typeof body.boardId === "string" && body.boardId) {
      cfg.boardId = body.boardId;
      cfg.boardNome = typeof body.boardNome === "string" ? body.boardNome.slice(0, 100) : undefined;
    }
    await prisma.canal.update({ where: { id: canal.id }, data: { config: JSON.stringify(cfg) } });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return respostaErro(e, "PATCH /api/pinterest");
  }
}
