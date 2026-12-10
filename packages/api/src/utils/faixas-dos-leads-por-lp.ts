/**
 * Story 18.112 — Faixa A+B, Faixa C e Faixa D por LP na Captação Gratuita: quantas
 * pessoas de cada faixa cada ANÚNCIO trouxe. A web soma os anúncios na linha da LP.
 *
 * ## A regra
 *
 * - **Quem entra (AC1):** as linhas da planilha que a coluna "Leads" da tabela
 *   conta no modo URL. A escolha da linha é a do shared (`leads-da-linha-de-lp`),
 *   a mesma função que a web chama, sobre as mesmas abas e a mesma janela.
 * - **A faixa (AC2):** a da Dados diários. A resposta casa por e-mail e, sem ele,
 *   pelos 8 últimos dígitos do telefone; vale a primeira resposta da pessoa
 *   (`faixaPorLead`).
 * - **Uma vez por pessoa (AC3):** no anúncio do PRIMEIRO lead dela entre os que
 *   entram (o dia mais antigo; no mesmo dia ou sem data, a ordem da planilha).
 *   O id inválido sai ANTES dessa escolha. Cada faixa ocupa, assim, um lead que o
 *   "Leads" já contou: A+B + C + D nunca passa do "Leads" da linha (AC5).
 *
 * ## Duas uniões, de propósito (AC9)
 *
 * A tabela da regra (`CAMPOS_DO_PONTO_4`) não tem e-mail nem telefone: sem coluna
 * de conteúdo, a regra lê a posição 5, e ela não pode ser um dado pessoal. As
 * pessoas saem de uma segunda união das mesmas abas, linha a linha com a primeira.
 *
 * Funções puras: sem banco, sem planilha, sem relógio.
 */
import {
  CAMPOS_DO_PONTO_4,
  ID_DE_ANUNCIO,
  colunaDeDataDaUniao,
  colunasDoLead,
  leadDaLinha,
  recortarPelaJanela,
  type FaixasDaCelula,
  type FaixasDoAnuncio,
  type FaixasDoModo,
  type TemperaturaDoLead,
} from "@loyola-x/shared";
import { faixaPorLead, type RespostaComFaixa } from "./faixas-por-dia.js";
import { unirPlanilhasDeLeadsLidas, type PlanilhaDeLeadsLida } from "./planilhas-de-leads.js";

/** As linhas que a tela conta e, linha a linha com elas, quem é a pessoa. */
export interface LeadsDaTabelaDeLps {
  /** O que a web passa a `contarLeadsDaPlanilha`. */
  tabela: { headers: string[]; rows: string[][] };
  colunaDeData: string | null;
  pessoas: { email: string; telefone: string }[];
  /** Alguma planilha tem a coluna de e-mail ou de telefone mapeada e presente. */
  temIdentificador: boolean;
}

function pessoasDasPlanilhas(lidas: readonly PlanilhaDeLeadsLida[]) {
  const unida = unirPlanilhasDeLeadsLidas(lidas, [{ campo: "email" }, { campo: "phone" }]);
  const iEmail = unida.headers.indexOf("email");
  const iTelefone = unida.headers.indexOf("phone");
  const celula = (row: string[], i: number) => (i >= 0 ? (row[i] ?? "").trim() : "");
  return {
    pessoas: unida.rows.map((row) => ({ email: celula(row, iEmail), telefone: celula(row, iTelefone) })),
    temIdentificador: iEmail >= 0 || iTelefone >= 0,
  };
}

/** As planilhas `leads` da etapa, unidas como na web (`unirAbasCruasDeLeads`). */
export function leadsDasPlanilhasDeLeads(lidas: readonly PlanilhaDeLeadsLida[]): LeadsDaTabelaDeLps {
  const { headers, rows } = unirPlanilhasDeLeadsLidas(lidas, CAMPOS_DO_PONTO_4);
  return {
    tabela: { headers, rows },
    colunaDeData: colunaDeDataDaUniao(lidas.map((l) => l.planilha.columnMapping)),
    ...pessoasDasPlanilhas(lidas),
  };
}

/** Etapa sem planilha `leads`: a de `sales` CRUA, sem recorte de campanha, como na web. */
export function leadsDaPlanilhaDeVendas(lida: PlanilhaDeLeadsLida): LeadsDaTabelaDeLps {
  return {
    tabela: { headers: lida.dados.headers ?? [], rows: lida.dados.rows ?? [] },
    colunaDeData: lida.planilha.columnMapping?.date ?? null,
    ...pessoasDasPlanilhas([lida]),
  };
}

const zero = (): FaixasDaCelula => ({ ab: 0, c: 0, d: 0 });

export function contarFaixasDosLeadsPorAnuncio(
  respostas: readonly RespostaComFaixa[],
  leads: LeadsDaTabelaDeLps,
  janela: { days: number; ate: string },
): FaixasDoModo<FaixasDoAnuncio> {
  const { headers, rows } = leads.tabela;
  const recorte = recortarPelaJanela(headers, rows, {
    days: janela.days,
    colunaDeData: leads.colunaDeData,
    hoje: janela.ate,
  });
  const colunas = colunasDoLead(headers);

  const candidatos: {
    email: string;
    telefone: string;
    adId: string;
    temperatura: TemperaturaDoLead | null;
    dia: string;
  }[] = [];
  recorte.linhas.forEach((row, i) => {
    const { contaNaUrl, adId, temperatura } = leadDaLinha(row, colunas);
    // O id sai na resposta: texto livre (ou um telefone na posição 5) não passa.
    if (!contaNaUrl || !ID_DE_ANUNCIO.test(adId)) return;
    candidatos.push({ ...leads.pessoas[recorte.indices[i]], adId, temperatura, dia: recorte.dias[i] ?? "" });
  });
  // O dia mais antigo primeiro. `sort` é estável: no mesmo dia, a ordem da planilha.
  candidatos.sort((a, b) => (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : 0));

  const { faixaDoLead, respostas: comIdentificador, semLead } = faixaPorLead(respostas, candidatos);
  const porAnuncio = new Map<string, FaixasDoAnuncio>();
  for (const [i, faixa] of faixaDoLead) {
    if (!faixa) continue;
    const { adId, temperatura } = candidatos[i];
    const item = porAnuncio.get(adId) ?? { adId, todos: zero(), hot: zero(), cold: zero() };
    item.todos[faixa]++;
    if (temperatura) item[temperatura][faixa]++;
    porAnuncio.set(adId, item);
  }

  return {
    itens: [...porAnuncio.values()].sort((a, b) => (a.adId < b.adId ? -1 : 1)),
    respostas: comIdentificador,
    casadas: comIdentificador - semLead,
    semLinha: semLead,
  };
}
