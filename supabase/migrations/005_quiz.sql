-- Quiz: perguntas de múltipla escolha (uma certa), ao vivo, uma por vez.
-- Cada pessoa entra com o nome; acerto vale de 500 a 1000 pontos (quanto mais
-- rápido, mais pontos) e o ranking sai da soma. A alternativa certa só sai do
-- banco para os celulares e o telão depois que o facilitador revela.

alter table public.sessoes
  add column if not exists tipo text not null default 'dinamica' check (tipo in ('dinamica', 'quiz')),
  add column if not exists envio_inicio timestamptz; -- quando a pergunta abriu (base da rapidez)

alter table public.atividades drop constraint if exists atividades_formato_check;
alter table public.atividades add constraint atividades_formato_check check (formato in ('mural', 'quiz'));
alter table public.atividades
  add column if not exists opcoes jsonb not null default '[]'::jsonb, -- alternativas, em ordem
  add column if not exists correta int;                              -- índice da alternativa certa

create table if not exists public.quiz_respostas (
  id uuid primary key default gen_random_uuid(),
  sessao_id uuid not null references public.sessoes (id) on delete cascade,
  atividade_id uuid not null references public.atividades (id) on delete cascade,
  participante_id uuid not null,
  opcao int not null check (opcao between 0 and 5),
  correta boolean not null,
  pontos int not null default 0,
  tempo_ms int not null default 0,
  teste boolean not null default false,
  criado_em timestamptz not null default now(),
  unique (atividade_id, participante_id, teste)
);
create index if not exists quiz_respostas_sessao_idx on public.quiz_respostas (sessao_id, participante_id);

alter table public.quiz_respostas enable row level security;
create policy "facilitador vê respostas do quiz" on public.quiz_respostas
  for all to authenticated using (public.sou_facilitador()) with check (public.sou_facilitador());
grant select, insert, update, delete on public.quiz_respostas to authenticated;
revoke all on public.quiz_respostas from anon;

create trigger avisar_quiz_respostas after insert or update or delete on public.quiz_respostas
  for each row execute function public._avisar_mudanca();
-- alguém colocou o nome: o telão atualiza a lista de quem entrou
create trigger avisar_participantes after insert or update of nome on public.participantes
  for each row when (new.nome is not null) execute function public._avisar_mudanca();

-- ------------------------------------------------------------------ revelação
-- No quiz, a resposta certa aparece quando o facilitador revela, quando o tempo
-- acaba (mais 2 s) ou quando todo mundo que está no jogo já respondeu. Assim o
-- telão e os celulares não dependem da aba do painel estar aberta e ativa.
create or replace function public._quiz_revelado(s public.sessoes)
returns boolean
language sql stable set search_path = public
as $$
  select s.tipo = 'quiz' and s.envio_aberto and s.atividade_foco is not null and (
    (s.envio_prazo is not null and now() >= s.envio_prazo + interval '2 seconds')
    or (select count(*) from public.quiz_respostas q
        where q.atividade_id = s.atividade_foco and q.teste = s.modo_teste)
       >= greatest(1, (select count(*) from public.participantes p
        where p.sessao_id = s.id and coalesce(btrim(p.nome), '') <> '')));
$$;

-- Versão do 004 + a revelação do quiz.
create or replace function public._resultado_ativo(s public.sessoes)
returns boolean
language sql stable set search_path = public
as $$
  select s.resultado_visivel
    or (s.votacao_aberta and s.votacao_prazo is not null and now() >= s.votacao_prazo
        and exists (select 1 from public.votos v where v.atividade_id = s.atividade_foco))
    or public._quiz_revelado(s);
$$;
revoke all on function public._quiz_revelado(public.sessoes) from public, anon, authenticated;

-- ------------------------------------------------------------------ ranking

create or replace function public._quiz_ranking(s public.sessoes)
returns table (participante_id uuid, nome text, pontos bigint, acertos bigint, tempo bigint, posicao bigint)
language sql stable set search_path = public
as $$
  select p.id, p.nome,
    coalesce(sum(q.pontos), 0) as pontos,
    count(q.id) filter (where q.correta) as acertos,
    coalesce(sum(q.tempo_ms) filter (where q.correta), 0) as tempo,
    rank() over (order by coalesce(sum(q.pontos), 0) desc, count(q.id) filter (where q.correta) desc) as posicao
  from public.participantes p
  left join public.quiz_respostas q
    on q.participante_id = p.id and q.sessao_id = s.id and q.teste = s.modo_teste
  where p.sessao_id = s.id and coalesce(btrim(p.nome), '') <> ''
  group by p.id, p.nome;
$$;

create or replace function public._quiz_top(s public.sessoes, p_limite int)
returns jsonb
language sql stable set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object('nome', r.nome, 'pontos', r.pontos, 'acertos', r.acertos,
    'posicao', r.posicao) order by r.posicao, r.tempo, r.nome), '[]'::jsonb)
  from (select * from public._quiz_ranking(s) order by posicao, tempo, nome limit p_limite) r;
$$;

-- Quantas pessoas escolheram cada alternativa da pergunta em foco.
create or replace function public._quiz_distribuicao(s public.sessoes)
returns jsonb
language sql stable set search_path = public
as $$
  select coalesce(jsonb_agg(coalesce(c.n, 0) order by i.i), '[]'::jsonb)
  from public.atividades a
  cross join lateral generate_series(0, greatest(jsonb_array_length(a.opcoes) - 1, 0)) i(i)
  left join (
    select q.opcao, count(*) as n from public.quiz_respostas q
    where q.atividade_id = s.atividade_foco and q.teste = s.modo_teste group by q.opcao
  ) c on c.opcao = i.i
  where a.id = s.atividade_foco and jsonb_array_length(a.opcoes) > 0;
$$;

-- O que o celular de uma pessoa vê do quiz.
create or replace function public._quiz_participante(s public.sessoes, p_participante uuid)
returns jsonb
language sql stable set search_path = public
as $$
  select jsonb_build_object(
    'nome', (select p.nome from public.participantes p where p.sessao_id = s.id and p.id = p_participante),
    'minha', (select jsonb_build_object('opcao', q.opcao)
        || case when public._resultado_ativo(s) then jsonb_build_object('correta', q.correta, 'pontos', q.pontos) else '{}'::jsonb end
      from public.quiz_respostas q
      where q.atividade_id = s.atividade_foco and q.participante_id = p_participante and q.teste = s.modo_teste),
    'correta', case when public._resultado_ativo(s) then (select a.correta from public.atividades a where a.id = s.atividade_foco) end,
    'placar', case when public._resultado_ativo(s) or s.resumo_visivel or s.status = 'encerrada' then (
      select jsonb_build_object('pontos', r.pontos, 'acertos', r.acertos, 'posicao', r.posicao)
      from public._quiz_ranking(s) r where r.participante_id = p_participante) end,
    'jogadores', (select count(*) from public.participantes p where p.sessao_id = s.id and coalesce(btrim(p.nome), '') <> ''),
    'ranking', case when s.resumo_visivel or s.status = 'encerrada' then public._quiz_top(s, 10) end
  );
$$;

-- O que o telão vê do quiz.
create or replace function public._quiz_telao(s public.sessoes)
returns jsonb
language sql stable set search_path = public
as $$
  select jsonb_build_object(
    'jogadores', coalesce((select jsonb_agg(x.nome order by x.criado_em) from (
        select p.nome, p.criado_em from public.participantes p
        where p.sessao_id = s.id and coalesce(btrim(p.nome), '') <> ''
        order by p.criado_em limit 300) x), '[]'::jsonb),
    'respondidas', (select count(*) from public.quiz_respostas q where q.atividade_id = s.atividade_foco and q.teste = s.modo_teste),
    'correta', case when public._resultado_ativo(s) then (select a.correta from public.atividades a where a.id = s.atividade_foco) end,
    'distribuicao', case when public._resultado_ativo(s) then public._quiz_distribuicao(s) end,
    'ranking', case when s.resumo_visivel or s.status = 'encerrada' then public._quiz_top(s, 10)
                    when public._resultado_ativo(s) then public._quiz_top(s, 5) end
  );
$$;

revoke all on function public._quiz_ranking(public.sessoes) from public, anon, authenticated;
revoke all on function public._quiz_top(public.sessoes, int) from public, anon, authenticated;
revoke all on function public._quiz_distribuicao(public.sessoes) from public, anon, authenticated;
revoke all on function public._quiz_participante(public.sessoes, uuid) from public, anon, authenticated;
revoke all on function public._quiz_telao(public.sessoes) from public, anon, authenticated;

-- ------------------------------------------------------------------ funções públicas

create or replace function public._sessao_publica(s public.sessoes)
returns jsonb
language sql stable set search_path = public
as $$
  select jsonb_build_object(
    'id', s.id, 'nome', s.nome, 'cliente', s.cliente, 'codigo', s.codigo, 'tipo', s.tipo,
    'visual', s.visual, 'status', s.status, 'atividade_foco', s.atividade_foco,
    'envio_aberto', s.envio_aberto, 'envio_prazo', s.envio_prazo,
    'tempo_resposta_seg', s.tempo_resposta_seg, 'visualizacao', s.visualizacao,
    'votacao_aberta', s.votacao_aberta, 'votacao_prazo', s.votacao_prazo,
    'tempo_votacao_seg', s.tempo_votacao_seg, 'resultado_visivel', public._resultado_ativo(s),
    'resumo_visivel', s.resumo_visivel, 'resumo_visao', s.resumo_visao,
    'limite_caracteres', s.limite_caracteres,
    'rotulo_atividade', s.rotulo_atividade
  );
$$;

-- A pessoa coloca o nome que vai aparecer no ranking (obrigatório no quiz).
create or replace function public.quiz_nome(p_codigo text, p_participante uuid, p_nome text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  s public.sessoes;
  n text := left(regexp_replace(btrim(coalesce(p_nome, '')), '\s+', ' ', 'g'), 40);
begin
  select * into s from public.sessoes where codigo = upper(btrim(p_codigo));
  if not found or s.status = 'arquivada' then
    raise exception 'Sessão não encontrada.';
  end if;
  if p_participante is null then
    raise exception 'Entre na sessão de novo pelo QR code.';
  end if;
  if char_length(n) < 2 then
    raise exception 'Escreva seu nome (pelo menos 2 letras).';
  end if;
  if exists (select 1 from public.participantes
             where sessao_id = s.id and id <> p_participante and lower(nome) = lower(n)) then
    raise exception 'Já tem alguém com esse nome. Acrescente o sobrenome ou uma inicial.';
  end if;
  insert into public.participantes (sessao_id, id, nome) values (s.id, p_participante, n)
  on conflict (sessao_id, id) do update set nome = excluded.nome, visto_em = now();
  return jsonb_build_object('nome', n);
end;
$$;

-- A pessoa responde a pergunta em foco (uma vez só; não dá para trocar).
create or replace function public.responder_quiz(p_codigo text, p_participante uuid, p_atividade uuid, p_opcao int)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  s public.sessoes;
  a public.atividades;
  ms int;
  limite numeric;
  acertou boolean;
  pts int;
begin
  select * into s from public.sessoes where codigo = upper(btrim(p_codigo));
  if not found or s.tipo <> 'quiz' then
    raise exception 'Quiz não encontrado.';
  end if;
  if s.status in ('encerrada', 'arquivada') then
    raise exception 'Este quiz já foi encerrado.';
  end if;
  if not s.envio_aberto or s.atividade_foco is distinct from p_atividade then
    raise exception 'Esta pergunta já fechou.';
  end if;
  -- 2 segundos para o toque que saiu no último instante chegar ao servidor
  if s.envio_prazo is not null and now() >= s.envio_prazo + interval '2 seconds' then
    raise exception 'O tempo acabou.';
  end if;
  if public._resultado_ativo(s) then
    raise exception 'Esta pergunta já fechou.';
  end if;
  select * into a from public.atividades where id = p_atividade and sessao_id = s.id;
  if not found then
    raise exception 'Pergunta não encontrada.';
  end if;
  if p_opcao is null or p_opcao < 0 or p_opcao >= jsonb_array_length(a.opcoes) then
    raise exception 'Escolha uma das alternativas.';
  end if;
  if not exists (select 1 from public.participantes
                 where sessao_id = s.id and id = p_participante and coalesce(btrim(nome), '') <> '') then
    raise exception 'Coloque seu nome antes de responder.';
  end if;

  ms := greatest(0, floor(extract(epoch from (now() - coalesce(s.envio_inicio, now()))) * 1000))::int;
  limite := case when s.tempo_resposta_seg > 0 then s.tempo_resposta_seg else 30 end;
  acertou := a.correta is not null and p_opcao = a.correta;
  pts := case when acertou then round(1000 - 500 * least(1, ms / (limite * 1000.0)))::int else 0 end;

  insert into public.quiz_respostas (sessao_id, atividade_id, participante_id, opcao, correta, pontos, tempo_ms, teste)
  values (s.id, p_atividade, p_participante, p_opcao, acertou, pts, ms, s.modo_teste)
  on conflict (atividade_id, participante_id, teste) do nothing;
  if not found then
    raise exception 'Você já respondeu esta pergunta.';
  end if;

  update public.participantes set visto_em = now() where sessao_id = s.id and id = p_participante;
  -- última resposta que faltava: a resposta certa vai para o telão e os celulares na hora
  if public._quiz_revelado(s) then
    update public.sessoes set resultado_visivel = true where id = s.id;
  end if;
  return jsonb_build_object('opcao', p_opcao);
end;
$$;

revoke all on function public.quiz_nome(text, uuid, text) from public;
revoke all on function public.responder_quiz(text, uuid, uuid, int) from public;
grant execute on function public.quiz_nome(text, uuid, text) to anon, authenticated;
grant execute on function public.responder_quiz(text, uuid, uuid, int) to anon, authenticated;

-- Versão atual completa (do 004) com as alternativas das perguntas e o bloco do quiz.
create or replace function public.entrar_sessao(p_codigo text, p_participante uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  s public.sessoes;
begin
  select * into s from public.sessoes where codigo = upper(btrim(p_codigo));
  if not found or s.status = 'arquivada' then
    return null;
  end if;

  if p_participante is not null then
    insert into public.participantes (sessao_id, id) values (s.id, p_participante)
    on conflict (sessao_id, id) do update set visto_em = now();
  end if;

  return jsonb_build_object(
    'agora', now(),
    'sessao', public._sessao_publica(s),
    'atividades', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'ordem', a.ordem, 'formato', a.formato,
        'titulo', a.titulo, 'texto_apoio', a.texto_apoio, 'opcoes', a.opcoes) order by a.ordem)
      from public.atividades a where a.sessao_id = s.id), '[]'::jsonb),
    'etiquetas', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'nome', e.nome, 'cor', e.cor) order by e.ordem)
      from public.etiquetas e where e.sessao_id = s.id), '[]'::jsonb),
    'minhas', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'atividade_id', r.atividade_id,
        'etiqueta_id', r.etiqueta_id, 'texto', r.texto, 'criado_em', r.criado_em) order by r.criado_em desc)
      from public.respostas r
      where r.sessao_id = s.id and r.participante_id = p_participante), '[]'::jsonb),
    'opcoes', case when s.votacao_aberta then coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'texto', r.texto, 'etiqueta_id', r.etiqueta_id))
      from public.respostas r
      where r.atividade_id = s.atividade_foco and r.visivel and r.teste = s.modo_teste), '[]'::jsonb) else '[]'::jsonb end,
    'top', case when public._resultado_ativo(s) then public._top_prioridades(s) else '[]'::jsonb end,
    'meus_votos', case when s.votacao_aberta then coalesce((
      select jsonb_agg(v.resposta_id) from public.votos v
      where v.atividade_id = s.atividade_foco and v.participante_id = p_participante), '[]'::jsonb) else '[]'::jsonb end,
    'quiz', case when s.tipo = 'quiz' then public._quiz_participante(s, p_participante) end
  );
end;
$$;

create or replace function public.telao_estado(p_codigo text, p_chave uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  s public.sessoes;
begin
  select * into s from public.sessoes
  where codigo = upper(btrim(p_codigo)) and chave_telao = p_chave;
  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'agora', now(),
    'sessao', public._sessao_publica(s),
    'atividades', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'ordem', a.ordem, 'formato', a.formato,
        'titulo', a.titulo, 'texto_apoio', a.texto_apoio, 'opcoes', a.opcoes) order by a.ordem)
      from public.atividades a where a.sessao_id = s.id), '[]'::jsonb),
    'etiquetas', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'nome', e.nome, 'cor', e.cor) order by e.ordem)
      from public.etiquetas e where e.sessao_id = s.id), '[]'::jsonb),
    'respostas', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'etiqueta_id', x.etiqueta_id, 'texto', x.texto,
        'criado_em', x.criado_em) order by x.criado_em desc)
      from (
        select * from public.respostas r
        where r.atividade_id = s.atividade_foco and r.visivel and r.teste = s.modo_teste
        order by r.criado_em desc limit 500
      ) x), '[]'::jsonb),
    'total_respostas', (
      select count(*) from public.respostas r
      where r.sessao_id = s.id and r.visivel and r.teste = s.modo_teste),
    'top', case when public._resultado_ativo(s) then public._top_prioridades(s) else '[]'::jsonb end,
    'resumo', case when s.resumo_visivel and s.tipo <> 'quiz' then public._resumo(s) else null end,
    'votantes', (
      select count(distinct v.participante_id) from public.votos v where v.atividade_id = s.atividade_foco),
    'conectados', (
      select count(*) from public.participantes p
      where p.sessao_id = s.id and p.visto_em > now() - interval '45 seconds'),
    'quiz', case when s.tipo = 'quiz' then public._quiz_telao(s) end
  );
end;
$$;

-- Limpar o ensaio também apaga as respostas de teste do quiz.
create or replace function public.limpar_ensaio(p_sessao uuid)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.sou_facilitador() then
    raise exception 'Acesso restrito ao time O&O.';
  end if;
  delete from public.respostas where sessao_id = p_sessao and teste;
  delete from public.quiz_respostas where sessao_id = p_sessao and teste;
  delete from public.participantes where sessao_id = p_sessao;
end;
$$;

-- Gatilho da sessão (versão do 004) + início da pergunta para medir a rapidez no quiz.
create or replace function public._cronometro_envio()
returns trigger
language plpgsql set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    if new.resumo_visivel and not old.resumo_visivel then
      new.envio_aberto := false;
      new.votacao_aberta := false;
      new.resultado_visivel := false;
    elsif new.atividade_foco is distinct from old.atividade_foco
       or (new.envio_aberto and not old.envio_aberto)
       or (new.votacao_aberta and not old.votacao_aberta) then
      new.resumo_visivel := false;
    end if;
    if new.resultado_visivel and not old.resultado_visivel then
      new.votacao_aberta := false;
      new.envio_aberto := false;
    elsif new.atividade_foco is distinct from old.atividade_foco
       or (new.envio_aberto and not old.envio_aberto)
       or (new.votacao_aberta and not old.votacao_aberta) then
      new.resultado_visivel := false;
    elsif old.votacao_aberta and not new.votacao_aberta and not new.resultado_visivel
       and new.resultado_visivel is not distinct from old.resultado_visivel
       and not new.resumo_visivel
       and exists (select 1 from public.votos v where v.atividade_id = new.atividade_foco) then
      new.resultado_visivel := true;
    end if;
    if new.votacao_aberta and not old.votacao_aberta then
      new.envio_aberto := false;
    elsif (new.envio_aberto and not old.envio_aberto) or new.atividade_foco is distinct from old.atividade_foco then
      new.votacao_aberta := false;
    end if;
  end if;
  if not new.votacao_aberta then
    new.votacao_prazo := null;
  elsif tg_op = 'INSERT' or not old.votacao_aberta then
    new.votacao_prazo := case when new.tempo_votacao_seg > 0
      then now() + make_interval(secs => new.tempo_votacao_seg) else null end;
  end if;
  if not new.envio_aberto then
    new.envio_prazo := null;
    new.envio_inicio := null;
  elsif tg_op = 'INSERT' or not old.envio_aberto or new.atividade_foco is distinct from old.atividade_foco then
    new.envio_prazo := case when new.tempo_resposta_seg > 0
      then now() + make_interval(secs => new.tempo_resposta_seg) else null end;
    new.envio_inicio := now();
  end if;
  return new;
end;
$$;
