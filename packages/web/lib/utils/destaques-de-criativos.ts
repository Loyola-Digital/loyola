/**
 * Story 18.113 (AC3, AC6, AC7) — as razões, os três destaques e a ordem da
 * tabela da seção "Criativos do funil".
 *
 * ## Por que as razões moram aqui
 *
 * A API manda só contagens e somas por criativo (A-4 do @architect). O CPL, o
 * ROAS e o % Faixa A+B são calculados AQUI, num lugar só: os cartões, a tabela
 * e a prévia leem as mesmas funções, então não há duas regras de "—" nem dois
 * arredondamentos.
 *
 * ## "—" sempre com motivo, nunca 0 sem conta
 *
 * Cada métrica volta como `{ valor, motivo }`. `valor: null` vem SEMPRE com um
 * motivo em português, que a tela mostra no `title` da célula. O custo de um
 * criativo sem gasto é "—", nunca "R$ 0,00" (regra 2 do white label, AC13 f).
 *
 * Puro, sem React: é o que o vitest do web enxerga.
 */
import type {
  CriativosDoFunilResposta,
  LinhaDoCriativo,
  SomasDoCriativo,
} from "@loyola-x/shared/src/criativos-do-funil";

/**
 * Os mínimos para disputar cada cartão de destaque.
 *
 * Decisão do gestor (Danilo, 2026-12-11, decisão 3 da Story 18.113): CPL com 5
 * leads ou mais; ROAS com 2 vendas ou mais; % Faixa A+B com 10 leads com faixa
 * ou mais. Sem o mínimo, um criativo com 1 lead de R$ 2 ganharia o "Menor custo
 * por lead" — o número seria verdadeiro e a decisão de verba, errada.
 */
export const MINIMOS_DOS_DESTAQUES = {
  leadsParaCpl: 5,
  vendasParaRoas: 2,
  leadsComFaixaParaAB: 10,
} as const;

/** Uma métrica derivada: o número, ou `null` com o motivo do "—". */
export type Metrica = { valor: number; motivo: null } | { valor: null; motivo: string };

const com = (valor: number): Metrica => ({ valor, motivo: null });
const sem = (motivo: string): Metrica => ({ valor: null, motivo });

export const MOTIVO_SEM_GASTO = "Sem gasto no período: o custo fica em branco, e não em zero.";
export const MOTIVO_SEM_LEADS_NA_LINHA = "Nenhum lead no período.";
export const MOTIVO_SEM_ANUNCIO =
  "Sem anúncio identificado não há gasto: o investimento nunca é rateado entre os criativos.";
export const MOTIVO_SEM_PLANILHA_DE_VENDAS =
  "Conecte a planilha de vendas do ingresso ou do produto principal para ver o ROAS por criativo.";
export const MOTIVO_SEM_LEAD_SCORING =
  "Conecte a pesquisa na aba Lead Scoring de uma etapa de captação para ver as faixas por criativo.";
export const MOTIVO_SEM_LISTA_DE_LEADS =
  "Conecte a planilha de leads de uma etapa de captação para ver os leads por criativo.";
export const MOTIVO_SEM_FAIXA_NA_LINHA = "Nenhum lead com faixa: ninguém deste criativo respondeu a pesquisa.";

/** As faixas podem ser mostradas? `null` = sim; senão, o motivo do "—". */
export function motivoSemFaixas(r: Pick<CriativosDoFunilResposta, "fontes" | "avisos">): string | null {
  if (!r.fontes.temLeadScoring) return MOTIVO_SEM_LEAD_SCORING;
  const falhas = r.avisos.etapasComFalhaNaPesquisa;
  if (falhas.length > 0) {
    return `A pesquisa ${falhas.length === 1 ? "da etapa" : "das etapas"} ${falhas.map((e) => e.nome).join(", ")} não pôde ser lida: as faixas ficam em branco.`;
  }
  return null;
}

/** Investimento ÷ leads. "—" quando o investimento é 0 ou os leads são 0 (AC3). */
export function cplDe(s: { investimento: number | null; leads: number }): Metrica {
  if (s.investimento === null) return sem(MOTIVO_SEM_ANUNCIO);
  if (!(s.investimento > 0)) return sem(MOTIVO_SEM_GASTO);
  if (!(s.leads > 0)) return sem(MOTIVO_SEM_LEADS_NA_LINHA);
  return com(s.investimento / s.leads);
}

/** Faturamento ÷ investimento. "—" sem fonte de vendas ou sem investimento (AC3). */
export function roasDe(
  s: Pick<SomasDoCriativo, "faturamento"> & { investimento: number | null },
): Metrica {
  if (s.faturamento === null) return sem(MOTIVO_SEM_PLANILHA_DE_VENDAS);
  if (s.investimento === null) return sem(MOTIVO_SEM_ANUNCIO);
  if (!(s.investimento > 0)) return sem(MOTIVO_SEM_GASTO);
  return com(s.faturamento / s.investimento);
}

/**
 * Leads A+B ÷ leads COM FAIXA, em pontos percentuais (decisão 2 do gestor). Quem
 * não respondeu a pesquisa não entra no denominador (AC13 d).
 */
export function pctABDe(
  s: Pick<SomasDoCriativo, "leadsComFaixa" | "leadsAB">,
  motivoDasFaixas: string | null,
): Metrica {
  if (motivoDasFaixas) return sem(motivoDasFaixas);
  if (!(s.leadsComFaixa > 0)) return sem(MOTIVO_SEM_FAIXA_NA_LINHA);
  return com((s.leadsAB / s.leadsComFaixa) * 100);
}

/** Faturamento como métrica (o "—" com motivo quando o funil não tem fonte). */
export function faturamentoDe(s: Pick<SomasDoCriativo, "faturamento">): Metrica {
  return s.faturamento === null ? sem(MOTIVO_SEM_PLANILHA_DE_VENDAS) : com(s.faturamento);
}

// ── Os três cartões (AC6) ─────────────────────────────────────

export type TipoDoDestaque = "cpl" | "roas" | "ab";

export interface CartaoDeDestaque {
  tipo: TipoDoDestaque;
  titulo: string;
  /** O criativo vencedor; `null` = "—" com `motivo`. */
  vencedor: LinhaDoCriativo | null;
  valor: number | null;
  motivo: string | null;
  /** A linha de apoio do vencedor (AC6). */
  apoio: string | null;
}

const fmtMoeda = (v: number) =>
  v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtInteiro = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 0 });

/** O nome em ordem alfabética, estável: a última régua do desempate (AC6). */
export function compararNomes(a: Pick<LinhaDoCriativo, "nome" | "chave">, b: Pick<LinhaDoCriativo, "nome" | "chave">): number {
  return a.nome.localeCompare(b.nome, "pt-BR") || (a.chave < b.chave ? -1 : a.chave > b.chave ? 1 : 0);
}

/**
 * O primeiro de uma lista pela régua: a métrica (melhor primeiro), depois a
 * contagem do cartão (mais primeiro), depois o investimento (mais primeiro),
 * depois o nome. Mesma entrada → mesmo vencedor, em qualquer ordem (AC13 l).
 */
function vencedorPor(
  candidatos: readonly LinhaDoCriativo[],
  metrica: (l: LinhaDoCriativo) => number,
  menorVence: boolean,
  contagem: (l: LinhaDoCriativo) => number,
): LinhaDoCriativo | null {
  let melhor: LinhaDoCriativo | null = null;
  for (const l of candidatos) {
    if (!melhor) {
      melhor = l;
      continue;
    }
    const d = metrica(l) - metrica(melhor);
    const porMetrica = Math.abs(d) < 1e-9 ? 0 : menorVence ? d : -d;
    const ordem =
      porMetrica ||
      contagem(melhor) - contagem(l) ||
      melhor.investimento - l.investimento ||
      compararNomes(l, melhor);
    if (ordem < 0) melhor = l;
  }
  return melhor;
}

const regraDoMinimo = (texto: string) => `Nenhum no período: conta entre os criativos com ${texto}.`;

/** Os três cartões de destaque, nesta ordem: Menor CPL, Maior ROAS, Maior % A+B (AC6). */
export function escolherDestaques(
  r: Pick<CriativosDoFunilResposta, "linhas" | "fontes" | "avisos" | "motivo">,
): CartaoDeDestaque[] {
  const m = MINIMOS_DOS_DESTAQUES;
  const motivoDasFaixas = motivoSemFaixas(r);

  // Menor custo por lead: 5 leads ou mais E investimento > 0 (AC13 e, f).
  const cpl: CartaoDeDestaque = (() => {
    const base = { tipo: "cpl" as const, titulo: "Menor custo por lead" };
    if (r.motivo === "sem_leads") return { ...base, vencedor: null, valor: null, motivo: MOTIVO_SEM_LISTA_DE_LEADS, apoio: null };
    const candidatos = r.linhas.filter((l) => l.leads >= m.leadsParaCpl && l.investimento > 0);
    const v = vencedorPor(candidatos, (l) => l.investimento / l.leads, true, (l) => l.leads);
    if (!v) {
      return { ...base, vencedor: null, valor: null, motivo: regraDoMinimo(`${m.leadsParaCpl} leads ou mais`), apoio: null };
    }
    return {
      ...base,
      vencedor: v,
      valor: v.investimento / v.leads,
      motivo: null,
      apoio: `${fmtInteiro(v.leads)} leads · ${fmtMoeda(v.investimento)}`,
    };
  })();

  // Maior ROAS: 2 vendas ou mais E investimento > 0.
  const roas: CartaoDeDestaque = (() => {
    const base = { tipo: "roas" as const, titulo: "Maior ROAS" };
    if (!r.fontes.temVendas) return { ...base, vencedor: null, valor: null, motivo: MOTIVO_SEM_PLANILHA_DE_VENDAS, apoio: null };
    const candidatos = r.linhas.filter(
      (l) => l.vendas >= m.vendasParaRoas && l.investimento > 0 && l.faturamento !== null,
    );
    const v = vencedorPor(candidatos, (l) => (l.faturamento ?? 0) / l.investimento, false, (l) => l.vendas);
    if (!v) {
      return { ...base, vencedor: null, valor: null, motivo: regraDoMinimo(`${m.vendasParaRoas} vendas ou mais`), apoio: null };
    }
    return {
      ...base,
      vencedor: v,
      valor: (v.faturamento ?? 0) / v.investimento,
      motivo: null,
      apoio: `${fmtInteiro(v.vendas)} vendas · ${fmtMoeda(v.faturamento ?? 0)}`,
    };
  })();

  // Maior % Faixa A+B: 10 leads com faixa ou mais (o denominador é o com faixa).
  const ab: CartaoDeDestaque = (() => {
    const base = { tipo: "ab" as const, titulo: "Maior % Faixa A+B" };
    if (motivoDasFaixas) return { ...base, vencedor: null, valor: null, motivo: motivoDasFaixas, apoio: null };
    if (r.motivo === "sem_leads") return { ...base, vencedor: null, valor: null, motivo: MOTIVO_SEM_LISTA_DE_LEADS, apoio: null };
    const candidatos = r.linhas.filter((l) => l.leadsComFaixa >= m.leadsComFaixaParaAB);
    const v = vencedorPor(candidatos, (l) => l.leadsAB / l.leadsComFaixa, false, (l) => l.leadsComFaixa);
    if (!v) {
      return {
        ...base,
        vencedor: null,
        valor: null,
        motivo: regraDoMinimo(`${m.leadsComFaixaParaAB} leads com faixa ou mais`),
        apoio: null,
      };
    }
    return {
      ...base,
      vencedor: v,
      valor: (v.leadsAB / v.leadsComFaixa) * 100,
      motivo: null,
      apoio: `${fmtInteiro(v.leadsAB)} de ${fmtInteiro(v.leadsComFaixa)} leads com faixa (${fmtInteiro(v.leads)} leads no total)`,
    };
  })();

  return [cpl, roas, ab];
}

// ── A tabela (AC7) ────────────────────────────────────────────

export type ColunaDaTabela =
  | "nome"
  | "investimento"
  | "leads"
  | "cpl"
  | "leadsComFaixa"
  | "pctAB"
  | "vendas"
  | "faturamento"
  | "roas";

export type Direcao = "asc" | "desc";
export interface OrdemDaTabela {
  coluna: ColunaDaTabela;
  direcao: Direcao;
}

export interface DefinicaoDaColuna {
  id: ColunaDaTabela;
  rotulo: string;
  grupo: "Criativo" | "Captação" | "Receita";
  /** O `title` do cabeçalho: a conta (AC7). */
  conta: string;
  /** O primeiro clique: custo começa do menor; o resto, do maior. */
  comeca: Direcao;
}

export const COLUNAS_DA_TABELA: readonly DefinicaoDaColuna[] = [
  {
    id: "nome",
    rotulo: "Criativo",
    grupo: "Criativo",
    conta: "O nome do anúncio, sem o sufixo de cópia, somado em todas as etapas do lançamento.",
    comeca: "asc",
  },
  {
    id: "investimento",
    rotulo: "Investimento",
    grupo: "Captação",
    conta: "Gasto da Meta dos anúncios do criativo nas campanhas do funil, com o imposto do dia do gasto.",
    comeca: "desc",
  },
  {
    id: "leads",
    rotulo: "Leads",
    grupo: "Captação",
    conta: "Pessoas cujo primeiro cadastro no funil veio deste criativo. Cada pessoa conta uma vez.",
    comeca: "desc",
  },
  { id: "cpl", rotulo: "CPL", grupo: "Captação", conta: "Investimento ÷ leads", comeca: "asc" },
  {
    id: "leadsComFaixa",
    rotulo: "Leads com faixa",
    grupo: "Captação",
    conta: "Leads que responderam a pesquisa e caíram numa faixa (A, B, C ou D).",
    comeca: "desc",
  },
  {
    id: "pctAB",
    rotulo: "% Faixa A+B",
    grupo: "Captação",
    conta: "Leads A+B ÷ leads com faixa. Quem não respondeu a pesquisa não entra.",
    comeca: "desc",
  },
  {
    id: "vendas",
    rotulo: "Vendas",
    grupo: "Receita",
    conta: "Compradores únicos (ingresso e produto principal) cujo primeiro cadastro veio deste criativo.",
    comeca: "desc",
  },
  {
    id: "faturamento",
    rotulo: "Faturamento",
    grupo: "Receita",
    conta: "Soma das vendas da planilha (ou da Kiwify) desses compradores: ingresso e produto principal.",
    comeca: "desc",
  },
  { id: "roas", rotulo: "ROAS", grupo: "Receita", conta: "Faturamento ÷ investimento", comeca: "desc" },
];

/** A ordem inicial: investimento, do maior para o menor (AC7). */
export const ORDEM_INICIAL: OrdemDaTabela = { coluna: "investimento", direcao: "desc" };

/** Quantas linhas aparecem antes do "Mostrar todas as N linhas" (AC7). */
export const LINHAS_DO_TOPO = 10;

/** O clique num título: a mesma coluna inverte; outra começa pela direção dela. */
export function proximaOrdem(atual: OrdemDaTabela, coluna: ColunaDaTabela): OrdemDaTabela {
  if (atual.coluna === coluna) return { coluna, direcao: atual.direcao === "asc" ? "desc" : "asc" };
  const def = COLUNAS_DA_TABELA.find((c) => c.id === coluna);
  return { coluna, direcao: def?.comeca ?? "desc" };
}

/** As métricas de uma linha, todas pelas mesmas funções dos cartões. */
export interface MetricasDaLinha {
  investimento: Metrica;
  leads: number;
  cpl: Metrica;
  leadsComFaixa: Metrica;
  pctAB: Metrica;
  vendas: number;
  faturamento: Metrica;
  roas: Metrica;
}

/** `investimento: null` = a linha de não identificado (sem gasto, nunca rateado). */
export function metricasDaLinha(
  s: Omit<SomasDoCriativo, "investimento"> & { investimento: number | null },
  motivoDasFaixas: string | null,
): MetricasDaLinha {
  return {
    investimento: s.investimento === null ? sem(MOTIVO_SEM_ANUNCIO) : com(s.investimento),
    leads: s.leads,
    cpl: cplDe(s),
    leadsComFaixa: motivoDasFaixas ? sem(motivoDasFaixas) : com(s.leadsComFaixa),
    pctAB: pctABDe(s, motivoDasFaixas),
    vendas: s.vendas,
    faturamento: faturamentoDe(s),
    roas: roasDe(s),
  };
}

function valorParaOrdenar(m: MetricasDaLinha, coluna: Exclude<ColunaDaTabela, "nome">): number | null {
  const v = m[coluna];
  return typeof v === "number" ? v : v.valor;
}

/**
 * As linhas na ordem pedida. "—" vai SEMPRE para o fim, nas duas direções; o
 * empate cai no nome, para a ordem não mudar entre dois carregamentos.
 */
export function ordenarLinhas(
  linhas: readonly LinhaDoCriativo[],
  ordem: OrdemDaTabela,
  motivoDasFaixas: string | null,
): LinhaDoCriativo[] {
  const fator = ordem.direcao === "asc" ? 1 : -1;
  if (ordem.coluna === "nome") return [...linhas].sort((a, b) => compararNomes(a, b) * fator);
  const coluna = ordem.coluna;
  const comValor = linhas.map((l) => ({ l, v: valorParaOrdenar(metricasDaLinha(l, motivoDasFaixas), coluna) }));
  comValor.sort((a, b) => {
    if (a.v === null && b.v === null) return compararNomes(a.l, b.l);
    if (a.v === null) return 1;
    if (b.v === null) return -1;
    return (a.v - b.v) * fator || compararNomes(a.l, b.l);
  });
  return comValor.map((x) => x.l);
}
