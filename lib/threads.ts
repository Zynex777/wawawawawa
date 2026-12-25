// Threads API (Meta). Usa o mesmo app da Meta, com o produto "Threads API".
// Texto, foto e vídeo. O link no texto fica clicável.
const base = () => process.env.THREADS_API_BASE ?? "https://graph.threads.net/v1.0";

export function urlAutorizacaoThreads(redirectUri: string, state: string) {
  const params = new URLSearchParams({
    client_id: process.env.THREADS_APP_ID ?? "",
    redirect_uri: redirectUri,
    scope: "threads_basic,threads_content_publish",
    response_type: "code",
    state,
  });
  return `https://threads.net/oauth/authorize?${params.toString()}`;
}

async function lerJson(res: Response) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.error) {
    const msg = data?.error?.message || data?.error_message || data?.error_description;
    throw new Error(msg || `Erro ${res.status} na API do Threads`);
  }
  return data;
}

export async function trocarCodePorToken(code: string, redirectUri: string) {
  const data = await lerJson(
    await fetch("https://graph.threads.net/oauth/access_token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: process.env.THREADS_APP_ID ?? "",
        client_secret: process.env.THREADS_APP_SECRET ?? "",
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
        code: code.replace(/#_$/, ""),
      }),
    })
  );
  return { accessToken: data.access_token as string, userId: String(data.user_id) };
}

// Token curto (1h) -> longo (~60 dias)
export async function trocarPorTokenLongo(tokenCurto: string) {
  const params = new URLSearchParams({
    grant_type: "th_exchange_token",
    client_secret: process.env.THREADS_APP_SECRET ?? "",
    access_token: tokenCurto,
  });
  const data = await lerJson(await fetch(`https://graph.threads.net/access_token?${params.toString()}`));
  return { accessToken: data.access_token as string, expiresIn: Number(data.expires_in ?? 60 * 24 * 3600) };
}

export async function renovarToken(tokenLongo: string) {
  const params = new URLSearchParams({ grant_type: "th_refresh_token", access_token: tokenLongo });
  const data = await lerJson(await fetch(`https://graph.threads.net/refresh_access_token?${params.toString()}`));
  return { accessToken: data.access_token as string, expiresIn: Number(data.expires_in ?? 60 * 24 * 3600) };
}

export async function buscarPerfilThreads(accessToken: string) {
  const data = await lerJson(
    await fetch(`${base()}/me?fields=id,username&access_token=${encodeURIComponent(accessToken)}`)
  );
  return { id: String(data.id), username: data.username as string | undefined };
}

type TipoMidia = "TEXT" | "IMAGE" | "VIDEO";
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function criarContainer(userId: string, token: string, campos: Record<string, string>) {
  const data = await lerJson(
    await fetch(`${base()}/${userId}/threads`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...campos, access_token: token }),
    })
  );
  return data.id as string;
}

async function statusContainer(containerId: string, token: string) {
  const data = await lerJson(
    await fetch(`${base()}/${containerId}?fields=status,error_message&access_token=${encodeURIComponent(token)}`)
  );
  return { status: data.status as string, detalhe: data.error_message as string | undefined };
}

async function publicarContainer(userId: string, token: string, containerId: string) {
  const data = await lerJson(
    await fetch(`${base()}/${userId}/threads_publish`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ creation_id: containerId, access_token: token }),
    })
  );
  return data.id as string;
}

// Publica texto, foto ou vídeo. Mídia espera o processamento (até ~40s);
// se passar disso, devolve "processando" e termina depois, no Histórico.
export async function publicarPost(opts: {
  userId: string;
  token: string;
  texto: string;
  urlImagem?: string;
  urlVideo?: string;
  limiteMs?: number;
}): Promise<{ resultado: "publicado" | "processando"; containerId: string; publicadoId?: string }> {
  const texto = opts.texto.slice(0, 500);
  const tipo: TipoMidia = opts.urlVideo ? "VIDEO" : opts.urlImagem ? "IMAGE" : "TEXT";

  const campos: Record<string, string> = { media_type: tipo, text: texto };
  if (tipo === "VIDEO") campos.video_url = opts.urlVideo!;
  if (tipo === "IMAGE") campos.image_url = opts.urlImagem!;

  const containerId = await criarContainer(opts.userId, opts.token, campos);

  if (tipo === "TEXT") {
    const publicadoId = await publicarContainer(opts.userId, opts.token, containerId);
    return { resultado: "publicado", containerId, publicadoId };
  }

  const limite = opts.limiteMs ?? 40000;
  const inicio = Date.now();
  while (Date.now() - inicio < limite) {
    await esperar(4000);
    const { status, detalhe } = await statusContainer(containerId, opts.token);
    if (status === "FINISHED") {
      const publicadoId = await publicarContainer(opts.userId, opts.token, containerId);
      return { resultado: "publicado", containerId, publicadoId };
    }
    if (status === "ERROR" || status === "EXPIRED") {
      throw new Error(`O Threads recusou a mídia (${detalhe ?? status}).`);
    }
  }
  return { resultado: "processando", containerId };
}

// Finaliza um post que ficou processando
export async function finalizarPostPendente(userId: string, token: string, containerId: string) {
  const { status, detalhe } = await statusContainer(containerId, token);
  if (status === "FINISHED") {
    await publicarContainer(userId, token, containerId);
    return "publicado" as const;
  }
  if (status === "ERROR" || status === "EXPIRED") {
    throw new Error(`O Threads recusou a mídia (${detalhe ?? status}).`);
  }
  return "processando" as const;
}

// Igual a finalizarPostPendente, mas devolve o id da publicação (pra poder repostar depois)
export async function finalizarPostPendenteComId(
  userId: string,
  token: string,
  containerId: string
): Promise<{ estado: "publicado" | "processando"; id?: string }> {
  const { status, detalhe } = await statusContainer(containerId, token);
  if (status === "FINISHED") {
    const id = await publicarContainer(userId, token, containerId);
    return { estado: "publicado", id };
  }
  if (status === "ERROR" || status === "EXPIRED") {
    throw new Error(`O Threads recusou a mídia (${detalhe ?? status}).`);
  }
  return { estado: "processando" };
}

// Repost NATIVO (oficial): o post aparece na aba "Reposts" do perfil. Não muda a legenda.
export async function repostarPost(token: string, idDoPost: string): Promise<{ id: string }> {
  const data = await lerJson(
    await fetch(`${base()}/${idDoPost}/repost`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ access_token: token }),
    })
  );
  return { id: String(data.id) };
}

// Lista os posts do perfil (mais novos primeiro) pra recuperar os ids de publicações antigas
export async function listarPostsThreads(
  userId: string,
  token: string,
  maxPaginas = 4
): Promise<{ id: string; text?: string; timestamp?: string }[]> {
  const posts: { id: string; text?: string; timestamp?: string }[] = [];
  let depois: string | undefined;
  for (let i = 0; i < maxPaginas; i++) {
    const params = new URLSearchParams({ fields: "id,text,timestamp", limit: "50", access_token: token });
    if (depois) params.set("after", depois);
    const data = await lerJson(await fetch(`${base()}/${userId}/threads?${params.toString()}`));
    posts.push(...(data.data ?? []));
    depois = data.paging?.cursors?.after;
    if (!depois || !data.paging?.next) break;
  }
  return posts;
}
