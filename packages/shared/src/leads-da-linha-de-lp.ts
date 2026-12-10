/**
 * Story 18.112 — quais leads a coluna "Leads" da tabela "Desempenho de Testes de
 * LPs" conta, e em qual anúncio, numa regra só para a web e a API.
 *
 * ## Por que aqui
 *
 * O "Leads" da tabela é contado na WEB, linha a linha da planilha
 * (`contarLeadsDaPlanilha`). As faixas por LP da Captação Gratuita precisam do
 * e-mail e do telefone para casar com a pesquisa, e isso só a API pode ler. Para
 * a faixa nunca passar do "Leads" da linha (AC5), os dois lados têm de escolher
 * as MESMAS linhas da planilha: por isso a regra saiu da web para cá, sem mudar
 * nenhum resultado (teste lado a lado em `leads-da-linha-de-lp-18112.test.ts`).
 *
 * ## O que mora aqui
 *
 * - `CAMPOS_DO_PONTO_4`: as colunas da contagem no layout comum (18.100), com as
 *   reservas por posição, e `colunaDeDataDaUniao`.
 * - `recortarPelaJanela`: o período do seletor (18.85).
 * - `colunasDoLead` + `leadDaLinha`: a leitura de uma linha — o anúncio, se é
 *   pago, a temperatura, e se conta no modo URL (`contaNaUrl`).
 * - `ID_DE_ANUNCIO`: o que pode SAIR da API como `adId`.
 * - o formato da resposta de `GET …/lead-scoring/faixas-por-lp`.
 *
 * NÃO é módulo folha: a web o importa pela raiz (`@loyola-x/shared`), nunca por
 * subpath (Story 18.103, o build da #1108).
 */
import type { CampoDoLayoutComum } from "./layout-comum.js";
import { normaliseDate } from "./dia-da-planilha.js";
import { inicioDaJanela } from "./janela-de-dias.js";
import { ehOrigemPagaDeLead } from "./leads-pagos.js";
import { utmContentEfetivo } from "./utm-value.js";

// ---- As colunas ----------------------------------------------------------

/** Cabeçalhos que a contagem reconhece (em minúsculas, sem espaços nas pontas). */
export const CABECALHOS_DE_CONTEUDO = ["content", "utm_content", "co="] as const;
export const CABECALHOS_DE_TERMO = ["utm_term", "term", "t="] as const;
export const CABECALHOS_DE_ORIGEM = ["source", "utm_source"] as const;
export const CABECALHOS_DE_AD_NAME = [
  "ad name",
  "ad_name",
  "adname",
  "nome do anúncio",
  "nome do anuncio",
] as const;

/** As posições legadas de conteúdo e termo, quando o cabeçalho não existe (18.47). */
const RESERVA_DE_CONTEUDO = 5;
const RESERVA_DE_TERMO = 7;

/**
 * Os campos do ponto 4 da 18.100, com os nomes canônicos que `colunasDoLead`
 * reconhece por cabeçalho.
 *
 * - `date`: SÓ pelo mapeamento (C-T0-3). Planilha sem `date` mapeada chega com
 *   a data vazia, mesmo que tenha uma coluna chamada `data`.
 * - conteúdo e termo: mapeamento; senão a busca por cabeçalho, com a reserva 5/7.
 * - origem: mapeamento; senão a busca por cabeçalho (sem reserva).
 * - "Ad Name": não tem chave no mapeamento; só a busca por cabeçalho.
 *
 * Não acrescente `email` nem `phone` a este layout (Story 18.112): com o
 * conteúdo ausente, `colunasDoLead` cai na posição 5, e ela passaria a ser um
 * dado pessoal. A API lê os dois numa segunda união, linha a linha com esta.
 */
export const CAMPOS_DO_PONTO_4: readonly CampoDoLayoutComum[] = [
  { campo: "date" },
  { campo: "utm_content", cabecalhos: CABECALHOS_DE_CONTEUDO, reserva: RESERVA_DE_CONTEUDO },
  { campo: "utm_term", cabecalhos: CABECALHOS_DE_TERMO, reserva: RESERVA_DE_TERMO },
  { campo: "utm_source", cabecalhos: CABECALHOS_DE_ORIGEM },
  { campo: "ad name", semMapeamento: true, cabecalhos: CABECALHOS_DE_AD_NAME },
];

/**
 * A coluna de data das planilhas unidas: `"date"` quando ALGUMA planilha mapeia
 * `date` (mesmo que o cabeçalho tenha sumido: aí `recortarPelaJanela` marca
 * "coluna ausente" e não recorta); `null` quando nenhuma mapeia.
 */
export function colunaDeDataDaUniao(
  mapeamentos: readonly ({ readonly date?: string | null } | null | undefined)[],
): string | null {
  return mapeamentos.some((m) => !!m?.date?.trim()) ? "date" : null;
}

// ---- A janela (Story 18.85) ----------------------------------------------

/** O período do seletor, com o "hoje" explícito (o do navegador). */
export interface JanelaDaContagem {
  days: number;
  /** O cabeçalho da data na planilha. Vazio = sem coluna de data. */
  colunaDeData: string | null | undefined;
  /** `YYYY-MM-DD` de hoje no navegador. */
  hoje: string;
}

/** O que a janela fez. `colunaAusente` = mapeada e fora do cabeçalho (PO-04). */
export interface DiagnosticoDaJanela {
  aplicada: boolean;
  foraDaJanela: number;
  semData: number;
  colunaAusente: boolean;
}

export interface LinhasNaJanela {
  linhas: string[][];
  /** A posição de cada linha de `linhas` na planilha recebida. */
  indices: number[];
  /** O dia de cada linha de `linhas`; `null` quando a janela não foi aplicada. */
  dias: (string | null)[];
  janela: DiagnosticoDaJanela;
}

/**
 * As linhas dentro da janela. Mesma regra de `filterSheetRowsByDays` (web):
 * data ilegível numa planilha COM coluna de data fica fora (AC4 da 18.85), com
 * UMA diferença deliberada (PO-04): coluna mapeada que não existe no cabeçalho
 * (renomeada na planilha) não zera a contagem calada. Conta como "sem coluna de
 * data" e não filtra, como o mini-funil faz.
 */
export function recortarPelaJanela(
  headers: readonly string[],
  rows: string[][],
  janela: JanelaDaContagem | undefined,
): LinhasNaJanela {
  const semFiltro = (colunaAusente: boolean): LinhasNaJanela => ({
    linhas: rows,
    indices: rows.map((_, i) => i),
    dias: rows.map(() => null),
    janela: { aplicada: false, foraDaJanela: 0, semData: 0, colunaAusente },
  });
  const coluna = (janela?.colunaDeData ?? "").trim().toLowerCase();
  if (!janela || !coluna) return semFiltro(false);
  // Mesmo casamento do servidor (`funnel-spreadsheets.ts`, `findCol`).
  const idx = headers.findIndex((h) => (h ?? "").trim().toLowerCase() === coluna);
  if (idx === -1) return semFiltro(true);

  const inicio = inicioDaJanela(janela.days, janela.hoje);
  const linhas: string[][] = [];
  const indices: number[] = [];
  const dias: string[] = [];
  let foraDaJanela = 0;
  let semData = 0;
  rows.forEach((row, i) => {
    const dia = normaliseDate(row[idx]);
    if (!dia) {
      semData++;
    } else if (dia < inicio || dia > janela.hoje) {
      foraDaJanela++;
    } else {
      linhas.push(row);
      indices.push(i);
      dias.push(dia);
    }
  });
  return { linhas, indices, dias, janela: { aplicada: true, foraDaJanela, semData, colunaAusente: false } };
}

// ---- A linha -------------------------------------------------------------

/**
 * Story 18.100 (AC4e, A-6) — a marca, POR LINHA, do lead que veio do Lead Form
 * da Meta: o texto de LP (`utm_content` + `utm_term`) traz `lpredirect`, que é
 * o sufixo das campanhas de Lead Form (`…_vencedores-v2_lpredirect`). Nenhum
 * campo do banco diz que a planilha é de Lead Form, então a marca é o texto.
 *
 * O formulário é instantâneo: o lead não passou por página nenhuma. Ele conta
 * no card, no Top Criativos e na linha `LPR` do modo rótulo, mas não sobe a
 * linha de URL de uma página (modo URL) nem diz, sozinho, que um funil marca LP.
 */
export const MARCA_DO_LEAD_FORM = "lpredirect";

/** O texto de LP (já em minúsculas ou não) é de uma linha do Lead Form? */
export function ehTextoDoLeadForm(textoDeLp: string): boolean {
  return textoDeLp.toLowerCase().includes(MARCA_DO_LEAD_FORM);
}

/** As posições das colunas que a regra lê. `origem` é -1 quando não há coluna. */
export interface ColunasDoLead {
  conteudo: number;
  termo: number;
  origem: number;
}

/**
 * Story 18.47: localiza as colunas por CABEÇALHO (robusto entre abas de etapas
 * diferentes) e cai nas posições legadas (5/7) quando o cabeçalho não existe.
 */
export function colunasDoLead(headers: readonly string[]): ColunasDoLead {
  const achar = (nomes: readonly string[]) =>
    headers.findIndex((h) => nomes.includes((h ?? "").trim().toLowerCase()));
  const ou = (i: number, reserva: number) => (i >= 0 ? i : reserva);
  return {
    conteudo: ou(achar(CABECALHOS_DE_CONTEUDO), RESERVA_DE_CONTEUDO),
    termo: ou(achar(CABECALHOS_DE_TERMO), RESERVA_DE_TERMO),
    origem: achar(CABECALHOS_DE_ORIGEM),
  };
}

export type TemperaturaDoLead = "hot" | "cold";

/** O que uma linha da planilha diz do lead. */
export interface LeadDaLinha {
  /** A célula de conteúdo está preenchida (mesmo que `adId` saia vazio, como em `{{ad.id}}`). */
  temConteudo: boolean;
  /** O anúncio (`utmContentEfetivo`), ou `""`. Pode ser texto livre: ver `ID_DE_ANUNCIO`. */
  adId: string;
  /** O `utm_term`, em minúsculas. */
  termo: string;
  /** Conteúdo + termo, em minúsculas: onde vivem a letra da LP, a temperatura e o Lead Form. */
  texto: string;
  /** Origem paga (18.46/18.89). Planilha sem coluna de origem: toda linha é paga. */
  pago: boolean;
  /** A temperatura que o TEXTO do lead declara (PO-07 da 18.83); `null` = nenhuma. */
  temperatura: TemperaturaDoLead | null;
  /**
   * A linha sobe o "Leads" da URL do anúncio (modo URL): paga, com anúncio e que
   * passou pela página, ou seja, fora do Lead Form (18.83 AC4, 18.100 AC4e).
   */
  contaNaUrl: boolean;
}

export function leadDaLinha(row: readonly string[], colunas: ColunasDoLead): LeadDaLinha {
  const conteudo = row[colunas.conteudo]?.trim() ?? "";
  const termo = (row[colunas.termo]?.trim() ?? "").toLowerCase();
  const texto = `${conteudo.toLowerCase()} ${termo}`;
  const pago = colunas.origem < 0 || ehOrigemPagaDeLead(row[colunas.origem]);
  const adId = utmContentEfetivo(conteudo);
  return {
    temConteudo: conteudo !== "",
    adId,
    termo,
    texto,
    pago,
    temperatura: texto.includes("hot") ? "hot" : texto.includes("cold") ? "cold" : null,
    contaNaUrl: pago && adId !== "" && !ehTextoDoLeadForm(texto),
  };
}

/**
 * Story 18.112 (AC3, AC9) — o que pode sair da API como `adId`: um id da Meta,
 * de 16 a 20 dígitos, sem zero à esquerda. Sem isto, uma planilha sem coluna de
 * conteúdo mandaria o que estiver na posição 5 (um telefone com DDI tem no
 * máximo 15 dígitos; com os zeros de discagem passa disso, mas começa em zero).
 */
export const ID_DE_ANUNCIO = /^[1-9]\d{15,19}$/;

// ---- A resposta de `GET …/lead-scoring/faixas-por-lp` (contrato 72) ------

/** Quantas pessoas em cada faixa. */
export interface FaixasDaCelula {
  ab: number;
  c: number;
  d: number;
}

/** A pessoa entra em `todos` e, quando o texto do lead declara, em `hot` ou `cold`. */
export interface FaixasPorTemperatura {
  todos: FaixasDaCelula;
  hot: FaixasDaCelula;
  cold: FaixasDaCelula;
}

export interface FaixasDoModo<Item> {
  /** Só as chaves com alguém numa faixa; chave ausente = 0 quando `estado` é `ok`. */
  itens: Item[];
  /** Respostas com e-mail ou telefone — as que podem casar com um lead. */
  respostas: number;
  /** Respostas que casaram com um lead pago por anúncio da janela. */
  casadas: number;
  /** Respostas com e-mail ou telefone que não casaram com nenhum deles. */
  semLinha: number;
}

export type EstadoDasFaixasDosLeads =
  | "ok"
  | "nao_se_aplica"
  | "sem_lead_scoring"
  | "falha_pesquisa"
  | "sem_planilha"
  | "falha_planilha"
  | "planilha_vazia"
  | "sem_identificador";

export type FaixasDoAnuncio = { adId: string } & FaixasPorTemperatura;

export interface RespostaFaixasPorLpDosLeads {
  /** A web separa a API antiga por este campo, no topo, nunca pelos itens. */
  colunas: readonly ("ab" | "c" | "d")[];
  desde: string;
  ate: string;
  estado: EstadoDasFaixasDosLeads;
  porAnuncio: FaixasDoModo<FaixasDoAnuncio>;
}

/** A etapa não tem planilha de leads (18.105, AC1). Usado pela Dados diários e pelas LPs. */
export const MOTIVO_SEM_PLANILHA_DE_LEADS =
  "Etapa sem planilha de leads para casar as respostas da pesquisa. Vincule a planilha de leads na aba Planilhas.";
/** A planilha foi lida e não tem lead (18.105, AC1). */
export const MOTIVO_PLANILHA_SEM_LEADS = "A planilha de leads da etapa não tem leads no recorte da etapa.";
