-- Cole este SQL inteiro no SQL Editor do Supabase (Project > SQL Editor > New query > Run)
-- Cria as tabelas que o app vai usar quando você ligar o banco de dados real.

create table if not exists usuario (
  id uuid primary key default gen_random_uuid(),
  email text unique not null,
  criado_em timestamptz default now()
);

create table if not exists canal (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid references usuario(id) on delete cascade,
  rede text not null,
  suporte text not null,
  access_token text,
  refresh_token text,
  expira_em timestamptz,
  conta_conectada text,
  conta_id text,
  conectado boolean default false
);

create table if not exists loja (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid references usuario(id) on delete cascade,
  nome text not null,
  padrao boolean default false,
  template_link text
);

create table if not exists video (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid references usuario(id) on delete cascade,
  loja_id uuid references loja(id),
  produto_nome text not null,
  link_afiliado text not null,
  legenda text,
  url_arquivo text,
  origem text not null,
  status text default 'rascunho',
  criado_em timestamptz default now()
);

create table if not exists postagem (
  id uuid primary key default gen_random_uuid(),
  video_id uuid references video(id) on delete cascade,
  canal_id uuid references canal(id),
  status text not null,
  data_agendada timestamptz default now(),
  data_postada timestamptz,
  erro text,
  externo_id text
);

-- Se as tabelas já existiam antes, rode também:
alter table canal add column if not exists conta_id text;
alter table postagem add column if not exists externo_id text;
alter table video add column if not exists detalhes text;
alter table video add column if not exists url_imagem text;

-- Agendamento (fase 1)
create table if not exists programacao (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid not null,
  modo text not null,
  periodo text not null,
  redes text not null,
  horarios text not null,
  aprovacao boolean default true,
  criado_em timestamptz default now()
);
alter table postagem add column if not exists programacao_id uuid;
alter table postagem add column if not exists agendada_para timestamptz;
alter table postagem add column if not exists tentativas int default 0;
alter table postagem add column if not exists chave text unique;
alter table postagem add column if not exists texto_gerado text;
alter table postagem add column if not exists modelo_texto int;

-- Rotina diária (republicar vídeos já postados)
create table if not exists rotina (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid not null,
  redes text not null,
  horarios text not null,
  intervalo_dias int not null default 20,
  ativa boolean not null default true,
  criado_em timestamptz default now()
);

-- YouTube: configuração por canal (privacidade padrão)
alter table canal add column if not exists config text;

-- Central de repostagem
alter table postagem add column if not exists publicado_id text;
alter table postagem add column if not exists metodo text;
alter table rotina add column if not exists frequencia text not null default 'diaria';
alter table rotina add column if not exists dias_semana text;
alter table rotina add column if not exists dia_do_mes int;
alter table rotina add column if not exists inicio timestamptz not null default now();
alter table rotina add column if not exists videos_ids text;
alter table rotina add column if not exists modo_threads text not null default 'novo';
alter table rotina add column if not exists modo_telegram text not null default 'copia';
alter table rotina add column if not exists legenda_modo text not null default 'nova';
