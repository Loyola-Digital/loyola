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
 *
 * Função pura: sem banco, sem planilha, sem relógio.
 */
import { normaliseDate, passaNoRecorteDasCampanhas, type CampanhaDoRecorte } from "@loyola-x/shared";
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
  /** Leads do dia com resposta na faixa D. */
  d: number;
}

export interface ContagemDeFaixasPorDia {
  /** Só os dias com algum lead A+B ou D, em ordem crescente. */
  porDia: FaixasDoDia[];
  /** Respostas com e-mail ou telefone — as que podem casar com um lead. */
  respostas: number;
  /** Respostas que casaram com um lead da etapa. */
  casadas: number;
  /** Respostas com e-mail ou telefone que não casaram com nenhum lead (P-1). */
  semLead: number;
}

const normalizarEmail = (email: string): string => email.trim().toLowerCase();

/** `A`/`B` → `ab`; `D` → `d`; o resto (C, faixa desconhecida, sem faixa) → nada. */
function colunaDaFaixa(faixa: string | null): "ab" | "d" | null {
  const f = (faixa ?? "").trim().toUpperCase();
  if (f === "A" || f === "B") return "ab";
  if (f === "D") return "d";
  return null;
}

export function contarFaixasPorDia(
  respostas: readonly RespostaComFaixa[],
  leads: readonly LeadDaEtapa[],
  janela: { desde: string; ate: string },
): ContagemDeFaixasPorDia {
  // Índices dos leads: o primeiro registro vence, como na web.
  const leadPorEmail = new Map<string, number>();
  const leadPorTelefone = new Map<string, number>();
  leads.forEach((lead, i) => {
    const email = normalizarEmail(lead.email);
    if (email && !leadPorEmail.has(email)) leadPorEmail.set(email, i);
    const tel = phoneTail(lead.telefone);
    if (tel && !leadPorTelefone.has(tel)) leadPorTelefone.set(tel, i);
  });

  const faixaDoLead = new Map<number, "ab" | "d" | null>();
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

  const porDia = new Map<string, FaixasDoDia>();
  for (const [lead, coluna] of faixaDoLead) {
    if (!coluna) continue;
    const dia = leads[lead].dia;
    if (!dia || dia < janela.desde || dia > janela.ate) continue;
    const linha = porDia.get(dia) ?? { dia, ab: 0, d: 0 };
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
 * mesma linha da pesquisa. Os índices das colunas vêm de `acharColunaDeEmail` /
 * `acharColunaDeTelefone`, como no envio ao Meta (`lead-capi-envio.ts`).
 */
export function respostasComFaixa(
  rows: readonly string[][],
  classificados: readonly { linha: number; faixa: string | null }[],
  iEmail: number,
  iTelefone: number,
): RespostaComFaixa[] {
  const celula = (row: readonly string[] | undefined, i: number) =>
    row && i >= 0 ? (row[i] ?? "").trim() : "";
  return classificados.map((c) => ({
    email: celula(rows[c.linha], iEmail),
    telefone: celula(rows[c.linha], iTelefone),
    faixa: c.faixa,
  }));
}
