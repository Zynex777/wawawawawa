// O Supabase bloqueia o projeto quando a cota de tráfego (egress) do plano acaba.
// Nesse estado, todo acesso ao Storage devolve HTTP 402.
export function ehErroDeCota(msg: string): boolean {
  return /exceed_|restricted due to|HTTP 402|status 402/i.test(msg);
}

export function traduzirErroStorage(msg: string): string {
  if (ehErroDeCota(msg)) {
    return (
      "O Supabase bloqueou o armazenamento porque a cota de tráfego do plano grátis acabou. " +
      "Enquanto isso não dá pra enviar nem publicar vídeos. O bloqueio sai sozinho depois que o ciclo " +
      "de cobrança reinicia (pode levar até 48 horas), ou na hora se assinar o plano Pro. " +
      "Veja o consumo em Supabase > Organization > Usage."
    );
  }
  return msg;
}
