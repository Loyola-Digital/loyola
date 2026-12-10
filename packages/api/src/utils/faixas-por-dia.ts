/**
 * Story 18.103 — Leads A+B e Leads D por dia, na tabela "Dados diários".
 *
 * ## O que esta função decide
 *
 * Recebe as respostas da pesquisa JÁ classificadas (a faixa vem de
 * `classificarLeads`, a mesma conta da aba Lead Scoring, AC2) e os leads da
 * etapa (os mesmos da coluna `Total Leads`, AC3), e diz quantos leads de cada
 * dia são A+B e quantos são D.
 *
 * - **O dia é o do LEAD**, não o da resposta (AC3). Uma resposta que não casa
 *   com nenhum lead não entra em dia nenhum: vai para `semLead` (P-1 do gestor).
 *   É isso que segura `Leads A+B + Leads D ≤ Total Leads` em todo dia.
 * - **O casamento é o da web** (`use-survey-aggregation.ts`): e-mail em
 *   minúsculas, sem espaços; sem casamento, os últimos 8 dígitos do telefone.
 *   Aqui o telefone passa por `phoneTail`, que exige 8 dígitos ou mais: um
 *   telefone mais curto não casa (diferença aceita na validação do PO).
 * - **Cada pessoa conta uma vez** (AC4). No lado das respostas, vale a primeira
 *   que casar com o lead. No lado dos leads, vale o primeiro registro da
 *   planilha com aquele e-mail ou telefone, como na web. Se esse primeiro dia
 *   cai antes da janela, a pessoa não entra no período (consequência aceita).
 * - **Zero só quando existe lista contra a qual casar; lista vazia → `motivo`**
 *   (Story 18.105, AC1/AC3/AC7). A rota não chama `contarFaixasPorDia` com a
 *   lista vazia: sem lista não há contra o que casar, e a célula é "—" com o
 *   motivo (`motivoDaListaDeLeads` / `motivoDaListaDeCompradores`), não 0.
 *
 * ## Story 18.105 — de onde vem a lista (`fonte`)
 *
 * - **`leads`** (toda etapa que não é `paid`): a planilha de leads, como acima.
 * - **`compradores`** (Captação Paga, P-1/P-3 do gestor): quem responde a
 *   pesquisa é o comprador do ingresso. A lista são os compradores únicos da
 *   etapa (`compradoresUnicosDaEtapa`, a MESMA conta da coluna "Ingressos
 *   únicos"), no dia do ingresso único, mesmo que a etapa tenha planilha de
 *   leads. A venda manual fica fora (a coluna não a mostra), e o casamento se
 *   reduz ao e-mail: a fonte de vendas não tem telefone. Esta função não muda —
 *   ela não sabe de onde vem a lista.
 *
 * Função pura: sem banco, sem planilha, sem relógio.
 */
import {
  MOTIVO_PLANILHA_SEM_LEADS,
  MOTIVO_SEM_PLANILHA_DE_LEADS,
  normaliseDate,
  passaNoRecorteDasCampanhas,
  type CampanhaDoRecorte,
} from "@loyola-x/shared";
import { phoneTail } from "./lead-origin.js";

/** Uma resposta da pesquisa, já com a faixa decidida pelo Lead Scoring. */
export interface RespostaComFaixa {
  email: string;
  telefone: string;
  /** A faixa (`A`, `B`, `C`, `D`…), ou `null` quando o score não caiu em nenhuma. */
  faixa: string | null;
}

/** Um lead da planilha de leads da etapa, na ordem da planilha. */
export interface LeadDaEtapa {
  email: string;
  telefone: string;
  /** O dia do lead (`YYYY-MM-DD`, pela `normaliseDate` do shared), ou `null`. */
  dia: string | null;
}

export interface FaixasDoDia {
  dia: string;
  /** Leads do dia com resposta na faixa A ou B. */
  ab: number;
  /** Leads do dia com resposta na faixa C (Story 18.106; antes era descartada). */
  c: number;
  /** Leads do dia com resposta na faixa D. */
  d: number;
}

/**
 * Story 18.106 (AC3): as colunas que esta API conta, no topo da resposta. A web
 * decide pela presença de `"c"` AQUI, nunca pela de `c` nos itens: com
 * `porDia: []`, a API antiga (sem C) e a nova sem nenhum C chegam iguais.
 */
export const COLUNAS_DAS_FAIXAS = ["ab", "c", "d"] as const;
export type ColunaDaFaixa = (typeof COLUNAS_DAS_FAIXAS)[number];

export interface ContagemDeFaixasPorDia {
  /** Só os dias com algum lead A+B, C ou D, em ordem crescente. */
  porDia: FaixasDoDia[];
  /** Respostas com e-mail ou telefone — as que podem casar com um lead. */
  respostas: number;
  /** Respostas que casaram com um lead da etapa. */
  casadas: number;
  /** Respostas com e-mail ou telefone que não casaram com nenhum lead (P-1). */
  semLead: number;
}

const normalizarEmail = (email: string): string => email.trim().toLowerCase();

/**
 * `A`/`B` → `ab`; `C` → `c` (Story 18.106); `D` → `d`; o resto (faixa
 * desconhecida, sem faixa) → nada (P-2 da 18.106).
 */
export function colunaDaFaixa(faixa: string | null): ColunaDaFaixa | null {
  const f = (faixa ?? "").trim().toUpperCase();
  if (f === "A" || f === "B") return "ab";
  if (f === "C") return "c";
  if (f === "D") return "d";
  return null;
}

/** O casamento das respostas com os leads, sem olhar dia nem anúncio. */
export interface FaixaPorLead {
  /** Posição do lead na lista → a coluna da faixa (`null` = faixa fora de A–D). */
  faixaDoLead: Map<number, ColunaDaFaixa | null>;
  /** Respostas com e-mail ou telefone. */
  respostas: number;
  /** As que não casaram com nenhum lead. */
  semLead: number;
}

/**
 * Quem respondeu o quê: e-mail e, sem casamento, os 8 últimos dígitos do
 * telefone. O primeiro lead da lista com aquele contato vence, e a primeira
 * resposta que casa com ele também. Saiu de `contarFaixasPorDia` na Story 18.112
 * para as faixas por LP da Gratuita casarem com a MESMA regra.
 */
export function faixaPorLead(
  respostas: readonly RespostaComFaixa[],
  leads: readonly Pick<LeadDaEtapa, "email" | "telefone">[],
): FaixaPorLead {
  // Índices dos leads: o primeiro registro vence, como na web.
  const leadPorEmail = new Map<string, number>();
  const leadPorTelefone = new Map<string, number>();
  leads.forEach((lead, i) => {
    const email = normalizarEmail(lead.email);
    if (email && !leadPorEmail.has(email)) leadPorEmail.set(email, i);
    const tel = phoneTail(lead.telefone);
    if (tel && !leadPorTelefone.has(tel)) leadPorTelefone.set(tel, i);
  });

  const faixaDoLead = new Map<number, ColunaDaFaixa | null>();
  let comIdentificador = 0;
  let semLead = 0;

  for (const resposta of respostas) {
    const email = normalizarEmail(resposta.email);
    const tel = phoneTail(resposta.telefone);
    if (!email && !tel) continue;
    comIdentificador++;

    const lead =
      (email ? leadPorEmail.get(email) : undefined) ??
      (tel ? leadPorTelefone.get(tel) : undefined);
    if (lead === undefined) {
      semLead++;
      continue;
    }
    // A primeira resposta da pessoa vence (AC4).
    if (!faixaDoLead.has(lead)) faixaDoLead.set(lead, colunaDaFaixa(resposta.faixa));
  }

  return { faixaDoLead, respostas: comIdentificador, semLead };
}

export function contarFaixasPorDia(
  respostas: readonly RespostaComFaixa[],
  leads: readonly LeadDaEtapa[],
  janela: { desde: string; ate: string },
): ContagemDeFaixasPorDia {
  const { faixaDoLead, respostas: comIdentificador, semLead } = faixaPorLead(respostas, leads);

  const porDia = new Map<string, FaixasDoDia>();
  for (const [lead, coluna] of faixaDoLead) {
    if (!coluna) continue;
    const dia = leads[lead].dia;
    if (!dia || dia < janela.desde || dia > janela.ate) continue;
    const linha = porDia.get(dia) ?? { dia, ab: 0, c: 0, d: 0 };
    linha[coluna]++;
    porDia.set(dia, linha);
  }

  return {
    porDia: [...porDia.values()].sort((a, b) => (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : 0)),
    respostas: comIdentificador,
    casadas: comIdentificador - semLead,
    semLead,
  };
}

/**
 * Os leads da etapa a partir das planilhas já unidas no layout comum
 * (`lerPlanilhasDeLeads`), cada um com o seu dia (AC3, AC6).
 *
 * `recorteDeCampanhas` só vem quando a etapa NÃO tem planilha `leads` e a fonte
 * é a primeira planilha vinculada (o fallback da web, `ehFallbackSemLeads`).
 * Nesse caso, a web tira a linha cujo `utm_campaign` é id de OUTRA campanha
 * (`use-crossed-funnel-metrics.ts`, Story 18.101); aqui também, para os leads
 * desta contagem serem os mesmos da coluna `Total Leads`. As planilhas `leads`
 * entram sem recorte, como na web (18.100, P-6).
 */
export function leadsDasPlanilhasUnidas(
  unida: { headers: string[]; rows: string[][] },
  recorteDeCampanhas?: readonly CampanhaDoRecorte[],
): LeadDaEtapa[] {
  const col = (campo: string) => unida.headers.indexOf(campo);
  const iEmail = col("email");
  const iTelefone = col("phone");
  const iData = col("date");
  const iCampanha = col("utm_campaign");
  const celula = (row: string[], i: number) => (i >= 0 ? (row[i] ?? "").trim() : "");

  const leads: LeadDaEtapa[] = [];
  for (const row of unida.rows) {
    if (recorteDeCampanhas && !passaNoRecorteDasCampanhas(celula(row, iCampanha), recorteDeCampanhas)) {
      continue;
    }
    leads.push({
      email: celula(row, iEmail),
      telefone: celula(row, iTelefone),
      dia: normaliseDate(celula(row, iData)),
    });
  }
  return leads;
}

/**
 * Junta a faixa de cada linha (`classificarLeads`) com o e-mail e o telefone da
 * mesma linha da pesquisa.
 *
 * Cada identificador aceita uma coluna ou uma LISTA de colunas em ordem de
 * preferência (`colunasDeEmail` / `colunasDeTelefone`): vale, linha a linha, a
 * primeira célula preenchida. A pesquisa pode ter o e-mail do link e o e-mail
 * da pergunta do formulário em colunas diferentes, cada linha preenchendo um
 * só (Story 18.105, correção de 03/12/2026). Com a escolhida primeiro, a linha
 * que tem as duas lê a escolhida — o mesmo valor de antes.
 */
export function respostasComFaixa(
  rows: readonly string[][],
  classificados: readonly { linha: number; faixa: string | null }[],
  iEmail: number | readonly number[],
  iTelefone: number | readonly number[],
): RespostaComFaixa[] {
  const colunasDoEmail = typeof iEmail === "number" ? [iEmail] : iEmail;
  const colunasDoTelefone = typeof iTelefone === "number" ? [iTelefone] : iTelefone;
  const primeiraPreenchida = (row: readonly string[] | undefined, colunas: readonly number[]): string => {
    if (!row) return "";
    for (const i of colunas) {
      const valor = i >= 0 ? (row[i] ?? "").trim() : "";
      if (valor) return valor;
    }
    return "";
  };
  return classificados.map((c) => ({
    email: primeiraPreenchida(rows[c.linha], colunasDoEmail),
    telefone: primeiraPreenchida(rows[c.linha], colunasDoTelefone),
    faixa: c.faixa,
  }));
}

// ─────────────────────────────────────────────────────────────
// Story 18.105 — a lista vazia vira `motivo`, e a lista da Captação Paga
// ─────────────────────────────────────────────────────────────

/** De onde veio a lista contra a qual as respostas são casadas (AC8). */
export type FonteDaLista = "leads" | "compradores";

/**
 * AC1 — etapa (não Paga) sem planilha `leads` e sem planilha vinculada; e planilha
 * lida, mas vazia ou com todas as linhas fora do recorte de campanha. Os textos
 * moram no shared desde a 18.112: a tabela de LPs mostra os mesmos.
 */
export { MOTIVO_SEM_PLANILHA_DE_LEADS, MOTIVO_PLANILHA_SEM_LEADS };
/** AC7 — Paga sem planilha de vendas `capture` e sem Kiwify. */
export const MOTIVO_SEM_FONTE_DE_VENDAS =
  "Etapa sem vendas de ingresso (planilha de vendas ou Kiwify) para casar as respostas da pesquisa.";
/** AC7 — fonte lida, sem nenhum comprador com e-mail no período (inclui a etapa só com venda manual). */
export const MOTIVO_FONTE_SEM_COMPRADOR = "A fonte de vendas da etapa não tem ingressos com e-mail no período.";
/** AC7 — a fonte lança erro, ou todas as planilhas da fonte falham. */
export const MOTIVO_VENDAS_FALHARAM = "Não foi possível ler as vendas da etapa.";

/**
 * AC1 — o motivo da lista de leads vazia, ou `null` quando há lista para casar
 * (e aí zero é zero, AC2).
 */
export function motivoDaListaDeLeads(entrada: {
  temPlanilha: boolean;
  leads: readonly LeadDaEtapa[];
}): string | null {
  if (!entrada.temPlanilha) return MOTIVO_SEM_PLANILHA_DE_LEADS;
  if (entrada.leads.length === 0) return MOTIVO_PLANILHA_SEM_LEADS;
  return null;
}

/** AC7 — o espelho do AC1 na Captação Paga. */
export function motivoDaListaDeCompradores(entrada: {
  fontes: number;
  fontesComFalha: number;
  leads: readonly LeadDaEtapa[];
}): string | null {
  if (entrada.fontes === 0) return MOTIVO_SEM_FONTE_DE_VENDAS;
  if (entrada.fontesComFalha >= entrada.fontes) return MOTIVO_VENDAS_FALHARAM;
  if (entrada.leads.length === 0) return MOTIVO_FONTE_SEM_COMPRADOR;
  return null;
}

/**
 * AC4 — os compradores únicos da etapa como "leads" para `contarFaixasPorDia`:
 * um por comprador com e-mail cuja captura única NÃO é manual (a coluna
 * "Ingressos únicos" é `pago + org + semTrack`), `telefone: ""` (a fonte de
 * vendas não tem telefone) e o dia do ingresso único. Comprador sem dia fica
 * com `dia: null` (a contagem já o ignora). A lista já tem um registro por
 * e-mail, então o "primeiro registro vence" da contagem não muda nada.
 */
export function leadsDosCompradores(
  compradores: readonly { email: string; dia: string | null; origem: "pago" | "org" | "semTrack" | "manual" }[],
): LeadDaEtapa[] {
  return compradores
    .filter((c) => c.origem !== "manual" && c.email.trim() !== "")
    .map((c) => ({ email: c.email, telefone: "", dia: c.dia }));
}
