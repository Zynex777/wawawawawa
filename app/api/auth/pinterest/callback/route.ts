import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getOrCreateUsuario } from "@/lib/usuario";
import { trocarCode, buscarConta, listarPastas, lerConfig } from "@/lib/pinterest";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const erroPin = url.searchParams.get("error");
  const stateSalvo = (req.headers.get("cookie") ?? "")
    .split("; ")
    .find((c) => c.startsWith("pin_oauth_state="))
    ?.split("=")[1];

  const voltar = (erro?: string) => {
    const destino = new URL("/pinterest", url.origin);
    if (erro) destino.searchParams.set("erro", erro);
    return NextResponse.redirect(destino);
  };

  if (erroPin) return voltar(`Pinterest: ${erroPin === "access_denied" ? "você não autorizou o acesso" : erroPin}`);
  if (!code || !state || state !== stateSalvo) {
    return voltar("Não foi possível confirmar a autorização do Pinterest. Tente novamente.");
  }

  try {
    const tokens = await trocarCode(code, `${url.origin}/api/auth/pinterest/callback`);
    const conta = await buscarConta(tokens.accessToken);
    const usuario = await getOrCreateUsuario();
    const atual = await prisma.canal.findUnique({
      where: { usuarioId_rede: { usuarioId: usuario.id, rede: "pinterest" } },
      select: { config: true },
    });
    // Mantém a pasta e a chave liga/desliga já escolhidas; se só existir uma pasta, já seleciona
    let cfg = lerConfig(atual?.config);
    if (!cfg.boardId) {
      const pastas = await listarPastas(tokens.accessToken).catch(() => []);
      if (pastas.length === 1) cfg = { ...cfg, boardId: pastas[0].id, boardNome: pastas[0].nome };
    }
    await prisma.canal.update({
      where: { usuarioId_rede: { usuarioId: usuario.id, rede: "pinterest" } },
      data: {
        conectado: true,
        contaConectada: conta.username,
        contaId: conta.username,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiraEm: new Date(Date.now() + tokens.expiresIn * 1000),
        config: JSON.stringify(cfg),
      },
    });
    return voltar();
  } catch (e: any) {
    return voltar(e.message ?? "Falha ao conectar com o Pinterest");
  }
}
