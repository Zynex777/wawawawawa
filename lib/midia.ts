import { garantirBucketVideos } from "@/lib/supabase-admin";
import { traduzirErroStorage } from "@/lib/erros-storage";

export type CheckMidia =
  | { ok: true; contentType: string }
  | { ok: false; erro: string; status?: number; temporario?: boolean };

const ehDoSupabase = (url: string) => url.includes("/storage/v1/object/");

// Baixa só o início do arquivo pra saber se o link responde (sem baixar o vídeo inteiro)
export async function verificarMidia(url: string): Promise<CheckMidia> {
  try {
    const res = await fetch(url, {
      headers: { Range: "bytes=0-1023" },
      signal: AbortSignal.timeout(15000),
    });
    const contentType = res.headers.get("content-type") ?? "";
    await res.body?.cancel().catch(() => {});

    if (res.status === 200 || res.status === 206) return { ok: true, contentType };
    if (res.status === 402) {
      return { ok: false, status: 402, temporario: true, erro: traduzirErroStorage("HTTP 402") };
    }
    if (res.status === 400 || res.status === 403) {
      return {
        ok: false,
        status: res.status,
        erro: `O Supabase recusou o acesso ao arquivo (HTTP ${res.status}). O bucket "videos" pode estar privado.`,
      };
    }
    if (res.status === 404) {
      return { ok: false, status: 404, erro: "O arquivo não foi encontrado no armazenamento (HTTP 404). Envie o vídeo de novo." };
    }
    return {
      ok: false,
      status: res.status,
      temporario: res.status >= 500,
      erro: `O arquivo não está acessível (HTTP ${res.status}).`,
    };
  } catch (e: any) {
    return { ok: false, temporario: true, erro: `Não consegui acessar o arquivo: ${e?.message ?? "sem resposta"}` };
  }
}

// Só checa links do nosso Supabase. Se estiver bloqueado, tenta consertar o bucket e checa de novo.
export async function checarEReparar(url: string): Promise<CheckMidia> {
  if (!ehDoSupabase(url)) return { ok: true, contentType: "" };

  const primeira = await verificarMidia(url);
  if (primeira.ok) return primeira;

  if (primeira.status === 400 || primeira.status === 403 || primeira.status === 404) {
    try {
      const r = await garantirBucketVideos();
      if (r.tornouPublico || r.criado) {
        const segunda = await verificarMidia(url);
        if (segunda.ok) return segunda;
        return segunda;
      }
    } catch {
      // sem permissão pra consertar: devolve o erro original
    }
  }
  return primeira;
}
