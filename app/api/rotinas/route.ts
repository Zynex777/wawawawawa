import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getOrCreateUsuario } from "@/lib/usuario";
import { respostaErro } from "@/lib/api-utils";
import { elegiveisParaCanal } from "@/lib/rotina";

export const dynamic = "force-dynamic";

const HORARIO = /^([01]?\d|2[0-3]):[0-5]\d$/;

export async function GET() {
  try {
    const usuario = await getOrCreateUsuario();
    const rotinas = await prisma.rotina.findMany({ where: { usuarioId: usuario.id }, orderBy: { criadoEm: "desc" } });
    const canais = await prisma.canal.findMany({ where: { usuarioId: usuario.id } });

    const lista = [];
    for (const r of rotinas as { id: string; redes: string; intervaloDias: number }[]) {
      const redesInfo = [];
      for (const rede of r.redes.split(",")) {
        const canal = canais.find((c: { rede: string }) => c.rede === rede);
        const elegiveis = canal ? (await elegiveisParaCanal(canal.id, usuario.id, r.intervaloDias)).length : 0;
        redesInfo.push({ rede, elegiveis });
      }
      lista.push({ ...r, redesInfo });
    }
    return NextResponse.json(lista);
  } catch (e) {
    return respostaErro(e, "GET /api/rotinas");
  }
}

export async function POST(req: Request) {
  try {
    const usuario = await getOrCreateUsuario();
    const body = await req.json();
    const redes: string[] = Array.isArray(body.redes) ? body.redes : [];
    const horarios: string[] = (Array.isArray(body.horarios) ? body.horarios : []).map((h: string) => String(h).trim());
    const intervaloDias = Math.round(Number(body.intervaloDias ?? 20));

    if (redes.length === 0) return NextResponse.json({ erro: "Escolha pelo menos uma rede" }, { status: 400 });
    if (horarios.length === 0 || horarios.length > 12 || horarios.some((h) => !HORARIO.test(h))) {
      return NextResponse.json({ erro: "Horários inválidos. Use o formato 09:00, 12:00 (até 12 por dia)." }, { status: 400 });
    }
    if (!(intervaloDias >= 1 && intervaloDias <= 365)) {
      return NextResponse.json({ erro: "O intervalo precisa ser entre 1 e 365 dias." }, { status: 400 });
    }

    const canais = await prisma.canal.findMany({
      where: { usuarioId: usuario.id, rede: { in: redes }, conectado: true, suporte: "automatico" },
    });
    if (canais.length === 0) {
      return NextResponse.json({ erro: "Nenhuma das redes escolhidas está conectada com postagem automática." }, { status: 400 });
    }

    const rotina = await prisma.rotina.create({
      data: {
        usuarioId: usuario.id,
        redes: canais.map((c: { rede: string }) => c.rede).join(","),
        horarios: horarios.map((h) => h.padStart(5, "0")).join(","),
        intervaloDias,
        ativa: true,
      },
    });
    return NextResponse.json(rotina, { status: 201 });
  } catch (e) {
    return respostaErro(e, "POST /api/rotinas");
  }
}
