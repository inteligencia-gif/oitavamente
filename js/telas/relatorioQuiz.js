// Relatório do quiz: capa, ranking e o resultado de cada pergunta (A4, "Salvar como PDF").
import { html } from '../html.js';
import { LETRAS, CORES_ALTERNATIVA, rankingQuiz, numerosPergunta, fmtPontos, blocoDe } from '../lib/quiz.js';
import { plural } from '../lib/util.js';
import { varsEtiqueta } from '../lib/visual.js';
import { MarcaOO } from '../lib/marca.js';

const pct = (n, t) => (t ? Math.round((n / t) * 100) : 0);
const segundos = (ms) => `${(Math.round((ms || 0) / 100) / 10).toLocaleString('pt-BR')} s`;

export function RelatorioQuiz({ dados, dataLonga, Cabecalho }) {
  const { sessao } = dados;
  const teste = Boolean(sessao.modo_teste);
  const respostas = (dados.quiz_respostas || []).filter((r) => Boolean(r.teste) === teste);
  const perguntas = [...dados.atividades].sort((a, b) => a.ordem - b.ordem);
  const ranking = rankingQuiz({ participantes: dados.participantes || [], respostas, teste });
  const porPergunta = perguntas.map((a) => ({ atividade: a, ...numerosPergunta(a, respostas, teste) }));
  const acertoMedio = pct(respostas.filter((r) => r.correta).length, respostas.length);
  const podio = ranking.slice(0, 3);
  const comRespostas = porPergunta.filter((x) => x.respostas);
  const maisDificil = comRespostas.length > 1 ? [...comRespostas].sort((a, b) => a.acertos / a.respostas - b.acertos / b.respostas)[0] : null;

  return html`
    ${teste ? html`<p class="rel-aviso">Este quiz ainda está em modo ensaio: o relatório mostra as respostas de teste.</p>` : null}

    <section class="rel-pagina rel-capa">
      <div class="rel-capa-topo">
        ${sessao.visual?.logo_url ? html`<img class="rel-logo" src=${sessao.visual.logo_url} alt=${sessao.cliente} />` : html`<span class="rel-cliente">${sessao.cliente}</span>`}
      </div>
      <div class="rel-capa-miolo">
        <span class="rel-rotulo">Resultado do quiz</span>
        <h1>${sessao.nome}</h1>
        <p>${sessao.cliente ? `${sessao.cliente} · ` : ''}${dataLonga(sessao.data || sessao.criado_em)}</p>
      </div>
      <div class="rel-capa-numeros">
        <div><b>${ranking.length}</b><span>${ranking.length === 1 ? 'pessoa jogou' : 'pessoas jogaram'}</span></div>
        <div><b>${perguntas.length}</b><span>${perguntas.length === 1 ? 'pergunta' : 'perguntas'}</span></div>
        <div><b>${acertoMedio}%</b><span>de acerto</span></div>
      </div>
      <div class="rel-capa-rodape"><${MarcaOO} classe="rel-marca" /><span>Metodologia Oito&Onze</span></div>
    </section>

    <section class="rel-pagina">
      <${Cabecalho} sessao=${sessao} />
      <h2 class="rel-titulo">Ranking</h2>
      <p class="rel-intro">Cada acerto vale de 500 a 1.000 pontos: quanto mais rápida a resposta, mais pontos. Erro não pontua.</p>
      ${podio.length ? html`<div class="rel-quiz-podio">
        ${podio.map((x) => html`<div key=${x.id} class=${`rel-quiz-lugar p${x.posicao}`}>
          <span class="rel-quiz-medalha">${x.posicao}º</span>
          <b>${x.nome}</b>
          <span>${fmtPontos(x.pontos)} pontos · ${x.acertos} de ${perguntas.length}</span>
        </div>`)}
      </div>` : html`<p class="rel-intro">Ninguém entrou no quiz.</p>`}
      ${ranking.length ? html`<table class="rel-tabela rel-quiz-ranking">
        <thead><tr><th>Posição</th><th>Nome</th><th class="rel-num">Acertos</th><th class="rel-num">Pontos</th></tr></thead>
        <tbody>${ranking.map((x) => html`<tr key=${x.id} class=${x.posicao <= 3 ? 'rel-linha-top' : ''}>
          <td><span class="rel-pos">${x.posicao}º</span></td>
          <td>${x.nome}</td>
          <td class="rel-num">${x.acertos} de ${perguntas.length}</td>
          <td class="rel-num">${fmtPontos(x.pontos)}</td>
        </tr>`)}</tbody>
      </table>` : null}
    </section>

    <section class="rel-pagina">
      <${Cabecalho} sessao=${sessao} />
      <h2 class="rel-titulo">Pergunta a pergunta</h2>
      <p class="rel-intro">Quanto a sala acertou em cada pergunta e como as escolhas se dividiram.${maisDificil ? ` A mais difícil foi a pergunta ${maisDificil.atividade.ordem}, com ${pct(maisDificil.acertos, maisDificil.respostas)}% de acerto.` : ''}</p>
      <div class="rel-quiz-perguntas">
        ${porPergunta.map((x) => html`<div key=${x.atividade.id} class="rel-quiz-pergunta">
          <div class="rel-quiz-pergunta-topo">
            <h3><em>${blocoDe(x.atividade) ? `${blocoDe(x.atividade)} · ` : ''}Pergunta ${x.atividade.ordem}</em>${x.atividade.titulo}</h3>
            ${x.respostas ? html`<span class="rel-quiz-acerto"><b>${pct(x.acertos, x.respostas)}%</b> acertaram</span>` : html`<span class="rel-quiz-acerto">Sem respostas</span>`}
          </div>
          <div class="rel-barras">
            ${(x.atividade.opcoes || []).map((o, i) => {
              const certa = i === x.atividade.correta;
              return html`<div key=${i} class=${`rel-barra-linha rel-quiz-opcao ${certa ? 'certa' : ''}`} style=${varsEtiqueta(CORES_ALTERNATIVA[i % CORES_ALTERNATIVA.length])}>
                <span class="rel-barra-nome"><span class="rel-quiz-letra">${LETRAS[i]}</span>${o}${certa ? html` <b class="rel-quiz-certa">✓ certa</b>` : null}</span>
                <span class="rel-barra-trilho"><i style=${{ width: `${pct(x.distribuicao[i], x.respostas)}%` }}></i></span>
                <span class="rel-barra-valor">${pct(x.distribuicao[i], x.respostas)}% · ${x.distribuicao[i]}</span>
              </div>`;
            })}
          </div>
          <p class="rel-quiz-rodape">${plural(x.respostas, 'resposta', 'respostas')}${x.respostas ? ` · tempo médio ${segundos(x.tempoMedio)}` : ''}</p>
        </div>`)}
      </div>
    </section>`;
}
