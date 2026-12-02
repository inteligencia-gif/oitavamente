// MODO DEMONSTRAÇÃO: os dados ficam no localStorage deste navegador e as abas
// avisam umas às outras por BroadcastChannel. Imita as regras do Supabase
// (supabase/migrations/001_dinamica.sql) para o ensaio se comportar igual.
import { uid, gerarCodigo, normalizarCodigo, TOLERANCIA_MS, TOLERANCIA_VOTO_MS } from '../lib/util.js';
import { MODELOS, CORES_ETIQUETA } from '../lib/modelos.js';
import { pontosQuiz, rankingQuiz, TOLERANCIA_QUIZ_MS } from '../lib/quiz.js';

const CHAVE = 'oo-dinamica-demo-v3';
const ONLINE_MS = 45_000;
const canal = 'BroadcastChannel' in globalThis ? new BroadcastChannel('oo-dinamica') : null;
const ouvintes = new Map();

function disparar(sessaoId, tabela) {
  ouvintes.get(sessaoId)?.forEach((cb) => cb({ tabela }));
}
if (canal) canal.onmessage = (e) => disparar(e.data.sessaoId, e.data.tabela);
function avisar(sessaoId, tabela) {
  canal?.postMessage({ sessaoId, tabela });
  disparar(sessaoId, tabela);
}

let memoria = null;
function ler() {
  try {
    const s = JSON.parse(localStorage.getItem(CHAVE));
    if (s) { s.votos ||= []; s.quiz_respostas ||= []; return s; }
  } catch { /* sem armazenamento */ }
  return memoria || { sessoes: [], atividades: [], etiquetas: [], participantes: [], respostas: [], votos: [], quiz_respostas: [] };
}
function gravar(db) {
  // como no banco: voto de resposta apagada some junto (on delete cascade)
  const existe = new Set(db.respostas.map((r) => r.id));
  db.votos = (db.votos || []).filter((v) => existe.has(v.resposta_id));
  const perguntas = new Set(db.atividades.map((a) => a.id));
  db.quiz_respostas = (db.quiz_respostas || []).filter((q) => perguntas.has(q.atividade_id));
  memoria = db;
  try { localStorage.setItem(CHAVE, JSON.stringify(db)); } catch { /* fica só na memória */ }
}
const agora = () => new Date().toISOString();
const espera = () => new Promise((r) => setTimeout(r, 60)); // simula rede

const PUBLICOS = ['id', 'nome', 'cliente', 'codigo', 'tipo', 'visual', 'status', 'atividade_foco', 'envio_aberto', 'envio_prazo', 'tempo_resposta_seg', 'visualizacao', 'votacao_aberta', 'votacao_prazo', 'tempo_votacao_seg', 'resultado_visivel', 'resumo_visivel', 'resumo_visao', 'limite_caracteres', 'rotulo_atividade'];
// o que passa para a cópia de uma sessão (além de perguntas e etiquetas)
const COPIADOS = ['tipo', 'visual', 'tempo_resposta_seg', 'visualizacao', 'tempo_votacao_seg', 'resumo_visao', 'limite_caracteres', 'rotulo_atividade'];
export const MAX_VOTOS = 3;
const TEMPO_PADRAO = 480; // 8 minutos
// passou do prazo e da tolerância de quem ainda estava escrevendo
const esgotado = (s) => Boolean(s.envio_prazo) && Date.now() >= Date.parse(s.envio_prazo) + TOLERANCIA_MS;
const temVotos = (db, s) => db.votos.some((v) => v.atividade_id === s.atividade_foco);
// O top 3 aparece quando o facilitador revela ou assim que o tempo da votação acaba
// (mesmo que o painel ainda não tenha fechado a votação), desde que alguém tenha votado.
// No quiz, também quando o tempo acaba ou todo mundo já respondeu (sem depender do painel).
const quizRevelado = (db, s) => s.tipo === 'quiz' && s.envio_aberto && Boolean(s.atividade_foco) && (
  (s.envio_prazo && Date.now() >= Date.parse(s.envio_prazo) + TOLERANCIA_QUIZ_MS)
  || db.quiz_respostas.filter((q) => q.atividade_id === s.atividade_foco && q.teste === s.modo_teste).length
    >= Math.max(1, db.participantes.filter((p) => p.sessao_id === s.id && String(p.nome || '').trim()).length));
const resultadoAtivo = (db, s) => Boolean(s.resultado_visivel
  || (s.votacao_aberta && s.votacao_prazo && Date.now() >= Date.parse(s.votacao_prazo) && temVotos(db, s))
  || quizRevelado(db, s));
const publicaDe = (db, s) => ({ ...Object.fromEntries(PUBLICOS.map((k) => [k, s[k]])), resultado_visivel: resultadoAtivo(db, s) });

// As mais votadas da pergunta em foco: posição 1 a 3, com empates (1, 2, 2, 4…).
function topPrioridades(db, s, atividadeId = s.atividade_foco) {
  const validas = db.respostas.filter((r) => r.atividade_id === atividadeId && r.visivel && r.teste === s.modo_teste);
  const n = new Map();
  db.votos.forEach((v) => { if (v.atividade_id === atividadeId) n.set(v.resposta_id, (n.get(v.resposta_id) || 0) + 1); });
  const votadas = validas.filter((r) => n.get(r.id)).sort((a, b) => n.get(b.id) - n.get(a.id) || a.texto.localeCompare(b.texto, 'pt-BR'));
  return votadas
    .map((r) => ({ id: r.id, texto: r.texto, etiqueta_id: r.etiqueta_id, votos: n.get(r.id), posicao: votadas.filter((x) => n.get(x.id) > n.get(r.id)).length + 1 }))
    .filter((r) => r.posicao <= 3);
}
const porOrdem = (a, b) => a.ordem - b.ordem;
// perguntas para o celular e o telão: sem a alternativa certa
const publicas = (db, s) => db.atividades.filter((a) => a.sessao_id === s.id).sort(porOrdem)
  .map(({ correta, ...a }) => ({ ...a, opcoes: a.opcoes || [] }));

// ---------- Quiz (mesmas regras de 005_quiz.sql) ----------
const comNome = (db, s) => db.participantes.filter((p) => p.sessao_id === s.id && String(p.nome || '').trim());
const rankingDe = (db, s) => rankingQuiz({ participantes: comNome(db, s), respostas: db.quiz_respostas.filter((q) => q.sessao_id === s.id), teste: s.modo_teste });
const topQuiz = (db, s, n) => rankingDe(db, s).slice(0, n).map(({ nome, pontos, acertos, posicao }) => ({ nome, pontos, acertos, posicao }));
const fimDoQuiz = (s) => Boolean(s.resumo_visivel) || s.status === 'encerrada';
function quizParticipante(db, s, pid) {
  const eu = db.participantes.find((p) => p.sessao_id === s.id && p.id === pid);
  const minha = db.quiz_respostas.find((q) => q.atividade_id === s.atividade_foco && q.participante_id === pid && q.teste === s.modo_teste);
  const foco = db.atividades.find((a) => a.id === s.atividade_foco);
  const linha = rankingDe(db, s).find((r) => r.id === pid);
  return {
    nome: eu?.nome || null,
    minha: minha ? { opcao: minha.opcao, ...(resultadoAtivo(db, s) ? { correta: minha.correta, pontos: minha.pontos } : {}) } : null,
    correta: resultadoAtivo(db, s) ? foco?.correta ?? null : null,
    placar: (resultadoAtivo(db, s) || fimDoQuiz(s)) && linha ? { pontos: linha.pontos, acertos: linha.acertos, posicao: linha.posicao } : null,
    jogadores: comNome(db, s).length,
    ranking: fimDoQuiz(s) ? topQuiz(db, s, 10) : null,
  };
}
function quizTelao(db, s) {
  const foco = db.atividades.find((a) => a.id === s.atividade_foco);
  const daPergunta = db.quiz_respostas.filter((q) => q.atividade_id === s.atividade_foco && q.teste === s.modo_teste);
  return {
    jogadores: comNome(db, s).sort((a, b) => a.criado_em.localeCompare(b.criado_em)).map((p) => p.nome),
    respondidas: daPergunta.length,
    correta: resultadoAtivo(db, s) ? foco?.correta ?? null : null,
    distribuicao: resultadoAtivo(db, s) && foco ? (foco.opcoes || []).map((_, i) => daPergunta.filter((q) => q.opcao === i).length) : null,
    ranking: fimDoQuiz(s) ? topQuiz(db, s, 10) : resultadoAtivo(db, s) ? topQuiz(db, s, 5) : null,
  };
}

// Números da sessão para o resumo geral (sem ensaio fora do ensaio, sem respostas ocultas).
function resumo(db, s) {
  const r = db.respostas.filter((x) => x.sessao_id === s.id && x.visivel && x.teste === s.modo_teste);
  const ids = new Set(r.map((x) => x.id));
  const v = db.votos.filter((x) => ids.has(x.resposta_id));
  return {
    respostas: r.length,
    pessoas: new Set([...r.map((x) => x.participante_id), ...v.map((x) => x.participante_id)]).size,
    votos: v.length,
    votantes: new Set(v.map((x) => x.participante_id)).size,
    por_etiqueta: db.etiquetas.filter((e) => e.sessao_id === s.id).sort(porOrdem)
      .map((e) => ({ etiqueta_id: e.id, n: r.filter((x) => x.etiqueta_id === e.id).length })),
    por_atividade: db.atividades.filter((a) => a.sessao_id === s.id).sort(porOrdem).map((a) => ({
      atividade_id: a.id,
      n: r.filter((x) => x.atividade_id === a.id).length,
      votos: v.filter((x) => x.atividade_id === a.id).length,
      top: topPrioridades(db, s, a.id),
    })),
  };
}
const conectados = (db, sessaoId) => {
  const limite = Date.now() - ONLINE_MS;
  return db.participantes.filter((p) => p.sessao_id === sessaoId && Date.parse(p.visto_em) > limite).length;
};

function novaSessao(db, dados) {
  const m = MODELOS[dados.modelo] || MODELOS.branco;
  let codigo = normalizarCodigo(dados.codigo) || gerarCodigo();
  while (db.sessoes.some((s) => s.codigo === codigo)) codigo = gerarCodigo();
  const s = {
    id: uid(),
    nome: dados.nome || m.nome,
    cliente: dados.cliente ?? m.cliente,
    data: dados.data || null,
    codigo,
    tipo: m.tipo || 'dinamica',
    chave_telao: uid(),
    visual: { ...m.visual },
    status: 'rascunho',
    modo_teste: true,
    atividade_foco: null,
    envio_aberto: false,
    envio_prazo: null,
    envio_inicio: null,
    tempo_resposta_seg: m.tempo_resposta_seg ?? TEMPO_PADRAO,
    visualizacao: 'postits', // como o telão mostra as respostas depois que o envio fecha
    votacao_aberta: false,
    votacao_prazo: null,
    tempo_votacao_seg: 60, // 1 minuto para votar
    resultado_visivel: false, // as 3 mais votadas no telão e nos celulares
    resumo_visivel: false, // resumo geral da dinâmica no telão
    resumo_visao: 'numeros', // 'numeros' ou 'prioridades'
    limite_caracteres: 200,
    rotulo_atividade: m.rotulo_atividade,
    criado_em: agora(),
  };
  db.sessoes.push(s);
  m.atividades.forEach((a, i) => db.atividades.push({ id: uid(), sessao_id: s.id, ordem: i + 1, formato: 'mural', opcoes: [], correta: null, ...a, ...(a.opcoes ? { opcoes: [...a.opcoes] } : {}) }));
  m.etiquetas.forEach((e, i) => db.etiquetas.push({ id: uid(), sessao_id: s.id, ordem: i + 1, ...e }));
  return s;
}

// Primeira visita: já deixa uma sessão do Método Cooperar pronta para testar.
(function semente() {
  const db = ler();
  if (db.sessoes.length) {
    // o texto de apoio padrão antigo saiu do modelo: limpa nas sessões de demonstração já criadas
    const coresAntigas = ['#FCF484', '#131313', '#3A3833', '#BDBDBD', '#FFFFFF', '#C49A3A', '#3C3C3B'];
    let mudou = false;
    for (const s of db.sessoes) {
      db.etiquetas.filter((e) => e.sessao_id === s.id).sort((a, b) => a.ordem - b.ordem).forEach((e, i) => {
        if (coresAntigas.includes(String(e.cor).toUpperCase())) { e.cor = CORES_ETIQUETA[i % CORES_ETIQUETA.length]; mudou = true; }
      });
    }
    if (mudou) gravar(db);
    const antigo = 'O que podemos fazer para resolver isso?';
    if (db.atividades.some((a) => a.texto_apoio === antigo)) {
      db.atividades.forEach((a) => { if (a.texto_apoio === antigo) a.texto_apoio = ''; });
      gravar(db);
    }
    return;
  }
  const s = novaSessao(db, { modelo: 'cooperar', codigo: 'COOP11' });
  s.chave_telao = 'b6ce3342-1a77-4683-b8b7-50da67be51d9'; // mesma chave em qualquer navegador
  gravar(db);
})();

export const backend = {
  modo: 'demo',

  // ---------- Público (participante e telão, sem login) ----------
  async entrar(codigo, participanteId) {
    await espera();
    const db = ler();
    const s = db.sessoes.find((x) => x.codigo === normalizarCodigo(codigo));
    if (!s || s.status === 'arquivada') return null;
    if (participanteId) {
      const p = db.participantes.find((x) => x.sessao_id === s.id && x.id === participanteId);
      if (p) p.visto_em = agora();
      else db.participantes.push({ id: participanteId, sessao_id: s.id, criado_em: agora(), visto_em: agora() });
      gravar(db);
    }
    return {
      agora: agora(),
      sessao: publicaDe(db, s),
      atividades: publicas(db, s),
      etiquetas: db.etiquetas.filter((e) => e.sessao_id === s.id).sort(porOrdem),
      quiz: s.tipo === 'quiz' ? quizParticipante(db, s, participanteId) : null,
      minhas: db.respostas
        .filter((r) => r.sessao_id === s.id && r.participante_id === participanteId)
        .sort((a, b) => b.criado_em.localeCompare(a.criado_em)),
      // votação: todas as respostas visíveis da pergunta, sem contagem de votos
      opcoes: s.votacao_aberta
        ? db.respostas.filter((r) => r.atividade_id === s.atividade_foco && r.visivel && r.teste === s.modo_teste)
          .map((r) => ({ id: r.id, texto: r.texto, etiqueta_id: r.etiqueta_id }))
        : [],
      top: resultadoAtivo(db, s) ? topPrioridades(db, s) : [],
      meus_votos: s.votacao_aberta
        ? db.votos.filter((v) => v.atividade_id === s.atividade_foco && v.participante_id === participanteId).map((v) => v.resposta_id)
        : [],
    };
  },

  async votar({ codigo, participanteId, atividadeId, respostaIds }) {
    await espera();
    const db = ler();
    const s = db.sessoes.find((x) => x.codigo === normalizarCodigo(codigo));
    const ids = [...new Set(respostaIds || [])];
    if (!s) throw new Error('Sessão não encontrada.');
    if (!s.votacao_aberta || s.atividade_foco !== atividadeId) throw new Error('A votação desta pergunta está fechada.');
    if (s.votacao_prazo && Date.now() >= Date.parse(s.votacao_prazo) + TOLERANCIA_VOTO_MS) throw new Error('O tempo para votar acabou.');
    if (!ids.length) throw new Error('Escolha pelo menos uma ideia.');
    if (ids.length > MAX_VOTOS) throw new Error(`Escolha no máximo ${MAX_VOTOS} ideias.`);
    if (!db.participantes.some((p) => p.sessao_id === s.id && p.id === participanteId)) throw new Error('Entre na sessão de novo pelo QR code.');
    const validas = new Set(db.respostas.filter((r) => r.atividade_id === atividadeId && r.visivel && r.teste === s.modo_teste).map((r) => r.id));
    if (!ids.every((id) => validas.has(id))) throw new Error('Uma das ideias escolhidas não está mais disponível. Atualize a tela.');
    // troca os votos anteriores desta pessoa nesta pergunta pelos novos
    db.votos = db.votos.filter((v) => !(v.atividade_id === atividadeId && v.participante_id === participanteId));
    ids.forEach((id) => db.votos.push({ id: uid(), sessao_id: s.id, atividade_id: atividadeId, resposta_id: id, participante_id: participanteId, criado_em: agora() }));
    gravar(db);
    avisar(s.id, 'votos');
    return ids;
  },

  async enviar({ codigo, participanteId, atividadeId, etiquetaId, texto }) {
    await espera();
    const db = ler();
    const s = db.sessoes.find((x) => x.codigo === normalizarCodigo(codigo));
    const t = String(texto || '').trim();
    if (!s) throw new Error('Sessão não encontrada.');
    if (s.status === 'encerrada' || s.status === 'arquivada') throw new Error('Esta sessão já foi encerrada.');
    if (!s.envio_aberto || s.atividade_foco !== atividadeId) throw new Error('O envio para esta pergunta está fechado.');
    if (esgotado(s)) throw new Error('O tempo para responder acabou.');
    if (!t) throw new Error('Escreva sua resposta antes de enviar.');
    if (t.length > s.limite_caracteres) throw new Error(`A resposta passou do limite de ${s.limite_caracteres} caracteres.`);
    const etqs = db.etiquetas.filter((e) => e.sessao_id === s.id);
    if (etqs.length && !etqs.some((e) => e.id === etiquetaId)) throw new Error('Escolha uma etiqueta para a resposta.');
    if (!db.participantes.some((p) => p.sessao_id === s.id && p.id === participanteId)) throw new Error('Entre na sessão de novo pelo QR code.');
    const minuto = Date.now() - 60_000;
    if (db.respostas.filter((r) => r.sessao_id === s.id && r.participante_id === participanteId && Date.parse(r.criado_em) > minuto).length >= 10) {
      throw new Error('Muitos envios em pouco tempo. Espere um minuto.');
    }
    const r = {
      id: uid(), sessao_id: s.id, atividade_id: atividadeId, participante_id: participanteId,
      etiqueta_id: etqs.length ? etiquetaId : null, texto: t, criado_em: agora(),
      visivel: true, teste: s.modo_teste, editado: false,
    };
    db.respostas.push(r);
    gravar(db);
    avisar(s.id, 'respostas');
    return r;
  },

  // Quiz: a pessoa coloca o nome que vai aparecer no ranking.
  async salvarNome({ codigo, participanteId, nome }) {
    await espera();
    const db = ler();
    const s = db.sessoes.find((x) => x.codigo === normalizarCodigo(codigo));
    const n = String(nome || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!s || s.status === 'arquivada') throw new Error('Sessão não encontrada.');
    if (!participanteId) throw new Error('Entre na sessão de novo pelo QR code.');
    if (n.length < 2) throw new Error('Escreva seu nome (pelo menos 2 letras).');
    if (db.participantes.some((p) => p.sessao_id === s.id && p.id !== participanteId && String(p.nome || '').toLowerCase() === n.toLowerCase())) {
      throw new Error('Já tem alguém com esse nome. Acrescente o sobrenome ou uma inicial.');
    }
    const p = db.participantes.find((x) => x.sessao_id === s.id && x.id === participanteId);
    if (p) Object.assign(p, { nome: n, visto_em: agora() });
    else db.participantes.push({ id: participanteId, sessao_id: s.id, nome: n, criado_em: agora(), visto_em: agora() });
    gravar(db);
    avisar(s.id, 'participantes');
    return { nome: n };
  },

  // Quiz: resposta da pergunta em foco (uma vez só).
  async responderQuiz({ codigo, participanteId, atividadeId, opcao }) {
    await espera();
    const db = ler();
    const s = db.sessoes.find((x) => x.codigo === normalizarCodigo(codigo));
    if (!s || s.tipo !== 'quiz') throw new Error('Quiz não encontrado.');
    if (s.status === 'encerrada' || s.status === 'arquivada') throw new Error('Este quiz já foi encerrado.');
    if (!s.envio_aberto || s.atividade_foco !== atividadeId) throw new Error('Esta pergunta já fechou.');
    if (s.envio_prazo && Date.now() >= Date.parse(s.envio_prazo) + TOLERANCIA_QUIZ_MS) throw new Error('O tempo acabou.');
    if (resultadoAtivo(db, s)) throw new Error('Esta pergunta já fechou.');
    const a = db.atividades.find((x) => x.id === atividadeId && x.sessao_id === s.id);
    if (!a) throw new Error('Pergunta não encontrada.');
    if (!Number.isInteger(opcao) || opcao < 0 || opcao >= (a.opcoes || []).length) throw new Error('Escolha uma das alternativas.');
    if (!db.participantes.some((p) => p.sessao_id === s.id && p.id === participanteId && String(p.nome || '').trim())) throw new Error('Coloque seu nome antes de responder.');
    if (db.quiz_respostas.some((q) => q.atividade_id === atividadeId && q.participante_id === participanteId && q.teste === s.modo_teste)) throw new Error('Você já respondeu esta pergunta.');
    const ms = Math.max(0, Date.now() - Date.parse(s.envio_inicio || agora()));
    const acertou = a.correta !== null && a.correta !== undefined && opcao === a.correta;
    db.quiz_respostas.push({
      id: uid(), sessao_id: s.id, atividade_id: atividadeId, participante_id: participanteId, opcao,
      correta: acertou, pontos: pontosQuiz(acertou, ms, s.tempo_resposta_seg), tempo_ms: ms, teste: s.modo_teste, criado_em: agora(),
    });
    // última resposta que faltava: a resposta certa vai para o telão e os celulares na hora
    const fechou = quizRevelado(db, s);
    if (fechou) Object.assign(s, { resultado_visivel: true, envio_aberto: false, envio_prazo: null, envio_inicio: null });
    gravar(db);
    avisar(s.id, 'quiz_respostas');
    if (fechou) avisar(s.id, 'sessoes');
    return { opcao };
  },

  // Quiz: depois da resposta certa, a próxima pergunta; no fim do bloco ou do quiz, o ranking.
  // Mesmas regras de quiz_avancar (supabase/migrations/006_quiz_avancar.sql).
  async avancarQuiz({ codigo, atividadeId }) {
    await espera();
    const db = ler();
    const s = db.sessoes.find((x) => x.codigo === normalizarCodigo(codigo));
    if (!s || s.tipo !== 'quiz' || s.status === 'encerrada' || s.status === 'arquivada') return 'nada';
    if (s.atividade_foco !== atividadeId || s.resumo_visivel || !resultadoAtivo(db, s)) return 'nada';
    const lista = db.atividades.filter((a) => a.sessao_id === s.id).sort(porOrdem);
    const atual = lista.find((a) => a.id === atividadeId);
    const prox = lista.find((a) => a.ordem > atual.ordem);
    const bloco = (a) => String(a?.texto_apoio || '').trim();
    if (!prox || (bloco(atual) && bloco(prox) !== bloco(atual))) {
      await backend.atualizarSessao(s.id, { resumo_visivel: true });
      return prox ? 'bloco' : 'final';
    }
    await backend.atualizarSessao(s.id, { atividade_foco: prox.id, envio_aberto: true });
    return 'proxima';
  },

  async telao(codigo, chave) {
    await espera();
    const db = ler();
    const s = db.sessoes.find((x) => x.codigo === normalizarCodigo(codigo));
    // Na demonstração cada navegador cria a própria sessão com outra chave, então a chave
    // não é exigida aqui (no Supabase ela continua obrigatória).
    if (!s) return null;
    const daSessao = db.respostas.filter((r) => r.sessao_id === s.id && r.visivel && r.teste === s.modo_teste);
    return {
      agora: agora(),
      sessao: publicaDe(db, s),
      atividades: publicas(db, s),
      etiquetas: db.etiquetas.filter((e) => e.sessao_id === s.id).sort(porOrdem),
      quiz: s.tipo === 'quiz' ? quizTelao(db, s) : null,
      respostas: daSessao.filter((r) => r.atividade_id === s.atividade_foco).sort((a, b) => b.criado_em.localeCompare(a.criado_em)),
      total_respostas: daSessao.length,
      conectados: conectados(db, s.id),
      // só quantas pessoas votaram: o resultado fica no painel
      votantes: new Set(db.votos.filter((v) => v.atividade_id === s.atividade_foco).map((v) => v.participante_id)).size,
      top: resultadoAtivo(db, s) ? topPrioridades(db, s) : [],
      resumo: s.resumo_visivel && s.tipo !== 'quiz' ? resumo(db, s) : null,
    };
  },

  ouvir(sessaoId, cb) {
    if (!ouvintes.has(sessaoId)) ouvintes.set(sessaoId, new Set());
    ouvintes.get(sessaoId).add(cb);
    return () => ouvintes.get(sessaoId)?.delete(cb);
  },

  // ---------- Facilitador ----------
  async usuario() { return { email: 'demonstração' }; },
  async entrarFacilitador() { return { email: 'demonstração' }; },
  async sair() {},

  async listarSessoes() {
    await espera();
    const db = ler();
    return [...db.sessoes]
      .sort((a, b) => b.criado_em.localeCompare(a.criado_em))
      .map((s) => ({ ...s, total_respostas: db.respostas.filter((r) => r.sessao_id === s.id && !r.teste).length }));
  },

  async criarSessao(dados) {
    const db = ler();
    if (dados.codigo && db.sessoes.some((s) => s.codigo === normalizarCodigo(dados.codigo))) throw new Error('Esse código já está em uso.');
    const s = novaSessao(db, dados);
    gravar(db);
    return s;
  },

  // Nova sessão com as mesmas perguntas, etiquetas e ajustes, sem respostas nem votos.
  async duplicarSessao(id) {
    await espera();
    const db = ler();
    const o = db.sessoes.find((x) => x.id === id);
    if (!o) throw new Error('Sessão não encontrada.');
    const s = novaSessao(db, { modelo: 'branco', nome: `${o.nome} (cópia)`, cliente: o.cliente });
    db.atividades = db.atividades.filter((a) => a.sessao_id !== s.id);
    db.etiquetas = db.etiquetas.filter((e) => e.sessao_id !== s.id);
    for (const k of COPIADOS) s[k] = structuredClone(o[k]);
    db.atividades.filter((a) => a.sessao_id === id).sort(porOrdem).forEach((a) => db.atividades.push(
      { id: uid(), sessao_id: s.id, ordem: a.ordem, formato: a.formato, titulo: a.titulo, texto_apoio: a.texto_apoio || '', opcoes: [...(a.opcoes || [])], correta: a.correta ?? null }));
    db.etiquetas.filter((e) => e.sessao_id === id).sort(porOrdem).forEach((e) => db.etiquetas.push(
      { id: uid(), sessao_id: s.id, ordem: e.ordem, nome: e.nome, cor: e.cor }));
    gravar(db);
    return s;
  },

  async carregarSessao(id) {
    await espera();
    const db = ler();
    const s = db.sessoes.find((x) => x.id === id);
    if (!s) return null;
    return {
      sessao: { ...s },
      atividades: db.atividades.filter((a) => a.sessao_id === id).sort(porOrdem),
      etiquetas: db.etiquetas.filter((e) => e.sessao_id === id).sort(porOrdem),
      respostas: db.respostas.filter((r) => r.sessao_id === id).sort((a, b) => b.criado_em.localeCompare(a.criado_em)),
      votos: db.votos.filter((v) => v.sessao_id === id),
      quiz_respostas: db.quiz_respostas.filter((q) => q.sessao_id === id),
      participantes: db.participantes.filter((p) => p.sessao_id === id).map(({ id: pid, nome, criado_em }) => ({ id: pid, nome, criado_em })),
      conectados: conectados(db, id),
    };
  },

  async atualizarSessao(id, patch) {
    const db = ler();
    const s = db.sessoes.find((x) => x.id === id);
    if (!s) throw new Error('Sessão não encontrada.');
    if (patch.codigo !== undefined) {
      patch.codigo = normalizarCodigo(patch.codigo);
      if (patch.codigo.length < 4) throw new Error('O código precisa ter de 4 a 10 letras ou números.');
      if (db.sessoes.some((x) => x.id !== id && x.codigo === patch.codigo)) throw new Error('Esse código já está em uso.');
    }
    const antes = { ...s };
    Object.assign(s, patch);
    // Mesmo comportamento do gatilho no banco: abrir o envio (ou trocar de
    // pergunta com o envio aberto) começa o cronômetro; fechar zera o prazo.
    // abrir a votação fecha o envio; abrir o envio ou trocar de pergunta encerra a votação
    if (patch.votacao_aberta) s.envio_aberto = false;
    else if ((s.envio_aberto && !antes.envio_aberto) || antes.atividade_foco !== s.atividade_foco) s.votacao_aberta = false;
    // revelar o resultado encerra a votação; trocar de pergunta, abrir envio ou votação esconde de novo
    // resumo geral: mostrar fecha envio e votação; abrir envio, votação ou trocar de pergunta esconde
    if (patch.resumo_visivel) { s.envio_aberto = false; s.votacao_aberta = false; s.resultado_visivel = false; }
    else if (antes.atividade_foco !== s.atividade_foco || (s.envio_aberto && !antes.envio_aberto) || (s.votacao_aberta && !antes.votacao_aberta)) s.resumo_visivel = false;
    if (patch.resultado_visivel) { s.votacao_aberta = false; s.envio_aberto = false; }
    else if (antes.atividade_foco !== s.atividade_foco || (s.envio_aberto && !antes.envio_aberto) || (s.votacao_aberta && !antes.votacao_aberta)) s.resultado_visivel = false;
    // fim da votação na mesma pergunta (pelo tempo ou pelo botão): o top 3 aparece sozinho
    else if (antes.votacao_aberta && !s.votacao_aberta && patch.resultado_visivel === undefined && !s.resumo_visivel && temVotos(db, s)) s.resultado_visivel = true;
    // cronômetro da votação: começa ao abrir, zera ao fechar
    if (!s.votacao_aberta) s.votacao_prazo = null;
    else if (!antes.votacao_aberta) {
      const segV = s.tempo_votacao_seg ?? 60;
      s.votacao_prazo = segV > 0 ? new Date(Date.now() + segV * 1000).toISOString() : null;
    }
    if (!s.envio_aberto) { s.envio_prazo = null; s.envio_inicio = null; }
    else if (!antes.envio_aberto || antes.atividade_foco !== s.atividade_foco) {
      const seg = s.tempo_resposta_seg ?? TEMPO_PADRAO;
      s.envio_prazo = seg > 0 ? new Date(Date.now() + seg * 1000).toISOString() : null;
      s.envio_inicio = agora();
    }
    gravar(db);
    avisar(id, 'sessoes');
    return s;
  },

  async excluirSessao(id) {
    const db = ler();
    db.sessoes = db.sessoes.filter((s) => s.id !== id);
    for (const t of ['atividades', 'etiquetas', 'participantes', 'respostas', 'votos', 'quiz_respostas']) db[t] = db[t].filter((x) => x.sessao_id !== id);
    gravar(db);
  },

  async salvarAtividade(a) {
    const db = ler();
    if (a.id) Object.assign(db.atividades.find((x) => x.id === a.id) || {}, a);
    else db.atividades.push({ id: uid(), formato: 'mural', texto_apoio: '', opcoes: [], correta: null, ...a });
    gravar(db);
    avisar(a.sessao_id, 'atividades');
  },

  async excluirAtividade(a) {
    const db = ler();
    db.atividades = db.atividades.filter((x) => x.id !== a.id);
    db.respostas = db.respostas.filter((r) => r.atividade_id !== a.id);
    const s = db.sessoes.find((x) => x.id === a.sessao_id);
    if (s?.atividade_foco === a.id) { s.atividade_foco = null; s.envio_aberto = false; s.votacao_aberta = false; s.resultado_visivel = false; }
    db.atividades.filter((x) => x.sessao_id === a.sessao_id).sort(porOrdem).forEach((x, i) => { x.ordem = i + 1; });
    gravar(db);
    avisar(a.sessao_id, 'atividades');
  },

  async salvarEtiqueta(e) {
    const db = ler();
    if (e.id) Object.assign(db.etiquetas.find((x) => x.id === e.id) || {}, e);
    else db.etiquetas.push({ id: uid(), ...e });
    gravar(db);
    avisar(e.sessao_id, 'etiquetas');
  },

  async excluirEtiqueta(e) {
    const db = ler();
    db.etiquetas = db.etiquetas.filter((x) => x.id !== e.id);
    db.respostas.forEach((r) => { if (r.etiqueta_id === e.id) r.etiqueta_id = null; });
    gravar(db);
    avisar(e.sessao_id, 'etiquetas');
  },

  async atualizarResposta(r, patch) {
    const db = ler();
    const x = db.respostas.find((y) => y.id === r.id);
    if (x) Object.assign(x, patch);
    gravar(db);
    avisar(r.sessao_id, 'respostas');
  },

  async excluirResposta(r) {
    const db = ler();
    db.respostas = db.respostas.filter((y) => y.id !== r.id);
    gravar(db);
    avisar(r.sessao_id, 'respostas');
  },

  async limparEnsaio(sessaoId) {
    const db = ler();
    db.respostas = db.respostas.filter((r) => !(r.sessao_id === sessaoId && r.teste));
    db.quiz_respostas = db.quiz_respostas.filter((q) => !(q.sessao_id === sessaoId && q.teste));
    db.participantes = db.participantes.filter((p) => p.sessao_id !== sessaoId);
    gravar(db);
    avisar(sessaoId, 'respostas');
  },
};
