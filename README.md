# Afiliado Multipost

Cole o link do produto, anexe o vídeo, e poste em vários canais de uma vez.
No ar em: https://multipost-afiliado.vercel.app

## Canais

| Canal | Como posta |
|---|---|
| Facebook | Automático — vídeo no feed da sua Página |
| Instagram | Automático — vídeo sai como Reel (conta profissional) |
| Telegram | Automático — bot posta no seu canal/grupo |
| Threads | Automático — texto, foto ou vídeo. O link no texto fica clicável |
| TikTok | Automático, mas privado até a TikTok aprovar o app (pausado) |
| X, YouTube, Kwai, WhatsApp, Mercado Livre | Manual — o Histórico deixa texto + link prontos pra copiar |

Postagem automática só acontece com vídeo **enviado da galeria** na tela Importar.
O link de afiliado vai dentro da legenda. No Facebook e no Telegram ele fica clicável;
no Instagram aparece como texto (o Instagram não deixa link clicável em legenda).

## 1. SQL no Supabase (uma vez)

```sql
alter table canal add column if not exists conta_id text;
alter table postagem add column if not exists externo_id text;
alter table video add column if not exists detalhes text;
```

Se os canais estiverem aparecendo repetidos, rode também o arquivo `prisma/limpar-canais-repetidos.sql`
(cola o conteúdo dele no SQL Editor e clica em Run). Ele apaga as cópias e impede que voltem.

## Agenda automática (2 posts por dia por rede)

1. Vercel: adicione a variável `CRON_SECRET` (uma senha longa, sem espaços) e faça Redeploy.
2. Supabase > Database > Extensions: ative **pg_cron** e **pg_net**.
3. Supabase > SQL Editor: abra `prisma/agendador-pg-cron.sql`, troque `SEU_CRON_SECRET` pela mesma
   senha do passo 1 e rode. A partir daí o app é chamado a cada 10 minutos.
4. No app, vá em **Agenda**: escolha as redes, o período, os horários e o tipo de produto. O app gera tudo
   e pede sua aprovação antes de publicar.

Cada publicação tenta de novo até 3 vezes em caso de erro. Publicações que passaram do horário sem
aprovação viram "Expirada", para não saírem todas de uma vez.

## 2. Variáveis no Vercel (Settings > Environment Variables, depois Redeploy)

| Variável | Onde pegar |
|---|---|
| `DATABASE_URL` | Supabase > Project Settings > Database > Connection pooling (Transaction) + `?pgbouncer=true` |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase > Project Settings > API > Project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase > Project Settings > API > anon public |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase > Project Settings > API > service_role |
| `ADMIN_PASSWORD` | Senha que você inventa pra `/admin` |
| `FB_APP_ID` / `FB_APP_SECRET` | developers.facebook.com > app > Configurações > Básico |
| `THREADS_APP_ID` / `THREADS_APP_SECRET` | developers.facebook.com > seu app > Threads API (ID e segredo do app Threads) |
| `IG_APP_ID` / `IG_APP_SECRET` | developers.facebook.com > app > Instagram > API com login do Instagram |
| `ML_CLIENT_ID` / `ML_CLIENT_SECRET` | developers.mercadolivre.com.br (opcional — só importação de produtos) |
| `TIKTOK_CLIENT_KEY` / `TIKTOK_CLIENT_SECRET` | developers.tiktok.com (opcional — pausado) |

Telegram não usa variável: o token do bot vai direto na tela Canais.

## 3. Redirects para cadastrar nos painéis

- Facebook: `https://multipost-afiliado.vercel.app/api/auth/facebook/callback`
- Instagram: `https://multipost-afiliado.vercel.app/api/auth/instagram/callback`
- Threads: `https://multipost-afiliado.vercel.app/api/auth/threads/callback`
- Política de privacidade: `https://multipost-afiliado.vercel.app/privacidade`
- Termos: `https://multipost-afiliado.vercel.app/termos`

## Shopee

Cole o link curto (s.shopee.com.br/...) ou o link normal do produto na tela Importar. O app segue o
redirecionamento, pega o ID da loja e do produto e consulta a API de produtos da Shopee. Puxa nome, imagem,
preço (com preço original e desconto), vendas, avaliação, marca, nome da loja e descrição.

A consulta passa pelo ScraperAPI (variável `SCRAPERAPI_KEY`, plano grátis de 1.000 créditos por mês).
A Shopee exige o modo Ultra Premium, que gasta 30 créditos por produto importado. Se a chave não estiver
configurada ou os créditos acabarem, o app avisa e você pode colar o texto de compartilhamento.

## Abrir o produto

Em Vídeos e no Histórico há um botão "Abrir página do produto" que abre o link de afiliado.
Na legenda, o link aparece no texto (Facebook e Telegram deixam clicável; Instagram não).

## Central de Repostagem Automática (`/repostagem`)

Reposta o que já foi publicado, **sem enviar o vídeo de novo quando a rede permite**. Acesso: link na Agenda e em Vídeos.

| Rede | Como reposta |
|---|---|
| Threads | **Repost nativo** (`POST /{id}/repost`): aparece na aba "Reposts", legenda igual. Ou post novo, à sua escolha. Se o Threads recusar, publica como post novo e avisa. |
| Telegram | **Cópia da mensagem** (`copyMessage`): não reenvia o arquivo, sem "encaminhado de", com legenda nova opcional. Se a original não existir mais, reenvia. |
| Facebook / Instagram | Não existe repost pela API. O app publica de novo o arquivo guardado. |

- Cada publicação guarda o identificador na rede (Threads e Telegram). Vale para o que foi publicado depois desta
  atualização. No Threads, o botão **Liberar o repost nativo nas publicações antigas** recupera os antigos pelo link
  de afiliado e pela data. No Telegram não dá: o bot não consegue listar o histórico do canal.
- **Repostar agora:** escolha as redes e os vídeos (um a um ou todos), edite a legenda se quiser (o link de afiliado
  precisa continuar nela) e confirme. Só sai com a sua confirmação. Proteção contra clique duplo.
- **Repostagem automática:** todos os dias, toda semana, a cada 15 dias, todo mês ou dias da semana à sua escolha,
  nos horários que definir. Dá pra limitar a vídeos escolhidos e manter a última legenda ou gerar texto novo.
- **Espera mínima em dias de calendário** (fuso de São Paulo): com 1 dia, o que foi postado hoje já fica liberado
  amanhã, mesmo de manhã cedo.
- **Relatório** dos últimos 30 dias: concluídas, falhas e pendentes por rede, e o método usado em cada uma.
- Falha temporária (rede fora do ar, cota) tenta de novo; erro de rede no repost não vira post novo, pra não duplicar.

SQL novo: o bloco "Central de repostagem" do final do `prisma/schema.sql`.

## YouTube e YouTube Shorts

Dois canais na lista (YouTube e YouTube Shorts), com **um só login do Google** que conecta os dois ao mesmo canal.
Usa a YouTube Data API v3 (`videos.insert`, upload retomável): se a conexão cair no meio, o app pergunta ao
YouTube até onde ele recebeu e continua dali. Os tokens ficam só no servidor; o token de acesso (1 hora) é
renovado sozinho. Só aceita **vídeo** (produto só com foto não vai pro YouTube).

**Ativar**
1. No SQL Editor do Supabase: `alter table canal add column if not exists config text;`
2. Google Cloud (console.cloud.google.com): crie um projeto e ative a **YouTube Data API v3**.
3. Tela de permissão OAuth: tipo **Externo**, escopos `youtube.upload` e `youtube.readonly`, e o seu Gmail em
   **Usuários de teste**. Links de privacidade e termos: `/privacidade` e `/termos` do app.
4. Credenciais > ID do cliente OAuth > **Aplicativo da Web**, redirect:
   `https://multipost-afiliado.vercel.app/api/auth/youtube/callback`
5. No Vercel: `YOUTUBE_CLIENT_ID` e `YOUTUBE_CLIENT_SECRET`. Redeploy.
6. Canais > YouTube > Conectar. Escolha a **privacidade padrão** (público, não listado ou privado) ali mesmo.

**Título, descrição e hashtags** vêm dos dados reais do produto, sem IA: o título é o nome do produto (até 100
caracteres, com "#Shorts" no canal Shorts), a descrição é o texto com preço, link de afiliado e aviso de
publicidade, e as hashtags saem do nome do produto e da loja. (O app não tem IA hoje; dá pra ligar uma depois.)

**Limites do Google**
- Projeto sem **auditoria** do Google: os vídeos enviados por API ficam **privados**, mesmo se você escolher
  público. O app avisa no Histórico. Pra liberar: formulário "YouTube API Services - Audit and Quota Extension".
- Cota padrão de 10.000 unidades por dia; cada envio custa 1.600, ou seja, uns 6 vídeos por dia (YouTube e
  Shorts somam). Ao acabar, o app tenta de novo depois, sem perder o horário.
- Enquanto a tela de consentimento está em "Teste", a autorização expira em 7 dias. Clique em "Publicar app" lá.
- Vídeo vertical de até 3 minutos vira Short sozinho no YouTube, mesmo no canal "YouTube" normal. O canal
  "YouTube Shorts" só acrescenta #Shorts. Marcar os dois envia o mesmo vídeo duas vezes.

## Rotina diária (republicar vídeos já postados)

Na tela **Agenda**, seção **Rotina diária**: escolha as redes, quantos vídeos por dia (em cada rede), os
horários e quantos dias esperar antes de um vídeo voltar (padrão 20). Todo dia, nos horários escolhidos, o
app pega o vídeo já postado que está parado há mais tempo e o publica de novo com um texto diferente.

- Só republica o que já foi publicado antes na mesma rede. Nunca produto novo, e nunca apaga nada.
- Roda sozinha, **sem pedir aprovação**, enquanto estiver ativa. Pause quando quiser.
- Se faltar vídeo liberado, posta só o que estiver disponível; o horário passa em branco.
- Pra manter N por dia com X dias de espera, são necessários N × X vídeos (5 por dia com 20 dias = 100).
  A tela mostra quantos estão liberados antes de ativar.
- A espera padrão da repostagem agora é de 1 dia (calendário). Um horário perdido (ex.: servidor fora do ar) é recuperado por até 1 hora; depois disso é pulado.
- Precisa do agendador (pg_cron) configurado, igual à Agenda. SQL novo em `prisma/schema.sql` (tabela `rotina`).

## Gerar vídeo a partir das fotos do produto

Na tela **Vídeos**, produtos que têm foto mas não têm vídeo ganham o botão **Gerar vídeo** (10 a 60 segundos).
O servidor monta um vídeo vertical 9:16 (720x1280) com as fotos do anúncio, nome do produto, preço e desconto
(só quando a loja informou), chamada final e o aviso "Preços e disponibilidade podem mudar". Fica salvo e já
pode ser publicado ou compartilhado. Sem música (por causa de direitos autorais). Leva em torno de 10 a 30
segundos. Precisa do Storage do Supabase funcionando pra salvar. Mercado Livre e Shopee trazem até 5 fotos.

## TikTok: erro "client_key" mesmo com a chave certa

O TikTok mostra esse erro quando o app ainda não foi aprovado e você usa a chave do app de produção. Use a
chave e o segredo do **Sandbox** do app (são diferentes), com a sua conta do TikTok em **Target users**, e
cadastre o redirect `https://multipost-afiliado.vercel.app/api/auth/tiktok/callback` no Sandbox.
Chave e segredo precisam ser do mesmo lugar (os dois do Sandbox, ou os dois de produção).

## Se aparecer "exceed_cached_egress_quota" / "Service for this project is restricted"

O Supabase bloqueou o projeto porque a cota de tráfego do plano grátis acabou. Enquanto durar, nenhum
vídeo abre (nem pra você, nem pro Facebook, Instagram ou Telegram). O app não consegue contornar isso.

- Ver o consumo: Supabase > Organization > Usage.
- Sai sozinho depois que o ciclo de cobrança reinicia (pode levar até 48 horas), ou na hora com o plano Pro.
- Posts agendados nesse período são adiados de hora em hora (por até 24h) em vez de marcados como falha.
- Depois que voltar, no Histórico toque em **Tentar de novo** nos posts que falharam.
- Pra gastar menos: a tela Vídeos não baixa mais o vídeo pra mostrar miniatura, e vídeos acima de 10MB são
  compactados antes de subir. Cada publicação faz cada rede baixar o arquivo, então vídeo pequeno importa.

## Se um post falhar por "não consegui baixar o vídeo" / "Unable to fetch video file"

Pode ser a cota acima, ou o bucket `videos` estar privado (o app conserta sozinho). `/admin` > **Testar agora**
mostra qual dos dois é.

## Limites

- Vídeo até 50MB (vídeos acima de 20MB são compactados no celular antes de subir)
- Instagram: Reel de 3s a 15min, MP4/H.264; até 50 posts por API a cada 24h.
  O processamento pode demorar — se passar de ~40s, o post aparece como
  "Processando no Instagram…" e termina sozinho ao reabrir o Histórico.
- Telegram: legenda até 1024 caracteres
- Token do Instagram dura ~60 dias e é renovado sozinho quando o app posta

## Stack

Next.js 14 + TypeScript + Tailwind + Prisma + Supabase (Postgres + Storage) + ffmpeg.wasm, no Vercel.

## Fotos para o vídeo (1 a 5)
Na tela Importar você marca as fotos da loja e/ou adiciona fotos da galeria (máximo 5). A primeira é a principal; a lista inteira fica em `detalhes.imagens` e o "Gerar vídeo" usa essas fotos, na ordem.

## Pinterest (API oficial v5)

Tela **Pinterest** no menu: conectar conta, escolher/criar a pasta (Board), ligar/desligar a publicação automática, definir horários e frequência, e ver o histórico (concluído / erro / publicar de novo).

**Configuração (uma vez):**
1. Em https://developers.pinterest.com crie um app e copie o *App id* e o *App secret*.
2. Em *Redirect URIs* do app coloque exatamente: `https://SEU-APP.vercel.app/api/auth/pinterest/callback`
3. Na Vercel (Settings → Environment Variables) crie `PINTEREST_APP_ID` e `PINTEREST_APP_SECRET` e faça um novo deploy.
4. Abra **Pinterest** no app → *Conectar com o Pinterest* → autorize → escolha a pasta.

**Importante:** todo app novo começa com acesso **Trial**: os Pins criados só você enxerga (ou só valem na API de testes: `PINTEREST_API_BASE=https://api-sandbox.pinterest.com`). Para os Pins ficarem públicos é preciso pedir o acesso **Standard** no painel do Pinterest (eles pedem um vídeo mostrando o login e a criação de um Pin).

**Como publica:** foto → Pin de imagem direto. Vídeo → o app envia o arquivo, o Pinterest processa (alguns minutos; o app termina sozinho no próximo ciclo) e então cria o Pin. Título = nome do produto (até 100), descrição até 800 com "🔗 Link de afiliado" e até 5 hashtags do nome/loja, e o link de afiliado no campo de link do Pin. Vídeo: MP4/MOV/M4V, 4 s a 15 min, até 2 GB. Imagem: JPEG, PNG, WEBP, GIF, BMP ou TIFF.

A rotina do Pinterest usa o mesmo agendador (pg_cron) das outras redes: publica primeiro os produtos que ainda não foram pro Pinterest e depois repete os mais antigos, respeitando o intervalo em dias. Não precisa de SQL novo.
