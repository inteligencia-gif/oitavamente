import { fmtDataHora, fmtData } from './util.js';
import { LETRAS, rankingQuiz, numerosPergunta, blocoDe } from './quiz.js';

const pct = (n, t) => (t ? Math.round((n / t) * 100) : 0);
const segundos = (ms) => Math.round((ms || 0) / 100) / 10;

// Planilha do quiz: abas "Ranking", "Perguntas" e "Respostas".
export async function exportarPlanilhaQuiz({ sessao, atividades, quiz_respostas: todas = [], participantes = [] }) {
  const XLSX = await import('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm');
  const teste = Boolean(sessao.modo_teste);
  const respostas = todas.filter((r) => Boolean(r.teste) === teste);
  const perguntas = [...atividades].sort((a, b) => a.ordem - b.ordem);
  const ranking = rankingQuiz({ participantes, respostas, teste });
  const nomes = new Map(participantes.map((p) => [p.id, p.nome]));
  const atv = new Map(perguntas.map((a) => [a.id, a]));
  const total = perguntas.length;

  const geral = [
    ['Ranking do quiz'],
    ['Quiz', sessao.nome],
    ['Cliente', sessao.cliente || ''],
    ['Data', sessao.data || sessao.criado_em ? fmtData(sessao.data || sessao.criado_em) : ''],
    [],
    ['Posição', 'Nome', 'Pontos', 'Acertos', `Respondidas (de ${total})`, '% de acerto'],
    ...ranking.map((x) => [`${x.posicao}º`, x.nome, x.pontos, x.acertos, x.respondidas, `${pct(x.acertos, total)}%`]),
  ];
  if (!ranking.length) geral.push(['', 'Ninguém entrou no quiz']);

  // colunas fixas por letra (A, B, C, D), para a planilha não crescer a cada pergunta
  const maxOpcoes = Math.max(0, ...perguntas.map((a) => (a.opcoes || []).length));
  const linhasPerguntas = perguntas.map((a) => {
    const n = numerosPergunta(a, respostas, teste);
    const linha = {
      Nº: a.ordem,
      Bloco: blocoDe(a),
      Pergunta: a.titulo,
      Alternativas: (a.opcoes || []).map((o, i) => `${LETRAS[i]}) ${o}`).join('  ·  '),
      'Resposta certa': a.correta !== null && a.correta !== undefined ? `${LETRAS[a.correta]}) ${a.opcoes?.[a.correta] ?? ''}` : '',
      Responderam: n.respostas,
      Acertaram: n.acertos,
      '% de acerto': n.respostas ? `${pct(n.acertos, n.respostas)}%` : '',
    };
    for (let i = 0; i < maxOpcoes; i += 1) linha[`Escolheram ${LETRAS[i]}`] = i < (a.opcoes || []).length ? n.distribuicao[i] : '';
    linha['Tempo médio (s)'] = n.respostas ? segundos(n.tempoMedio) : '';
    return linha;
  });

  const linhasRespostas = [...respostas]
    .sort((x, y) => (atv.get(x.atividade_id)?.ordem ?? 0) - (atv.get(y.atividade_id)?.ordem ?? 0) || x.tempo_ms - y.tempo_ms)
    .map((r) => {
      const a = atv.get(r.atividade_id);
      return {
        Nº: a ? a.ordem : '',
        Pergunta: a ? a.titulo : '(removida)',
        Nome: nomes.get(r.participante_id) || '',
        Escolheu: a ? `${LETRAS[r.opcao]}) ${a.opcoes?.[r.opcao] ?? ''}` : LETRAS[r.opcao],
        Acertou: r.correta ? 'Sim' : 'Não',
        Pontos: r.pontos,
        'Tempo (s)': segundos(r.tempo_ms),
        Horário: fmtDataHora(r.criado_em),
      };
    });

  const wb = XLSX.utils.book_new();
  const wg = XLSX.utils.aoa_to_sheet(geral);
  wg['!cols'] = [{ wch: 10 }, { wch: 36 }, { wch: 10 }, { wch: 9 }, { wch: 20 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(wb, wg, 'Ranking');
  const wp = XLSX.utils.json_to_sheet(linhasPerguntas.length ? linhasPerguntas : [{ Pergunta: 'Nenhuma pergunta' }]);
  wp['!cols'] = [{ wch: 5 }, { wch: 22 }, { wch: 50 }, { wch: 60 }, { wch: 30 }, { wch: 12 }, { wch: 10 }, { wch: 12 }, ...Array.from({ length: maxOpcoes }, () => ({ wch: 13 })), { wch: 15 }];
  XLSX.utils.book_append_sheet(wb, wp, 'Perguntas');
  const wr = XLSX.utils.json_to_sheet(linhasRespostas.length ? linhasRespostas : [{ Nome: 'Nenhuma resposta' }]);
  wr['!cols'] = [{ wch: 5 }, { wch: 50 }, { wch: 28 }, { wch: 30 }, { wch: 8 }, { wch: 8 }, { wch: 9 }, { wch: 20 }];
  XLSX.utils.book_append_sheet(wb, wr, 'Respostas');

  const nome = `${sessao.cliente ? sessao.cliente + ' - ' : ''}${sessao.nome}`.replace(/[\\/:*?"<>|]/g, '');
  XLSX.writeFile(wb, `${nome} - ranking${teste ? ' (ensaio)' : ''}.xlsx`);
  return respostas.length;
}
