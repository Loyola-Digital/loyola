/**
 * Story 18.104 — o que as colunas de venda da tabela "Desempenho de Testes de
 * LPs" mostram quando a venda não pôde chegar às LPs.
 *
 * A API (contrato 65) manda `vendasPorLp.estado`. Fora de `ok`, a atribuição
 * nem rodou, e o 0 de antes era mentira: as colunas que dependem de venda
 * mostram "—" e o cabeçalho diz por quê (AC3). Com `ok`, um 0 é zero, e o
 * tooltip do Total conta as vendas que ficaram de fora (AC4, AC5).
 *
 * Resposta sem o campo (API anterior) → nada muda: a ausência não distingue
 * "API antiga" de "rodou e deu zero", e um "—" ali apagaria números certos.
 */

export type EstadoDasVendasPorLp = "ok" | "sem_planilha" | "sem_coluna_utm_content" | "falha_leitura";

/** O campo `vendasPorLp` de `GET …/creative-performance`. */
export interface VendasPorLpDaEtapa {
  estado: EstadoDasVendasPorLp;
  semValor: number;
  semAnuncio: number;
}

/**
 * As colunas da Captação Paga que saem da venda: os ingressos e o faturamento,
 * e as derivadas deles (ROAS, CPL Pago Único e as taxas de conversão, que têm
 * os ingressos no numerador). A Gratuita não tem coluna de venda.
 */
export const COLUNAS_DE_VENDA = [
  "ingressosUnicos",
  "ingressosTotais",
  "revenueUnico",
  "revenueTotal",
  "roas",
  "cplPagoUnico",
  "txConv",
  "txConvMidiaPaga",
] as const;

const DE_VENDA: ReadonlySet<string> = new Set(COLUNAS_DE_VENDA);

export const MOTIVO_SEM_VENDAS_POR_LP: Record<Exclude<EstadoDasVendasPorLp, "ok">, string> = {
  sem_planilha: "Conecte a planilha de vendas da Captação para ver vendas por LP.",
  sem_coluna_utm_content:
    "Mapeie a coluna UTM Content na planilha de vendas: é por ela que a venda chega ao anúncio e à LP. Se já está mapeada, confira se o nome da coluna mudou na planilha.",
  falha_leitura: "Não foi possível ler a planilha de vendas.",
};

/**
 * Story 18.115 — o que a coluna de venda conta. Na Captação Paga é o ingresso
 * (planilha `capture`); na etapa de Vendas, o Produto Principal (planilha
 * `main_product` — a tabela de LPs da etapa de Vendas pede com
 * `?venda=produto_principal`; sem o pedido, a API lê a `capture`). O TMB não entra.
 */
export type ProdutoDaVenda = "ingresso" | "produto_principal";

/** Story 18.115: a etapa de Vendas não tem planilha da Captação para conectar. */
export const SEM_PLANILHA_DO_PRODUTO_PRINCIPAL =
  "Conecte a planilha do Produto Principal (aba Planilha da etapa) para ver vendas por LP.";

/** `null` = mostra os números (atribuição rodou, ou API anterior ao campo). */
export function motivoSemVendasPorLp(
  vendasPorLp: VendasPorLpDaEtapa | null | undefined,
  produto: ProdutoDaVenda = "ingresso",
): string | null {
  if (!vendasPorLp || vendasPorLp.estado === "ok") return null;
  if (vendasPorLp.estado === "sem_planilha" && produto === "produto_principal") {
    return SEM_PLANILHA_DO_PRODUTO_PRINCIPAL;
  }
  return (
    MOTIVO_SEM_VENDAS_POR_LP[vendasPorLp.estado as Exclude<EstadoDasVendasPorLp, "ok">] ??
    "As vendas por LP não puderam ser calculadas."
  );
}

/** Story 18.115 (AC3): os cabeçalhos que dizem "ingresso" viram "venda" na etapa de Vendas. */
export const ROTULOS_DO_PRODUTO_PRINCIPAL: Readonly<Record<string, string>> = {
  ingressosUnicos: "Vendas Únicas",
  ingressosTotais: "Vendas Totais",
  cplPagoUnico: "CPA Único",
};

/**
 * Story 18.115 (AC3): os tooltips das colunas de venda na etapa de Vendas. A
 * regra é a mesma da Captação (co= da venda → anúncio → LP); muda o produto.
 */
export const TOOLTIPS_DO_PRODUTO_PRINCIPAL = {
  ingressosUnicos:
    "Compradores únicos do Produto Principal (dedup por email, sem order bump), atribuídos via co= da venda → anúncio → LP. Vendas do TMB não entram",
  ingressosTotais:
    "Todas as vendas do Produto Principal (com order bump) atribuídas via co= da venda → anúncio → LP. Vendas do TMB não entram",
  cplPagoUnico: "Investimento ÷ Vendas Únicas da LP",
  faturamentoUnico:
    "Faturamento das compras únicas do Produto Principal (dedup por email, sem order bump), via co= → anúncio → LP",
  faturamentoTotal:
    "Faturamento bruto de todas as vendas do Produto Principal (com order bump) atribuídas via co= → anúncio → LP",
  txConvPaid: "(Vendas Únicas ÷ Cliques no link) × 100 — definição anterior à Story 18.91",
  txConvMidiaPagaPaid: "(Vendas Únicas da LP ÷ LP View da LP) × 100",
  txConvConsolidadaPaid:
    "(Vendas únicas atribuídas à LP pelo anúncio (co=) ÷ todos os visitantes únicos da LP (Plausible)) × 100. Venda orgânica ou sem rastreio não tem LP e não entra na linha. O Total usa os visitantes únicos do conjunto das LPs, não a soma das linhas. O Total conta só as LPs medidas pelo Plausible do projeto: a linha \"Sem link resolvido\" e as LPs em outro site ficam fora",
} as const;

export function ehColunaDeVenda(chave: string): boolean {
  return DE_VENDA.has(chave);
}

/** Com motivo, as colunas de venda viram `null` (a tabela desenha "—"). */
export function comVendas<T extends Record<string, number | null>>(valores: T, motivo: string | null): T {
  if (!motivo) return valores;
  const copia: Record<string, number | null> = { ...valores };
  for (const chave of COLUNAS_DE_VENDA) if (chave in copia) copia[chave] = null;
  return copia as T;
}

/** O tooltip do cabeçalho: o de sempre, mais o motivo nas colunas de venda. */
export function tooltipDaColuna(chave: string, tooltip: string, motivo: string | null): string {
  return motivo && ehColunaDeVenda(chave) ? `${tooltip}\n\n${motivo}` : tooltip;
}

const vendas = (n: number) => (n === 1 ? "1 venda" : `${n} vendas`);

/** O tooltip da linha Total: as vendas da janela que não entram em nenhuma LP. */
export function notaDoTotal(vendasPorLp: VendasPorLpDaEtapa | null | undefined): string | null {
  if (!vendasPorLp || vendasPorLp.estado !== "ok") return null;
  const partes: string[] = [];
  if (vendasPorLp.semAnuncio > 0) {
    partes.push(
      `${vendas(vendasPorLp.semAnuncio)} sem anúncio da etapa (sem co=, orgânico ou recuperação): não entra${vendasPorLp.semAnuncio === 1 ? "" : "m"} em nenhuma LP.`,
    );
  }
  if (vendasPorLp.semValor > 0) {
    partes.push(`${vendas(vendasPorLp.semValor)} sem valor na planilha: fora da contagem.`);
  }
  return partes.length > 0 ? partes.join("\n") : null;
}
