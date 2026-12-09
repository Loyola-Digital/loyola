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
 * A Gratuita (leads contados na web) é a fatia seguinte: a tabela não mostra
 * as colunas nela (decisão da T0, registrada na story).
 */
import { COLUNAS_DE_FAIXA, ROTULO_DA_FAIXA, type ColunaDeFaixa } from "@/lib/utils/faixas-por-dia";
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
