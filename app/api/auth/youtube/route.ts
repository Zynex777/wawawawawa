import { NextResponse } from "next/server";
import { urlAutorizacao } from "@/lib/youtube";

export async function GET(req: Request) {
  if (!process.env.YOUTUBE_CLIENT_ID || !process.env.YOUTUBE_CLIENT_SECRET) {
    return NextResponse.json(
      { erro: "YOUTUBE_CLIENT_ID e YOUTUBE_CLIENT_SECRET não estão configuradas no Vercel" },
      { status: 500 }
    );
  }
  const origin = new URL(req.url).origin;
  const state = crypto.randomUUID();
  const res = NextResponse.redirect(urlAutorizacao(`${origin}/api/auth/youtube/callback`, state));
  res.cookies.set("yt_oauth_state", state, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 600 });
  return res;
}
