// Quiz: pontos, ranking e números de cada pergunta. As mesmas regras do banco
// (supabase/migrations/005_quiz.sql), usadas no modo demonstração, no painel,
// no relatório e na planilha.

export const LETRAS = ['A', 'B', 'C', 'D', 'E', 'F'];
// cor de cada alternativa (A amarelo, B azul, C rosa, D laranja), em tons pastel.
// Sem verde: o verde fica só para a resposta certa, quando ela aparece.
export const CORES_ALTERNATIVA = ['#FFE45C', '#7DB8FF', '#FF8FBF', '#FFAA5C', '#B99BFF', '#5CD6E0'];
export const VERDE_CERTA = '#5FD38A';
export const TEMPO_REVELACAO_SEG = 10; // resposta certa na tela antes de o quiz andar sozinho
export const MIN_ALTERNATIVAS = 2;
export const MAX_ALTERNATIVAS = 4;
export const TEMPO_QUIZ_PADRAO = 59; // segundos por pergunta
export const TOLERANCIA_QUIZ_MS = 2_000; // o toque do último instante ainda vale

export const ehQuiz = (sessao) => sessao?.tipo === 'quiz';

// Bloco da pergunta (guardado em texto_apoio), ex.: "Bloco 1 · Preço". Vazio = sem bloco.
export const blocoDe = (a) => String(a?.texto_apoio || '').trim();
const comBloco = (a, texto) => (blocoDe(a) ? `${blocoDe(a)} · ${texto}` : texto);
export const rotuloPergunta = (a, total) => comBloco(a, `Pergunta ${a.ordem} de ${total}`);

// Ranking mostrado no meio do quiz (fim de um bloco): ainda há perguntas depois da atual.
export function rankingParcial(sessao, atividades) {
  if (!sessao?.resumo_visivel || sessao.status === 'encerrada') return false;
  const foco = atividades.find((a) => a.id === sessao.atividade_foco);
  return Boolean(foco && atividades.some((a) => a.ordem > foco.ordem));
}

// Acerto vale de 500 a 1000 pontos: 1000 na hora, caindo até 500 no fim do tempo.
export function pontosQuiz(acertou, ms, tempoSeg) {
  if (!acertou) return 0;
  const limite = (tempoSeg > 0 ? tempoSeg : 30) * 1000;
  return Math.round(1000 - 500 * Math.min(1, Math.max(0, ms) / limite));
}

// Ranking de todo mundo que colocou o nome (mesmo quem ainda não pontuou).
// Ordem: pontos, depois acertos; quem fez os acertos mais rápido vem antes no empate.
export function rankingQuiz({ participantes, respostas, teste }) {
  const rs = respostas.filter((r) => Boolean(r.teste) === Boolean(teste));
  const lista = participantes
    .filter((p) => String(p.nome || '').trim())
    .map((p) => {
      const minhas = rs.filter((r) => r.participante_id === p.id);
      const certas = minhas.filter((r) => r.correta);
      return {
        id: p.id,
        nome: p.nome,
        pontos: minhas.reduce((s, r) => s + (r.pontos || 0), 0),
        acertos: certas.length,
        respondidas: minhas.length,
        tempo: certas.reduce((s, r) => s + (r.tempo_ms || 0), 0),
        criado_em: p.criado_em,
      };
    })
    .sort((a, b) => b.pontos - a.pontos || b.acertos - a.acertos || a.tempo - b.tempo || a.nome.localeCompare(b.nome, 'pt-BR'));
  lista.forEach((x) => {
    x.posicao = lista.filter((y) => y.pontos > x.pontos || (y.pontos === x.pontos && y.acertos > x.acertos)).length + 1;
  });
  return lista;
}

// Números de uma pergunta: quantos responderam, acertaram e escolheram cada alternativa.
export function numerosPergunta(atividade, respostas, teste) {
  const rs = respostas.filter((r) => r.atividade_id === atividade.id && Boolean(r.teste) === Boolean(teste));
  const opcoes = atividade.opcoes || [];
  return {
    respostas: rs.length,
    acertos: rs.filter((r) => r.correta).length,
    distribuicao: opcoes.map((_, i) => rs.filter((r) => r.opcao === i).length),
    tempoMedio: rs.length ? Math.round(rs.reduce((s, r) => s + (r.tempo_ms || 0), 0) / rs.length) : 0,
  };
}

// Quando a tela deve buscar de novo para mostrar a resposta certa: no fim do tempo
// (mais a margem), no relógio deste aparelho. Sem pergunta valendo, nada.
export function acordarQuiz(d) {
  const s = d?.sessao;
  if (!ehQuiz(s) || !s.envio_aberto || !s.envio_prazo || s.resultado_visivel) return null;
  const desvio = d.agora ? Date.now() - Date.parse(d.agora) : 0;
  return Math.round((Date.parse(s.envio_prazo) + TOLERANCIA_QUIZ_MS + desvio) / 1000) * 1000;
}

export const fmtPontos = (n) => Number(n || 0).toLocaleString('pt-BR');
