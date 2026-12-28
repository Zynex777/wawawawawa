import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getOrCreateUsuario } from "@/lib/usuario";
import { respostaErro } from "@/lib/api-utils";
import { elegiveisParaCanal } from "@/lib/rotina";

export const dynamic = "force-dynamic";

const HORARIO = /^([01]?\d|2[0-3]):[0-5]\d$/;
const FREQ = ["diaria", "semanal", "quinzenal", "mensal", "personalizada"];

// A rotina do Pinterest é uma Rotina comum (a mesma da Central de Repostagem) só com a rede "pinterest".
async function canalPin(usuarioId: string) {
  return prisma.canal.findUnique({ where: { usuarioId_rede: { usuarioId, rede: "pinterest" } } });
}

export async function GET() {
  try {
    const usuario = await getOrCreateUsuario();
    const rotina = await prisma.rotina.findFirst({ where: { usuarioId: usuario.id, redes: "pinterest" }, orderBy: { criadoEm: "desc" } });
    const canal = await canalPin(usuario.id);
    const elegiveis = canal && rotina ? (await elegiveisParaCanal(canal.id, usuario.id, rotina.intervaloDias)).length : null;
    return NextResponse.json({ rotina, elegiveis });
  } catch (e) {
    return respostaErro(e, "GET /api/pinterest/rotina");
  }
}

// Cria (ou substitui) a rotina do Pinterest
export async function POST(req: Request) {
  try {
    const usuario = await getOrCreateUsuario();
    const body = await req.json();
    const horarios: string[] = (Array.isArray(body.horarios) ? body.horarios : []).map((h: string) => String(h).trim());
    const frequencia = FREQ.includes(body.frequencia) ? body.frequencia : "diaria";
    const diasSemana: number[] = (Array.isArray(body.diasSemana) ? body.diasSemana : []).map(Number).filter((n: number) => n >= 0 && n <= 6);
    const intervaloDias = Math.round(Number(body.intervaloDias ?? 30));
    if (horarios.length === 0 || horarios.length > 12 || horarios.some((h) => !HORARIO.test(h))) {
      return NextResponse.json({ erro: "Horários inválidos. Use o formato 09:00 (até 12 por dia)." }, { status: 400 });
    }
    if (!(intervaloDias >= 1 && intervaloDias <= 365)) {
      return NextResponse.json({ erro: "O intervalo para repetir o mesmo produto precisa ser de 1 a 365 dias." }, { status: 400 });
    }
    if ((frequencia === "semanal" || frequencia === "personalizada") && diasSemana.length === 0) {
      return NextResponse.json({ erro: "Escolha ao menos um dia da semana." }, { status: 400 });
    }
    const canal = await canalPin(usuario.id);
    if (!canal || !canal.conectado) return NextResponse.json({ erro: "Conecte o Pinterest primeiro." }, { status: 400 });

    await prisma.rotina.deleteMany({ where: { usuarioId: usuario.id, redes: "pinterest" } });
    const rotina = await prisma.rotina.create({
      data: {
        usuarioId: usuario.id,
        redes: "pinterest",
        horarios: horarios.map((h) => h.padStart(5, "0")).join(","),
        intervaloDias,
        frequencia,
        diasSemana: diasSemana.length ? [...new Set(diasSemana)].sort().join(",") : null,
        diaDoMes: frequencia === "mensal" ? new Date().getUTCDate() : null,
        legendaModo: "nova",
        ativa: true,
      },
    });
    return NextResponse.json(rotina, { status: 201 });
  } catch (e) {
    return respostaErro(e, "POST /api/pinterest/rotina");
  }
}

export async function DELETE() {
  try {
    const usuario = await getOrCreateUsuario();
    await prisma.rotina.deleteMany({ where: { usuarioId: usuario.id, redes: "pinterest" } });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return respostaErro(e, "DELETE /api/pinterest/rotina");
  }
}
