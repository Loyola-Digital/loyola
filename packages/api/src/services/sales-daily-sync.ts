import { and, eq, inArray, isNull } from "drizzle-orm";
import { ehCaptacaoPaga, ehEtapaDeCaptacao } from "../utils/stage-types.js";
import type { Database } from "../db/client.js";
import { stageSalesSpreadsheets, manualSales, funnelStages, funnels, funnelSpreadsheets, publicMetricsCache } from "../db/schema.js";
import { readSheetData } from "./google-sheets.js";
import { classifyOrigem, classifyCanal, type Origem, type Canal } from "../utils/lead-origin.js";
import { classifyRefundStatus, isRefundBucket } from "./sales-status.js";
import { juntarPorComprador } from "../utils/comprador.js";
import {
  classificadorDeProdutos,
  tiposQueAncoram,
  type LinhaDeVenda,
  type PlanilhaComClassificacao,
} from "../utils/order-bump.js";
import {
  camada2ValeNaEtapa,
  decidirCamada2DasPlanilhas,
  refDaLinha,
  refDaManual,
  type PlanilhaParaCamada2,
} from "./vendas-camada2-planilha.js";

/**
 * Story 36.7 (Buraco 3 / "Dados Diários" — metade de vendas): faturamento +
 * ingressos por dia × origem (Pago/Orgânico/Sem Track), por stage. Réplica FIEL
 * da lógica de `routes/stage-sales-data.ts` (dedup por txId, classifyFonte,
 * ingressosByDay) — mesmos números do dashboard. ZERO PII (só agregados).
 *
 * Story 41.12 (R5-1): a camada 2 — a mesma pessoa não compra duas vezes o
 * mesmo produto — também roda aqui, pela MESMA decisão do painel
 * (`decidirCamada2DasPlanilhas`, sobre as planilhas inteiras). A planilha do
 * perpétuo herdada pela etapa fica isenta: no perpétuo a camada 2 é por janela
 * (R6-2), e isso é da fatia B.
 * Combine com `/meta/v1/projects/:id/daily` (investimento) pra ROAS real.
 */

// --- helpers espelhados de stage-sales-data.ts ---
function parseNumber(val: string | undefined): number {
  if (!val) return 0;
  const cleaned = val.replace(/[^\d.,]/g, "");
  if (!cleaned) return 0;
  const hasComma = cleaned.includes(",");
  const normalized = hasComma ? cleaned.replace(/\./g, "").replace(",", ".") : cleaned;
  return parseFloat(normalized) || 0;
}
function sanitizeUtmValue(val: string | undefined | null): string | null {
  if (val == null) return null;
  const t = String(val).trim();
  if (!t) return null;
  const l = t.toLowerCase();
  if (l === "null" || l === "undefined" || l === "-" || l === "n/a" || l === "na") return null;
  return t;
}
function parseDate(val: string | undefined): Date | null {
  if (!val) return null;
  const t = val.trim();
  const br = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\D|$)/);
  if (br) {
    const dt = new Date(parseInt(br[3], 10), parseInt(br[2], 10) - 1, parseInt(br[1], 10));
    return isNaN(dt.getTime()) ? null : dt;
  }
  const dt = new Date(t);
  return isNaN(dt.getTime()) ? null : dt;
}
function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Resumão v4 #3: utm_term não está no columnMapping das planilhas de venda —
// detecção por matcher no cabeçalho (mesmos aliases do survey).
function findTermHeader(headers: string[]): number {
  const norm = (s: string) => s.toLowerCase().trim().normalize("NFD").replace(/[̀-ͯ]/g, "");
  const H = headers.map(norm);
  for (const m of ["utm_term", "utm term", "t=", "termo"]) {
    const i = H.findIndex((h) => h === m || h.includes(m));
    if (i >= 0) return i;
  }
  return -1;
}
function classifyTemperaturaVenda(termRaw: string | null): "hot" | "cold" | null {
  const t = (termRaw ?? "").toLowerCase();
  if (t.includes("hot") || t.includes("quente")) return "hot";
  if (t.includes("cold") || t.includes("frio")) return "cold";
  return null;
}

export interface SalesDailyPayload {
  range: { from: string | null; to: string | null };
  totalVendas: number;
  faturamentoBruto: number;
  faturamentoLiquido: number;
  byDay: {
    date: string;
    faturamentoBruto: number;
    faturamentoLiquido: number;
    ingressos: { pago: number; org: number; semTrack: number; total: number };
  }[];
  porOrigem: { origem: Origem; vendas: number; bruto: number; liquido: number }[];
  /** Story 39.3: canal NOMEADO da venda (Closer, WhatsApp, ManyChat, Instagram...)
   * por utm_source+utm_medium da própria linha de venda. */
  porCanal: { canal: Canal; vendas: number; bruto: number; liquido: number }[];
  /** Resumão v4 #3: matriz Origem × Temperatura (utm_term da VENDA: hot/cold/null).
   * ROAS por temperatura = bruto do bloco ÷ spend hot/cold do stage-daily. */
  porOrigemTemperatura: { origem: Origem; temperatura: "hot" | "cold" | null; vendas: number; bruto: number; liquido: number }[];
  /** Story 39.5 (parcial): quebra por produto (top 30) — base pra separar ingresso × order bump. */
  porProduto: { produto: string; vendas: number; bruto: number; liquido: number }[];
  /**
   * O mesmo por produto, mas DIA A DIA — é o que torna produto consultável no BI.
   *
   * `porProduto` é o total do range inteiro do cache: mostrá-lo num dashboard
   * que filtra "01/10" daria o acumulado do funil com cara de resultado do dia.
   * Com a data em cada linha, a entidade `produtos` do BI respeita o período
   * como todas as outras.
   *
   * Conta LINHA de venda, não comprador: dois order bumps do mesmo cliente são
   * duas linhas aqui e um comprador no `byDay`. Por isso vive numa entidade
   * separada do faturamento, em vez de virar uma quebra dele.
   */
  porProdutoDia: {
    date: string;
    produto: string;
    /** Canal NOMEADO da própria linha de venda (utm_source + utm_medium). */
    canal: Canal;
    /** O balde grosso: Pago, Orgânico ou Sem Track. */
    origem: Origem;
    vendas: number;
    bruto: number;
    liquido: number;
  }[];
  /** Brief v6 #6: quebra por plataforma (= subtype da planilha de origem, ou
   * "manual"). Permite excluir TMB do total sem depender do nome do produto. */
  porPlataforma: { plataforma: string; vendas: number; bruto: number; liquido: number }[];
  /** Brief v6 #6: produto × plataforma (top 30 por vendas) — expõe o TMB
   * "escondido" dentro do mesmo nome de produto vindo de planilhas diferentes. */
  porProdutoPlataforma: { produto: string; plataforma: string; vendas: number; bruto: number; liquido: number }[];
  /** Story 39.6: subtypes de planilha que entraram na conta (capture fica FORA). */
  subtypesConsidered: string[];
  /** Brief v5 #1: vendas MANUAIS (Evento Presencial/Vendas) incluídas na conta —
   * reembolsadas ficam FORA. bruto = valor combinado; liquido = valor recebido
   * (Caixa) quando lançado, senão o combinado. Sem UTM → origem "Sem Track". */
  manualSalesIncluded: number;
}

type Mapping = {
  email?: string;
  transactionId?: string;
  productName?: string;
  valorBruto?: string;
  valorLiquido?: string;
  utm_source?: string;
  utm_medium?: string;
  dataVenda?: string;
  /** Status do pagamento (refunded/chargeback saem — mesmo critério do dashboard). */
  status?: string;
};

// Story 39.6 (auditoria Tier 3.3): a etapa Vendas devolvia milhares de "vendas"
// porque somava TODAS as planilhas do stage — inclusive CAPTAÇÃO. Vendas de
// verdade = estes subtypes (capture fica fora).
const SALES_SUBTYPES = ["main_product", "sales", "tmb", "event_sales"];

/** Planilha de venda resolvida pra uma etapa (usada pelo agregado e pelo row-level). */
export interface ResolvedSalesSheet {
  id: string;
  subtype: string;
  spreadsheetId: string;
  sheetName: string;
  columnMapping: unknown;
}

/**
 * Traduz o mapeamento da tela genérica de "Planilhas vinculadas".
 *
 * `funnel_spreadsheets` é compartilhada por seis tipos e tem DOIS dialetos de
 * `column_mapping` (ver `routes/funnel-spreadsheets.ts`): o CRUD genérico fala
 * `name/phone/date/value`, o perpétuo fala
 * `customerName/telefone/dataVenda/valorBruto`. Tudo que lê venda — este
 * agregado, o row-level, o aviso de venda — fala só o segundo.
 *
 * Sem esta tradução, a planilha vinculada pela tela entra como fonte de venda e
 * é lida com `valorBruto` inexistente: `indexOf(undefined)` dá -1 e cada linha
 * vale R$ 0,00. São 5 fontes assim em produção, a mais antiga de 9/jul/2026, e
 * ninguém viu porque zero parece dado. O que denunciou foi o aviso de venda do
 * dg-bf26 dizendo "sem valor na planilha" em 2/dez/2026 — a mesma linha que
 * antes dizia "R$ 0,00".
 *
 * Só PREENCHE o que falta: registro que já fala o dialeto de venda passa
 * intacto.
 */
export function traduzirMapeamentoDaTela(cru: unknown): unknown {
  if (!cru || typeof cru !== "object") return cru;
  const m = cru as Record<string, unknown>;
  const pegar = (destino: string, origem: string) =>
    m[destino] === undefined && typeof m[origem] === "string" ? { [destino]: m[origem] } : {};
  return {
    ...m,
    ...pegar("valorBruto", "value"),
    ...pegar("dataVenda", "date"),
    ...pegar("customerName", "name"),
    ...pegar("telefone", "phone"),
  };
}

/**
 * Resolve as planilhas de VENDA de uma etapa (regras 39.6 + capture-fallback +
 * herança da planilha do perpétuo). Exportado pra o endpoint row-level (39.I3)
 * usar EXATAMENTE as mesmas fontes do agregado.
 */
export async function resolveSalesSheetsForStage(
  db: Database,
  stageId: string,
): Promise<{
  sheets: ResolvedSalesSheet[];
  stageType: string | null;
  /** Story 41.13 — classificação de produto das planilhas da etapa. */
  classificacao: PlanilhaComClassificacao[];
}> {
  const [stageRow] = await db
    .select({ stageType: funnelStages.stageType, funnelId: funnelStages.funnelId })
    .from(funnelStages)
    .where(eq(funnelStages.id, stageId))
    .limit(1);

  const allSheets = await db
    .select({
      id: stageSalesSpreadsheets.id,
      subtype: stageSalesSpreadsheets.subtype,
      spreadsheetId: stageSalesSpreadsheets.spreadsheetId,
      sheetName: stageSalesSpreadsheets.sheetName,
      columnMapping: stageSalesSpreadsheets.columnMapping,
      // Story 41.13 — a classificação de produto da etapa (não entra em
      // `sheets`: a planilha vinda de `funnel_spreadsheets` não tem esses
      // campos, e a classificação é da ETAPA, não de uma fonte).
      orderBumpProducts: stageSalesSpreadsheets.orderBumpProducts,
      productTypes: stageSalesSpreadsheets.productTypes,
    })
    .from(stageSalesSpreadsheets)
    .where(eq(stageSalesSpreadsheets.stageId, stageId));

  // Exceção à 39.6: em CAPTAÇÃO PAGA a planilha capture É o checkout do ingresso
  // (Kiwify — cada linha é compra com valor). Mas SÓ como FALLBACK quando a etapa
  // não tem planilha de venda — quando tem as duas, a capture costuma repetir as
  // MESMAS transações (dedup é por sheet) e dobraria o faturamento.
  let sheets: ResolvedSalesSheet[] = allSheets.filter((s) => SALES_SUBTYPES.includes(s.subtype));

  // A aba "Planilhas vinculadas" da etapa grava em funnel_spreadsheets com
  // stage_id preenchido — NÃO em stage_sales_spreadsheets. Sem ler daqui, uma
  // planilha vinculada pela tela (com os campos mapeados) devolvia semDados.
  const daTela = await db
    .select({
      id: funnelSpreadsheets.id,
      subtype: funnelSpreadsheets.type,
      spreadsheetId: funnelSpreadsheets.spreadsheetId,
      sheetName: funnelSpreadsheets.sheetName,
      columnMapping: funnelSpreadsheets.columnMapping,
    })
    .from(funnelSpreadsheets)
    // `type` aqui é enum próprio da tabela; dos SALES_SUBTYPES só "sales" existe
    // nele (perpetual_sales tem o bloco abaixo, sem stage_id).
    .where(and(eq(funnelSpreadsheets.stageId, stageId), eq(funnelSpreadsheets.type, "sales")));

  // Dedup por planilha+aba: a mesma fonte nas duas tabelas dobraria o faturamento.
  const vistas = new Set(sheets.map((s) => `${s.spreadsheetId}|${s.sheetName}`));
  for (const s of daTela) {
    const chave = `${s.spreadsheetId}|${s.sheetName}`;
    if (vistas.has(chave)) continue;
    vistas.add(chave);
    // Dialeto da tela genérica → dialeto de venda. Ver `traduzirMapeamentoDaTela`.
    sheets.push({ ...s, columnMapping: traduzirMapeamentoDaTela(s.columnMapping) });
  }

  if (sheets.length === 0 && ehCaptacaoPaga(stageRow?.stageType)) {
    sheets = allSheets.filter((s) => s.subtype === "capture");
  }

  // Inácio M1 (mapeamento jul/22): FUNIL PERPÉTUO guarda as vendas reais
  // (n8n-Kiwify) na planilha do FUNIL (funnel_spreadsheets type='perpetual_sales',
  // stage_id NULL) — os 4 perpétuos em prod têm 0 planilhas de etapa, então o
  // get_stage_sales_daily devolvia semDados pra TODOS. A etapa de dashboard
  // (free/paid) herda a planilha do funil como fonte de vendas.
  if (stageRow && ehEtapaDeCaptacao(stageRow.stageType)) {
    const [perpSheet] = await db
      .select({
        id: funnelSpreadsheets.id,
        spreadsheetId: funnelSpreadsheets.spreadsheetId,
        sheetName: funnelSpreadsheets.sheetName,
        columnMapping: funnelSpreadsheets.columnMapping,
      })
      .from(funnelSpreadsheets)
      .where(and(eq(funnelSpreadsheets.funnelId, stageRow.funnelId), eq(funnelSpreadsheets.type, "perpetual_sales")))
      .limit(1);
    if (perpSheet) {
      // A MESMA planilha costuma estar vinculada pela tela genérica também
      // (mesmo arquivo, mesma aba): nos 3 perpétuos em produção está. Somar as
      // duas conta a venda duas vezes, e com mapeamento diferente em cada uma
      // nem o dedup por chave colapsa. O registro do perpétuo SUBSTITUI o da
      // tela, porque o dialeto dele tem `transactionId` e `productName` — que é
      // o que faz o dedup e a classificação de produto funcionarem.
      const chavePerp = `${perpSheet.spreadsheetId}|${perpSheet.sheetName}`;
      const perp = { ...perpSheet, subtype: "perpetual_sales" };
      const jaEstava = sheets.findIndex((s) => `${s.spreadsheetId}|${s.sheetName}` === chavePerp);
      if (jaEstava >= 0) sheets[jaEstava] = perp;
      else sheets = [...sheets, perp];
    }
  }
  return {
    sheets,
    stageType: stageRow?.stageType ?? null,
    classificacao: allSheets.map((sp) => ({
      orderBumpProducts: sp.orderBumpProducts,
      productTypes: sp.productTypes,
    })),
  };
}

export async function computeSalesDailyForStage(db: Database, stageId: string): Promise<SalesDailyPayload | null> {
  const { sheets, stageType, classificacao } = await resolveSalesSheetsForStage(db, stageId);
  // Etapa de Vendas conta COMPRADORES — mesma regra do painel
  // (`stage-sales-data.ts`). Ver `juntarPorComprador`.
  const porComprador = stageType === "sales";
  // Story 41.13 — e onde os produtos estão classificados, cada produto que
  // ancora conta uma venda. A réplica OBEDECE junto com o card: se só um dos
  // dois mudasse, o gráfico diário somaria uma venda que o card não mostra.
  const classificador = classificadorDeProdutos(classificacao, stageType);

  // Brief v5 #1: vendas manuais (Evento Presencial / Vendas / captações) —
  // reembolsadas (refundedAt != null) ficam fora, mesma regra do dashboard.
  const manualRows = await db
    .select({
      id: manualSales.id,
      value: manualSales.value,
      valorRecebido: manualSales.valorRecebido,
      product: manualSales.product,
      saleDate: manualSales.saleDate,
      email: manualSales.customerEmail,
    })
    .from(manualSales)
    .where(and(eq(manualSales.stageId, stageId), isNull(manualSales.refundedAt)));

  if (sheets.length === 0 && manualRows.length === 0) return null;

  // Dedup por (txId + produto) — MESMA chave do all-sales do dashboard
  // (manual-sales.ts): order bumps (mesmo pedido, produtos diferentes) contam
  // como vendas separadas; retry literal (mesmo pedido+produto) colapsa.
  const sales = new Map<
    string,
    { email: string; bruto: number; liquido: number; utmSource: string | null; utmMedium: string | null; utmTerm: string | null; lastDate: Date | null; produto: string; plataforma: string }
  >();
  const subtypesConsidered = new Set<string>();

  // Story 41.12 — lê as planilhas antes, para a camada 2 decidir sobre todas.
  const lidas: { sheet: ResolvedSalesSheet; data: { headers: string[]; rows: string[][] } }[] = [];
  for (const sheet of sheets) {
    try {
      const res = await readSheetData(sheet.spreadsheetId, sheet.sheetName);
      lidas.push({ sheet, data: { headers: res.headers, rows: res.rows } });
    } catch {
      continue;
    }
  }
  const decisaoCamada2 = decidirCamada2DasPlanilhas(
    lidas.map(
      ({ sheet, data }): PlanilhaParaCamada2 => ({
        chave: sheet.id,
        nome: sheet.sheetName,
        headers: data.headers,
        rows: data.rows,
        mapping: (sheet.columnMapping ?? {}) as Mapping,
        isenta: sheet.subtype === "perpetual_sales",
      }),
    ),
    parseNumber,
    manualRows.map((m) => ({
      id: m.id,
      email: m.email,
      product: m.product,
      valor: parseFloat(m.value ?? "0") || 0,
      saleDate: m.saleDate,
    })),
    { valeNaEtapa: camada2ValeNaEtapa(stageType) },
  );

  for (const { sheet, data } of lidas) {
    const mapping = (sheet.columnMapping ?? {}) as Mapping;
    const col = (name: string | undefined): number => (name ? data.headers.indexOf(name) : -1);
    const emailIdx = col(mapping.email);
    const txIdx = col(mapping.transactionId);
    const produtoIdx = col(mapping.productName);
    const brutoIdx = col(mapping.valorBruto);
    const liquidoIdx = col(mapping.valorLiquido);
    const utmSourceIdx = col(mapping.utm_source);
    // 39.3: medium entra no classificador de canal. Mapping primeiro; fallback
    // short-form do n8n ("m=") por matcher exato.
    let utmMediumIdx = col(mapping.utm_medium);
    if (utmMediumIdx === -1) utmMediumIdx = data.headers.findIndex((h) => h.trim().toLowerCase() === "m=" || h.trim().toLowerCase() === "utm_medium");
    const utmTermIdx = findTermHeader(data.headers);
    const dataIdx = col(mapping.dataVenda);
    const statusIdx = col(mapping.status);
    if (emailIdx === -1) continue;
    subtypesConsidered.add(sheet.subtype);

    let rowIndex = -1;
    for (const row of data.rows) {
      rowIndex += 1;
      const email = (row[emailIdx] ?? "").trim().toLowerCase();
      if (!email) continue;
      // Reembolso/chargeback fora (quando a coluna status está mapeada) —
      // mesmo critério do dashboard/perpetual-sales-data.
      if (statusIdx !== -1 && isRefundBucket(classifyRefundStatus(row[statusIdx], true))) continue;
      const txId = txIdx >= 0 ? (row[txIdx] ?? "").trim() : "";
      const produto = produtoIdx >= 0 ? (row[produtoIdx] ?? "").trim() : "";
      const dedupKey = txId
        ? `${sheet.id}|tx|${txId}|${produto.toLowerCase()}`
        : `${sheet.id}|row|${rowIndex}`;
      if (txId && sales.has(dedupKey)) continue;
      // Story 41.12 — recompra do mesmo produto pela mesma pessoa não conta.
      if (decisaoCamada2.removidas.has(refDaLinha(sheet.id, rowIndex))) continue;
      sales.set(dedupKey, {
        email,
        bruto: parseNumber(row[brutoIdx] ?? ""),
        liquido: parseNumber(row[liquidoIdx] ?? ""),
        utmSource: utmSourceIdx !== -1 ? sanitizeUtmValue(row[utmSourceIdx]) : null,
        utmMedium: utmMediumIdx !== -1 ? sanitizeUtmValue(row[utmMediumIdx]) : null,
        utmTerm: utmTermIdx !== -1 ? sanitizeUtmValue(row[utmTermIdx]) : null,
        lastDate: dataIdx !== -1 ? parseDate(row[dataIdx]) : null,
        produto: produto || "(sem produto)",
        plataforma: sheet.subtype,
      });
    }
  }

  for (const m of manualRows) {
    if (decisaoCamada2.removidas.has(refDaManual(m.id))) continue;
    const bruto = parseFloat(m.value ?? "0") || 0;
    const recebido = m.valorRecebido != null ? parseFloat(m.valorRecebido) || 0 : null;
    sales.set(`manual|${m.id}`, {
      email: (m.email ?? "").trim().toLowerCase(),
      bruto,
      liquido: recebido ?? bruto,
      utmSource: null,
      utmMedium: null,
      utmTerm: null,
      lastDate: m.saleDate,
      produto: (m.product ?? "").trim() || "(venda manual)",
      plataforma: "manual",
    });
  }

  if (sales.size === 0) return null;

  const byDay = new Map<string, { bruto: number; liquido: number; pago: number; org: number; semTrack: number }>();
  const porOrigem = new Map<Origem, { vendas: number; bruto: number; liquido: number }>();
  const porCanal = new Map<Canal, { vendas: number; bruto: number; liquido: number }>();
  const porOT = new Map<string, { origem: Origem; temperatura: "hot" | "cold" | null; vendas: number; bruto: number; liquido: number }>();
  const porProduto = new Map<string, { vendas: number; bruto: number; liquido: number }>();
  const porProdutoDia = new Map<
    string,
    { date: string; produto: string; canal: Canal; origem: Origem; vendas: number; bruto: number; liquido: number }
  >();
  const porPlataforma = new Map<string, { vendas: number; bruto: number; liquido: number }>();
  const porProdutoPlataforma = new Map<string, { produto: string; plataforma: string; vendas: number; bruto: number; liquido: number }>();
  let totalBruto = 0;
  let totalLiquido = 0;
  let minDate: string | null = null;
  let maxDate: string | null = null;

  /**
   * Linhas x compradores. Produto e plataforma seguem por LINHA — "quantos
   * order bumps saíram" é justamente o que essas quebras mostram. Total,
   * origem, canal e dia contam compradores na etapa de Vendas.
   */
  const linhas = [...sales.values()];
  const ancoras = classificador.temClassificacao
    ? tiposQueAncoram(linhas.map((l) => ({ tipo: classificador.tipoDoProduto(l.produto) }) as LinhaDeVenda))
    : null;
  const contadas = porComprador
    ? juntarPorComprador(
        linhas,
        ancoras
          ? {
              ancora: (v) => ancoras.has(classificador.tipoDoProduto(v.produto)),
              produto: (v) => v.produto.trim().toLowerCase(),
            }
          : undefined,
      )
    : linhas;

  for (const s of linhas) {
    const pp = porProduto.get(s.produto) ?? { vendas: 0, bruto: 0, liquido: 0 };
    pp.vendas += 1;
    pp.bruto += s.bruto;
    pp.liquido += s.liquido;
    porProduto.set(s.produto, pp);

    const pf = porPlataforma.get(s.plataforma) ?? { vendas: 0, bruto: 0, liquido: 0 };
    pf.vendas += 1;
    pf.bruto += s.bruto;
    pf.liquido += s.liquido;
    porPlataforma.set(s.plataforma, pf);

    if (s.lastDate) {
      const dia = ymd(s.lastDate);
      // O canal sai da UTM da PRÓPRIA linha de venda — é o que a plataforma de
      // pagamento gravou junto da compra, não um palpite a partir dos leads.
      // Era a resposta que faltava para "de onde vem quem compra".
      const canal = classifyCanal(s.utmSource, s.utmMedium);
      const origem = classifyOrigem(s.utmSource);
      const chave = `${dia}|${s.produto}|${canal}|${origem}`;
      const pd = porProdutoDia.get(chave) ?? { date: dia, produto: s.produto, canal, origem, vendas: 0, bruto: 0, liquido: 0 };
      pd.vendas += 1;
      pd.bruto += s.bruto;
      pd.liquido += s.liquido;
      porProdutoDia.set(chave, pd);
    }

    const ppfKey = `${s.produto}|${s.plataforma}`;
    const ppf = porProdutoPlataforma.get(ppfKey) ?? { produto: s.produto, plataforma: s.plataforma, vendas: 0, bruto: 0, liquido: 0 };
    ppf.vendas += 1;
    ppf.bruto += s.bruto;
    ppf.liquido += s.liquido;
    porProdutoPlataforma.set(ppfKey, ppf);
  }

  for (const s of contadas) {
    totalBruto += s.bruto;
    totalLiquido += s.liquido;
    const origem = classifyOrigem(s.utmSource);
    const po = porOrigem.get(origem) ?? { vendas: 0, bruto: 0, liquido: 0 };
    po.vendas += 1;
    po.bruto += s.bruto;
    po.liquido += s.liquido;
    porOrigem.set(origem, po);

    const canal = classifyCanal(s.utmSource, s.utmMedium);
    const pc = porCanal.get(canal) ?? { vendas: 0, bruto: 0, liquido: 0 };
    pc.vendas += 1;
    pc.bruto += s.bruto;
    pc.liquido += s.liquido;
    porCanal.set(canal, pc);

    const temperatura = classifyTemperaturaVenda(s.utmTerm);
    const otKey = `${origem}|${temperatura ?? "null"}`;
    const ot = porOT.get(otKey) ?? { origem, temperatura, vendas: 0, bruto: 0, liquido: 0 };
    ot.vendas += 1;
    ot.bruto += s.bruto;
    ot.liquido += s.liquido;
    porOT.set(otKey, ot);

    if (s.lastDate) {
      const key = ymd(s.lastDate);
      const e = byDay.get(key) ?? { bruto: 0, liquido: 0, pago: 0, org: 0, semTrack: 0 };
      e.bruto += s.bruto;
      e.liquido += s.liquido;
      if (origem === "Pago") e.pago += 1;
      else if (origem === "Sem Track") e.semTrack += 1;
      else e.org += 1;
      byDay.set(key, e);
      if (!minDate || key < minDate) minDate = key;
      if (!maxDate || key > maxDate) maxDate = key;
    }
  }

  return {
    range: { from: minDate, to: maxDate },
    totalVendas: contadas.length,
    faturamentoBruto: Math.round(totalBruto * 100) / 100,
    faturamentoLiquido: Math.round(totalLiquido * 100) / 100,
    byDay: [...byDay.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([date, e]) => ({
        date,
        faturamentoBruto: Math.round(e.bruto * 100) / 100,
        faturamentoLiquido: Math.round(e.liquido * 100) / 100,
        ingressos: { pago: e.pago, org: e.org, semTrack: e.semTrack, total: e.pago + e.org + e.semTrack },
      })),
    // Teto de segurança: 374 dias x 9 produtos é o pior caso medido hoje (o
    // payload maior tem 5,7 kB), mas um funil com catálogo grande poderia
    // explodir o cache. Corta pelos dias mais RECENTES, que é o que alguém
    // pergunta.
    porProdutoDia: [...porProdutoDia.values()]
      .sort((a, b) => (a.date === b.date ? b.bruto - a.bruto : a.date < b.date ? 1 : -1))
      .slice(0, 2000)
      .map((v) => ({
        date: v.date,
        produto: v.produto,
        canal: v.canal,
        origem: v.origem,
        vendas: v.vendas,
        bruto: Math.round(v.bruto * 100) / 100,
        liquido: Math.round(v.liquido * 100) / 100,
      }))
      .sort((a, b) => (a.date < b.date ? -1 : 1)),
    porOrigem: [...porOrigem.entries()].map(([origem, v]) => ({
      origem,
      vendas: v.vendas,
      bruto: Math.round(v.bruto * 100) / 100,
      liquido: Math.round(v.liquido * 100) / 100,
    })),
    porCanal: [...porCanal.entries()]
      .map(([canal, v]) => ({
        canal,
        vendas: v.vendas,
        bruto: Math.round(v.bruto * 100) / 100,
        liquido: Math.round(v.liquido * 100) / 100,
      }))
      .sort((a, b) => b.bruto - a.bruto),
    porOrigemTemperatura: [...porOT.values()].map((v) => ({
      origem: v.origem,
      temperatura: v.temperatura,
      vendas: v.vendas,
      bruto: Math.round(v.bruto * 100) / 100,
      liquido: Math.round(v.liquido * 100) / 100,
    })),
    porProduto: [...porProduto.entries()]
      .sort((a, b) => b[1].vendas - a[1].vendas)
      .slice(0, 30)
      .map(([produto, v]) => ({
        produto,
        vendas: v.vendas,
        bruto: Math.round(v.bruto * 100) / 100,
        liquido: Math.round(v.liquido * 100) / 100,
      })),
    porPlataforma: [...porPlataforma.entries()]
      .sort((a, b) => b[1].bruto - a[1].bruto)
      .map(([plataforma, v]) => ({
        plataforma,
        vendas: v.vendas,
        bruto: Math.round(v.bruto * 100) / 100,
        liquido: Math.round(v.liquido * 100) / 100,
      })),
    porProdutoPlataforma: [...porProdutoPlataforma.values()]
      .sort((a, b) => b.vendas - a.vendas)
      .slice(0, 30)
      .map((v) => ({
        produto: v.produto,
        plataforma: v.plataforma,
        vendas: v.vendas,
        bruto: Math.round(v.bruto * 100) / 100,
        liquido: Math.round(v.liquido * 100) / 100,
      })),
    subtypesConsidered: [...subtypesConsidered].sort(),
    manualSalesIncluded: manualRows.length,
  };
}

export const SALES_DAILY_SCOPE = "sales-daily";

export async function upsertSalesDailyCache(db: Database, projectId: string, stageId: string, payload: SalesDailyPayload): Promise<void> {
  await db
    .insert(publicMetricsCache)
    .values({ projectId, scope: SALES_DAILY_SCOPE, key: stageId, payload, computedAt: new Date() })
    .onConflictDoUpdate({
      target: [publicMetricsCache.projectId, publicMetricsCache.scope, publicMetricsCache.key],
      set: { payload, computedAt: new Date() },
    });
}

// ============================================================
// Leitura fresca para a API pública
// ============================================================

/** Idade máxima do cache antes de recalcular na requisição. */
const DEFAULT_MAX_AGE_MS = 120_000;

/**
 * Single-flight por etapa: N requisições simultâneas na mesma etapa compartilham
 * UM recompute em vez de cada uma ler a planilha. Junto com o cache de 30s do
 * `readSheetData`, segura rajada sem estourar a cota do Sheets.
 */
const inFlight = new Map<string, Promise<{ payload: SalesDailyPayload; computedAt: Date } | null>>();

export interface FreshSalesResult {
  payload: SalesDailyPayload | null;
  computedAt: Date | null;
  /** "cache" = servido do banco; "live" = recalculado agora e persistido. */
  source: "cache" | "live";
}

/**
 * Vendas de uma etapa GARANTIDAMENTE frescas.
 *
 * O cache do job noturno sozinho não serve pra API: planilha vinculada depois da
 * última execução devolvia `semDados`, e venda do dia só aparecia no dia
 * seguinte. Aqui o cache é aproveitado enquanto está novo e recalculado ao vivo
 * (persistindo o resultado) quando está velho ou não existe.
 *
 * `maxAgeMs: 0` força o recompute — mas ainda passa pelo single-flight.
 */
export async function getFreshSalesDaily(
  db: Database,
  projectId: string,
  stageId: string,
  opts: { maxAgeMs?: number } = {},
): Promise<FreshSalesResult> {
  const maxAgeMs = opts.maxAgeMs ?? DEFAULT_MAX_AGE_MS;

  const [cached] = await db
    .select({ payload: publicMetricsCache.payload, computedAt: publicMetricsCache.computedAt })
    .from(publicMetricsCache)
    .where(
      and(
        eq(publicMetricsCache.projectId, projectId),
        eq(publicMetricsCache.scope, SALES_DAILY_SCOPE),
        eq(publicMetricsCache.key, stageId),
      ),
    )
    .limit(1);

  if (cached && Date.now() - cached.computedAt.getTime() <= maxAgeMs) {
    return {
      payload: cached.payload as SalesDailyPayload,
      computedAt: cached.computedAt,
      source: "cache",
    };
  }

  let task = inFlight.get(stageId);
  if (!task) {
    task = (async () => {
      const payload = await computeSalesDailyForStage(db, stageId);
      if (!payload) return null;
      const computedAt = new Date();
      await upsertSalesDailyCache(db, projectId, stageId, payload);
      return { payload, computedAt };
    })().finally(() => inFlight.delete(stageId));
    inFlight.set(stageId, task);
  }

  try {
    const fresh = await task;
    if (fresh) return { payload: fresh.payload, computedAt: fresh.computedAt, source: "live" };
    // Sem fonte de venda alguma (nem planilha, nem manual).
    return { payload: null, computedAt: null, source: "live" };
  } catch {
    // Sheets fora do ar / erro de leitura: cache velho é melhor que erro 500 —
    // o `computedAt` que vai na resposta denuncia a idade.
    if (cached) {
      return {
        payload: cached.payload as SalesDailyPayload,
        computedAt: cached.computedAt,
        source: "cache",
      };
    }
    throw new Error("Não foi possível calcular as vendas desta etapa (falha ao ler a planilha).");
  }
}

export interface SalesDailySyncSummary {
  stagesProcessed: number;
  stagesSkipped: number;
  errors: { stageId: string; error: string }[];
}

/** Job: recomputa o cache de vendas diárias para todos os stages com planilha de vendas. */
export async function syncSalesDaily(
  db: Database,
  opts: { projectIds?: string[]; log?: (msg: string) => void } = {},
): Promise<SalesDailySyncSummary> {
  const log = opts.log ?? (() => {});
  const summary: SalesDailySyncSummary = { stagesProcessed: 0, stagesSkipped: 0, errors: [] };

  const sheetStages = await db
    .selectDistinct({ stageId: stageSalesSpreadsheets.stageId, projectId: funnels.projectId })
    .from(stageSalesSpreadsheets)
    .innerJoin(funnelStages, eq(funnelStages.id, stageSalesSpreadsheets.stageId))
    .innerJoin(funnels, eq(funnels.id, funnelStages.funnelId));

  // Brief v5 #1: etapas SÓ com vendas manuais (Evento Presencial) também
  // entram no sync — antes ficavam eternamente semDados.
  const manualStages = await db
    .selectDistinct({ stageId: manualSales.stageId, projectId: funnels.projectId })
    .from(manualSales)
    .innerJoin(funnelStages, eq(funnelStages.id, manualSales.stageId))
    .innerJoin(funnels, eq(funnels.id, funnelStages.funnelId))
    .where(isNull(manualSales.refundedAt));

  // Inácio M1: etapas de dashboard (free/paid) de funis com planilha do
  // PERPÉTUO (perpetual_sales) — a fonte de vendas é a planilha do funil.
  const perpStages = await db
    .selectDistinct({ stageId: funnelStages.id, projectId: funnels.projectId })
    .from(funnelSpreadsheets)
    .innerJoin(funnels, eq(funnels.id, funnelSpreadsheets.funnelId))
    .innerJoin(funnelStages, eq(funnelStages.funnelId, funnels.id))
    .where(
      and(
        eq(funnelSpreadsheets.type, "perpetual_sales"),
        inArray(funnelStages.stageType, ["free", "paid"]),
      ),
    );

  const byStage = new Map<string, string>();
  for (const r of sheetStages) byStage.set(r.stageId, r.projectId);
  for (const r of manualStages) byStage.set(r.stageId, r.projectId);
  for (const r of perpStages) byStage.set(r.stageId, r.projectId);
  const rows = [...byStage.entries()].map(([stageId, projectId]) => ({ stageId, projectId }));

  const filter = opts.projectIds ? new Set(opts.projectIds) : null;
  for (const { stageId, projectId } of rows) {
    if (filter && !filter.has(projectId)) continue;
    try {
      const payload = await computeSalesDailyForStage(db, stageId);
      if (!payload) {
        summary.stagesSkipped++;
        continue;
      }
      await upsertSalesDailyCache(db, projectId, stageId, payload);
      summary.stagesProcessed++;
      log(`[sales-daily] stage ${stageId}: ${payload.totalVendas} vendas, R$ ${payload.faturamentoBruto} bruto`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      summary.errors.push({ stageId, error: msg });
      log(`[sales-daily] ERRO stage ${stageId}: ${msg}`);
    }
  }
  return summary;
}
