// YouTube (Google OAuth 2.0 + YouTube Data API v3, videos.insert com upload retomável).
// Tudo roda no servidor: client_secret e tokens nunca vão pro navegador.
// As URLs-base podem ser trocadas por variável de ambiente (usado nos testes com servidor simulado).

const authBase = () => process.env.GOOGLE_AUTH_BASE ?? "https://accounts.google.com";
const oauthBase = () => process.env.GOOGLE_OAUTH_BASE ?? "https://oauth2.googleapis.com";
const apiBase = () => process.env.YOUTUBE_API_BASE ?? "https://www.googleapis.com";

export const ESCOPOS_YOUTUBE = [
  "https://www.googleapis.com/auth/youtube.upload", // enviar vídeos
  "https://www.googleapis.com/auth/youtube.readonly", // nome do canal e status do processamento
];

export type Privacidade = "public" | "unlisted" | "private";

export class ErroYoutube extends Error {
  temporario: boolean;
  reconectar: boolean;
  constructor(msg: string, opts: { temporario?: boolean; reconectar?: boolean } = {}) {
    super(msg);
    this.temporario = Boolean(opts.temporario);
    this.reconectar = Boolean(opts.reconectar);
  }
}

function traduzirErro(status: number, corpo: any): ErroYoutube {
  const razao: string = corpo?.error?.errors?.[0]?.reason ?? "";
  const msg: string = corpo?.error?.message ?? `Erro ${status}`;
  if (status === 401) {
    return new ErroYoutube("A autorização do YouTube expirou ou foi revogada. Reconecte o canal.", { reconectar: true });
  }
  if (["quotaExceeded", "dailyLimitExceeded", "rateLimitExceeded", "userRateLimitExceeded"].includes(razao)) {
    return new ErroYoutube(
      "A cota diária da API do YouTube acabou (reinicia à meia-noite, horário do Pacífico). O app tenta de novo depois.",
      { temporario: true }
    );
  }
  if (razao === "uploadLimitExceeded") {
    return new ErroYoutube("O canal atingiu o limite de envios do YouTube. Tente mais tarde.", { temporario: true });
  }
  if (status >= 500) {
    return new ErroYoutube(`O YouTube está instável (HTTP ${status}). O app tenta de novo.`, { temporario: true });
  }
  return new ErroYoutube(`O YouTube recusou: ${msg}`);
}

// ---------- Login (OAuth) ----------

export function urlAutorizacao(redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    client_id: (process.env.YOUTUBE_CLIENT_ID ?? "").trim(),
    redirect_uri: redirectUri,
    response_type: "code",
    scope: ESCOPOS_YOUTUBE.join(" "),
    access_type: "offline", // devolve o refresh_token
    prompt: "consent", // força devolver o refresh_token mesmo em reconexão
    include_granted_scopes: "true",
    state,
  });
  return `${authBase()}/o/oauth2/v2/auth?${params.toString()}`;
}

async function pedirToken(corpo: Record<string, string>) {
  const res = await fetch(`${oauthBase()}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: (process.env.YOUTUBE_CLIENT_ID ?? "").trim(),
      client_secret: (process.env.YOUTUBE_CLIENT_SECRET ?? "").trim(),
      ...corpo,
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (json?.error === "invalid_grant") {
      throw new ErroYoutube("A autorização do YouTube expirou ou foi revogada. Reconecte o canal.", { reconectar: true });
    }
    throw new ErroYoutube(`O Google recusou o login: ${json?.error_description ?? json?.error ?? res.status}`, {
      temporario: res.status >= 500,
    });
  }
  return json as { access_token: string; expires_in: number; refresh_token?: string };
}

export async function trocarCode(code: string, redirectUri: string) {
  const j = await pedirToken({ grant_type: "authorization_code", code, redirect_uri: redirectUri });
  return { accessToken: j.access_token, refreshToken: j.refresh_token, expiresIn: j.expires_in };
}

export async function renovarAccessToken(refreshToken: string) {
  const j = await pedirToken({ grant_type: "refresh_token", refresh_token: refreshToken });
  return { accessToken: j.access_token, expiresIn: j.expires_in };
}

// Devolve um access token válido. Renova sozinho (o do Google dura ~1h) e pede pra salvar o novo.
export async function tokenValido(
  canal: { accessToken: string | null; refreshToken: string | null; expiraEm: Date | null },
  persistir: (novo: { accessToken: string; expiraEm: Date }) => Promise<void>
): Promise<string> {
  const folga = 2 * 60e3;
  if (canal.accessToken && canal.expiraEm && canal.expiraEm.getTime() - Date.now() > folga) {
    return canal.accessToken;
  }
  if (!canal.refreshToken) {
    throw new ErroYoutube("O YouTube não tem autorização de renovação. Reconecte o canal.", { reconectar: true });
  }
  const novo = await renovarAccessToken(canal.refreshToken);
  const expiraEm = new Date(Date.now() + novo.expiresIn * 1000);
  await persistir({ accessToken: novo.accessToken, expiraEm });
  return novo.accessToken;
}

export async function buscarCanal(accessToken: string): Promise<{ id: string; titulo: string }> {
  const res = await fetch(`${apiBase()}/youtube/v3/channels?part=snippet&mine=true`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw traduzirErro(res.status, json);
  const item = json?.items?.[0];
  if (!item) throw new ErroYoutube("Essa conta Google não tem um canal do YouTube. Crie o canal e conecte de novo.");
  return { id: item.id, titulo: item.snippet?.title ?? item.id };
}

export async function revogar(token: string): Promise<void> {
  try {
    await fetch(`${oauthBase()}/revoke`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
    });
  } catch {
    // revogar é "o melhor possível": se falhar, o app desconecta do mesmo jeito
  }
}

// ---------- Título, descrição e hashtags ----------

const STOP = new Set([
  "com", "para", "sem", "uma", "uns", "umas", "dos", "das", "nos", "nas", "por", "que", "seu", "sua", "novo", "nova",
  "kit", "original", "premium", "combo", "unidade", "unidades", "cor", "cores", "tamanho", "pra", "mais", "super",
]);

const limpar = (s: string) => s.replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
const semAcento = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

export function palavrasChave(nome: string, max = 3): string[] {
  const vistas = new Set<string>();
  for (const w of semAcento(nome).toLowerCase().split(/[^a-z0-9]+/)) {
    if (w.length >= 4 && !STOP.has(w) && !/^\d+$/.test(w)) vistas.add(w);
    if (vistas.size >= max) break;
  }
  return [...vistas];
}

function cortar(s: string, max: number): string {
  if (s.length <= max) return s;
  const corte = s.slice(0, max - 1);
  const ult = corte.lastIndexOf(" ");
  return (ult > max * 0.6 ? corte.slice(0, ult) : corte).trimEnd() + "…";
}

// Usa só dados reais do produto (nome, texto com preço/link já gerados). Não inventa nada.
export function gerarMetadados(o: { nome: string; texto: string; shorts: boolean; loja?: string | null }) {
  const nome = limpar(o.nome);
  const lojaTag = o.loja ? semAcento(o.loja).toLowerCase().replace(/[^a-z0-9]/g, "") : "";
  const chaves = palavrasChave(nome);

  const hashtags = [
    ...chaves,
    ...(lojaTag ? [lojaTag] : []),
    "achadinhos",
    "ofertas",
    ...(o.shorts ? ["Shorts"] : []),
  ];
  const unicas = [...new Set(hashtags)].slice(0, 8).map((h) => `#${h}`); // acima de 15 o YouTube ignora todas

  const sufixoShorts = o.shorts ? " #Shorts" : "";
  const gancho = " | Confira";
  let titulo = nome;
  if ((nome + gancho + sufixoShorts).length <= 100) titulo = nome + gancho;
  titulo = cortar(titulo, 100 - sufixoShorts.length) + sufixoShorts;

  const descricao = cortar(limpar0(o.texto) + "\n\n" + unicas.join(" "), 4900);
  const tags: string[] = [];
  let total = 0;
  for (const t of [...chaves, ...(lojaTag ? [lojaTag] : []), "achadinhos", "ofertas", ...(o.shorts ? ["shorts"] : [])]) {
    if (total + t.length + 1 > 450) break;
    tags.push(t);
    total += t.length + 1;
  }
  return { titulo, descricao, tags };
}

// Mantém as quebras de linha do texto (só tira os sinais que o YouTube não aceita)
function limpar0(s: string) {
  return s.replace(/[<>]/g, "").trim();
}

// ---------- Upload retomável (videos.insert) ----------

const BLOCO_PADRAO = 8 * 1024 * 1024; // múltiplo de 256 KiB, como o Google exige
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function iniciarSessao(
  token: string,
  meta: { titulo: string; descricao: string; tags: string[]; privacidade: Privacidade },
  tamanho: number,
  tipo: string
): Promise<string> {
  const res = await fetch(`${apiBase()}/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Length": String(tamanho),
      "X-Upload-Content-Type": tipo,
    },
    body: JSON.stringify({
      snippet: { title: meta.titulo, description: meta.descricao, tags: meta.tags, categoryId: "22" },
      status: { privacyStatus: meta.privacidade, selfDeclaredMadeForKids: false },
    }),
  });
  if (!res.ok) throw traduzirErro(res.status, await res.json().catch(() => ({})));
  const local = res.headers.get("location");
  if (!local) throw new ErroYoutube("O YouTube não devolveu o endereço de envio.", { temporario: true });
  return local;
}

type Progresso = { concluido: { id: string } } | { proximo: number };

async function lerResposta(res: Response, total: number): Promise<Progresso> {
  if (res.status === 200 || res.status === 201) {
    const j = await res.json().catch(() => ({}));
    if (!j?.id) throw new ErroYoutube("O YouTube concluiu o envio sem informar o vídeo.", { temporario: true });
    return { concluido: { id: j.id } };
  }
  if (res.status === 308) {
    const faixa = res.headers.get("range"); // "bytes=0-12345"
    const ultimo = faixa ? parseInt(faixa.split("-")[1], 10) : -1;
    return { proximo: Math.min(ultimo + 1, total) };
  }
  throw traduzirErro(res.status, await res.json().catch(() => ({})));
}

async function consultarProgresso(sessao: string, total: number): Promise<Progresso> {
  const res = await fetch(sessao, { method: "PUT", headers: { "Content-Range": `bytes */${total}` }, redirect: "manual" });
  return lerResposta(res, total);
}

async function enviarEmBlocos(sessao: string, bytes: Uint8Array, tipo: string, bloco: number): Promise<string> {
  const total = bytes.length;
  let inicio = 0;
  let tentativas = 0;

  for (;;) {
    const fim = Math.min(inicio + bloco, total);
    try {
      const res = await fetch(sessao, {
        method: "PUT",
        headers: { "Content-Range": `bytes ${inicio}-${fim - 1}/${total}`, "Content-Type": tipo },
        body: bytes.subarray(inicio, fim),
        redirect: "manual",
      });
      const p = await lerResposta(res, total);
      if ("concluido" in p) return p.concluido.id;
      inicio = p.proximo;
      tentativas = 0;
    } catch (e: any) {
      // Erro do Google que não adianta repetir (ex.: cota, token): sobe direto
      if (e instanceof ErroYoutube && !e.temporario) throw e;
      if (++tentativas > 3) {
        throw e instanceof ErroYoutube ? e : new ErroYoutube(`Falha de conexão no envio: ${e?.message ?? e}`, { temporario: true });
      }
      await espera(500 * tentativas);
      // Pergunta ao YouTube até onde ele recebeu, e retoma dali
      try {
        const p = await consultarProgresso(sessao, total);
        if ("concluido" in p) return p.concluido.id;
        inicio = p.proximo;
      } catch {
        // tenta de novo no próximo ciclo do laço
      }
    }
  }
}

export async function enviarVideo(o: {
  token: string;
  urlVideo: string;
  titulo: string;
  descricao: string;
  tags: string[];
  privacidade: Privacidade;
  tamanhoBloco?: number;
}): Promise<{ videoId: string }> {
  const origem = await fetch(o.urlVideo);
  if (!origem.ok) {
    throw new ErroYoutube(`Não consegui baixar o vídeo (HTTP ${origem.status}).`, {
      temporario: origem.status === 402 || origem.status >= 500,
    });
  }
  const bytes = new Uint8Array(await origem.arrayBuffer());
  const tipoRecebido = origem.headers.get("content-type") ?? "";
  const tipo = tipoRecebido.startsWith("video/") ? tipoRecebido : "video/mp4";

  const sessao = await iniciarSessao(o.token, o, bytes.length, tipo);
  const videoId = await enviarEmBlocos(sessao, bytes, tipo, o.tamanhoBloco ?? BLOCO_PADRAO);
  return { videoId };
}

// ---------- Acompanhamento do processamento ----------

export type StatusYoutube =
  | { estado: "processando" }
  | { estado: "publicado"; privacidadeReal?: string }
  | { estado: "falhou"; erro: string };

export async function verificarProcessamento(token: string, videoId: string): Promise<StatusYoutube> {
  const res = await fetch(
    `${apiBase()}/youtube/v3/videos?part=status,processingDetails&id=${encodeURIComponent(videoId)}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw traduzirErro(res.status, json);

  const item = json?.items?.[0];
  if (!item) return { estado: "falhou", erro: "O vídeo não foi encontrado no canal (foi removido ou rejeitado)." };

  const up: string = item.status?.uploadStatus ?? "";
  if (up === "failed") return { estado: "falhou", erro: `O YouTube não processou o vídeo (${item.status?.failureReason ?? "falha"}).` };
  if (up === "rejected") return { estado: "falhou", erro: `O YouTube rejeitou o vídeo (${item.status?.rejectionReason ?? "rejeitado"}).` };
  if (up === "deleted") return { estado: "falhou", erro: "O vídeo foi removido do YouTube." };

  const proc: string = item.processingDetails?.processingStatus ?? "";
  if (proc === "failed" || proc === "terminated") {
    return { estado: "falhou", erro: `O processamento do vídeo falhou (${item.processingDetails?.processingFailureReason ?? proc}).` };
  }
  if (up === "processed" || proc === "succeeded") {
    return { estado: "publicado", privacidadeReal: item.status?.privacyStatus };
  }
  return { estado: "processando" };
}

export const urlDoVideo = (id: string, shorts: boolean) =>
  shorts ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`;
