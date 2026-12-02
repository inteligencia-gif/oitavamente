// Quiz ao vivo: uma pergunta por vez, múltipla escolha, ranking por pontos.
// Painel (conduzir e montar as perguntas), celular e telão.
import { useState, useEffect, useRef } from 'preact/hooks';
import { html } from '../html.js';
import { backend } from '../backend/index.js';
import { guardar, plural, linkParticipante, copiar, linkTelao } from '../lib/util.js';
import { varsVisual } from '../lib/visual.js';
import { useDesvio, useRestante } from '../lib/cronometro.js';
import {
  LETRAS, CORES_ALTERNATIVA, MIN_ALTERNATIVAS, MAX_ALTERNATIVAS, TOLERANCIA_QUIZ_MS, VERDE_CERTA, TEMPO_REVELACAO_SEG,
  rankingQuiz, numerosPergunta, fmtPontos, blocoDe, rotuloPergunta, rankingParcial,
} from '../lib/quiz.js';
import { Assinatura, MarcaCliente, QR, Campo } from './comum.js';

const corDe = (i) => ({ '--alt': CORES_ALTERNATIVA[i % CORES_ALTERNATIVA.length] });
const prazoQuiz = (prazo) => (prazo ? new Date(Date.parse(prazo) + TOLERANCIA_QUIZ_MS).toISOString() : null);
const fimDoQuiz = (sessao) => Boolean(sessao.resumo_visivel) || sessao.status === 'encerrada';
const pct = (n, t) => (t ? Math.round((n / t) * 100) : 0);
const verde = { '--alt': VERDE_CERTA };

// Depois da resposta certa, o quiz anda sozinho: conta TEMPO_REVELACAO_SEG e chama
// avancarQuiz (próxima pergunta; no fim do bloco ou do quiz, o ranking). O telão e o
// painel contam juntos; o banco só anda uma vez por pergunta. Devolve os segundos que faltam.
function useAvancoAutomatico({ ativo, codigo, chave, atividadeId }) {
  const [falta, setFalta] = useState(null);
  useEffect(() => {
    if (!ativo || !atividadeId || !chave) { setFalta(null); return undefined; }
    const fim = Date.now() + TEMPO_REVELACAO_SEG * 1000;
    let chamado = false;
    const passo = () => {
      const r = Math.max(0, Math.ceil((fim - Date.now()) / 1000));
      setFalta(r);
      if (r === 0 && !chamado) {
        chamado = true;
        backend.avancarQuiz({ codigo, chave, atividadeId }).catch(() => { chamado = false; });
      }
    };
    passo();
    const t = setInterval(passo, 250);
    return () => clearInterval(t);
  }, [ativo, atividadeId, chave]);
  return falta;
}
const textoAvanco = (proxima, fimDeBloco) => (!proxima ? 'Ranking final' : fimDeBloco ? 'Ranking do bloco' : 'Próxima pergunta');

// ================================================================ Painel: conduzir

export function ConduzirQuiz({ dados, acao }) {
  const { sessao, atividades, conectados } = dados;
  const respostas = dados.quiz_respostas || [];
  const teste = sessao.modo_teste;
  const ranking = rankingQuiz({ participantes: dados.participantes || [], respostas, teste });
  const foco = atividades.find((a) => a.id === sessao.atividade_foco);
  const proxima = foco ? atividades.find((a) => a.ordem === foco.ordem + 1) : atividades[0];
  const [ver, setVer] = useState(sessao.atividade_foco || atividades[0]?.id);
  useEffect(() => { if (sessao.atividade_foco) setVer(sessao.atividade_foco); }, [sessao.atividade_foco]);
  const vendo = atividades.find((a) => a.id === ver) || foco || atividades[0];
  const respondidas = foco ? respostas.filter((r) => r.atividade_id === foco.id && Boolean(r.teste) === Boolean(teste)).length : 0;
  const jogadores = ranking.length;
  const parcial = rankingParcial(sessao, atividades);
  const final = fimDoQuiz(sessao) && !parcial;
  // última pergunta de um bloco: antes da próxima, o ranking até aqui
  const fimDeBloco = Boolean(foco && proxima && blocoDe(foco) && blocoDe(proxima) !== blocoDe(foco));

  const atualizar = (patch, ok) => acao(() => backend.atualizarSessao(sessao.id, patch), ok);
  const focar = (a) => atualizar({
    atividade_foco: a.id, envio_aberto: true,
    status: sessao.status === 'rascunho' || sessao.status === 'encerrada' ? 'ao_vivo' : sessao.status,
  }, `Pergunta ${a.ordem} no ar.`);
  const revelar = (ok = 'Resposta certa no telão.') => atualizar({ resultado_visivel: true }, ok);
  const rankingFinal = () => atualizar({ resumo_visivel: true }, 'Ranking final no telão.');
  const rankingAteAqui = () => atualizar({ resumo_visivel: true }, 'Ranking até aqui no telão.');

  // Fim da pergunta: quando o tempo acaba (mais a margem do último toque) ou todo mundo
  // já respondeu, o banco já mostra a resposta certa no telão e nos celulares. O painel
  // faz a mesma conta e não grava nada (uma aba esquecida não revela a pergunta seguinte).
  const restante = useRestante(sessao.envio_aberto ? sessao.envio_prazo : null);
  const restanteFinal = useRestante(sessao.envio_aberto ? prazoQuiz(sessao.envio_prazo) : null);
  const todos = jogadores > 0 && respondidas >= jogadores;
  const revelado = Boolean(foco) && !sessao.resumo_visivel
    && (Boolean(sessao.resultado_visivel) || (sessao.envio_aberto && (restanteFinal === 0 || todos)));
  const respondendo = Boolean(foco) && sessao.envio_aberto && !revelado;

  const falta = useAvancoAutomatico({
    ativo: revelado && sessao.status !== 'encerrada',
    codigo: sessao.codigo, chave: sessao.chave_telao, atividadeId: foco?.id,
  });
  const reabrir = () => atualizar({
    envio_aberto: true, resultado_visivel: false,
    envio_prazo: new Date(Date.now() + (sessao.tempo_resposta_seg || 59) * 1000).toISOString(),
  }, 'Pergunta reaberta.');

  const maisDez = () => {
    if (!sessao.envio_prazo) return;
    atualizar({ envio_prazo: new Date(Date.parse(sessao.envio_prazo) + 10_000).toISOString() }, '+10 segundos.');
  };

  let principal = null;
  let secundarias = [];
  let cronometro = null;
  const novoBloco = proxima && blocoDe(proxima) && blocoDe(proxima) !== blocoDe(foco);
  const irProxima = proxima
    ? { texto: novoBloco ? `Começar o ${blocoDe(proxima)} →` : `Próxima: pergunta ${proxima.ordem} →`, fazer: () => focar(proxima) }
    : { texto: 'Mostrar o ranking final →', fazer: rankingFinal };
  if (parcial) {
    principal = irProxima;
    secundarias = [{ texto: `Voltar à pergunta ${foco.ordem}`, fazer: () => atualizar({ resumo_visivel: false }, 'Telão de volta à pergunta.') }];
  } else if (final) {
    secundarias = foco ? [{ texto: `Voltar à pergunta ${foco.ordem}`, fazer: () => atualizar({ resumo_visivel: false, status: 'ao_vivo' }, 'Telão de volta à pergunta.') }] : [];
  } else if (!foco) {
    principal = atividades[0] ? { texto: 'Começar: pergunta 1 →', fazer: () => focar(atividades[0]) } : null;
  } else if (respondendo) {
    principal = { texto: 'Encerrar e mostrar a resposta', classe: 'btn-escuro', fazer: () => revelar() };
    cronometro = restante !== null ? html`<span class="ao-vivo-tempo">
      <span class=${`quiz-painel-tempo ${restante <= 5 ? 'fim' : ''}`}>${restante === 0 ? 'Tempo!' : `${restante}s`}</span>
      ${restante > 0 ? html`<button class="link-acao" onClick=${maisDez}>+10 s</button>` : null}
    </span>` : null;
  } else if (revelado && fimDeBloco) {
    principal = { texto: `Fim do ${blocoDe(foco)}: mostrar o ranking →`, fazer: rankingAteAqui };
    secundarias = [{ texto: irProxima.texto.replace(' →', ''), fazer: irProxima.fazer }, { texto: 'Reabrir a pergunta', fazer: reabrir }];
  } else if (revelado) {
    principal = proxima ? irProxima : { texto: 'Mostrar o ranking final →', fazer: rankingFinal };
    secundarias = [{ texto: 'Reabrir a pergunta', fazer: reabrir }];
  } else {
    principal = { texto: 'Mostrar a resposta certa', fazer: () => revelar() };
    secundarias = [{ texto: 'Reabrir a pergunta', fazer: reabrir }, { texto: irProxima.texto.replace(' →', ''), fazer: irProxima.fazer }];
  }

  const etapas = [
    { id: 'aberta', nome: 'Respondendo', estado: respondendo ? 'ativa' : 'feita', info: `${respondidas} de ${jogadores}` },
    { id: 'certa', nome: 'Resposta certa', estado: revelado ? 'ativa' : 'pendente' },
    { id: 'proxima', nome: fimDeBloco ? 'Ranking do bloco' : proxima ? 'Próxima' : 'Ranking final', estado: 'pendente' },
  ];

  return html`<div class="conduzir">
    <section class="cartao ao-vivo">
      <div class="ao-vivo-topo">
        <div class="ao-vivo-estado">
          <span class="rotulo-campo">${final || parcial ? 'No telão agora' : foco ? rotuloPergunta(foco, atividades.length) : 'No telão agora'}</span>
          <strong>${parcial ? `Ranking até aqui${blocoDe(foco) ? ` (fim do ${blocoDe(foco)})` : ''}` : final ? 'Ranking final do quiz' : foco ? foco.titulo : `Tela de entrada: ${plural(jogadores, 'pessoa já entrou', 'pessoas já entraram')}`}</strong>
        </div>
        <div class="ao-vivo-secundarias">
          ${!final && !parcial && sessao.status !== 'rascunho' ? html`<button class="link-acao" onClick=${rankingFinal}>Ranking final</button>` : null}
          ${foco ? html`<button class="link-acao" onClick=${() => atualizar({ atividade_foco: null, envio_aberto: false, resultado_visivel: false, resumo_visivel: false }, 'Telão na tela de entrada.')}>Mostrar QR code</button>` : null}
          ${sessao.status === 'ao_vivo' ? html`<button class="link-acao perigo" onClick=${() => {
            if (confirm('Encerrar o quiz? Os celulares passam a mostrar o ranking final.')) atualizar({ status: 'encerrada', envio_aberto: false }, 'Quiz encerrado.');
          }}>Encerrar quiz</button>` : null}
        </div>
      </div>
      ${foco && !final && !parcial ? html`<ol class="etapas" aria-label="Etapas da pergunta">
        ${etapas.map((e, n) => html`<li key=${e.id} class=${`etapa ${e.estado}`}>
          <span class="etapa-marca">${e.estado === 'feita' ? '✓' : n + 1}</span>
          <span class="etapa-nome">${e.nome}</span>
          ${e.info ? html`<span class="etapa-info">${e.info}</span>` : null}
        </li>`)}
      </ol>` : null}
      <div class="ao-vivo-acao">
        ${principal ? html`<button class=${`btn btn-grande-painel ${principal.classe || 'btn-primario'}`} onClick=${principal.fazer}>${principal.texto}</button>` : null}
        ${cronometro}
        ${falta !== null ? html`<span class="ao-vivo-tempo quiz-avanco">${textoAvanco(proxima, fimDeBloco)} em ${falta}s</span>` : null}
        <div class="ao-vivo-links">
          ${secundarias.map((a) => html`<button key=${a.texto} class="link-acao" onClick=${a.fazer}>${a.texto}</button>`)}
        </div>
      </div>
    </section>

    <div class="conduzir-grade">
      <section class="cartao roteiro">
        <h2>Perguntas <span class="suave">${atividades.length}</span></h2>
        <ol>
          ${atividades.map((a, i) => {
            const n = numerosPergunta(a, respostas, teste);
            const emFoco = a.id === sessao.atividade_foco;
            const novoBloco = blocoDe(a) && blocoDe(a) !== blocoDe(atividades[i - 1]);
            return html`${novoBloco ? html`<li key=${`b-${a.id}`} class="roteiro-bloco">${blocoDe(a)}</li>` : null}<li key=${a.id} class=${`roteiro-item ${emFoco ? 'em-foco' : ''} ${vendo?.id === a.id ? 'vendo' : ''}`}>
              <button class="roteiro-ver" onClick=${() => setVer(a.id)}>
                <span class="roteiro-num">${a.ordem}</span>
                <span class="roteiro-titulo">${a.titulo}</span>
                <span class="roteiro-n" title="Acertos">${n.respostas ? `${pct(n.acertos, n.respostas)}%` : ''}</span>
              </button>
              ${emFoco ? html`<span class="roteiro-tag">no telão</span>`
                : html`<button class="btn btn-fantasma btn-pequeno" onClick=${() => focar(a)}>Abrir</button>`}
            </li>`;
          })}
        </ol>
      </section>

      <div class="quiz-painel-meio">
        ${vendo ? html`<${DetalhePergunta} atividade=${vendo} respostas=${respostas} teste=${teste} />` : null}
        <section class="cartao">
          <h2>Ranking <span class="suave">${plural(jogadores, 'pessoa', 'pessoas')}</span></h2>
          ${ranking.length ? html`<ol class="quiz-tabela">
            ${ranking.map((r) => html`<li key=${r.id}>
              <span class="quiz-tabela-pos">${r.posicao}º</span>
              <span class="quiz-tabela-nome">${r.nome}</span>
              <span class="suave">${r.acertos}/${atividades.length}</span>
              <strong>${fmtPontos(r.pontos)}</strong>
            </li>`)}
          </ol>` : html`<p class="suave">Ninguém entrou ainda. Quem ler o QR code coloca o nome e aparece aqui.</p>`}
        </section>
      </div>

      <aside class="cartao acesso">
        <h2>Acesso</h2>
        <div class="acesso-qr"><${QR} texto=${linkParticipante(sessao.codigo)} tamanho=${168} /></div>
        <div class="acesso-codigo">${sessao.codigo}</div>
        <p class="acesso-conectados"><strong>${jogadores}</strong> ${jogadores === 1 ? 'pessoa no jogo' : 'pessoas no jogo'} · ${conectados} conectadas</p>
        <button class="btn btn-fantasma btn-pequeno btn-bloco" onClick=${async () => acao(async () => {
          if (!(await copiar(linkParticipante(sessao.codigo)))) throw new Error('Não deu para copiar. O link é: ' + linkParticipante(sessao.codigo));
        }, 'Link do participante copiado.')}>Copiar link do participante</button>
        <button class="btn btn-fantasma btn-pequeno btn-bloco" onClick=${async () => acao(async () => {
          if (!(await copiar(linkTelao(sessao.codigo, sessao.chave_telao)))) throw new Error('Não deu para copiar.');
        }, 'Link do telão copiado.')}>Copiar link do telão</button>
      </aside>
    </div>
  </div>`;
}

function DetalhePergunta({ atividade, respostas, teste }) {
  const n = numerosPergunta(atividade, respostas, teste);
  const opcoes = atividade.opcoes || [];
  return html`<section class="cartao">
    <span class="rotulo-campo">${blocoDe(atividade) ? `${blocoDe(atividade)} · ` : ''}Pergunta ${atividade.ordem}</span>
    <h2 class="quiz-detalhe-titulo">${atividade.titulo}</h2>
    <ul class="quiz-detalhe-opcoes">
      ${opcoes.map((o, i) => html`<li key=${i} class=${i === atividade.correta ? 'certa' : ''} style=${corDe(i)}>
        <span class="quiz-letra">${LETRAS[i]}</span>
        <span class="quiz-detalhe-texto">${o}${i === atividade.correta ? html` <em>certa</em>` : null}</span>
        <span class="quiz-detalhe-barra"><i style=${{ width: `${pct(n.distribuicao[i], n.respostas)}%` }}></i></span>
        <span class="quiz-detalhe-n">${n.distribuicao[i]}</span>
      </li>`)}
    </ul>
    <p class="suave">${n.respostas
      ? `${plural(n.respostas, 'resposta', 'respostas')} · ${pct(n.acertos, n.respostas)}% acertaram · tempo médio ${(n.tempoMedio / 1000).toFixed(1).replace('.', ',')} s`
      : 'Ainda sem respostas.'}</p>
  </section>`;
}

// ================================================================ Painel: montar as perguntas

export function PerguntasQuiz({ sessao, atividades, acao }) {
  const salvar = (a, patch, ok = 'Salvo.') => acao(() => backend.salvarAtividade({ id: a.id, sessao_id: a.sessao_id, ...patch }), ok);
  const mover = (a, d) => {
    const b = atividades.find((x) => x.ordem === a.ordem + d);
    if (!b) return;
    acao(async () => {
      await backend.salvarAtividade({ id: a.id, sessao_id: a.sessao_id, ordem: b.ordem });
      await backend.salvarAtividade({ id: b.id, sessao_id: b.sessao_id, ordem: a.ordem });
    });
  };
  const nova = () => {
    const ordem = (atividades.at(-1)?.ordem || 0) + 1;
    acao(() => backend.salvarAtividade({
      sessao_id: sessao.id, ordem, formato: 'quiz', titulo: `Pergunta ${ordem}`, texto_apoio: atividades.at(-1)?.texto_apoio || '',
      opcoes: ['Alternativa A', 'Alternativa B', 'Alternativa C', 'Alternativa D'], correta: 0,
    }), 'Pergunta adicionada.');
  };
  const excluir = (a) => {
    if (!confirm(`Excluir “${a.titulo}”? As respostas dela também saem do ranking.`)) return;
    acao(() => backend.excluirAtividade(a), 'Pergunta excluída.');
  };
  const trocarTexto = (a, i, v) => {
    const opcoes = [...(a.opcoes || [])];
    opcoes[i] = v.trim() || opcoes[i];
    return salvar(a, { opcoes });
  };
  const tirar = (a, i) => {
    const opcoes = (a.opcoes || []).filter((_, k) => k !== i);
    const c = a.correta;
    const correta = c === i ? 0 : c > i ? c - 1 : c;
    salvar(a, { opcoes, correta }, c === i ? 'Alternativa removida. Marque de novo qual é a certa.' : 'Alternativa removida.');
  };
  const somar = (a) => {
    const opcoes = [...(a.opcoes || []), `Alternativa ${LETRAS[(a.opcoes || []).length]}`];
    salvar(a, { opcoes }, 'Alternativa adicionada.');
  };

  return html`<section class="cartao">
    <div class="cartao-cabeca">
      <h2>Perguntas <span class="suave">marque a alternativa certa em cada uma</span></h2>
      <button class="btn btn-fantasma btn-pequeno" onClick=${nova}>Adicionar pergunta</button>
    </div>
    <ol class="quiz-edicao">
      ${atividades.map((a, i) => html`<li key=${a.id} class="quiz-edicao-item">
        <div class="quiz-edicao-cabeca">
          <span class="roteiro-num">${a.ordem}</span>
          <${Campo} valor=${a.titulo} placeholder="Escreva a pergunta (aparece grande no telão)"
            aoSalvar=${(v) => salvar(a, { titulo: v.trim() || a.titulo })} />
          <div class="atividade-botoes">
            <button class="icone" title="Subir" aria-label="Subir" disabled=${i === 0} onClick=${() => mover(a, -1)}>↑</button>
            <button class="icone" title="Descer" aria-label="Descer" disabled=${i === atividades.length - 1} onClick=${() => mover(a, 1)}>↓</button>
            <button class="icone perigo" title="Excluir" aria-label="Excluir pergunta" onClick=${() => excluir(a)}>×</button>
          </div>
        </div>
        <label class="quiz-edicao-bloco">
          <span>Bloco</span>
          <${Campo} valor=${a.texto_apoio || ''} placeholder="Opcional. Ex.: Bloco 1 · Preço"
            aoSalvar=${(v) => salvar(a, { texto_apoio: v.trim() }, v.trim() ? 'Bloco salvo.' : 'Pergunta sem bloco.')} />
        </label>
        <ul class="quiz-edicao-opcoes" role="radiogroup" aria-label=${`Alternativas da pergunta ${a.ordem}`}>
          ${(a.opcoes || []).map((o, k) => html`<li key=${k} class=${k === a.correta ? 'certa' : ''} style=${corDe(k)}>
            <label class="quiz-certa" title="Marcar como certa">
              <input type="radio" name=${`certa-${a.id}`} checked=${k === a.correta}
                onChange=${() => salvar(a, { correta: k }, `Alternativa ${LETRAS[k]} marcada como certa.`)} />
              <span class="quiz-letra">${LETRAS[k]}</span>
            </label>
            <${Campo} valor=${o} placeholder=${`Alternativa ${LETRAS[k]}`} aoSalvar=${(v) => trocarTexto(a, k, v)} />
            ${k === a.correta ? html`<span class="quiz-selo-certa">Certa</span>` : html`<span></span>`}
            <button class="icone perigo" title="Remover alternativa" aria-label=${`Remover alternativa ${LETRAS[k]}`}
              disabled=${(a.opcoes || []).length <= MIN_ALTERNATIVAS} onClick=${() => tirar(a, k)}>×</button>
          </li>`)}
        </ul>
        ${(a.opcoes || []).length < MAX_ALTERNATIVAS ? html`<button class="link-acao" onClick=${() => somar(a)}>+ alternativa</button>` : null}
      </li>`)}
    </ol>
    ${!atividades.length ? html`<p class="suave">Nenhuma pergunta ainda.</p>` : null}
  </section>`;
}

// ================================================================ Celular

export function QuizParticipante({ codigo, pid, dados, erro, recarregar }) {
  const { sessao, atividades } = dados;
  const quiz = dados.quiz || {};
  const desvio = useDesvio(dados.agora);
  const restante = useRestante(sessao.envio_aberto ? sessao.envio_prazo : null, desvio);
  const restanteFinal = useRestante(sessao.envio_aberto ? prazoQuiz(sessao.envio_prazo) : null, desvio);
  const foco = atividades.find((a) => a.id === sessao.atividade_foco);
  const chaveNome = `oo-quiz-nome-${codigo}`;
  const parcial = rankingParcial(sessao, atividades);

  // O nome fica guardado no celular: se o ensaio for limpo ou a página recarregar,
  // ele volta sozinho sem a pessoa precisar digitar de novo.
  const reenviado = useRef(false);
  useEffect(() => {
    const salvo = guardar.ler(chaveNome);
    if (quiz.nome || !salvo || reenviado.current) return;
    reenviado.current = true;
    backend.salvarNome({ codigo, participanteId: pid, nome: salvo }).then(recarregar).catch(() => {});
  }, [quiz.nome]);

  let miolo;
  if (!quiz.nome) {
    miolo = html`<${NomeQuiz} codigo=${codigo} pid=${pid} chave=${chaveNome} aoEntrar=${recarregar} sessao=${sessao} />`;
  } else if (fimDoQuiz(sessao)) {
    miolo = html`<${FinalCelular} quiz=${quiz} total=${parcial ? foco.ordem : atividades.length} parcial=${parcial} bloco=${blocoDe(foco)} />`;
  } else if (!foco) {
    miolo = html`<section class="espera">
      <img class="espera-ilustracao" src="assets/ilustracoes/cachorro-acenando.png?v=3" alt="" width="220" height="220" />
      <h1>Tudo certo, ${quiz.nome.split(' ')[0]}!</h1>
      <p class="suave">Aguarde: a primeira pergunta vai aparecer aqui. ${plural(quiz.jogadores || 0, 'pessoa no jogo', 'pessoas no jogo')}.</p>
    </section>`;
  } else if (sessao.resultado_visivel) {
    miolo = html`<${ResultadoCelular} key=${foco.id} foco=${foco} quiz=${quiz} />`;
  } else if (quiz.minha) {
    miolo = html`<section class="quiz-aguarde">
      <span class="quiz-letra grande" style=${corDe(quiz.minha.opcao)}>${LETRAS[quiz.minha.opcao]}</span>
      <h1>Resposta enviada!</h1>
      <p class="suave">Você escolheu “${foco.opcoes?.[quiz.minha.opcao]}”. A resposta certa aparece no telão.</p>
    </section>`;
  } else if (sessao.envio_aberto && restanteFinal !== 0) {
    miolo = html`<${PerguntaCelular} key=${foco.id} foco=${foco} total=${atividades.length} codigo=${codigo} pid=${pid}
      restante=${restante} tempo=${sessao.tempo_resposta_seg} aoResponder=${recarregar} />`;
  } else {
    miolo = html`<section class="quiz-aguarde">
      <h1>Tempo esgotado</h1>
      <p class="suave">Essa você não respondeu a tempo. A resposta certa aparece no telão.</p>
    </section>`;
  }

  return html`<main class="tema participante quiz-celular" style=${varsVisual(sessao.visual)}>
    <header class="participante-topo">
      <${MarcaCliente} sessao=${sessao} />
      <span class="participante-sessao">${quiz.nome || sessao.nome}</span>
    </header>
    ${erro ? html`<div class="faixa-alerta">Conexão instável. Tentando de novo…</div>` : null}
    <div class="participante-miolo">${miolo}</div>
    <${Assinatura} />
  </main>`;
}

function NomeQuiz({ codigo, pid, chave, aoEntrar, sessao }) {
  const [nome, setNome] = useState(() => guardar.ler(chave) || '');
  const [erro, setErro] = useState(null);
  const [indo, setIndo] = useState(false);
  const entrar = async (e) => {
    e.preventDefault();
    if (indo) return;
    setIndo(true); setErro(null);
    try {
      const r = await backend.salvarNome({ codigo, participanteId: pid, nome });
      guardar.gravar(chave, r.nome);
      await aoEntrar();
    } catch (err) {
      setErro(err.message || 'Não deu para entrar. Tente de novo.');
      setIndo(false);
    }
  };
  return html`<form class="quiz-nome" onSubmit=${entrar}>
    <span class="quiz-chapeu">Quiz</span>
    <h1>${sessao.nome}</h1>
    <p class="suave">Seu nome vai aparecer no ranking do telão.</p>
    <label class="rotulo-campo" for="nome-quiz">Seu nome</label>
    <input id="nome-quiz" class="campo campo-grande" value=${nome} maxlength="40" autocomplete="name" autocapitalize="words"
      placeholder="Ex.: Ana Souza" onInput=${(e) => setNome(e.currentTarget.value)} required />
    ${erro ? html`<p class="aviso aviso-erro" role="alert">${erro}</p>` : null}
    <button class="btn btn-escuro btn-grande" disabled=${indo || nome.trim().length < 2}>${indo ? 'Entrando…' : 'Entrar no quiz'}</button>
  </form>`;
}

function PerguntaCelular({ foco, total, codigo, pid, restante, tempo, aoResponder }) {
  const [escolhida, setEscolhida] = useState(null);
  const [erro, setErro] = useState(null);
  const responder = async (i) => {
    if (escolhida !== null) return;
    setEscolhida(i); setErro(null);
    try {
      await backend.responderQuiz({ codigo, participanteId: pid, atividadeId: foco.id, opcao: i });
      aoResponder();
    } catch (e) {
      setErro(e.message || 'Não foi possível responder. Tente de novo.');
      setEscolhida(null);
      aoResponder();
    }
  };
  const maximo = Math.max(tempo || 0, restante || 0, 1);
  return html`<section class="quiz-pergunta">
    <div class="quiz-pergunta-topo">
      <span class="quiz-chapeu">${rotuloPergunta(foco, total)}</span>
      ${restante !== null ? html`<span class=${`quiz-segundos ${restante <= 5 ? 'fim' : ''}`}>${restante}</span>` : null}
    </div>
    ${restante !== null ? html`<div class="quiz-tempo"><i style=${{ width: `${Math.min(100, (restante / maximo) * 100)}%` }}></i></div>` : null}
    <h1 class="envio-titulo">${foco.titulo}</h1>
    <ul class="quiz-botoes">
      ${(foco.opcoes || []).map((o, i) => html`<li key=${i}>
        <button type="button" class=${`quiz-botao ${escolhida === i ? 'escolhida' : ''} ${escolhida !== null && escolhida !== i ? 'apagada' : ''}`}
          style=${corDe(i)} disabled=${escolhida !== null} onClick=${() => responder(i)}>
          <span class="quiz-letra">${LETRAS[i]}</span>
          <span>${o}</span>
        </button>
      </li>`)}
    </ul>
    ${erro ? html`<p class="aviso aviso-erro" role="alert">${erro}</p>` : null}
    <p class="suave quiz-dica">Toque uma vez: não dá para trocar depois. Quanto mais rápido, mais pontos.</p>
  </section>`;
}

function ResultadoCelular({ foco, quiz }) {
  const certa = quiz.correta;
  const minha = quiz.minha;
  const acertou = Boolean(minha?.correta);
  return html`<section class=${`quiz-resultado ${acertou ? 'acertou' : 'errou'}`}>
    <div class="quiz-resultado-selo">${acertou ? '✓' : minha ? '×' : '–'}</div>
    <h1>${acertou ? 'Você acertou!' : minha ? 'Não foi dessa vez' : 'Você não respondeu a tempo'}</h1>
    ${acertou ? html`<p class="quiz-mais-pontos">+${fmtPontos(minha.pontos)} pontos</p>` : null}
    ${certa !== null && certa !== undefined ? html`<div class="quiz-certa-era" style=${verde}>
      <span class="quiz-letra">${LETRAS[certa]}</span>
      <span><small>Resposta certa</small>${foco.opcoes?.[certa]}</span>
    </div>` : null}
    ${quiz.placar ? html`<p class="quiz-placar">Você soma <strong>${fmtPontos(quiz.placar.pontos)} pontos</strong> até aqui.</p>` : null}
  </section>`;
}

function FinalCelular({ quiz, total, parcial, bloco }) {
  const p = quiz.placar;
  return html`<section class="quiz-final-celular">
    <span class="quiz-chapeu">${parcial ? `Ranking até aqui${bloco ? ` · fim do ${bloco}` : ''}` : 'Ranking final'}</span>
    ${p ? html`<div class="quiz-minha-posicao">
      <span class="quiz-minha-n">${p.posicao}º</span>
      <span>lugar de ${quiz.jogadores}</span>
    </div>
    <p class="quiz-placar">${p.acertos} de ${total} acertos · ${fmtPontos(p.pontos)} pontos</p>` : html`<h1>O quiz terminou</h1>`}
    ${(quiz.ranking || []).length ? html`<ol class="quiz-lista">
      ${quiz.ranking.map((r, i) => html`<li key=${i} class=${`p${r.posicao} ${r.nome === quiz.nome ? 'eu' : ''}`}>
        <span class="quiz-lista-pos">${r.posicao}º</span>
        <span class="quiz-lista-nome">${r.nome}</span>
        <span class="quiz-lista-pontos">${fmtPontos(r.pontos)}</span>
      </li>`)}
    </ol>` : null}
    <p class="suave">${parcial ? 'O quiz continua: a próxima pergunta aparece aqui.' : 'Obrigado por jogar!'}</p>
  </section>`;
}

// ================================================================ Telão

export function QuizTelao({ dados, erro, chave }) {
  const { sessao, atividades, conectados } = dados;
  const quiz = dados.quiz || {};
  const desvio = useDesvio(dados.agora);
  const restante = useRestante(sessao.envio_aberto ? sessao.envio_prazo : null, desvio);
  const foco = atividades.find((a) => a.id === sessao.atividade_foco);
  const jogadores = quiz.jogadores || [];
  const link = linkParticipante(sessao.codigo);
  const final = fimDoQuiz(sessao);
  const parcial = rankingParcial(sessao, atividades);
  const revelado = Boolean(sessao.resultado_visivel && foco);
  const aberto = Boolean(foco && sessao.envio_aberto && restante !== 0);
  const proxima = foco ? atividades.find((a) => a.ordem > foco.ordem) : null;
  const fimDeBloco = Boolean(foco && proxima && blocoDe(foco) && blocoDe(proxima) !== blocoDe(foco));
  const falta = useAvancoAutomatico({
    ativo: revelado && !final, codigo: sessao.codigo, chave, atividadeId: foco?.id,
  });

  let miolo;
  if (final) {
    miolo = html`<${PodioFinal} ranking=${quiz.ranking || []} total=${parcial ? foco.ordem : atividades.length}
      nome=${parcial && blocoDe(foco) ? `Fim do ${blocoDe(foco)}` : sessao.nome} rotulo=${parcial ? 'Ranking até aqui' : 'Ranking final'}
      soPodio=${!parcial} />`;
  } else if (!foco) {
    miolo = html`<section class="quiz-lobby">
      <div class="quiz-lobby-texto">
        <span class="telao-rotulo">Quiz</span>
        <h1>${sessao.nome}</h1>
        <p>Aponte a câmera para o QR code e coloque seu nome.</p>
        <div class="quiz-lobby-contagem"><strong>${jogadores.length}</strong> ${jogadores.length === 1 ? 'pessoa no jogo' : 'pessoas no jogo'}</div>
        <ul class="quiz-nomes">${jogadores.slice(-48).map((n) => html`<li key=${n}>${n}</li>`)}</ul>
      </div>
      <div class="telao-lobby-qr"><${QR} texto=${link} tamanho=${380} escura=${sessao.visual?.escura || '#131313'} /></div>
    </section>`;
  } else {
    const dist = quiz.distribuicao || [];
    const totalDist = dist.reduce((s, n) => s + n, 0);
    miolo = html`<section class=${`quiz-tela ${revelado ? 'revelado' : ''}`}>
      <div class="quiz-tela-cabeca">
        <div>
          <div class="telao-rotulo">${rotuloPergunta(foco, atividades.length)}
            <span class=${`estado ${aberto || revelado ? 'estado-aberto' : 'estado-fechado'}`}>${revelado ? 'Resposta certa' : aberto ? 'Valendo' : 'Tempo esgotado'}</span>
          </div>
          <h1>${foco.titulo}</h1>
        </div>
        ${revelado && falta !== null ? html`<div class="quiz-avanco-telao">${textoAvanco(proxima, fimDeBloco)} em <strong>${falta}s</strong></div>` : null}
        ${!revelado && restante !== null ? html`<div class=${`quiz-relogio ${restante <= 5 ? 'fim' : ''}`}>
          <strong>${restante}</strong><span>${restante === 0 ? 'tempo!' : 'segundos'}</span>
        </div>` : null}
        ${!revelado ? html`<div class="quiz-respondidas"><strong>${quiz.respondidas || 0}</strong><span>de ${jogadores.length} responderam</span></div>` : null}
      </div>
      <div class="quiz-tela-corpo">
        <ul class=${`quiz-alternativas n${(foco.opcoes || []).length}`}>
          ${(foco.opcoes || []).map((o, i) => {
            const certa = revelado && i === quiz.correta;
            return html`<li key=${i} class=${`quiz-alternativa ${certa ? 'certa' : revelado ? 'errada' : ''}`} style=${certa ? verde : corDe(i)}>
              <span class="quiz-letra">${LETRAS[i]}</span>
              <p>${o}</p>
              ${revelado ? html`<span class="quiz-alternativa-n">${certa ? '✓ ' : ''}${dist[i] || 0}<small>${pct(dist[i] || 0, totalDist)}%</small></span>` : null}
              ${revelado ? html`<i class="quiz-alternativa-barra" style=${{ width: `${pct(dist[i] || 0, totalDist)}%` }}></i>` : null}
            </li>`;
          })}
        </ul>
      </div>
    </section>`;
  }

  return html`<main class="tema telao quiz-telao" style=${varsVisual(sessao.visual)}>
    ${erro ? html`<div class="telao-offline">reconectando…</div>` : null}
    <header class="telao-topo">
      <${MarcaCliente} sessao=${sessao} classe="telao-marca" />
      <div class="telao-contadores">
        <div><strong>${jogadores.length}</strong><span>${jogadores.length === 1 ? 'no jogo' : 'no jogo'}</span></div>
        <div><strong>${conectados}</strong><span>${conectados === 1 ? 'conectada' : 'conectadas'}</span></div>
      </div>
    </header>
    ${miolo}
    <footer class="telao-rodape">
      <${Assinatura} classe="assinatura-telao" />
      ${foco && !final ? html`<div class="telao-qr-canto">
        <div class="telao-qr-texto"><strong>Entre pelo celular</strong><span>aponte a câmera</span></div>
        <${QR} texto=${link} tamanho=${120} escura=${sessao.visual?.escura || '#131313'} />
      </div>` : null}
    </footer>
  </main>`;
}

// Pódio do 1º ao 3º (revelado do 3º para o 1º) e a lista do 4º ao 10º.
function PodioFinal({ ranking, total, nome, rotulo = 'Ranking final', soPodio = false }) {
  if (!ranking.length) {
    return html`<section class="quiz-podio-vazio"><h1>${rotulo}</h1><p class="suave">Ninguém pontuou neste quiz.</p></section>`;
  }
  const podio = ranking.slice(0, 3);
  const resto = soPodio ? [] : ranking.slice(3);
  const ordem = [podio[1], podio[0], podio[2]].filter(Boolean); // 2º, 1º, 3º
  const atraso = (i) => `${(podio.length - 1 - i) * 0.9}s`;
  return html`<section class="quiz-final">
    <div class="quiz-final-cabeca">
      <span class="telao-rotulo">${rotulo}</span>
      <h1>${nome}</h1>
    </div>
    <div class="quiz-podio">
      ${ordem.map((r) => {
        const i = podio.indexOf(r);
        return html`<div key=${i} class=${`quiz-degrau d${i + 1}`} style=${{ '--atraso': atraso(i) }}>
          <div class="quiz-degrau-pessoa">
            <span class="quiz-degrau-nome">${r.nome}</span>
            <span class="quiz-degrau-info">${fmtPontos(r.pontos)} pontos · ${r.acertos} de ${total}</span>
          </div>
          <div class="quiz-degrau-bloco"><span>${r.posicao}º</span></div>
        </div>`;
      })}
    </div>
    ${resto.length ? html`<ol class="quiz-final-resto" style=${{ '--atraso': `${podio.length * 0.9}s` }}>
      ${resto.map((r, i) => html`<li key=${i}>
        <span class="quiz-lista-pos">${r.posicao}º</span>
        <span class="quiz-lista-nome">${r.nome}</span>
        <span class="quiz-lista-pontos">${fmtPontos(r.pontos)}</span>
      </li>`)}
    </ol>` : null}
  </section>`;
}

