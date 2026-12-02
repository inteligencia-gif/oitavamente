-- Quiz: depois da resposta certa, o quiz anda sozinho.
-- O telão (e o painel, se estiver aberto) chama quiz_avancar alguns segundos depois
-- de mostrar a resposta certa. A função só anda se a pergunta informada ainda é a
-- que está no ar e já foi revelada, então chamar duas vezes não pula pergunta.
--   · dentro do bloco: a próxima pergunta entra no ar (o cronômetro recomeça)
--   · última pergunta de um bloco: o ranking até aqui (e o quiz espera o facilitador)
--   · última pergunta do quiz: o ranking final
create or replace function public.quiz_avancar(p_codigo text, p_chave uuid, p_atividade uuid)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  s public.sessoes;
  atual public.atividades;
  prox public.atividades;
begin
  select * into s from public.sessoes
  where codigo = upper(btrim(p_codigo)) and chave_telao = p_chave;
  if not found or s.tipo <> 'quiz' or s.status in ('encerrada', 'arquivada') then
    return 'nada';
  end if;
  if s.atividade_foco is distinct from p_atividade or s.resumo_visivel or not public._resultado_ativo(s) then
    return 'nada';
  end if;
  select * into atual from public.atividades where id = p_atividade;
  select * into prox from public.atividades
  where sessao_id = s.id and ordem > atual.ordem order by ordem limit 1;

  if prox.id is null then
    update public.sessoes set resumo_visivel = true
    where id = s.id and atividade_foco = p_atividade and not resumo_visivel;
    return 'final';
  end if;
  if coalesce(btrim(atual.texto_apoio), '') <> ''
     and coalesce(btrim(prox.texto_apoio), '') <> coalesce(btrim(atual.texto_apoio), '') then
    update public.sessoes set resumo_visivel = true
    where id = s.id and atividade_foco = p_atividade and not resumo_visivel;
    return 'bloco';
  end if;
  update public.sessoes set atividade_foco = prox.id, envio_aberto = true
  where id = s.id and atividade_foco = p_atividade and not resumo_visivel;
  return 'proxima';
end;
$$;

revoke all on function public.quiz_avancar(text, uuid, uuid) from public;
grant execute on function public.quiz_avancar(text, uuid, uuid) to anon, authenticated;
