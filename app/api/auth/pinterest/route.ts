import { NextResponse } from "next/server";
import { urlAutorizacao } from "@/lib/pinterest";

export async function GET(req: Request) {
  if (!process.env.PINTEREST_APP_ID || !process.env.PINTEREST_APP_SECRET) {
    return NextResponse.json(
      { erro: "PINTEREST_APP_ID e PINTEREST_APP_SECRET não estão configuradas no Vercel" },
      { status: 500 }
    );
  }
  const origin = new URL(req.url).origin;
  const state = crypto.randomUUID();
  const res = NextResponse.redirect(urlAutorizacao(`${origin}/api/auth/pinterest/callback`, state));
  res.cookies.set("pin_oauth_state", state, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 600 });
  return res;
}
