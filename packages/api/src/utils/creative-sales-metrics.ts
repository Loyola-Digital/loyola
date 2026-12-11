/**
 * Story 18.55: Ingressos/Faturamento Único vs Total POR CRIATIVO.
 *
 * Espelha as regras da Story 18.51a (stage-sales-data.ts), trocando a
 * agregação por dia pela agregação por ad_id (o `co=`/utm_content da VENDA
 * resolve o criativo — mesma atribuição da Story 18.49):
 *
 * - TOTAL: cada linha de venda válida conta 1 ingresso e soma o bruto
 *   (fallback líquido). Retry-guard por transactionId+produto — order bump no
 *   mesmo pedido conta como venda separada; retry real (mesmo tx + mesmo
 *   produto) é descartado.
 * - ÚNICO: exclui produtos order bump; deduplica por email mantendo a compra
 *   mais recente (o co= dela define o criativo dono do único); venda de
 *   captação sem email conta avulsa.
 *
 * Vendas sem co= válido ficam fora (orgânico/recuperação/manual não têm
 * criativo pago para atribuir) — divergência esperada vs os cards do topo.
 */

import { utmContentEfetivo } from "./utm-value.js";
import { parseValorPlanilha } from "@loyola-x/shared";

export interface SaleColumnIdx {
  utmContent: number;
  email: number;
  bruto: number;
  liquido: number;
  tx: number;
  product: number;
  date: number;
}

export interface CreativeSalesMetrics {
  ingressosTotaisByAdId: Map<string, number>;
  ingressosUnicosByAdId: Map<string, number>;
  revenueTotalByAdId: Map<string, number>;
  revenueUnicoByAdId: Map<string, number>;
  /**
   * Story 18.107 (AC1): o e-mail de cada único → o anúncio (`co=`) da captura
   * que o fez único (a mais recente). É a MESMA decisão que soma 1 em
   * `ingressosUnicosByAdId`, exposta por pessoa para as faixas por LP. Único
   * avulso (sem e-mail) não entra: conta no "Ing. Únicos" e em faixa nenhuma.
   * Só dentro da API — nenhum e-mail sai na resposta (AC7).
   */
  adIdDoUnicoPorEmail: Map<string, string>;
}

/** Espelho do parseNumber do endpoint de criativos (planilhas pt-BR). */
function parseNumber(val: string | undefined): number {
  // Story 18.71 (achado): o corpo anterior trocava só a PRIMEIRA vírgula e
  // deixava o ponto de milhar, então "1.097,00" virava 1,097. Ver
  // `shared/src/numero-ptbr.ts`.
  return parseValorPlanilha(val);
}

/** Espelho do parseDate da 18.51a (dd/mm/yyyy preferido, ISO como fallback). */
function parseDate(val: string | undefined): Date | null {
  if (!val) return null;
  const trimmed = val.trim();
  const brMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\D|$)/);
  if (brMatch) {
    const [, d, m, y] = brMatch;
    const dt = new Date(parseInt(y, 10), parseInt(m, 10) - 1, parseInt(d, 10));
    return isNaN(dt.getTime()) ? null : dt;
  }
  const dt = new Date(trimmed);
  return isNaN(dt.getTime()) ? null : dt;
}


/**
 * Story 18.113 (ADAPT, AC5): o valor de uma linha de venda — o bruto, com
 * reserva no líquido. Saiu de dentro de `computeCreativeSalesMetrics` sem mudar:
 * a seção Criativos do funil lê a venda com a MESMA regra. Quem chama descarta
 * a linha com valor ≤ 0 (18.49).
 */
export function valorDaLinhaDeVenda(
  row: readonly string[],
  idx: Pick<SaleColumnIdx, "bruto" | "liquido">,
): number {
  const bruto = idx.bruto !== -1 ? parseNumber(row[idx.bruto]) : 0;
  const liquido = idx.liquido !== -1 ? parseNumber(row[idx.liquido]) : 0;
  return bruto > 0 ? bruto : liquido;
}

/**
 * Story 18.113 (ADAPT, AC5): a chave do retry-guard da 18.51a — mesmo
 * transactionId + mesmo produto é retry do gateway (descarta); produto diferente
 * no mesmo tx é order bump (conta). Sem tx, a própria linha. Saiu de dentro de
 * `computeCreativeSalesMetrics` sem mudar.
 */
export function chaveDeRetryDaVenda(
  row: readonly string[],
  idx: Pick<SaleColumnIdx, "tx" | "product">,
  rowIndex: number,
): string {
  const txId = idx.tx !== -1 ? (row[idx.tx] ?? "").trim() : "";
  const product = idx.product !== -1 ? (row[idx.product] ?? "").trim().toLowerCase() : "";
  return txId ? `tx|${txId}|${product}` : `row|${rowIndex}`;
}

function inc(map: Map<string, number>, key: string, delta: number): void {
  map.set(key, (map.get(key) ?? 0) + delta);
}

export function computeCreativeSalesMetrics(
  rows: string[][],
  idx: SaleColumnIdx,
  orderBumpProducts: string[],
): CreativeSalesMetrics {
  const orderBumpSet = new Set(
    orderBumpProducts.map((p) => p.trim().toLowerCase()).filter(Boolean),
  );

  const ingressosTotaisByAdId = new Map<string, number>();
  const ingressosUnicosByAdId = new Map<string, number>();
  const revenueTotalByAdId = new Map<string, number>();
  const revenueUnicoByAdId = new Map<string, number>();

  // Retry-guard 18.51a: mesmo transactionId + mesmo produto = retry do gateway
  // (descarta); produto diferente no mesmo tx = order bump (conta).
  const retrySeen = new Set<string>();

  // Único: uma captura por email (a mais recente); sem email → avulsa.
  type Captura = { adId: string; value: number; date: Date | null };
  const capturaByEmail = new Map<string, Captura>();
  const capturaAvulsas: Captura[] = [];

  let rowIndex = -1;
  for (const row of rows) {
    rowIndex += 1;
    const adId = utmContentEfetivo(row[idx.utmContent] ?? "");
    if (!adId) continue;

    const value = valorDaLinhaDeVenda(row, idx);
    // Espelha o filtro do endpoint (18.49): linha sem valor não é venda.
    if (value <= 0) continue;

    const product =
      idx.product !== -1 ? (row[idx.product] ?? "").trim().toLowerCase() : "";

    const retryKey = chaveDeRetryDaVenda(row, idx, rowIndex);
    if (retrySeen.has(retryKey)) continue;
    retrySeen.add(retryKey);

    // TOTAL — linha a linha (ingresso + order bump)
    inc(ingressosTotaisByAdId, adId, 1);
    inc(revenueTotalByAdId, adId, value);

    // ÚNICO — só produto de captação
    if (orderBumpSet.has(product)) continue;
    const email =
      idx.email !== -1 ? (row[idx.email] ?? "").trim().toLowerCase() : "";
    const date = idx.date !== -1 ? parseDate(row[idx.date]) : null;
    if (!email) {
      capturaAvulsas.push({ adId, value, date });
      continue;
    }
    const cur = capturaByEmail.get(email);
    const newer =
      !cur || (date != null && (cur.date == null || date > cur.date));
    if (newer) capturaByEmail.set(email, { adId, value, date });
  }

  for (const c of [...capturaByEmail.values(), ...capturaAvulsas]) {
    inc(ingressosUnicosByAdId, c.adId, 1);
    inc(revenueUnicoByAdId, c.adId, c.value);
  }

  // Story 18.107 (AC1): lido do MESMO mapa que somou o único acima.
  const adIdDoUnicoPorEmail = new Map<string, string>();
  for (const [email, c] of capturaByEmail) adIdDoUnicoPorEmail.set(email, c.adId);

  return {
    ingressosTotaisByAdId,
    ingressosUnicosByAdId,
    revenueTotalByAdId,
    revenueUnicoByAdId,
    adIdDoUnicoPorEmail,
  };
}
