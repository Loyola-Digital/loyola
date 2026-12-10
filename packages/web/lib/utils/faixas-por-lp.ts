/**
 * Story 18.107 — Faixa A+B, Faixa C e Faixa D por LP na tabela "Desempenho de
 * Testes de LPs" (Captação Paga). O que as colunas mostram, decidido aqui em
 * função pura (o vitest do web só coleta `lib/utils`).
 *
 * A conta é da API (`GET …/creative-performance`, contrato 70): `faixas` por
 * anúncio (modo URL) e por LP×temperatura (modo rótulo), nas MESMAS chaves do
 * "Ing. Únicos" — por isso os filtros de mídia e Hot/Cold valem para as faixas
 * como para as outras colunas (AC3). As pessoas são os únicos da linha (AC1) e
 * a faixa é a do Lead Scoring, a mesma da Dados diários (AC2).
 *
 * - **"—" com motivo, nunca 0 sem conta (AC5):** sem Lead Scoring, sem
 *   atribuição de venda (o motivo da 18.104), pesquisa falhando, API antiga.
 * - **API antiga:** decidida pelo `faixasPorLp` no TOPO da resposta (padrão
 *   `colunas` da 18.106), nunca pela ausência de `faixas` nos itens — com a
 *   lista de linhas vazia, ou numa linha sem ninguém em faixa, as duas chegam
 *   iguais.
 * - **Número na célula, % no tooltip (P-2):** "3 de 12 ingressos únicos da LP
 *   (25%)". O Total soma as linhas, com o % sobre o Ing. Únicos do Total.
 *
 * A Gratuita (leads contados na web) tem rota e estado próprios desde a Story
 * 18.112, no fim deste arquivo; o `faixasPorLp` acima continua só da Paga.
 */
import {
  MOTIVO_PLANILHA_SEM_LEADS,
  MOTIVO_SEM_PLANILHA_DE_LEADS,
  type EstadoDasFaixasDosLeads,
  type FaixasPorTemperatura,
  type RespostaFaixasPorLpDosLeads,
} from "@loyola-x/shared";
import { COLUNAS_DE_FAIXA, ROTULO_DA_FAIXA, type ColunaDeFaixa } from "@/lib/utils/faixas-por-dia";
import { fmtInt } from "@/lib/utils/format-number";
import { ehApiAtras, type ErroLido } from "@/lib/utils/mensagem-de-api-atras";
import { motivoSemVendasPorLp, type VendasPorLpDaEtapa } from "@/lib/utils/vendas-por-lp";

export { COLUNAS_DE_FAIXA, ROTULO_DA_FAIXA, type ColunaDeFaixa };

/** As três contagens de uma linha. */
export interface FaixasDaLinha {
  ab: number;
  c: number;
  d: number;
}

export type EstadoDasFaixasPorLp = "ok" | "sem_lead_scoring" | "sem_atribuicao" | "falha_pesquisa" | "nao_se_aplica";

/** O campo `faixasPorLp` de `GET …/creative-performance` (contrato 70). */
export interface FaixasPorLpDaEtapa {
  colunas: string[];
  estado: EstadoDasFaixasPorLp;
  respostas: number;
  casadas: number;
  /** Respostas da pesquisa sem ingresso único em LP nenhuma (AC6). */
  semLinha: number;
}

/** A chave de ordenação/valor de cada coluna na tabela. */
export type ChaveDaFaixa = "faixaAB" | "faixaC" | "faixaD";
export const CHAVE_DA_FAIXA: Record<ColunaDeFaixa, ChaveDaFaixa> = { ab: "faixaAB", c: "faixaC", d: "faixaD" };

export const MOTIVO_SEM_LEAD_SCORING = "Conecte a pesquisa na aba Lead Scoring para ver as faixas por LP.";
export const MOTIVO_FALHA_PESQUISA = "Não foi possível ler a pesquisa do Lead Scoring.";
export const MOTIVO_API_ATRAS =
  "A API ainda não conta as faixas por LP — provavelmente está atrás do painel. Veja o aviso de versão no topo.";
/** `sem_atribuicao` sem `vendasPorLp` na resposta (não acontece com a API do contrato 70). */
export const MOTIVO_SEM_ATRIBUICAO = "As vendas não chegaram aos anúncios da etapa, então não há ingresso único por LP.";
/** Estado desconhecido ou `nao_se_aplica` (a tabela só pede as faixas na Paga). */
export const MOTIVO_NAO_SE_APLICA = "As faixas por LP ainda não são contadas nesta etapa.";

/**
 * AC5 — o motivo do "—", ou `null` quando a conta foi feita (aí 0 é zero).
 *
 * `faixasPorLp` ausente (`null`/`undefined`) é a API antiga, MESMO com a lista de
 * linhas vazia: a decisão nunca olha os itens.
 */
export function motivoDasFaixasPorLp(
  faixasPorLp: FaixasPorLpDaEtapa | null | undefined,
  vendasPorLp?: VendasPorLpDaEtapa | null,
): string | null {
  const colunas = Array.isArray(faixasPorLp?.colunas) ? faixasPorLp!.colunas : null;
  if (!faixasPorLp || !colunas || !COLUNAS_DE_FAIXA.every((c) => colunas.includes(c))) return MOTIVO_API_ATRAS;
  switch (faixasPorLp.estado) {
    case "ok":
      return null;
    case "sem_lead_scoring":
      return MOTIVO_SEM_LEAD_SCORING;
    case "sem_atribuicao":
      // O motivo da 18.104 (planilha de vendas, coluna UTM Content, leitura).
      return motivoSemVendasPorLp(vendasPorLp) ?? MOTIVO_SEM_ATRIBUICAO;
    case "falha_pesquisa":
      return MOTIVO_FALHA_PESQUISA;
    default:
      return MOTIVO_NAO_SE_APLICA;
  }
}

/**
 * AC5 — o campo como a tabela o recebe: `undefined` enquanto a resposta não
 * chegou; `null` quando ela chegou SEM `faixasPorLp` (API anterior ao contrato
 * 70), qualquer que seja o resto — inclusive com `lpBreakdown: []`.
 */
export function faixasDaResposta(
  resposta: { faixasPorLp?: FaixasPorLpDaEtapa | null } | null | undefined,
): FaixasPorLpDaEtapa | null | undefined {
  if (!resposta) return undefined;
  return resposta.faixasPorLp ?? null;
}

/** Os valores das três colunas de uma linha: `null` (= "—") com motivo; sem `faixas`, 0. */
export function valoresDasFaixas(
  faixas: FaixasDaLinha | null | undefined,
  motivo: string | null,
): Record<ChaveDaFaixa, number | null> {
  if (motivo) return { faixaAB: null, faixaC: null, faixaD: null };
  return { faixaAB: faixas?.ab ?? 0, faixaC: faixas?.c ?? 0, faixaD: faixas?.d ?? 0 };
}

/** Soma as faixas de várias linhas (o Total). Linha sem `faixas` soma 0. */
export function somarFaixas(linhas: readonly { faixas?: FaixasDaLinha | null }[]): FaixasDaLinha {
  const total = { ab: 0, c: 0, d: 0 };
  for (const l of linhas) {
    total.ab += l.faixas?.ab ?? 0;
    total.c += l.faixas?.c ?? 0;
    total.d += l.faixas?.d ?? 0;
  }
  return total;
}

/** Soma `extra` em `alvo` (no lugar). Usada nas duas montagens de linha. */
export function acumularFaixas(alvo: FaixasDaLinha, extra: FaixasDaLinha | null | undefined): void {
  if (!extra) return;
  alvo.ab += extra.ab ?? 0;
  alvo.c += extra.c ?? 0;
  alvo.d += extra.d ?? 0;
}

const pct = (n: number, base: number) =>
  `${((n / base) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;

/**
 * P-2 — o tooltip da célula: "3 de 12 ingressos únicos da LP (25%)". No Total,
 * "da LP" vira "do Total". Com motivo, o motivo.
 */
export function tooltipDaCelulaDeFaixa(
  valor: number | null,
  ingressosUnicos: number,
  motivo: string | null,
  ehTotal = false,
): string {
  if (motivo || valor === null) return motivo ?? MOTIVO_API_ATRAS;
  const onde = ehTotal ? "do Total" : "da LP";
  const unicos = ingressosUnicos === 1 ? "ingresso único" : "ingressos únicos";
  if (ingressosUnicos <= 0) return `${valor} de 0 ingressos únicos ${onde}`;
  return `${valor} de ${ingressosUnicos} ${unicos} ${onde} (${pct(valor, ingressosUnicos)})`;
}

const QUEM_ENTRA: Record<ColunaDeFaixa, string> = {
  ab: "a faixa A ou B",
  c: "a faixa C",
  d: "a faixa D",
};

/**
 * AC6 — o tooltip do cabeçalho: quem entra (AC1), a faixa (AC2) e quantas
 * respostas da pesquisa ficaram sem linha (padrão do `semLead` da 18.103).
 */
export function tooltipDoCabecalhoDaFaixa(
  coluna: ColunaDeFaixa,
  faixasPorLp: FaixasPorLpDaEtapa | null | undefined,
  motivo: string | null,
  modoUrl: boolean,
): string {
  const caminho = modoUrl ? "co= da venda → anúncio → URL" : "co= da venda → anúncio → campanha da LP";
  const partes = [
    `${ROTULO_DA_FAIXA[coluna]}: compradores do Ing. Únicos desta LP cuja resposta na pesquisa do Lead Scoring caiu n${QUEM_ENTRA[coluna]} (a mesma faixa da Dados diários). ` +
      `São as pessoas que a coluna Ing. Únicos já conta: uma por e-mail, na captura mais recente com co=, sem order bump (${caminho}). ` +
      "A célula mostra o número de pessoas; o tooltip dela, o % sobre o Ing. Únicos da linha. " +
      "Comprador sem e-mail, sem co= ou de anúncio fora da etapa não entra em LP nenhuma.",
  ];
  if (!motivo && faixasPorLp && faixasPorLp.semLinha > 0) {
    const n = faixasPorLp.semLinha;
    partes.push(
      `${n} ${n === 1 ? "resposta" : "respostas"} da pesquisa ${n === 1 ? "ficou" : "ficaram"} sem linha: a pessoa não tem ingresso único em LP nenhuma (orgânico, sem rastreio ou anúncio de fora da etapa).`,
    );
  }
  if (motivo) partes.push(motivo);
  return partes.join("\n\n");
}

// ─────────────────────────────────────────────────────────────
// Story 18.112 — a Captação Gratuita: as pessoas são os leads da linha
// ─────────────────────────────────────────────────────────────
//
// O "Leads" é contado na web, e a faixa vem de uma rota própria
// (`GET …/lead-scoring/faixas-por-lp`, contrato 72), por anúncio × temperatura.
// `montarLinhasDeLpPorUrl` soma as duas pelo MESMO mapa anúncio → linha, então
// A+B + C + D nunca passa do "Leads" (AC5). Quando passa, as duas leituras não
// são do mesmo momento, e a célula diz isso em vez de mostrar o número.

/** A leitura das planilhas de leads na web (`useCrossReferenceLeads`). */
export type LeituraDosLeads = "carregando" | "ok" | "falhou";

/** O que a tabela da Gratuita sabe das faixas, já decidido na ordem do AC7. */
export type FaixasDosLeadsNaTela =
  | { tipo: "carregando" }
  | { tipo: "sem"; motivo: string }
  | {
      tipo: "ok";
      /** Respostas da pesquisa sem lead pago de anúncio na janela (AC8). */
      semLinha: number;
      /** Pessoas com faixa cujo primeiro cadastro é de anúncio fora da tabela (AC8). */
      foraDaTabela: number;
    };

/** O resultado da consulta, com as contagens por anúncio que a montagem das linhas soma. */
export type FaixasDosLeadsDaConsulta =
  | Exclude<FaixasDosLeadsNaTela, { tipo: "ok" }>
  | { tipo: "ok"; semLinha: number; porAnuncio: ReadonlyMap<string, FaixasPorTemperatura> };

export const MOTIVO_FALHA_PLANILHA = "Não foi possível ler a planilha de leads da etapa.";
export const MOTIVO_SEM_IDENTIFICADOR =
  "Mapeie o e-mail ou o telefone na planilha de leads da etapa para ver as faixas por LP.";
export const MOTIVO_LINHA_DO_PIXEL =
  "Nenhum lead desta LP na planilha no período: os leads vêm do pixel da Meta, sem e-mail para casar com a pesquisa.";
export const MOTIVO_MOMENTOS_DIFERENTES =
  "Os leads e as faixas foram lidos em momentos diferentes. Clique em Atualizar.";

const MOTIVO_DO_ESTADO: Record<Exclude<EstadoDasFaixasDosLeads, "ok">, string> = {
  nao_se_aplica: MOTIVO_NAO_SE_APLICA,
  sem_lead_scoring: MOTIVO_SEM_LEAD_SCORING,
  falha_pesquisa: MOTIVO_FALHA_PESQUISA,
  sem_planilha: MOTIVO_SEM_PLANILHA_DE_LEADS,
  falha_planilha: MOTIVO_FALHA_PLANILHA,
  planilha_vazia: MOTIVO_PLANILHA_SEM_LEADS,
  sem_identificador: MOTIVO_SEM_IDENTIFICADOR,
};

/**
 * AC7, motivos 1 a 7, nesta ordem. Os motivos 8 (pixel) e 9 (momentos diferentes)
 * são da linha: ver `faixasDosLeadsNaLinha`.
 */
export function decidirFaixasDosLeads(entrada: {
  /** A tabela está no modo rótulo: a API é anterior ao contrato 25, e a rota não existe. */
  modoRotulo: boolean;
  /** `useUserRole()`: `null` enquanto carrega. */
  papel: string | null;
  leitura: LeituraDosLeads;
  dados: RespostaFaixasPorLpDosLeads | undefined;
  erro: ErroLido | null;
  pedida: { desde: string; ate: string };
}): FaixasDosLeadsDaConsulta {
  const { dados, erro, pedida } = entrada;
  const sem = (motivo: string) => ({ tipo: "sem" as const, motivo });

  if (entrada.modoRotulo) return sem(MOTIVO_API_ATRAS);
  // O convidado não lê a planilha crua: é a mesma falha de leitura, sem pedido (AC9).
  if (entrada.papel === "guest" || entrada.leitura === "falhou") return sem(MOTIVO_FALHA_PLANILHA);
  if (erro) {
    return sem(ehApiAtras(erro) ? MOTIVO_API_ATRAS : `Não foi possível carregar as faixas por LP: ${erro.mensagem}`);
  }
  if (!dados) return { tipo: "carregando" };
  // Pelo topo da resposta, nunca pelos itens (padrão `colunas` da 18.106).
  const colunas: readonly string[] = Array.isArray(dados.colunas) ? dados.colunas : [];
  if (!COLUNAS_DE_FAIXA.every((c) => colunas.includes(c))) return sem(MOTIVO_API_ATRAS);
  if (dados.estado !== "ok") return sem(MOTIVO_DO_ESTADO[dados.estado] ?? MOTIVO_NAO_SE_APLICA);
  if (dados.desde !== pedida.desde || dados.ate !== pedida.ate) {
    return sem(
      `As faixas vieram para ${dados.desde} a ${dados.ate}, e a tabela mostra ${pedida.desde} a ${pedida.ate}.`,
    );
  }
  return {
    tipo: "ok",
    semLinha: dados.porAnuncio.semLinha,
    porAnuncio: new Map(dados.porAnuncio.itens.map((item) => [item.adId, item])),
  };
}

/** AC8 — pessoas com faixa num anúncio que não está na tabela. Não olha os filtros. */
export function pessoasForaDaTabela(
  porAnuncio: ReadonlyMap<string, FaixasPorTemperatura>,
  anuncios: readonly { adId: string }[],
): number {
  const naTabela = new Set(anuncios.map((a) => a.adId));
  let pessoas = 0;
  for (const [adId, { todos }] of porAnuncio) if (!naTabela.has(adId)) pessoas += totalDasFaixas(todos);
  return pessoas;
}

const totalDasFaixas = (f: FaixasDaLinha) => f.ab + f.c + f.d;

/** O que as três células de uma linha mostram. Sem título = ainda carregando. */
export interface CelulasDeFaixa {
  valores: Record<ChaveDaFaixa, number | null>;
  titulos: Partial<Record<ChaveDaFaixa, string>>;
}

const porChave = <T,>(valor: (coluna: ColunaDeFaixa) => T) =>
  Object.fromEntries(COLUNAS_DE_FAIXA.map((c) => [CHAVE_DA_FAIXA[c], valor(c)])) as Record<ChaveDaFaixa, T>;

const semNumero = (motivo?: string): CelulasDeFaixa => ({
  valores: porChave(() => null),
  titulos: motivo ? porChave(() => motivo) : {},
});
const comNumero = (faixas: FaixasDaLinha, titulo: (valor: number) => string): CelulasDeFaixa => ({
  valores: porChave((c) => faixas[c]),
  titulos: porChave((c) => titulo(faixas[c])),
});

const deLeads = (valor: number, base: number, onde: string) =>
  `${fmtInt(valor)} de ${fmtInt(base)} ${base === 1 ? "lead" : "leads"} ${onde}${base > 0 ? ` (${pct(valor, base)})` : ""}`;

/** Uma linha da tabela, com as faixas somadas pelos mesmos anúncios do "Leads". */
export interface LinhaComFaixasDosLeads {
  leads: number;
  leadsFonte?: "planilha" | "pixel";
  faixasDosLeads?: FaixasDaLinha;
}

/** AC7.9 — mais gente nas faixas do que leads: uma das leituras é mais nova. */
const passouDosLeads = (linha: LinhaComFaixasDosLeads) =>
  totalDasFaixas(linha.faixasDosLeads ?? { ab: 0, c: 0, d: 0 }) > linha.leads;

export function faixasDosLeadsNaLinha(linha: LinhaComFaixasDosLeads, estado: FaixasDosLeadsNaTela): CelulasDeFaixa {
  if (estado.tipo === "carregando") return semNumero();
  if (estado.tipo === "sem") return semNumero(estado.motivo);
  if (linha.leadsFonte === "pixel") return semNumero(MOTIVO_LINHA_DO_PIXEL);
  if (passouDosLeads(linha)) return semNumero(MOTIVO_MOMENTOS_DIFERENTES);
  return comNumero(linha.faixasDosLeads ?? { ab: 0, c: 0, d: 0 }, (v) => deLeads(v, linha.leads, "da LP"));
}

/**
 * AC4 — o Total soma as linhas com número, e o % é sobre os leads DELAS: os do
 * pixel não têm pessoa e ficam fora da conta, com o aviso.
 */
export function faixasDosLeadsNoTotal(
  linhas: readonly LinhaComFaixasDosLeads[],
  estado: FaixasDosLeadsNaTela,
): CelulasDeFaixa {
  if (estado.tipo === "carregando") return semNumero();
  if (estado.tipo === "sem") return semNumero(estado.motivo);
  const daPlanilha = linhas.filter((l) => l.leadsFonte !== "pixel");
  if (daPlanilha.length === 0) return semNumero(MOTIVO_LINHA_DO_PIXEL);
  if (daPlanilha.some(passouDosLeads)) return semNumero(MOTIVO_MOMENTOS_DIFERENTES);

  const somarLeads = (ls: readonly LinhaComFaixasDosLeads[]) => ls.reduce((s, l) => s + l.leads, 0);
  const base = somarLeads(daPlanilha);
  const doPixel = somarLeads(linhas) - base;
  const nota =
    doPixel === 1
      ? "O lead do pixel fica fora desta conta."
      : `Os ${fmtInt(doPixel)} leads do pixel ficam fora desta conta.`;
  return comNumero(somarFaixas(daPlanilha.map((l) => ({ faixas: l.faixasDosLeads }))), (v) =>
    doPixel > 0 ? `${deLeads(v, base, "das LPs com lead na planilha")}. ${nota}` : deLeads(v, base, "do Total"),
  );
}

/** AC8 — o tooltip do cabeçalho na Gratuita. Com motivo, ele fecha o texto. */
export function tooltipDoCabecalhoDaFaixaDosLeads(coluna: ColunaDeFaixa, estado: FaixasDosLeadsNaTela): string {
  const partes = [
    `${ROTULO_DA_FAIXA[coluna]}: leads pagos que a coluna Leads conta nesta LP e cuja resposta na pesquisa do Lead Scoring caiu n${QUEM_ENTRA[coluna]} (a mesma faixa da Dados diários). ` +
      "A célula mostra o número de pessoas; o tooltip dela, o % sobre o Leads da linha.",
    'Cada pessoa conta uma vez, na LP do primeiro cadastro dela por anúncio no período. Quem se cadastrou em mais de uma LP aparece só na primeira, embora "Leads" conte cada cadastro. ' +
      "Com Hot/Cold ou Vídeo/Estático ligado, vale o anúncio do primeiro cadastro.",
  ];
  if (estado.tipo === "ok" && estado.semLinha > 0) {
    const um = estado.semLinha === 1;
    partes.push(
      `${fmtInt(estado.semLinha)} ${um ? "resposta da pesquisa ficou" : "respostas da pesquisa ficaram"} sem linha no período: ` +
        "a pessoa não tem lead pago de anúncio nestes dias (orgânico, sem rastreio, Lead Form ou cadastro fora do período).",
    );
  }
  if (estado.tipo === "ok" && estado.foraDaTabela > 0) {
    const um = estado.foraDaTabela === 1;
    partes.push(
      `${fmtInt(estado.foraDaTabela)} ${um ? "pessoa com faixa tem" : "pessoas com faixa têm"} o primeiro cadastro num anúncio que não está na tabela e não ${um ? "aparece" : "aparecem"} em LP nenhuma.`,
    );
  }
  if (estado.tipo === "sem") partes.push(estado.motivo);
  return partes.join("\n\n");
}
