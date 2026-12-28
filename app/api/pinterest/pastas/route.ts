import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getOrCreateUsuario } from "@/lib/usuario";
import { respostaErro } from "@/lib/api-utils";
import { listarPastas, criarPasta, ErroPinterest } from "@/lib/pinterest";
import { tokenPinterest } from "@/lib/publicar";

export const dynamic = "force-dynamic";

async function token() {
  const usuario = await getOrCreateUsuario();
  const canal = await prisma.canal.findUnique({ where: { usuarioId_rede: { usuarioId: usuario.id, rede: "pinterest" } } });
  if (!canal || !canal.conectado || !canal.accessToken) throw new ErroPinterest("Pinterest desconectado.", { reconectar: true });
  return tokenPinterest(canal);
}

function falha(e: unknown, onde: string) {
  if (e instanceof ErroPinterest) return NextResponse.json({ erro: e.message, reconectar: e.reconectar }, { status: e.reconectar ? 401 : 502 });
  return respostaErro(e, onde);
}

export async function GET() {
  try {
    return NextResponse.json(await listarPastas(await token()));
  } catch (e) {
    return falha(e, "GET /api/pinterest/pastas");
  }
}

export async function POST(req: Request) {
  try {
    const { nome } = await req.json();
    const n = String(nome ?? "").trim();
    if (!n) return NextResponse.json({ erro: "Digite o nome da pasta." }, { status: 400 });
    return NextResponse.json(await criarPasta(await token(), n), { status: 201 });
  } catch (e) {
    return falha(e, "POST /api/pinterest/pastas");
  }
}
