import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getOrCreateUsuario } from "@/lib/usuario";
import { trocarCode, buscarCanal } from "@/lib/youtube";

// Um login do Google conecta os dois: "YouTube" e "YouTube Shorts" usam o mesmo canal e os mesmos tokens.
export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const erroGoogle = url.searchParams.get("error");
  const stateSalvo = (req.headers.get("cookie") ?? "")
    .split("; ")
    .find((c) => c.startsWith("yt_oauth_state="))
    ?.split("=")[1];

  const irParaCanais = (erro?: string) => {
    const destino = new URL("/canais", url.origin);
    if (erro) destino.searchParams.set("erro", erro);
    return NextResponse.redirect(destino);
  };

  if (erroGoogle) return irParaCanais(`YouTube: ${erroGoogle === "access_denied" ? "você não autorizou o acesso" : erroGoogle}`);
  if (!code || !state || state !== stateSalvo) {
    return irParaCanais("Não foi possível confirmar a autorização do YouTube. Tente novamente.");
  }

  try {
    const tokens = await trocarCode(code, `${url.origin}/api/auth/youtube/callback`);
    if (!tokens.refreshToken) {
      return irParaCanais(
        "O Google não devolveu a autorização de renovação. Em myaccount.google.com/permissions remova o acesso do app e conecte de novo."
      );
    }
    const canal = await buscarCanal(tokens.accessToken);

    const usuario = await getOrCreateUsuario();
    await prisma.canal.updateMany({
      where: { usuarioId: usuario.id, rede: { in: ["youtube", "youtube_shorts"] } },
      data: {
        conectado: true,
        contaConectada: canal.titulo,
        contaId: canal.id,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiraEm: new Date(Date.now() + tokens.expiresIn * 1000),
      },
    });
    return irParaCanais();
  } catch (e: any) {
    return irParaCanais(e.message ?? "Falha ao conectar com o YouTube");
  }
}
