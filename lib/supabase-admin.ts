import { createClient } from "@supabase/supabase-js";

export const BUCKET_VIDEOS = "videos";

export function supabaseAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const chave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !chave) {
    throw new Error(
      "Storage não configurado: faltam NEXT_PUBLIC_SUPABASE_URL e/ou SUPABASE_SERVICE_ROLE_KEY nas variáveis de ambiente"
    );
  }
  return createClient(url, chave);
}

// Garante que o bucket existe E é público. Antes só deixava público quando criava;
// um bucket criado na mão (privado) ficava privado e os links dos vídeos davam erro.
export async function garantirBucketVideos(): Promise<{ criado: boolean; tornouPublico: boolean }> {
  const supabase = supabaseAdmin();
  const { data } = await supabase.storage.getBucket(BUCKET_VIDEOS);

  if (!data) {
    const { error } = await supabase.storage.createBucket(BUCKET_VIDEOS, { public: true });
    if (error && !error.message.includes("already exists")) throw error;
    return { criado: true, tornouPublico: false };
  }

  if (!data.public) {
    const { error } = await supabase.storage.updateBucket(BUCKET_VIDEOS, { public: true });
    if (error) throw error;
    return { criado: false, tornouPublico: true };
  }
  return { criado: false, tornouPublico: false };
}
