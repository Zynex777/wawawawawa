export const CANAIS_META: Record<string, { nome: string; icone: string }> = {
  tiktok: { nome: "TikTok", icone: "Music2" },
  kwai: { nome: "Kwai", icone: "Play" },
  facebook: { nome: "Facebook", icone: "Facebook" },
  instagram: { nome: "Instagram", icone: "Instagram" },
  x: { nome: "X", icone: "Twitter" },
  youtube: { nome: "YouTube", icone: "Youtube" },
  whatsapp: { nome: "WhatsApp", icone: "MessageCircle" },
  mercadolivre: { nome: "Mercado Livre (vídeo)", icone: "ShoppingCart" },
  telegram: { nome: "Telegram", icone: "Send" },
  youtube_shorts: { nome: "YouTube Shorts", icone: "Youtube" },
  threads: { nome: "Threads", icone: "AtSign" },
  pinterest: { nome: "Pinterest", icone: "Pin" },
};

export function nomeCanal(rede: string) {
  return CANAIS_META[rede]?.nome ?? rede;
}

export function iconeCanal(rede: string) {
  return CANAIS_META[rede]?.icone ?? "Radio";
}

// Redes com login real implementado (o admin não pode sobrescrever o token delas)
export const REDES_COM_LOGIN_REAL: Record<string, string> = {
  facebook: "/api/auth/facebook",
  instagram: "/api/auth/instagram",
  tiktok: "/api/auth/tiktok",
  threads: "/api/auth/threads",
  youtube: "/api/auth/youtube",
  pinterest: "/api/auth/pinterest",
  youtube_shorts: "/api/auth/youtube",
  mercadolivre: "/api/auth/mercadolivre",
};

// Telegram não usa OAuth, mas também tem conexão real (token do bot)
export const REDES_TRAVADAS_NO_ADMIN = [...Object.keys(REDES_COM_LOGIN_REAL), "telegram"];

export const ehYoutube = (rede: string) => rede === "youtube" || rede === "youtube_shorts";
export const urlVideoYoutube = (id: string, shorts: boolean) =>
  shorts ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`;
