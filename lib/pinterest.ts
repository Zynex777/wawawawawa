// Integração com a API oficial do Pinterest (v5): login OAuth 2.0, pastas (boards) e Pins de foto e vídeo.
// Docs: https://developers.pinterest.com/docs/api/v5/

const SCOPES = process.env.PINTEREST_SCOPES ?? "boards:read,boards:write,pins:read,pins:write,user_accounts:read";

// Com acesso "Trial" o Pinterest só deixa criar Pins pela API de testes (sandbox) ou os deixa visíveis só pra você.
// Para usar a API de testes, defina PINTEREST_API_BASE=https://api-sandbox.pinterest.com na Vercel.
function base() {
  return (process.env.PINTEREST_API_BASE ?? "https://api.pinterest.com").replace(/\/$/, "");
}

export class ErroPinterest extends Error {
  temporario: boolean;
  reconectar: boolean;
  constructor(mensagem: string, opcoes: { temporario?: boolean; reconectar?: boolean } = {}) {
    super(mensagem);
    this.temporario = Boolean(opcoes.temporario);
    this.reconectar = Boolean(opcoes.reconectar);
  }
}

function traduzir(status: number, corpo: any): ErroPinterest {
  const msg: string = corpo?.message ?? corpo?.error_description ?? corpo?.error ?? "";
  const cod = corpo?.code;
  if (status === 401 || cod === 2) {
    return new ErroPinterest("O Pinterest recusou o acesso (login vencido ou revogado). Reconecte a conta na tela Pinterest.", { reconectar: true });
  }
  if (status === 403) {
    if (/trial/i.test(msg)) {
      return new ErroPinterest(
        "Seu app do Pinterest ainda está com acesso \"Trial\": o Pinterest só libera a criação de Pins depois da aprovação do acesso Standard (ou pela API de testes). " + msg
      );
    }
    return new ErroPinterest(`O Pinterest não deu permissão para essa ação. ${msg}`.trim());
  }
  if (status === 404) return new ErroPinterest(`O Pinterest não achou o item (a pasta pode ter sido apagada). ${msg}`.trim());
  if (status === 429) return new ErroPinterest("Limite de chamadas do Pinterest atingido. O app tenta de novo mais tarde.", { temporario: true });
  if (status >= 500) return new ErroPinterest(`O Pinterest está com instabilidade (${status}). ${msg}`.trim(), { temporario: true });
  return new ErroPinterest(msg ? `Pinterest: ${msg}` : `Pinterest recusou o pedido (${status}).`);
}

async function chamar(token: string, caminho: string, init: { method?: string; json?: unknown } = {}): Promise<any> {
  let res: Response;
  try {
    res = await fetch(`${base()}${caminho}`, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
      signal: AbortSignal.timeout(25000),
    });
  } catch (e: any) {
    throw new ErroPinterest(`Não consegui falar com o Pinterest (${e?.message ?? "rede"}).`, { temporario: true });
  }
  const texto = await res.text();
  let corpo: any = {};
  try {
    corpo = texto ? JSON.parse(texto) : {};
  } catch {
    corpo = { message: texto.slice(0, 200) };
  }
  if (!res.ok) throw traduzir(res.status, corpo);
  return corpo;
}

// ---------- OAuth ----------

export function urlAutorizacao(redirectUri: string, state: string): string {
  const p = new URLSearchParams({
    client_id: (process.env.PINTEREST_APP_ID ?? "").trim(),
    redirect_uri: redirectUri,
    response_type: "code",
    scope: SCOPES,
    state,
  });
  return `https://www.pinterest.com/oauth/?${p.toString()}`;
}

type Tokens = { accessToken: string; refreshToken: string | null; expiresIn: number };

async function pedirToken(form: Record<string, string>): Promise<Tokens> {
  const id = (process.env.PINTEREST_APP_ID ?? "").trim();
  const segredo = (process.env.PINTEREST_APP_SECRET ?? "").trim();
  let res: Response;
  try {
    res = await fetch(`${base()}/v5/oauth/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${id}:${segredo}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(25000),
    });
  } catch (e: any) {
    throw new ErroPinterest(`Não consegui falar com o Pinterest (${e?.message ?? "rede"}).`, { temporario: true });
  }
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) {
    const msg = j.message ?? j.error_description ?? j.error ?? `erro ${res.status}`;
    const reconectar = res.status === 400 || res.status === 401;
    throw new ErroPinterest(
      reconectar
        ? `O Pinterest recusou o login (${msg}). Confira PINTEREST_APP_ID, PINTEREST_APP_SECRET e o endereço de retorno, ou reconecte.`
        : `Pinterest: ${msg}`,
      { reconectar, temporario: res.status >= 500 }
    );
  }
  return {
    accessToken: j.access_token,
    refreshToken: j.refresh_token ?? null,
    expiresIn: Number(j.expires_in ?? 2592000),
  };
}

export function trocarCode(code: string, redirectUri: string) {
  return pedirToken({ grant_type: "authorization_code", code, redirect_uri: redirectUri, continuous_refresh: "true" });
}

export function renovar(refreshToken: string) {
  return pedirToken({ grant_type: "refresh_token", refresh_token: refreshToken, continuous_refresh: "true" });
}

// Renova o token quando falta menos de 2 dias (ele dura ~30). Salva o novo via `salvar`.
export async function tokenValido(
  canal: { accessToken: string | null; refreshToken: string | null; expiraEm: Date | null },
  salvar: (novo: { accessToken: string; refreshToken?: string | null; expiraEm: Date }) => Promise<void>
): Promise<string> {
  const token = canal.accessToken;
  if (!token) throw new ErroPinterest("Pinterest desconectado. Conecte a conta na tela Pinterest.", { reconectar: true });
  const folga = 2 * 24 * 3600e3;
  if (canal.expiraEm && canal.expiraEm.getTime() - Date.now() > folga) return token;
  if (!canal.refreshToken) return token; // sem renovação possível: tenta com o atual
  try {
    const t = await renovar(canal.refreshToken);
    await salvar({
      accessToken: t.accessToken,
      ...(t.refreshToken ? { refreshToken: t.refreshToken } : {}),
      expiraEm: new Date(Date.now() + t.expiresIn * 1000),
    });
    return t.accessToken;
  } catch (e: any) {
    if (e instanceof ErroPinterest && e.reconectar && (!canal.expiraEm || canal.expiraEm.getTime() < Date.now())) throw e;
    return token;
  }
}

// ---------- Conta e pastas ----------

export async function buscarConta(token: string): Promise<{ username: string }> {
  const j = await chamar(token, "/v5/user_account");
  return { username: String(j.username ?? j.business_name ?? "Pinterest") };
}

export type Pasta = { id: string; nome: string; privacidade: string };

export async function listarPastas(token: string): Promise<Pasta[]> {
  const todas: Pasta[] = [];
  let bookmark: string | undefined;
  for (let i = 0; i < 5; i++) {
    const j = await chamar(token, `/v5/boards?page_size=100${bookmark ? `&bookmark=${encodeURIComponent(bookmark)}` : ""}`);
    for (const b of j.items ?? []) {
      todas.push({ id: String(b.id), nome: String(b.name ?? "Sem nome"), privacidade: String(b.privacy ?? "PUBLIC") });
    }
    bookmark = j.bookmark || undefined;
    if (!bookmark) break;
  }
  return todas;
}

export async function criarPasta(token: string, nome: string): Promise<Pasta> {
  const j = await chamar(token, "/v5/boards", { method: "POST", json: { name: nome.slice(0, 50), privacy: "PUBLIC" } });
  return { id: String(j.id), nome: String(j.name ?? nome), privacidade: String(j.privacy ?? "PUBLIC") };
}

// ---------- Configuração guardada no canal ----------

export type ConfigPinterest = { boardId?: string; boardNome?: string; auto: boolean };

export function lerConfig(config?: string | null): ConfigPinterest {
  try {
    const c = config ? JSON.parse(config) : {};
    return { boardId: c.boardId || undefined, boardNome: c.boardNome || undefined, auto: c.auto !== false };
  } catch {
    return { auto: true };
  }
}

export const pinterestPausado = (config?: string | null) => !lerConfig(config).auto;

// ---------- Texto do Pin ----------

const URL_RE = /https?:\/\/\S+/gi;
const PARADAS = new Set([
  "para", "com", "sem", "uma", "uns", "umas", "dos", "das", "que", "por", "mais", "kit", "cor", "tamanho", "original", "novo", "nova",
]);

function semAcento(s: string) {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

// Hashtags só com o que é real: palavras do nome do produto e o nome da loja. No máximo 5.
export function gerarHashtags(nome: string, loja?: string | null): string[] {
  const tags: string[] = [];
  const add = (t: string) => {
    const limpa = semAcento(t).toLowerCase().replace(/[^a-z0-9]/g, "");
    if (limpa.length >= 3 && !tags.includes(`#${limpa}`)) tags.push(`#${limpa}`);
  };
  for (const w of nome.split(/\s+/)) {
    if (tags.length >= 3) break;
    const p = semAcento(w).toLowerCase().replace(/[^a-z0-9]/g, "");
    if (p.length >= 4 && !PARADAS.has(p) && !/^\d+$/.test(p)) add(p);
  }
  if (loja) add(loja);
  add("achadinhos");
  add("oferta");
  return tags.slice(0, 5);
}

function cortar(s: string, max: number): string {
  if (s.length <= max) return s;
  const corte = s.slice(0, max - 1);
  const ult = corte.lastIndexOf(" ");
  return `${(ult > max * 0.6 ? corte.slice(0, ult) : corte).trimEnd()}…`;
}

export type PinMontado = { titulo: string; descricao: string; link: string | null };

export function montarPin(opcoes: { nome: string; texto: string; linkAfiliado?: string | null; loja?: string | null }): PinMontado {
  const { nome, texto, loja } = opcoes;
  const link = (opcoes.linkAfiliado || texto.match(URL_RE)?.[0] || "").replace(/[).,;]+$/, "") || null;

  // O link vai no campo próprio do Pin; a descrição fica sem URL solta
  let corpo = texto.replace(URL_RE, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  // O aviso curto de link de afiliado fica sempre no fim e nunca é cortado
  const aviso = "🔗 Link de afiliado";
  corpo = corpo.replace(/^.*link de afiliado.*$/gim, "").replace(/\n{3,}/g, "\n\n").trim();

  const tags = /#\w/.test(corpo) ? "" : gerarHashtags(nome, loja).join(" ");
  const rodape = `\n\n${aviso}${tags ? `\n${tags}` : ""}`;
  const descricao = (cortar(corpo, 800 - rodape.length) + rodape).trim();

  return { titulo: cortar(nome.trim() || "Oferta", 100), descricao, link: link && link.length <= 2048 ? link : null };
}

// ---------- Pins ----------

export function urlDoPin(id: string) {
  return `https://www.pinterest.com/pin/${id}/`;
}

type MidiaPin =
  | { tipo: "imagem"; url: string }
  | { tipo: "video"; mediaId: string; capaUrl?: string | null };

export async function criarPin(token: string, boardId: string, pin: PinMontado, midia: MidiaPin): Promise<{ id: string }> {
  const media_source =
    midia.tipo === "imagem"
      ? { source_type: "image_url", url: midia.url }
      : {
          source_type: "video_id",
          media_id: midia.mediaId,
          ...(midia.capaUrl ? { cover_image_url: midia.capaUrl } : { cover_image_key_frame_time: 1000 }),
        };
  const j = await chamar(token, "/v5/pins", {
    method: "POST",
    json: {
      board_id: boardId,
      title: pin.titulo,
      description: pin.descricao,
      alt_text: cortar(pin.titulo, 500),
      ...(pin.link ? { link: pin.link } : {}),
      media_source,
    },
  });
  if (!j.id) throw new ErroPinterest("O Pinterest não devolveu o id do Pin.");
  return { id: String(j.id) };
}

// ---------- Vídeo: registrar, enviar e conferir o processamento ----------

export async function enviarVideo(token: string, urlVideo: string): Promise<string> {
  const reg = await chamar(token, "/v5/media", { method: "POST", json: { media_type: "video" } });
  const { media_id, upload_url, upload_parameters } = reg ?? {};
  if (!media_id || !upload_url) throw new ErroPinterest("O Pinterest não liberou o envio do vídeo.");

  let arquivo: ArrayBuffer;
  try {
    const r = await fetch(urlVideo, { signal: AbortSignal.timeout(30000) });
    if (!r.ok) {
      throw new ErroPinterest(`Não consegui baixar o vídeo guardado (${r.status}).`, { temporario: r.status === 402 || r.status >= 500 });
    }
    arquivo = await r.arrayBuffer();
  } catch (e: any) {
    if (e instanceof ErroPinterest) throw e;
    throw new ErroPinterest(`Não consegui baixar o vídeo guardado (${e?.message ?? "rede"}).`, { temporario: true });
  }

  const form = new FormData();
  for (const [k, v] of Object.entries(upload_parameters ?? {})) form.append(k, String(v));
  form.append("file", new Blob([arquivo], { type: "video/mp4" }), "video.mp4");
  let up: Response;
  try {
    up = await fetch(upload_url, { method: "POST", body: form, signal: AbortSignal.timeout(40000) });
  } catch (e: any) {
    throw new ErroPinterest(`Falha ao enviar o vídeo ao Pinterest (${e?.message ?? "rede"}).`, { temporario: true });
  }
  if (!up.ok) {
    throw new ErroPinterest(`O Pinterest não aceitou o arquivo de vídeo (${up.status}).`, { temporario: up.status >= 500 });
  }
  return String(media_id);
}

export type EstadoMidia = { estado: "pronto" | "processando" | "falhou"; erro?: string };

export async function estadoMidia(token: string, mediaId: string): Promise<EstadoMidia> {
  const j = await chamar(token, `/v5/media/${encodeURIComponent(mediaId)}`);
  const s = String(j.status ?? "").toLowerCase();
  if (s === "succeeded") return { estado: "pronto" };
  if (s === "failed") {
    return {
      estado: "falhou",
      erro:
        "O Pinterest recusou o vídeo. Ele aceita MP4, MOV ou M4V de 4 segundos a 15 minutos, até 2 GB, em formato vertical ou quadrado.",
    };
  }
  return { estado: "processando" };
}

// Espera (por pouco tempo) o vídeo ficar pronto
export async function esperarMidia(token: string, mediaId: string, limiteMs: number): Promise<EstadoMidia> {
  const fim = Date.now() + limiteMs;
  for (;;) {
    const r = await estadoMidia(token, mediaId);
    if (r.estado !== "processando" || Date.now() + 3000 > fim) return r;
    await new Promise((ok) => setTimeout(ok, 3000));
  }
}
