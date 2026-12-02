import { VISUAL_PADRAO } from './visual.js';
import { TEMPO_QUIZ_PADRAO } from './quiz.js';

// Modelos para começar uma sessão. O texto de cada problemática é editado no painel.
export const MODELOS = {
  cooperar: {
    titulo: 'Método Cooperar',
    nome: 'Método Cooperar de Atendimento',
    descricao: '11 problemáticas, uma pergunta para cada, etiquetas “Na agência” e “Na cooperativa”',
    cliente: 'Unicred',
    rotulo_atividade: 'Problemática',
    visual: { ...VISUAL_PADRAO },
    etiquetas: [
      { nome: 'Na agência', cor: '#FFE45C' },
      { nome: 'Na cooperativa', cor: '#7ED99A' },
    ],
    atividades: Array.from({ length: 11 }, (_, i) => ({
      titulo: `Problemática ${i + 1}`,
      texto_apoio: '',
    })),
  },
  branco: {
    titulo: 'Em branco',
    nome: 'Nova dinâmica',
    descricao: 'Uma pergunta e duas etiquetas para editar',
    cliente: '',
    rotulo_atividade: 'Pergunta',
    visual: { ...VISUAL_PADRAO },
    etiquetas: [
      { nome: 'Etiqueta 1', cor: '#FFE45C' },
      { nome: 'Etiqueta 2', cor: '#7ED99A' },
    ],
    atividades: [{ titulo: 'Escreva aqui a pergunta', texto_apoio: '' }],
  },
  quiz: {
    titulo: 'Quiz',
    tipo: 'quiz',
    nome: 'Quiz da aula',
    descricao: '5 perguntas de múltipla escolha, cada pessoa entra com o nome e no fim sai o ranking',
    cliente: '',
    rotulo_atividade: 'Pergunta',
    tempo_resposta_seg: TEMPO_QUIZ_PADRAO,
    visual: { ...VISUAL_PADRAO },
    etiquetas: [],
    atividades: Array.from({ length: 5 }, (_, i) => ({
      formato: 'quiz',
      titulo: `Pergunta ${i + 1}`,
      texto_apoio: '',
      opcoes: ['Alternativa A', 'Alternativa B', 'Alternativa C', 'Alternativa D'],
      correta: 0,
    })),
  },
};

// Cores das etiquetas, em tons pastel: amarelo, verde, azul, laranja, rosa e roxo.
// A mesma cor aparece no celular, no mural ao vivo, nos post-its e na legenda do telão.
export const CORES_ETIQUETA = ['#FFE45C', '#7ED99A', '#7DB8FF', '#FFAA5C', '#FF8FBF', '#B99BFF'];
