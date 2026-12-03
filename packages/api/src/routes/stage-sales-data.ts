// Story 18.32: Refactor Medium (Adset) + Content (Ad) matching
// TODO AC2: Implement Medium (Adset) matching - fetch adsets from Meta API, match utm_medium IDs with adset_id, group by adset_name
// TODO AC3: Implement Content (Ad) matching - fetch ads from Meta API, match utm_content IDs with ad_id, group by ad_name
// Pattern reference: /packages/api/src/routes/stage-creative-performance.ts lines 321-385 (grouping by name, not ID)
// Current implementation: porUtmMedium and porUtmTerm are basic aggregates - need refactor to fetch Meta entities and group by name

import { z } from "zod";
import { eq, and, inArray, gte, isNull, sql } from "drizzle-orm";
import fp from "fastify-plugin";
import {
  stageSalesSpreadsheets,
  funnelStages,
  funnels,
  projects,
  projectMembers,
  metaAdsAccountProjects,
  metaAdsAccounts,
  metaEntityNamesCache,
  manualSales,
} from "../db/schema.js";
import { readSheetData } from "../services/google-sheets.js";
import {
  aFonteEhKiwify,
  fontesDeVendaDaEtapa,
  type FonteDeVendas,
} from "../services/kiwify-vendas-cache.js";
import type { Database } from "../db/client.js";
import { temDashboardDeVendas } from "../utils/stage-types.js";
import { juntarPorComprador } from "../utils/comprador.js";
import { criarDiarioDeVendas, diarioDeVendasVazio } from "../utils/diario-de-vendas.js";
import { classifyRefundStatus, isRefundBucket } from "../services/sales-status.js";
import { ingressosDoEvento } from "../services/kiwify-event-tickets.js";
// Story 41.12 — camada 2 (mesma pessoa + mesmo produto conta uma vez), decidida
// na planilha inteira, antes do recorte de `days`.
import {
  camada2ValeNaEtapa,
  decidirCamada2DasPlanilhas,
  refDaLinha,
  refDaManual,
  resumoDedupPessoaProduto,
  type PlanilhaParaCamada2,
} from "../services/vendas-camada2-planilha.js";
// Stories 18.66/18.67 — a regra de order bump por comprador. Módulo puro, para
// que a separação acessório/avulso seja provável sem levantar a rota.
import {
  resumirOrderBump,
  classificadorDeProdutos,
  tiposQueAncoram,
  tabelaPorPublico,
  type LinhaDeVenda,
  type TipoDeProdutoNaVenda,
  type ResumoOrderBump,
  type LinhaDePublico,
} from "../utils/order-bump.js";
import {
  decryptAccountToken,
  resolveEntityNames,
  type MetaEntityType,
  type ResolveEntityNamesCacheAdapter,
} from "../services/meta-ads.js";

// Story 28.7 / 18.37: TTL do cache de nomes Meta (ad/adset/campaign). Names são
// MUITO estáveis (criativo raramente muda de nome após criado). TTL longo (30d)
// evita re-consultar a Meta a cada 24h e estourar o rate limit no tier
// development — o refresh de nomes vem do backfill (scripts/backfill-meta-names.mjs),
// que puxa a conta inteira em ~17 chamadas em vez de ID-por-ID.
const META_NAMES_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

// ============================================================
// SCHEMAS
// ============================================================

const paramsSchema = z.object({
  projectId: z.string().uuid(),
  funnelId: z.string().uuid(),
  stageId: z.string().uuid(),
});

const querySchema = z.object({
  // Story 18.38: aceita um subtype único OU CSV (ex.: "main_product,tmb") pro
  // endpoint principal agregar Produto Principal + TMB numa resposta só. Os
  // endpoints single-subtype (sales-conversion) seguem mandando valor único.
  subtype: z.string().default("capture"),
  days: z.coerce.number().int().positive().optional(),
  // Story 28.4: quando `1`, response inclui campo `debug` com counters de instrumentação
  debug: z.coerce.boolean().optional(),
});

const VALID_SUBTYPES = new Set(["capture", "main_product", "sales", "tmb"]);

/**
 * A venda manual (PIX direto) pertence a UM subtype só: o produto principal da
 * etapa. Na etapa de Vendas isso é `main_product`; na Paga o lançamento manual é
 * ingresso, então é `capture`.
 *
 * Sem esse recorte a manual era somada em todo subtype pedido — a seção TMB
 * exibia as manuais como se fossem TMB (1 venda virava 3) e a Captação inflava.
 * No CSV "main_product,tmb" o total não muda: a soma acontece uma vez só.
 */
export function subtypeDasVendasManuais(stageType: string): string {
  return stageType === "sales" ? "main_product" : "capture";
}

export function deveIncluirVendasManuais(
  stageType: string,
  requestedSubtypes: string[],
): boolean {
  return requestedSubtypes.includes(subtypeDasVendasManuais(stageType));
}
/** Parseia `subtype` (único ou CSV) em lista validada. Fallback ["capture"]. */
function parseSubtypes(raw: string): string[] {
  const list = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => VALID_SUBTYPES.has(s));
  return list.length > 0 ? list : ["capture"];
}

// ============================================================
// HELPERS
// ============================================================

function parseNumber(val: string | undefined): number {
  if (!val) return 0;
  // Remove R$, espaços e qualquer coisa que não seja dígito, ponto ou vírgula
  const cleaned = val.replace(/[^\d.,]/g, "");
  if (!cleaned) return 0;
  // Detecta formato pt-BR (vírgula como decimal): "6.000,00" → 6000.00
  // Formato US (ponto como decimal): "6000.00" → 6000.00
  // Heurística: se tem vírgula, ela é o separador decimal; pontos são milhares.
  const hasComma = cleaned.includes(",");
  const normalized = hasComma
    ? cleaned.replace(/\./g, "").replace(",", ".") // pt-BR: remove pontos, vírgula → ponto
    : cleaned; // sem vírgula: assume já tá em formato US
  return parseFloat(normalized) || 0;
}

/**
 * Story 28.7 hotfix (19/05): planilhas as vezes carregam UTMs com strings
 * literais "null", "undefined", "-", "n/a" — vindas de bugs de tracking ou
 * sync ETL. Trata como ausente (null) pra evitar bucket vazio no agregado.
 */
function sanitizeUtmValue(val: string | undefined | null): string | null {
  if (val == null) return null;
  const trimmed = String(val).trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower === "null" || lower === "undefined" || lower === "-" || lower === "n/a" || lower === "na") return null;
  return trimmed;
}

/**
 * utm_source que identificam tráfego PAGO (Meta Ads / Google Ads). O tracking
 * da Loyola grava valores variados conforme a integração: o n8n→Kiwify usa
 * "meta", enquanto UTMs gerados direto pela plataforma usam "meta-ads". Cobrimos
 * os dois + variações (facebook/fb/google) pra não zerar o ROAS. Comparação é
 * case-insensitive e sobre o valor sanitizado (trim/lower aplicados no caller).
 */
const PAID_UTM_SOURCES = new Set([
  "meta",
  "meta-ads",
  "facebook",
  "fb",
  "google",
  "google-ads",
]);

/**
 * Classifica a origem da venda pela utm_source pra separar tráfego PAGO do
 * orgânico no cálculo de ROAS/CPV (que devem refletir só o que o spend gerou):
 *   - utm_source em PAID_UTM_SOURCES (meta/google/etc) → Pago
 *   - utm_source preenchida com qualquer outro valor → Orgânico
 *   - utm_source vazia (null após sanitize) → Sem Track
 * `utmSource` já vem sanitizado (sanitizeUtmValue), então null = ausente.
 */
function classifyFonte(utmSource: string | null): "Pago" | "Orgânico" | "Sem Track" {
  if (!utmSource) return "Sem Track";
  const normalized = utmSource.trim().toLowerCase();
  if (PAID_UTM_SOURCES.has(normalized)) return "Pago";
  return "Orgânico";
}

/**
 * Data de venda da planilha, nos dois formatos que as abas trazem.
 *
 * ## O defeito que a captura da HORA corrige
 *
 * A versão anterior casava só `dd/mm/aaaa` e montava `new Date(yy, mm-1, dd)` —
 * **descartando a hora**. Toda linha no formato brasileiro virava meia-noite.
 *
 * Isso não é cosmético: `agruparEmCheckouts` (Story 18.68) junta linhas do mesmo
 * comprador que estejam a menos de 60 segundos uma da outra. Com todas as horas
 * zeradas, **duas compras do mesmo e-mail no mesmo dia ficam a 0 segundos** e
 * viram um checkout só — mesmo tendo acontecido com horas de diferença.
 *
 * Medido em 2026-08-25: das 20 planilhas em produção, a maioria usa o formato
 * brasileiro COM hora (`25/06/2026 15:43:00`), e três misturam os dois formatos
 * na mesma aba (`dg-pg04` capture, 1.237 ISO contra 52 BR).
 *
 * O formato ISO já preservava a hora por cair no `new Date()` — o que tornava o
 * defeito invisível em qualquer aba 100% ISO, e mudava o comportamento da mesma
 * conta conforme a origem da linha.
 */
export function parseDate(val: string | undefined): Date | null {
  if (!val) return null;
  const trimmed = val.trim();
  // `dd/mm/aaaa` com hora opcional. A hora entra quando existe; sem ela, o dia
  // começa à meia-noite, que é o melhor palpite disponível.
  const brMatch = trimmed.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/,
  );
  if (brMatch) {
    const [, d, m, y, hh, mi, ss] = brMatch;
    const dt = new Date(
      parseInt(y, 10),
      parseInt(m, 10) - 1,
      parseInt(d, 10),
      hh ? parseInt(hh, 10) : 0,
      mi ? parseInt(mi, 10) : 0,
      ss ? parseInt(ss, 10) : 0,
    );
    return isNaN(dt.getTime()) ? null : dt;
  }
  const dt = new Date(trimmed);
  return isNaN(dt.getTime()) ? null : dt;
}

const EMPTY_RESPONSE = {
  totalVendas: 0,
  faturamentoBruto: 0,
  faturamentoLiquido: 0,
  // Reembolsos (refunded + chargeback) — já descontados do faturamento acima.
  reembolsoBruto: 0,
  reembolsoLiquido: 0,
  vendasReembolsadas: 0,
  ticketMedioBruto: 0,
  ticketMedioLiquido: 0,
  ticketMedioPago: 0,
  ticketMedioOrganico: 0,
  ticketMedioSemTrack: 0,
  porCanal: [] as { canal: string; vendas: number; bruto: number; liquido: number }[],
  porFormaPagamento: [] as { forma: string; vendas: number; bruto: number; liquido: number }[],
  porUtmSource: [] as { fonte: string; vendas: number; bruto: number; liquido: number }[],
  porUtmMedium: [] as { medium: string; vendas: number; bruto: number; liquido: number }[],
  porUtmTerm: [] as { term: string; vendas: number; bruto: number; liquido: number }[],
  porUtmContent: [] as { content: string; vendas: number; bruto: number; liquido: number }[],
  // Story 18.95: sem venda, o diário vem vazio (e não ausente — ausente é API anterior).
  diarioDeVendas: diarioDeVendasVazio(),
  // Story 18.51a: métricas únicas vs totais (etapa Paga). Vazias no empty.
  ingressosUnicos: 0,
  ingressosTotais: 0,
  faturamentoUnico: 0,
  faturamentoTotal: 0,
  ingressosUnicosByDay: {} as Record<string, { pago: number; org: number; semTrack: number }>,
  ingressosTotaisByDay: {} as Record<string, { pago: number; org: number; semTrack: number }>,
  faturamentoUnicoByDay: {} as Record<string, number>,
  faturamentoTotalByDay: {} as Record<string, number>,
  ingressosPorProduto: [] as { produto: string; count: number; bruto: number; isOrderBump: boolean }[],
  // Stories 18.66/18.67: sem dados, sem análise. `temConfiguracao: false` faz a
  // UI sumir com o card em vez de mostrá-lo zerado (AC5 da 18.66).
  orderBump: {
    temConfiguracao: false,
    faturamentoTotal: 0,
    faturamentoPrincipal: 0,
    bumpAcessorio: 0,
    bumpAvulso: 0,
    representatividade: null,
    compradoresComPrincipal: 0,
    compradoresComBump: 0,
    taxaDeAdesao: null,
    compradoresSoBump: 0,
  } as ResumoOrderBump,
  publicos: [] as LinhaDePublico[],
  semDados: true,
};

// ============================================================
// Story 18.105 — AS VENDAS DA ETAPA E OS COMPRADORES ÚNICOS, FORA DO HANDLER
// ============================================================
//
// A conta de "Ingressos únicos" (Story 18.51a) vivia inteira dentro do handler
// de `sales-data`. A rota `…/lead-scoring/faixas-por-dia` precisa da MESMA
// lista de compradores na Captação Paga (o lead ali é o comprador do ingresso),
// e uma segunda conta divergiria na primeira mudança de regra. Então a leitura
// e o fechamento saíram para cá, sem mudar uma linha da regra: o handler
// chama `lerVendasDaEtapa` e `fecharIngressosUnicos`, e a rota de faixas chama
// `compradoresUnicosDaEtapa`, que é a composição das duas.

/** Dia do ingresso: `YYYY-MM-DD` pela data LOCAL do servidor (o `dayKeyOf` de sempre). */
export function dayKeyOf(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Uma venda da planilha depois do retry-guard e do reembolso (uma entrada do `emailMap`). */
export interface VendaDaPlanilhaDaEtapa {
  bruto: number; liquido: number; forma: string; canal: string; utmSource: string | null; utmMedium: string | null; utmTerm: string | null; utmContent: string | null; lastDate: Date | null; txId: string; email: string; product: string;
  /** Story 41.12 — `"<id da planilha>|<índice da linha>"`, para a camada 2. */
  ref: string;
  /** Story 41.12 — recompra do mesmo produto pela mesma pessoa: não soma. */
  recompra?: boolean;
}

/** Uma venda manual (PIX) da etapa no período, já sem as reembolsadas. */
export interface VendaManualDaEtapa {
  id: string;
  value: string;
  saleDate: Date;
  email: string | null;
  product: string | null;
  sellerName: string;
}

/** O que `lerVendasDaEtapa` leu — tudo o que o handler de `sales-data` consome. */
export interface VendasDaEtapa {
  /** As fontes da etapa (planilhas do subtype ou a planilha virtual da Kiwify). */
  spreadsheets: FonteDeVendas[];
  /** Story 18.105 — fontes que lançaram erro na leitura (o `sales-data` as pula em silêncio). */
  fontesComFalha: number;
  orderBumpSet: Set<string>;
  isOrderBump: (product: string) => boolean;
  classificacao: ReturnType<typeof classificadorDeProdutos>;
  tipoDoProdutoNaVenda: (product: string) => TipoDeProdutoNaVenda;
  emailMap: Map<string, VendaDaPlanilhaDaEtapa>;
  planilhasParaCamada2: PlanilhaParaCamada2[];
  reembolsoBruto: number;
  reembolsoLiquido: number;
  vendasReembolsadas: number;
  debugCounters: {
    spreadsheetsLoaded: { id: string; name: string; totalRows: number; validRows: number }[];
    totalRowsRead: number;
    skippedEmailEmpty: number;
    skippedDateInvalid: number;
    skippedDateOutOfRange: number;
  };
  anyUsedTxId: boolean;
  anyUsedEmail: boolean;
  decisaoCamada2: ReturnType<typeof decidirCamada2DasPlanilhas>;
  /** Linhas da planilha que contam (sem as recompras da camada 2). */
  linhasQueContam: VendaDaPlanilhaDaEtapa[];
  /** Vendas manuais do período (recorte de `days`), sem as reembolsadas. */
  manualRows: VendaManualDaEtapa[];
  /** Story 41.12 — `manualRecompra[i]`: a manual `i` repete o produto de uma compra anterior. */
  manualRecompra: boolean[];
  /**
   * Nenhuma linha de planilha (nem reembolso): o `sales-data` devolve vazio
   * MESMO com venda manual — a saída antecipada de sempre.
   */
  semLinhaDePlanilha: boolean;
}

/**
 * Lê as vendas da etapa: a fonte (`fontesDeVendaDaEtapa`, planilha do subtype
 * ou Kiwify), o recorte de `days`, o reembolso/chargeback, o retry do gateway
 * por `transactionId`, a camada 2 (Story 41.12) e as vendas manuais.
 *
 * `null` = a etapa não tem nada para este subtype (nem fonte, nem venda manual):
 * o `sales-data` responde vazio com `semDados: true`.
 *
 * Extraído do handler sem mudar a regra (Story 18.105, AC4): a ordem das
 * leituras e das exclusões é a mesma, e o teste de igualdade compara a
 * resposta da rota antes e depois.
 */
export async function lerVendasDaEtapa(
  db: Database,
  args: { projectId: string; stageId: string; stageType: string; subtypes: string[]; days?: number },
): Promise<VendasDaEtapa | null> {
  const { projectId, stageId, stageType, subtypes: requestedSubtypes } = args;
  // Para subtype 'sales' uma stage pode ter N planilhas; busca todas e
  // agrega. Pra capture/main_product há no máximo 1 planilha. Story 18.38:
  // subtype pode ser CSV ("main_product,tmb") → agrega múltiplos subtypes.
  const spreadsheets = await fontesDeVendaDaEtapa(
    db,
    projectId,
    stageId,
    await db
      .select()
      .from(stageSalesSpreadsheets)
      .where(
        and(
          eq(stageSalesSpreadsheets.stageId, stageId),
          inArray(stageSalesSpreadsheets.subtype, requestedSubtypes)
        )
      ),
    requestedSubtypes[0]!,
  );

  if (spreadsheets.length === 0) {
    // Sem planilha ainda pode haver venda: na Captação de Evento o ingresso
    // é lançado à mão, não vem de checkout. Sair aqui zerava a etapa inteira
    // mesmo com ingressos vendidos. Só devolve vazio quando não há NADA —
    // nem planilha, nem venda manual — pra este subtype.
    const temManual = deveIncluirVendasManuais(stageType, requestedSubtypes);
    if (!temManual) return null;

    const [{ n } = { n: 0 }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(manualSales)
      // REL-001 (41.12): reembolsada não conta — mesmo critério da réplica.
      .where(and(eq(manualSales.stageId, stageId), isNull(manualSales.refundedAt)));
    if (n === 0) return null;
  }

  let cutoffDate: Date | null = null;
  if (args.days) {
    cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - args.days);
  }

  // emailMap = uma entrada por VENDA. Chave: `spreadsheetId|tx|<txId>` quando
  // a coluna transactionId está mapeada (dedup de retry do gateway), senão
  // `spreadsheetId|row|<índice>` (cada linha = 1 venda). Recompras do mesmo
  // cliente nunca colapsam — só retries com transactionId idêntico.
  const emailMap = new Map<string, VendaDaPlanilhaDaEtapa>();
  // Story 41.12 — as planilhas lidas, inteiras, para a camada 2 decidir a
  // sobrevivente ANTES do recorte de `days`.
  const planilhasParaCamada2: PlanilhaParaCamada2[] = [];

  // Story 18.51a: união dos productNames marcados como order bump em todas as
  // planilhas do subtype (na Paga há 1 planilha "capture"). Match
  // case-insensitive. Produto NÃO listado = produto da captação (ingresso).
  const orderBumpSet = new Set<string>();
  for (const sp of spreadsheets) {
    for (const p of ((sp.orderBumpProducts as string[] | null) ?? [])) {
      const norm = p.trim().toLowerCase();
      if (norm) orderBumpSet.add(norm);
    }
  }
  const isOrderBump = (product: string) => orderBumpSet.has(product.trim().toLowerCase());

  /**
   * Story 18.69 (AC1/AC2) — o TIPO do produto, no vocabulário de quatro
   * papéis que o Perpétuo já usa desde a 29.49.
   *
   * A Captação Paga guardava uma LISTA (`order_bump_products`) que só
   * respondia "é bump ou não é". O mapa (`product_types`) responde qual
   * papel. A migração é por LEITURA: onde houver mapa ele manda; onde só
   * houver lista, ela vira `order_bump` e o resto é `principal` — que é
   * exatamente o comportamento de hoje.
   *
   * Reescrever os 20 registros num deploy seria risco sem ganho: a leitura
   * já entrega o resultado.
   */
  //
  // Story 18.70: o default depende da ETAPA. Numa captação, produto não
  // listado é o ingresso. Numa etapa de Vendas, `ingresso` fazia as vendas
  // manuais (grafia fora do mapa) derrubarem a ancoragem de todos os
  // produtos classificados — ver `tipoPadraoDaEtapa`.
  const classificacao = classificadorDeProdutos(
    spreadsheets.map((sp) => ({
      orderBumpProducts: sp.orderBumpProducts as string[] | null,
      productTypes: sp.productTypes as Record<string, string> | null,
    })),
    stageType,
  );
  const tipoDoProdutoNaVenda = (product: string): TipoDeProdutoNaVenda =>
    classificacao.tipoDoProduto(product);

  // Reembolso NÃO deduplica: a pessoa compra (linha paid, id X) e ao reembolsar
  // volta como NOVA linha refunded com o MESMO id X. Cada linha refunded/
  // chargeback é um reembolso real (1:1 com as linhas). Fora do emailMap pra
  // não cair no retry-guard (que trataria o refund como duplicata do paid).
  let reembolsoBruto = 0;
  let reembolsoLiquido = 0;
  let vendasReembolsadas = 0;
  const refundedTxIds = new Set<string>();

  let anyHasDateFilter = false;
  /** Story 18.105 — quantas fontes lançaram erro ao ler (para a faixa dizer "falhou", não "vazia"). */
  let fontesComFalha = 0;

  // Story 28.4: counters de instrumentação (sempre coletados; só retornados se ?debug=1)
  const debugCounters = {
    spreadsheetsLoaded: [] as { id: string; name: string; totalRows: number; validRows: number }[],
    totalRowsRead: 0,
    skippedEmailEmpty: 0,
    skippedDateInvalid: 0,
    skippedDateOutOfRange: 0,
  };
  let anyUsedTxId = false;
  let anyUsedEmail = false;

  for (const spreadsheet of spreadsheets) {
    const mapping = spreadsheet.columnMapping as {
      email: string;
      transactionId?: string;
      valorBruto?: string;
      valorLiquido?: string;
      formaPagamento?: string;
      canalOrigem?: string;
      utm_source?: string;
      utm_medium?: string;
      utm_term?: string;
      utm_content?: string;
      dataVenda?: string;
      productName?: string;
      status?: string;
    };

    let sheetData;
    try {
      sheetData = spreadsheet.dados ?? (await readSheetData(spreadsheet.spreadsheetId, spreadsheet.sheetName));
    } catch {
      fontesComFalha += 1;
      continue; // se uma planilha falha, pula e segue agregando as outras
    }

    const { headers, rows } = sheetData;
    if (rows.length === 0) continue;

    function colIdx(fieldName: string | undefined): number {
      if (!fieldName) return -1;
      return headers.indexOf(fieldName);
    }

    const emailIdx = colIdx(mapping.email);
    const txIdx = colIdx(mapping.transactionId);
    const brutoIdx = colIdx(mapping.valorBruto);
    const liquidoIdx = colIdx(mapping.valorLiquido);
    const formaIdx = colIdx(mapping.formaPagamento);
    const canalIdx = colIdx(mapping.canalOrigem);
    const utmSourceIdx = colIdx(mapping.utm_source);
    const utmMediumIdx = colIdx(mapping.utm_medium);
    const utmTermIdx = colIdx(mapping.utm_term);
    const utmContentIdx = colIdx(mapping.utm_content);
    const dataIdx = colIdx(mapping.dataVenda);
    const productIdx = colIdx(mapping.productName);
    const statusIdx = colIdx(mapping.status);

    if (emailIdx === -1) continue;
    if (dataIdx !== -1) anyHasDateFilter = true;
    planilhasParaCamada2.push({
      chave: spreadsheet.id,
      nome: spreadsheet.sheetName,
      headers,
      rows,
      mapping,
    });

    let validRowsForSheet = 0;
    let rowIndex = -1;

    for (const row of rows) {
      rowIndex += 1;
      debugCounters.totalRowsRead += 1;
      const email = (row[emailIdx] ?? "").trim().toLowerCase();
      if (!email) { debugCounters.skippedEmailEmpty += 1; continue; }

      if (cutoffDate && dataIdx !== -1) {
        const dt = parseDate(row[dataIdx]);
        if (!dt) { debugCounters.skippedDateInvalid += 1; continue; }
        if (dt < cutoffDate) { debugCounters.skippedDateOutOfRange += 1; continue; }
      }

      const bruto = parseNumber(row[brutoIdx] ?? "");
      const liquido = parseNumber(row[liquidoIdx] ?? "");
      const forma = (row[formaIdx] ?? "Não informado").trim() || "Não informado";
      const canal = (row[canalIdx] ?? "Não informado").trim() || "Não informado";
      const utmSource = sanitizeUtmValue(row[utmSourceIdx]);
      const utmMedium = utmMediumIdx !== -1 ? sanitizeUtmValue(row[utmMediumIdx]) : null;
      const utmTerm = utmTermIdx !== -1 ? sanitizeUtmValue(row[utmTermIdx]) : null;
      const utmContent = utmContentIdx !== -1 ? sanitizeUtmValue(row[utmContentIdx]) : null;
      const rowDate = dataIdx !== -1 ? parseDate(row[dataIdx]) : null;

      const txId = txIdx >= 0 ? (row[txIdx] ?? "").trim() : "";

      // Reembolso/chargeback: conta cada linha (sem dedup), fora do emailMap.
      if (statusIdx !== -1 && isRefundBucket(classifyRefundStatus(row[statusIdx], true))) {
        reembolsoBruto += bruto;
        reembolsoLiquido += liquido;
        vendasReembolsadas += 1;
        if (txId) refundedTxIds.add(txId);
        continue;
      }

      // Camada 1: só deduplicamos aqui retries do gateway (mesmo
      // transactionId, quando a coluna está mapeada). Sem txId, a chave
      // inclui o índice da linha.
      //
      // ⚠️ SUPERSEDIDO em parte (Story 41.12, decisão R5-1 do dono,
      // 2026-10-02): a Story 28.4 dizia que "recompras do mesmo cliente
      // (mesmo email/valor) contam como vendas separadas, em vez de colapsar
      // por email". Para o MESMO PRODUTO isso deixou de valer — a mesma
      // pessoa não compra duas vezes o mesmo produto (camada 2, a regra do
      // Debriefing), decidida mais abaixo sobre a planilha inteira por
      // `decidirCamada2DasPlanilhas`. Produtos diferentes da mesma pessoa
      // (ingresso + bump) seguem contando separados.
      //
      // Story 18.51a: o produto entra na chave por txId em TODAS as etapas
      // (antes só "sales"). No mesmo pedido, ingresso e order bumps
      // compartilham o transactionId — sem o produto na chave, o retry-guard
      // descartava o bump (undercount de vendas/faturamento na Paga). Com o
      // produto, um retry REAL (mesmo tx + mesmo produto) segue deduplicado,
      // mas order bump (produto diferente) conta como venda separada.
      if (txId) anyUsedTxId = true; else anyUsedEmail = true;
      // productName original (case preservado) da linha, quando a coluna está
      // mapeada. Usado na dedupKey (por produto) e pra classificar captação
      // vs order bump.
      const productNameRaw = productIdx !== -1 ? (row[productIdx] ?? "").trim() : "";
      const product = productIdx !== -1 ? productNameRaw.toLowerCase() : "";
      const dedupKey = txId
        ? `${spreadsheet.id}|tx|${txId}${product ? `|${product}` : ""}`
        : `${spreadsheet.id}|row|${rowIndex}`;

      // Retry do gateway (mesmo txId já visto) → ignora a duplicata exata.
      if (txId && emailMap.has(dedupKey)) continue;

      validRowsForSheet += 1;
      emailMap.set(dedupKey, { bruto, liquido, forma, canal, utmSource, utmMedium, utmTerm, utmContent, lastDate: rowDate, txId, email, product: productNameRaw, ref: refDaLinha(spreadsheet.id, rowIndex) });
    }

    debugCounters.spreadsheetsLoaded.push({
      id: spreadsheet.id,
      name: spreadsheet.spreadsheetName,
      totalRows: rows.length,
      validRows: validRowsForSheet,
    });
  }

  // Suprime warning se nenhuma planilha tinha mapping de data (var é
  // declarada pra documentar a intenção, mesmo se não usada hoje).
  void anyHasDateFilter;

  // Remove das vendas a linha "paid" cujo id foi reembolsado (a compra
  // reembolsada não é receita realizada).
  if (refundedTxIds.size > 0) {
    for (const [key, entry] of emailMap) {
      if (entry.txId && refundedTxIds.has(entry.txId)) emailMap.delete(key);
    }
  }

  // Story 41.12 — camada 2. As vendas manuais entram no universo (depois das
  // planilhas: a planilha vence por vir antes) — todas as da etapa, sem o
  // recorte de `days`, pela mesma razão das linhas da planilha. A manual
  // reembolsada fica fora (REL-001), como na réplica `sales-daily-sync`:
  // senão ela ocupava a vaga só no card.
  const incluiManuais = deveIncluirVendasManuais(stageType, requestedSubtypes);
  const manuaisDaEtapa = incluiManuais
    ? await db
        .select({
          id: manualSales.id,
          value: manualSales.value,
          saleDate: manualSales.saleDate,
          email: manualSales.customerEmail,
          product: manualSales.product,
        })
        .from(manualSales)
        .where(and(eq(manualSales.stageId, stageId), isNull(manualSales.refundedAt)))
    : [];
  const decisaoCamada2 = decidirCamada2DasPlanilhas(
    planilhasParaCamada2,
    parseNumber,
    manuaisDaEtapa.map((m) => ({
      id: m.id,
      email: m.email,
      product: m.product,
      valor: Number(m.value) || 0,
      saleDate: m.saleDate ? new Date(m.saleDate) : null,
    })),
    { valeNaEtapa: camada2ValeNaEtapa(stageType) },
  );
  for (const entry of emailMap.values()) {
    if (decisaoCamada2.removidas.has(entry.ref)) entry.recompra = true;
  }
  /** Linhas da planilha que contam (sem as recompras da camada 2). */
  const linhasQueContam = [...emailMap.values()].filter((e) => !e.recompra);

  // Story 19.9 ext: soma vendas manuais (PIX direto) no agregado total.
  // Período = mesmo cutoff usado pra planilha (days param). Sem days =
  // sem filtro temporal (pega todas).
  //
  // Ver `deveIncluirVendasManuais`: a manual conta uma vez, no subtype
  // principal da etapa.
  const manualCutoff = args.days
    ? new Date(Date.now() - args.days * 24 * 60 * 60 * 1000)
    : null;
  const manualRows: VendaManualDaEtapa[] = incluiManuais
    ? await db
        .select({
          id: manualSales.id,
          value: manualSales.value,
          saleDate: manualSales.saleDate,
          email: manualSales.customerEmail,
          product: manualSales.product,
          sellerName: manualSales.sellerName,
        })
        .from(manualSales)
        // REL-001 (41.12): reembolsada não conta — o mesmo critério do
        // universo da camada 2 acima e da réplica `sales-daily-sync`.
        .where(
          manualCutoff
            ? and(
                eq(manualSales.stageId, stageId),
                isNull(manualSales.refundedAt),
                gte(manualSales.saleDate, manualCutoff),
              )
            : and(eq(manualSales.stageId, stageId), isNull(manualSales.refundedAt)),
        )
    : [];
  // Story 41.12 — venda manual que repete o produto de uma compra anterior da
  // mesma pessoa (na planilha ou em outra manual) não conta nem soma.
  const manualRecompra = manualRows.map((mr) => decisaoCamada2.removidas.has(refDaManual(mr.id)));

  return {
    spreadsheets,
    fontesComFalha,
    orderBumpSet,
    isOrderBump,
    classificacao,
    tipoDoProdutoNaVenda,
    emailMap,
    planilhasParaCamada2,
    reembolsoBruto,
    reembolsoLiquido,
    vendasReembolsadas,
    debugCounters,
    anyUsedTxId,
    anyUsedEmail,
    decisaoCamada2,
    linhasQueContam,
    manualRows,
    manualRecompra,
    semLinhaDePlanilha: emailMap.size === 0 && vendasReembolsadas === 0,
  };
}

/** Uma captura única: a compra de captação (não order bump) que vale para o e-mail. */
export interface CapturaUnica {
  bruto: number;
  lastDate: Date | null;
  utmSource: string | null;
  /** Veio de venda manual (PIX na mão do vendedor), não da plataforma. */
  manual?: boolean;
}

/** Os ingressos únicos fechados: o que o `sales-data` devolve em `ingressosUnicos*`. */
export interface IngressosUnicos {
  /** Uma captura por e-mail (a compra mais recente). */
  capturaByEmail: Map<string, CapturaUnica>;
  /** Venda manual sem e-mail: cada uma é um ingresso avulso. */
  capturaNoEmail: CapturaUnica[];
  ingressosUnicosByDay: Record<string, { pago: number; org: number; semTrack: number; manual: number }>;
  faturamentoUnicoByDay: Record<string, number>;
  faturamentoUnico: number;
  ingressosUnicos: number;
}

/**
 * Story 18.51a — ÚNICO = e-mails distintos que compraram produto de CAPTAÇÃO
 * (não order bump); por e-mail fica a compra mais recente → faturamento único
 * = o bruto dessa compra (recompra não soma).
 *
 * A ordem importa (empate de data: a primeira vista fica) e é a do handler:
 * as linhas da planilha na ordem do `emailMap`, depois as manuais. A recompra
 * da camada 2 (Story 41.12) segue disputando o único — por isso a entrada não
 * olha `recompra`: ingressos/faturamento únicos e a série única por dia não
 * mudam com a camada 2.
 */
export function fecharIngressosUnicos(
  linhas: Iterable<{ email: string; bruto: number; lastDate: Date | null; utmSource: string | null; product: string }>,
  manuais: readonly { email: string | null; value: string; saleDate: Date | null; product: string | null }[],
  isOrderBump: (product: string) => boolean,
): IngressosUnicos {
  // Único = uma captura por e-mail (a compra mais recente). Sem e-mail
  // (manual sem e-mail) não colapsa → cada venda é 1 ingresso avulso, mantido
  // numa lista à parte (evita chave sintética que poderia colidir com um
  // customerEmail literal).
  const capturaByEmail = new Map<string, CapturaUnica>();
  const capturaNoEmail: CapturaUnica[] = [];
  const considerCaptura = (
    email: string,
    bruto: number,
    lastDate: Date | null,
    utmSource: string | null,
    manual = false,
  ) => {
    if (!email) {
      capturaNoEmail.push({ bruto, lastDate, utmSource, manual });
      return;
    }
    const cur = capturaByEmail.get(email);
    const newer = !cur || (lastDate != null && (cur.lastDate == null || lastDate > cur.lastDate));
    if (newer) capturaByEmail.set(email, { bruto, lastDate, utmSource, manual });
  };

  for (const entry of linhas) {
    if (!isOrderBump(entry.product)) considerCaptura(entry.email, entry.bruto, entry.lastDate, entry.utmSource);
  }
  // Manuais (PIX): único como captação (salvo se product = order bump). Sem
  // utm_source → a manual tem bucket próprio no fechamento.
  for (const mr of manuais) {
    const val = Number(mr.value) || 0;
    const dt = mr.saleDate ? new Date(mr.saleDate) : null;
    const prod = (mr.product ?? "").trim();
    if (!isOrderBump(prod)) considerCaptura((mr.email ?? "").trim().toLowerCase(), val, dt, null, true);
  }

  // Fecha o único: faturamento único + recortes por dia (e-mail dedup + avulsos).
  const ingressosUnicosByDay: Record<string, { pago: number; org: number; semTrack: number; manual: number }> = {};
  const faturamentoUnicoByDay: Record<string, number> = {};
  let faturamentoUnico = 0;
  for (const c of [...capturaByEmail.values(), ...capturaNoEmail]) {
    faturamentoUnico += c.bruto;
    if (c.lastDate) {
      const k = dayKeyOf(c.lastDate);
      const fonte = classifyFonte(c.utmSource);
      const e = ingressosUnicosByDay[k] ?? { pago: 0, org: 0, semTrack: 0, manual: 0 };
      // Manual tem bucket próprio; o resto vem da classificação por UTM.
      if (c.manual) e.manual += 1;
      else if (fonte === "Pago") e.pago += 1;
      else if (fonte === "Sem Track") e.semTrack += 1;
      else e.org += 1;
      ingressosUnicosByDay[k] = e;
      faturamentoUnicoByDay[k] = (faturamentoUnicoByDay[k] ?? 0) + c.bruto;
    }
  }
  return {
    capturaByEmail,
    capturaNoEmail,
    ingressosUnicosByDay,
    faturamentoUnicoByDay,
    faturamentoUnico,
    ingressosUnicos: capturaByEmail.size + capturaNoEmail.length,
  };
}

/** Um comprador único da etapa, para casar com a pesquisa. O e-mail NÃO sai da API. */
export interface CompradorUnicoDaEtapa {
  /** E-mail normalizado (minúsculas, sem espaços nas pontas), ou `""` (manual sem e-mail). */
  email: string;
  /** O dia do ingresso único (`dayKeyOf` da compra mais recente), ou `null` sem data. */
  dia: string | null;
  /** O bucket da coluna: `manual` não aparece em "Ingressos únicos" (pago + org + semTrack). */
  origem: "pago" | "org" | "semTrack" | "manual";
}

export interface CompradoresUnicosDaEtapa {
  /** Quantas fontes de venda a etapa tem (planilhas do subtype ou a Kiwify). */
  fontes: number;
  /** Quantas delas lançaram erro na leitura. */
  fontesComFalha: number;
  /** Os compradores únicos, um por e-mail, mais os avulsos sem e-mail. */
  compradores: CompradorUnicoDaEtapa[];
  /** O mesmo `ingressosUnicosByDay` que o `sales-data` devolve para a etapa. */
  ingressosUnicosByDay: Record<string, { pago: number; org: number; semTrack: number; manual: number }>;
}

/**
 * Story 18.105 — os compradores únicos da etapa: a MESMA conta da coluna
 * "Ingressos únicos" (`sales-data`), mesma fonte, mesmo `days`, mesmas
 * exclusões, mesmo dia (`dayKeyOf`), mesma saída antecipada. Só a API usa a
 * lista com e-mail; a rota de faixas devolve apenas contagens.
 */
export async function compradoresUnicosDaEtapa(
  db: Database,
  args: { projectId: string; stageId: string; stageType: string; subtypes: string[]; days?: number },
): Promise<CompradoresUnicosDaEtapa> {
  const vendas = await lerVendasDaEtapa(db, args);
  if (!vendas) return { fontes: 0, fontesComFalha: 0, compradores: [], ingressosUnicosByDay: {} };
  const base = { fontes: vendas.spreadsheets.length, fontesComFalha: vendas.fontesComFalha };
  // A saída antecipada do `sales-data`: sem linha de planilha, a coluna fica vazia.
  if (vendas.semLinhaDePlanilha) return { ...base, compradores: [], ingressosUnicosByDay: {} };

  const unicos = fecharIngressosUnicos(vendas.emailMap.values(), vendas.manualRows, vendas.isOrderBump);
  const origemDa = (c: CapturaUnica): CompradorUnicoDaEtapa["origem"] => {
    if (c.manual) return "manual";
    const fonte = classifyFonte(c.utmSource);
    return fonte === "Pago" ? "pago" : fonte === "Sem Track" ? "semTrack" : "org";
  };
  const compradores: CompradorUnicoDaEtapa[] = [
    ...[...unicos.capturaByEmail].map(([email, c]) => ({
      email,
      dia: c.lastDate ? dayKeyOf(c.lastDate) : null,
      origem: origemDa(c),
    })),
    ...unicos.capturaNoEmail.map((c) => ({
      email: "",
      dia: c.lastDate ? dayKeyOf(c.lastDate) : null,
      origem: origemDa(c),
    })),
  ];
  return { ...base, compradores, ingressosUnicosByDay: unicos.ingressosUnicosByDay };
}

// ============================================================
// ROUTE
// ============================================================

export default fp(async function stageSalesDataRoutes(fastify) {
  /**
   * Story 28.7: Adapter de cache de nomes Meta. Encapsula leitura/escrita do
   * `meta_entity_names_cache` com TTL aplicado. Retornado pra cada `(projectId,
   * entityType)` — o `resolveEntityNames` chama load/save sem saber de Drizzle.
   */
  function makeMetaNamesCacheAdapter(
    projectId: string,
    entityType: MetaEntityType,
  ): ResolveEntityNamesCacheAdapter {
    return {
      async loadCached(ids: string[]) {
        if (ids.length === 0) return [];
        const cutoff = new Date(Date.now() - META_NAMES_CACHE_TTL_MS);
        const rows = await fastify.db
          .select({
            entityId: metaEntityNamesCache.entityId,
            entityName: metaEntityNamesCache.entityName,
          })
          .from(metaEntityNamesCache)
          .where(
            and(
              eq(metaEntityNamesCache.projectId, projectId),
              eq(metaEntityNamesCache.entityType, entityType),
              inArray(metaEntityNamesCache.entityId, ids),
              gte(metaEntityNamesCache.lastSyncedAt, cutoff),
            ),
          );
        return rows;
      },
      async saveToCache(entries) {
        if (entries.length === 0) return;
        await fastify.db
          .insert(metaEntityNamesCache)
          .values(
            entries.map((e) => ({
              projectId,
              entityType,
              entityId: e.entityId,
              entityName: e.entityName,
              lastSyncedAt: new Date(),
            })),
          )
          .onConflictDoUpdate({
            target: [
              metaEntityNamesCache.projectId,
              metaEntityNamesCache.entityType,
              metaEntityNamesCache.entityId,
            ],
            set: {
              entityName: sql`EXCLUDED.entity_name`,
              lastSyncedAt: sql`EXCLUDED.last_synced_at`,
            },
          });
      },
    };
  }

  /**
   * Story 28.7: pega o access token Meta do projeto. Retorna null se projeto
   * não tem conta Meta vinculada — caller deve degradar gracefully (sem
   * resolver names, fallback id puro).
   */
  async function getProjectMetaToken(projectId: string): Promise<string | null> {
    const [link] = await fastify.db
      .select({ accountId: metaAdsAccountProjects.accountId })
      .from(metaAdsAccountProjects)
      .where(eq(metaAdsAccountProjects.projectId, projectId))
      .limit(1);
    if (!link) return null;
    const [account] = await fastify.db
      .select()
      .from(metaAdsAccounts)
      .where(eq(metaAdsAccounts.id, link.accountId))
      .limit(1);
    if (!account) return null;
    try {
      return decryptAccountToken(account.accessTokenEncrypted, account.accessTokenIv);
    } catch {
      return null;
    }
  }

  async function getProjectAccess(projectId: string, userId: string, userRole: string) {
    if (userRole === "guest") {
      const [member] = await fastify.db
        .select({ projectId: projectMembers.projectId })
        .from(projectMembers)
        .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)))
        .limit(1);
      if (!member) return null;
    }
    const [project] = await fastify.db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);
    return project ?? null;
  }

  // GET /api/projects/:projectId/funnels/:funnelId/stages/:stageId/sales-data
  fastify.get(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/sales-data",
    async (request, reply) => {
      const params = paramsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const query = querySchema.safeParse(request.query);
      if (!query.success) return reply.code(400).send({ error: "Query inválida" });

      const project = await getProjectAccess(params.data.projectId, request.userId, request.userRole);
      if (!project) return reply.code(404).send({ error: "Projeto não encontrado" });

      const [stage] = await fastify.db
        .select({ id: funnelStages.id, stageType: funnelStages.stageType })
        .from(funnelStages)
        .innerJoin(funnels, eq(funnels.id, funnelStages.funnelId))
        .where(
          and(
            eq(funnelStages.id, params.data.stageId),
            eq(funnelStages.funnelId, params.data.funnelId),
            eq(funnels.projectId, params.data.projectId)
          )
        )
        .limit(1);

      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      if (!temDashboardDeVendas(stage.stageType)) {
        return { ...EMPTY_RESPONSE, semDados: true };
      }

      // Story 18.105: a leitura das fontes (planilha do subtype ou Kiwify), o
      // recorte de `days`, o reembolso, o retry por transactionId, a camada 2
      // e as vendas manuais saíram para `lerVendasDaEtapa` (acima), que a rota
      // `…/lead-scoring/faixas-por-dia` também usa: uma conta só de "Ingressos
      // únicos". Sem nada para o subtype (nem fonte, nem manual) → vazio.
      const requestedSubtypes = parseSubtypes(query.data.subtype);
      const vendas = await lerVendasDaEtapa(fastify.db, {
        projectId: params.data.projectId,
        stageId: params.data.stageId,
        stageType: stage.stageType,
        subtypes: requestedSubtypes,
        days: query.data.days,
      });
      if (!vendas) return { ...EMPTY_RESPONSE, semDados: true };
      const {
        orderBumpSet,
        isOrderBump,
        classificacao,
        tipoDoProdutoNaVenda,
        emailMap,
        planilhasParaCamada2,
        reembolsoBruto,
        reembolsoLiquido,
        vendasReembolsadas,
        debugCounters,
        anyUsedTxId,
        anyUsedEmail,
        decisaoCamada2,
        linhasQueContam,
        manualRows,
        manualRecompra,
      } = vendas;

      if (vendas.semLinhaDePlanilha) {
        return {
          ...EMPTY_RESPONSE,
          semDados: false,
          dedupPessoaProduto: resumoDedupPessoaProduto(decisaoCamada2, planilhasParaCamada2.length, {
            linhas: 0,
            valor: 0,
          }),
        };
      }

      let totalBruto = 0;
      let totalLiquido = 0;
      let vendasValidasPlanilha = 0;
      const canalMap = new Map<string, { vendas: number; bruto: number; liquido: number }>();
      const formaMap = new Map<string, { vendas: number; bruto: number; liquido: number }>();
      const utmSourceMap = new Map<string, { vendas: number; bruto: number; liquido: number }>();
      /** Fontes que são vendedor de venda manual — a tela as separa das UTMs. */
      const fontesManuais = new Set<string>();
      const utmMediumMap = new Map<string, { vendas: number; bruto: number; liquido: number }>();
      const utmTermMap = new Map<string, { vendas: number; bruto: number; liquido: number }>();
      const utmContentMap = new Map<string, { vendas: number; bruto: number; liquido: number }>();
      // Story 18.48: ingressos (vendas dedup) por dia × origem. Mesma dedup do
      // total (emailMap) → soma bate com totalVendas da planilha. Origem por
      // classifyFonte(utm_source); dia pela lastDate da entrada deduplicada.
      /**
       * Venda manual tem bucket PRÓPRIO, separado de "sem track".
       *
       * Antes ela caía em "sem track", e isso misturava duas coisas opostas:
       * "perdemos o rastreio desta venda" e "esta venda nunca teve UTM porque
       * foi PIX na mão de um vendedor". O time lia o número inflado e ia
       * procurar erro de tag que não existia — foi o caso do bbe-pr2, onde 2
       * vendas sem UTM viravam 4 na tela.
       */
      const ingressosByDay: Record<string, { pago: number; org: number; semTrack: number; manual: number }> = {};
      const addIngresso = (date: Date | null, fonte: "Pago" | "Orgânico" | "Sem Track" | "Manual") => {
        if (!date) return;
        const y = date.getFullYear();
        const m = String(date.getMonth() + 1).padStart(2, "0");
        const d = String(date.getDate()).padStart(2, "0");
        const key = `${y}-${m}-${d}`;
        const e = ingressosByDay[key] ?? { pago: 0, org: 0, semTrack: 0, manual: 0 };
        if (fonte === "Pago") e.pago += 1;
        else if (fonte === "Sem Track") e.semTrack += 1;
        else if (fonte === "Manual") e.manual += 1;
        else e.org += 1;
        ingressosByDay[key] = e;
      };

      /**
       * Na etapa de VENDAS, uma venda é um COMPRADOR (1 por e-mail).
       *
       * O order bump chega numa linha própria, e cada linha contava como venda:
       * a fz-m3-set-26 mostrava 54 vendas para 47 compradores (21/09/2026). Só
       * as CONTAGENS mudam — o faturamento soma todas as linhas da pessoa. A
       * análise de produto e de order bump, mais abaixo, segue lendo as linhas
       * separadas do `emailMap`, que é do que ela precisa.
       *
       * Só na etapa de Vendas: na Captação Paga o "total" por linha é
       * proposital e o único já existe à parte (`ingressosUnicos`, 18.51a).
       */
      const porComprador = stage.stageType === "sales";
      /**
       * Story 41.13 — onde os produtos da etapa estão CLASSIFICADOS, cada
       * produto que ancora conta uma venda por comprador.
       *
       * Sem classificação não dá para confiar no produto da linha (na
       * `fz-m3-set-26` a coluna mapeada como produto trazia o preço), e aí a
       * regra segue sendo 1 venda por e-mail — o que mantém intacta toda etapa
       * que ninguém classificou. Quais papéis ancoram é a mesma decisão da
       * 18.68 (`tiposQueAncoram`), que o Debriefing já usa: nada de uma segunda
       * resposta para "o que é uma venda".
       */
      const ancoras = classificacao.temClassificacao
        ? tiposQueAncoram(
            linhasQueContam.map(
              (l) => ({ tipo: tipoDoProdutoNaVenda(l.product) }) as LinhaDeVenda,
            ),
          )
        : null;
      // Story 41.12 — a camada 2 roda ANTES de `juntarPorComprador`: a recompra
      // do mesmo produto sai do dinheiro; o bump (outro produto) segue somando.
      const vendasContadas = porComprador
        ? juntarPorComprador(
            linhasQueContam,
            ancoras
              ? {
                  ancora: (v) => ancoras.has(tipoDoProdutoNaVenda(v.product)),
                  produto: (v) => v.product.trim().toLowerCase(),
                }
              : undefined,
          )
        : linhasQueContam;

      // Story 18.95: o diário soma nos MESMOS pontos que o card (este laço e o
      // das manuais, abaixo) — Σ dias + sem data = card por construção.
      const diarioDeVendas = criarDiarioDeVendas();

      for (const { bruto, liquido, forma, canal, utmSource, utmMedium, utmTerm, utmContent, lastDate } of vendasContadas) {
        vendasValidasPlanilha += 1;
        totalBruto += bruto;
        totalLiquido += liquido;
        addIngresso(lastDate, classifyFonte(utmSource)); // Story 18.48
        diarioDeVendas.somar(lastDate, classifyFonte(utmSource), bruto);

        const canalEntry = canalMap.get(canal) ?? { vendas: 0, bruto: 0, liquido: 0 };
        canalEntry.vendas += 1;
        canalEntry.bruto += bruto;
        canalEntry.liquido += liquido;
        canalMap.set(canal, canalEntry);

        const formaEntry = formaMap.get(forma) ?? { vendas: 0, bruto: 0, liquido: 0 };
        formaEntry.vendas += 1;
        formaEntry.bruto += bruto;
        formaEntry.liquido += liquido;
        formaMap.set(forma, formaEntry);

        const fonte = classifyFonte(utmSource);
        const utmEntry = utmSourceMap.get(fonte) ?? { vendas: 0, bruto: 0, liquido: 0 };
        utmEntry.vendas += 1;
        utmEntry.bruto += bruto;
        utmEntry.liquido += liquido;
        utmSourceMap.set(fonte, utmEntry);

        const mediumKey = utmMedium ?? "Não informado";
        const mediumEntry = utmMediumMap.get(mediumKey) ?? { vendas: 0, bruto: 0, liquido: 0 };
        mediumEntry.vendas += 1;
        mediumEntry.bruto += bruto;
        mediumEntry.liquido += liquido;
        utmMediumMap.set(mediumKey, mediumEntry);

        const termKey = utmTerm ?? "Não informado";
        const termEntry = utmTermMap.get(termKey) ?? { vendas: 0, bruto: 0, liquido: 0 };
        termEntry.vendas += 1;
        termEntry.bruto += bruto;
        termEntry.liquido += liquido;
        utmTermMap.set(termKey, termEntry);

        const contentKey = utmContent ?? "Não informado";
        const contentEntry = utmContentMap.get(contentKey) ?? { vendas: 0, bruto: 0, liquido: 0 };
        contentEntry.vendas += 1;
        contentEntry.bruto += bruto;
        contentEntry.liquido += liquido;
        utmContentMap.set(contentKey, contentEntry);
      }

      const totalVendasPlanilha = vendasValidasPlanilha;
      const totalBrutoPlanilha = totalBruto;
      const totalLiquidoPlanilha = totalLiquido;

      // Story 19.9 ext: as vendas manuais (PIX direto) do período — `manualRows`
      // e `manualRecompra` — vêm de `lerVendasDaEtapa`, com o mesmo cutoff de
      // `days` da planilha e sem as reembolsadas. A manual conta uma vez, no
      // subtype principal da etapa (`deveIncluirVendasManuais`).
      // Mesma regra para a venda manual: quem já comprou pela planilha (ou já
      // tem outra manual) não vira uma venda a mais — o valor entra, a pessoa
      // não. Sem e-mail, cada manual segue sendo uma venda.
      const compradoresDaPlanilha = new Set(vendasContadas.map((v) => v.email.trim().toLowerCase()));
      const manuaisVistos = new Set<string>();
      // Story 41.12 — venda manual que repete o produto de uma compra anterior da
      // mesma pessoa (na planilha ou em outra manual) não conta nem soma.
      const manuaisQueContam = manualRows.filter((_, i) => !manualRecompra[i]);
      const manualConta = manualRows.map((mr, i) => {
        if (manualRecompra[i]) return false;
        const e = (mr.email ?? "").trim().toLowerCase();
        if (!porComprador || !e) return true;
        if (compradoresDaPlanilha.has(e) || manuaisVistos.has(e)) return false;
        manuaisVistos.add(e);
        return true;
      });
      const manualVendas = manualConta.filter(Boolean).length;
      const manualBruto = manuaisQueContam.reduce((s, r) => s + (Number(r.value) || 0), 0);
      // A origem de uma venda manual é QUEM VENDEU — é a única atribuição
      // verdadeira que ela tem. Entra no mapa de fontes com o nome do vendedor,
      // em vez de engrossar "sem track" (ver comentário em `ingressosByDay`).
      const LABEL_MANUAL_SEM_VENDEDOR = "Venda manual";
      manualRows.forEach((mr, i) => {
        if (manualRecompra[i]) return;
        if (manualConta[i]) addIngresso(mr.saleDate ? new Date(mr.saleDate) : null, "Manual");

        const vendedor = (mr.sellerName ?? "").trim() || LABEL_MANUAL_SEM_VENDEDOR;
        const bruto = Number(mr.value) || 0;
        diarioDeVendas.somar(mr.saleDate ? new Date(mr.saleDate) : null, "Manual", bruto, manualConta[i]);
        const entry = utmSourceMap.get(vendedor) ?? { vendas: 0, bruto: 0, liquido: 0 };
        if (manualConta[i]) entry.vendas += 1;
        entry.bruto += bruto;
        // PIX direto não tem taxa de plataforma: bruto e líquido são o mesmo.
        entry.liquido += bruto;
        utmSourceMap.set(vendedor, entry);
        fontesManuais.add(vendedor);
      });

      const totalVendas = totalVendasPlanilha + manualVendas;
      const totalBrutoCombined = totalBrutoPlanilha + manualBruto;
      const totalLiquidoCombined = totalLiquidoPlanilha + manualBruto; // PIX direto sem fee
      totalBruto = totalBrutoCombined;
      totalLiquido = totalLiquidoCombined;

      // ===== Story 18.51a: métricas ÚNICAS vs TOTAIS (etapa Paga) =====
      // ÚNICO = e-mails distintos que compraram produto de CAPTAÇÃO (não order
      //   bump), a compra mais recente por e-mail — fechado por
      //   `fecharIngressosUnicos` (Story 18.105), que a rota de faixas por dia
      //   também usa.
      // TOTAL = todas as vendas (todos produtos, sem dedup e-mail) — já refletido
      //   em totalVendas/totalBruto e no ingressosByDay (Story 18.48). Aqui
      //   derivamos os recortes por dia e por produto que o front (18.51b/c) usa.

      // Ingressos por produto (TOTAIS — todas as linhas) pro tooltip de 18.51b.
      // Chave case-insensitive (mesma dedup do wizard de order bumps), preservando
      // o rótulo original pra exibição.
      const ingressosPorProdutoMap = new Map<string, { name: string; count: number; bruto: number; isOrderBump: boolean }>();
      const faturamentoTotalByDay: Record<string, number> = {};
      const addProduto = (label: string, bruto: number, bump: boolean) => {
        const key = label.toLowerCase();
        const pp = ingressosPorProdutoMap.get(key) ?? { name: label, count: 0, bruto: 0, isOrderBump: bump };
        pp.count += 1;
        pp.bruto += bruto;
        ingressosPorProdutoMap.set(key, pp);
      };

      /**
       * Stories 18.66/18.67 — as linhas que alimentam a análise de order bump.
       *
       * Montadas AQUI, no mesmo laço que já produz `ingressosPorProduto`, e não
       * num segundo passe: dois laços com filtros próprios divergiriam na
       * primeira mudança de regra, e o card passaria a contradizer o tooltip de
       * produtos logo ao lado.
       */
      const linhasDeVenda: LinhaDeVenda[] = [];

      for (const entry of emailMap.values()) {
        const bump = isOrderBump(entry.product);
        // Story 41.12 — a recompra não soma no total nem por produto, mas segue
        // disputando o "único" (por e-mail): ingressos/faturamento únicos e a
        // série única por dia não mudam com a camada 2. O único é fechado
        // abaixo, por `fecharIngressosUnicos`, sobre TODAS as linhas.
        if (entry.recompra) continue;
        linhasDeVenda.push({
          email: entry.email.trim().toLowerCase(),
          tipo: tipoDoProdutoNaVenda(entry.product),
          // O nome vai junto do tipo: é por ele que `transacaoAgrupa` sabe se
          // o `transactionId` da planilha é do PEDIDO ou da LINHA.
          produto: entry.product,
          bruto: entry.bruto,
          // Story 18.68: a data é o que forma o checkout. Sem ela, a análise
          // não sai — e não cai de volta para agrupar por comprador.
          data: entry.lastDate,
          transacaoId: entry.txId || null,
          utmSource: entry.utmSource,
          utmTerm: entry.utmTerm,
        });
        addProduto(entry.product || "(sem produto)", entry.bruto, bump);
        if (entry.lastDate) {
          const k = dayKeyOf(entry.lastDate);
          faturamentoTotalByDay[k] = (faturamentoTotalByDay[k] ?? 0) + entry.bruto;
        }
      }

      // Manuais (PIX): totais sempre; único como captação (salvo se product =
      // order bump). Sem utm_source → origem "Sem Track".
      const MANUAL_PRODUCT_LABEL = "(Venda manual)";
      for (const [i, mr] of manualRows.entries()) {
        const val = Number(mr.value) || 0;
        const dt = mr.saleDate ? new Date(mr.saleDate) : null;
        const prod = (mr.product ?? "").trim();
        const bump = isOrderBump(prod);
        // A manual recompra também segue disputando o único (fechado abaixo).
        if (manualRecompra[i]) continue;
        // Venda manual (PIX) não tem UTM — cai em "Sem Track", que é o que ela
        // é. Deixá-la fora subestimaria o faturamento total e a soma do AC5 da
        // 18.67 não fecharia.
        linhasDeVenda.push({
          email: (mr.email ?? "").trim().toLowerCase(),
          tipo: tipoDoProdutoNaVenda(prod),
          produto: prod,
          bruto: val,
          data: dt,
          transacaoId: null,
          utmSource: null,
          utmTerm: null,
        });
        addProduto(prod || MANUAL_PRODUCT_LABEL, val, bump);
        if (dt) faturamentoTotalByDay[dayKeyOf(dt)] = (faturamentoTotalByDay[dayKeyOf(dt)] ?? 0) + val;
      }

      // Fecha o único: faturamento único + recortes por dia (e-mail dedup + avulsos).
      // As linhas na ordem do `emailMap` (recompras incluídas), depois as
      // manuais — a mesma ordem em que o handler as considerava.
      const {
        ingressosUnicosByDay,
        faturamentoUnicoByDay,
        faturamentoUnico,
        ingressosUnicos,
      } = fecharIngressosUnicos(emailMap.values(), manualRows, isOrderBump);
      const ingressosTotais = totalVendas;

      /**
       * Ingressos de verdade — não linhas de planilha.
       *
       * Quem compra 3 ingressos gera UMA linha, e contar linhas subestima o
       * público do evento. A contagem oficial vem da própria Kiwify: produto do
       * tipo `event` traz os lotes com `issued_tickets`.
       *
       * Não é derivado de preço de propósito. Este evento tem nove lotes (797,
       * 997, 1097 e versões com desconto), então dividir o valor por um preço
       * único erraria na maioria das vendas — a divisão só acertaria quem
       * comprou pelo lote escolhido como referência.
       *
       * `null` quando a etapa não tem conferência configurada: aí não há de
       * onde tirar o número, e repetir o total de vendas fingindo ser contagem
       * de ingresso é o erro que isto existe para corrigir.
       */
      const ingressos = await ingressosDoEvento(
        fastify.db,
        params.data.projectId,
        params.data.stageId,
      );
      const ingressosReais = ingressos?.total ?? null;
      /**
       * A quebra por LOTE — quais ingressos saíram.
       *
       * A planilha de vendas não tem isso: a venda da Kiwify não diz de qual
       * lote é o ingresso, e uma compra de três chega como uma linha só. O
       * número por lote só existe no produto, em `issued_tickets`.
       */
      const lotesDeIngresso = ingressos?.lotes ?? [];
      const faturamentoTotal = totalBruto;
      const ingressosPorProduto = Array.from(ingressosPorProdutoMap.values())
        .map((v) => ({ produto: v.name, count: v.count, bruto: v.bruto, isOrderBump: v.isOrderBump }))
        .sort((a, b) => b.count - a.count);
      // ingressosTotaisByDay == ingressosByDay (todas as vendas por dia×origem).

      // Calcular ticket médio por origem (Pago/Orgânico/Sem Track)
      const utmSourceArray = Array.from(utmSourceMap.entries());
      const pagoData = utmSourceArray.find(([fonte]) => fonte === "Pago")?.[1];
      const organicoData = utmSourceArray.find(([fonte]) => fonte === "Orgânico")?.[1];
      const semTrackData = utmSourceArray.find(([fonte]) => fonte === "Sem Track")?.[1];

      const ticketMedioPago = pagoData && pagoData.vendas > 0 ? pagoData.bruto / pagoData.vendas : 0;
      const ticketMedioOrganico = organicoData && organicoData.vendas > 0 ? organicoData.bruto / organicoData.vendas : 0;
      const ticketMedioSemTrack = semTrackData && semTrackData.vendas > 0 ? semTrackData.bruto / semTrackData.vendas : 0;

      // ROAS/CPV devem refletir SÓ o tráfego pago (meta-ads/google-ads) — vendas
      // orgânicas e sem-track não foram geradas pelo spend e inflavam o ROAS.
      // Vendas manuais (PIX) não têm utm_source → ficam fora do bucket Pago.
      const faturamentoPago = pagoData?.bruto ?? 0;
      const vendasPago = pagoData?.vendas ?? 0;

      // Story 28.7: resolve utm_medium + utm_term (ambos carregam adset_id no
      // padrão Loyola) e utm_content (ad_id) em nomes via cache persistente +
      // batch Meta API. Graceful: sem conta Meta vinculada OU resolve falha,
      // ids viram fallback no name (caller detecta via `id === name`).
      //
      // Otimização: utm_medium e utm_term costumam ter overlap (mesmo adset_id),
      // mas chamamos separado por clareza — o cache deduplica entre keys da
      // tabela, então não há request Meta duplicado.
      const mediumIds = Array.from(utmMediumMap.keys()).filter((k) => k !== "Não informado");
      const termIds = Array.from(utmTermMap.keys()).filter((k) => k !== "Não informado");
      const contentIds = Array.from(utmContentMap.keys()).filter((k) => k !== "Não informado");
      const metaToken = await getProjectMetaToken(params.data.projectId);
      let mediumNames = new Map<string, string>();
      let termNames = new Map<string, string>();
      let contentNames = new Map<string, string>();
      if (metaToken && (mediumIds.length > 0 || termIds.length > 0 || contentIds.length > 0)) {
        const adsetAdapter = makeMetaNamesCacheAdapter(params.data.projectId, "adset");
        const adAdapter = makeMetaNamesCacheAdapter(params.data.projectId, "ad");
        // Nome de adset/ad é COSMÉTICO — orçamento de 4s. Quando a Meta está em
        // rate limit, o cooldown global do fetchMeta segurava esta resolução por
        // minutos e o dashboard inteiro ficava "carregando" (vendas, LPs, daily).
        // Estourou o orçamento → segue com os ids crus; o front já trata
        // (badge "Adset #id") e a resolução em andamento ainda popula o cache
        // pro próximo load.
        const resolution = Promise.all([
          mediumIds.length > 0
            ? resolveEntityNames(mediumIds, metaToken, adsetAdapter)
            : Promise.resolve(new Map<string, string>()),
          termIds.length > 0
            ? resolveEntityNames(termIds, metaToken, adsetAdapter)
            : Promise.resolve(new Map<string, string>()),
          contentIds.length > 0
            ? resolveEntityNames(contentIds, metaToken, adAdapter)
            : Promise.resolve(new Map<string, string>()),
        ]).catch(() => null);
        const NAMES_BUDGET_MS = 4_000;
        const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), NAMES_BUDGET_MS));
        const resolved = await Promise.race([resolution, timeout]);
        if (resolved) {
          mediumNames = resolved[0];
          termNames = resolved[1];
          contentNames = resolved[2];
        } else {
          request.log.warn("[sales-data] resolução de nomes estourou o orçamento — servindo ids crus");
        }
      }

      // Story 18.32 AC2 + Story 18.35: Group by adset_name with smart fallback for unresolved IDs
      // Same pattern as stage-creative-performance.ts: aggregate by name, not ID
      type MediumGroup = { name: string; ids: string[]; vendas: number; bruto: number; liquido: number };
      const mediumByName = new Map<string, MediumGroup>();

      // Helper: detect Meta numeric IDs (15+ digits) vs. textual UTMs
      const isMetaNumericId = (value: string): boolean => /^\d{15,}$/.test(value.trim());

      for (const [mediumId, metrics] of utmMediumMap.entries()) {
        // Story 18.35 AC2: Smart fallback - "[Unresolved] ID" for numeric Meta IDs that failed to resolve
        let adsetName = mediumNames.get(mediumId);
        if (!adsetName) {
          if (isMetaNumericId(mediumId)) {
            adsetName = `[Unresolved] ${mediumId}`;
          } else {
            adsetName = mediumId;
          }
        }
        adsetName = adsetName.trim() || "(sem nome)";

        let group = mediumByName.get(adsetName);
        if (!group) {
          group = { name: adsetName, ids: [], vendas: 0, bruto: 0, liquido: 0 };
          mediumByName.set(adsetName, group);
        }
        group.ids.push(mediumId);
        group.vendas += metrics.vendas;
        group.bruto += metrics.bruto;
        group.liquido += metrics.liquido;
      }
      const porUtmMediumGrouped = Array.from(mediumByName.values())
        .map(({ name, vendas, bruto, liquido }) => ({ medium: name, name, vendas, bruto, liquido }))
        .sort((a, b) => b.vendas - a.vendas);

      // Story 18.32 AC3 + Story 18.35: Group by ad_name with smart fallback for unresolved IDs
      type ContentGroup = { name: string; ids: string[]; vendas: number; bruto: number; liquido: number };
      const contentByName = new Map<string, ContentGroup>();

      for (const [contentId, metrics] of utmContentMap.entries()) {
        // Story 18.35 AC2: Smart fallback - "[Unresolved] ID" for numeric Meta IDs that failed to resolve
        let adName = contentNames.get(contentId);
        if (!adName) {
          if (isMetaNumericId(contentId)) {
            adName = `[Unresolved] ${contentId}`;
          } else {
            adName = contentId;
          }
        }
        adName = adName.trim() || "(sem nome)";

        let group = contentByName.get(adName);
        if (!group) {
          group = { name: adName, ids: [], vendas: 0, bruto: 0, liquido: 0 };
          contentByName.set(adName, group);
        }
        group.ids.push(contentId);
        group.vendas += metrics.vendas;
        group.bruto += metrics.bruto;
        group.liquido += metrics.liquido;
      }
      const porUtmContentGrouped = Array.from(contentByName.values())
        .map(({ name, vendas, bruto, liquido }) => ({ content: name, name, vendas, bruto, liquido }))
        .sort((a, b) => b.vendas - a.vendas);

      return {
        totalVendas,
        faturamentoBruto: totalBruto,
        faturamentoLiquido: totalLiquido,
        reembolsoBruto,
        reembolsoLiquido,
        vendasReembolsadas,
        ticketMedioBruto: totalVendas > 0 ? totalBruto / totalVendas : 0,
        ticketMedioLiquido: totalVendas > 0 ? totalLiquido / totalVendas : 0,
        // Story 19.9 ext: breakdown pro tooltip — quanto veio da planilha vs manual
        breakdown: {
          spreadsheet: {
            vendas: totalVendasPlanilha,
            // Linhas da planilha (cada order bump é uma). Na etapa de Vendas
            // difere de `vendas`, que conta compradores — o tooltip mostra os dois.
            linhas: linhasQueContam.length,
            bruto: totalBrutoPlanilha,
            liquido: totalLiquidoPlanilha,
          },
          manual: {
            vendas: manualVendas,
            linhas: manuaisQueContam.length,
            bruto: manualBruto,
            liquido: manualBruto,
          },
        },
        ticketMedioPago,
        ticketMedioOrganico,
        ticketMedioSemTrack,
        faturamentoPago,
        vendasPago,
        ingressosByDay, // Story 18.48: contagem de vendas (dedup) por dia × origem
        diarioDeVendas: diarioDeVendas.resultado(), // Story 18.95
        // Story 18.51a: métricas únicas (captação dedup e-mail) vs totais.
        ingressosUnicos,
        ingressosTotais,
        faturamentoUnico,
        faturamentoTotal,
        ingressosUnicosByDay,
        ingressosTotaisByDay: ingressosByDay,
        faturamentoUnicoByDay,
        faturamentoTotalByDay,
        ingressosPorProduto,
        // Story 18.66 — o card de representatividade do order bump.
        orderBump: resumirOrderBump(linhasDeVenda, orderBumpSet.size > 0),
        // Story 18.67 — a tabela de conversão de bump e AOV por público.
        publicos: tabelaPorPublico(linhasDeVenda),
        // Story 41.12 (AC8) — o que a camada 2 tirou do período. ADITIVO.
        dedupPessoaProduto: resumoDedupPessoaProduto(decisaoCamada2, planilhasParaCamada2.length, {
          linhas:
            [...emailMap.values()].filter((e) => e.recompra).length +
            manualRecompra.filter(Boolean).length,
          valor:
            [...emailMap.values()].reduce((s, e) => s + (e.recompra ? e.bruto : 0), 0) +
            manualRows.reduce((s, r, i) => s + (manualRecompra[i] ? Number(r.value) || 0 : 0), 0),
        }),

        porCanal: Array.from(canalMap.entries())
          .map(([canal, v]) => ({ canal, ...v }))
          .sort((a, b) => b.vendas - a.vendas),
        porFormaPagamento: Array.from(formaMap.entries())
          .map(([forma, v]) => ({ forma, ...v }))
          .sort((a, b) => b.vendas - a.vendas),
        /** Ingressos do evento (Kiwify), contando compras múltiplas. */
        ingressosReais,
        /** Quais ingressos saíram, lote a lote. Vazio quando não é evento. */
        lotesDeIngresso,
        porUtmSource: Array.from(utmSourceMap.entries())
          // `manual: true` diz que aquela linha é um vendedor, não uma UTM — a
          // tela usa isso para rotular sem ter de adivinhar pelo nome.
          .map(([fonte, v]) => ({ fonte, ...v, manual: fontesManuais.has(fonte) }))
          .sort((a, b) => b.vendas - a.vendas),
        porUtmMedium: porUtmMediumGrouped,
        porUtmTerm: Array.from(utmTermMap.entries())
          .map(([term, v]) => ({ term, name: termNames.get(term) ?? term, ...v }))
          .sort((a, b) => b.vendas - a.vendas),
        porUtmContent: porUtmContentGrouped,
        semDados: false,
        // Story 28.4: debug counters só quando ?debug=1
        ...(query.data.debug
          ? {
              debug: {
                ...debugCounters,
                uniqueDedupeKeys: emailMap.size,
                dedupeStrategy: (anyUsedTxId && anyUsedEmail
                  ? "mixed"
                  : anyUsedTxId
                  ? "transactionId"
                  : "email") as "email" | "transactionId" | "mixed",
              },
            }
          : {}),
      };
    }
  );

  // GET /api/projects/:projectId/funnels/:funnelId/stages/:stageId/sales-conversion
  // Cruza compradores entre planilhas capture e main_product da mesma etapa.
  // Retorna: count por categoria, cross (intersecção de emails) e taxa.
  fastify.get(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/sales-conversion",
    async (request, reply) => {
      const params = paramsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const project = await getProjectAccess(params.data.projectId, request.userId, request.userRole);
      if (!project) return reply.code(404).send({ error: "Projeto não encontrado" });

      const empty = {
        captureBuyers: 0,
        mainBuyers: 0,
        crossBuyers: 0,
        captureRevenue: 0,
        mainRevenue: 0,
        crossRevenue: 0,
        conversionRate: 0,
        hasCapture: false,
        hasMain: false,
      };

      const [stage] = await fastify.db
        .select({ id: funnelStages.id })
        .from(funnelStages)
        .innerJoin(funnels, eq(funnels.id, funnelStages.funnelId))
        .where(
          and(
            eq(funnelStages.id, params.data.stageId),
            eq(funnelStages.funnelId, params.data.funnelId),
            eq(funnels.projectId, params.data.projectId)
          )
        )
        .limit(1);

      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      // A ÚNICA rota de venda que não troca de fonte com a Kiwify ligada.
      //
      // Ela cruza quem comprou a captação com quem comprou o produto principal
      // DA MESMA ETAPA, e para isso precisa saber de qual papel é cada venda —
      // o que aqui vem de em qual planilha ela está. O recorte da Kiwify é um
      // só (produtos + ofertas + janela), sem papel: colapsá-lo em uma fonte
      // deixava `mainSheets` (ou `captureSheets`) vazio e a tela dizia "falta
      // conectar a planilha de Produto Principal" com ela conectada, e 0% de
      // conversão. Enquanto a config não tiver produto por papel, a resposta
      // diz que não dá para cruzar — um motivo é melhor que um número falso.
      if (await aFonteEhKiwify(fastify.db, params.data.stageId)) {
        return { ...empty, fonteKiwify: true as const };
      }

      const sheets = await fastify.db
        .select()
        .from(stageSalesSpreadsheets)
        .where(eq(stageSalesSpreadsheets.stageId, params.data.stageId));

      const captureSheets = sheets.filter((s) => s.subtype === "capture");
      const mainSheets = sheets.filter((s) => s.subtype === "main_product");

      if (captureSheets.length === 0 && mainSheets.length === 0) {
        return empty;
      }

      async function buildBuyers(
        list: typeof sheets,
      ): Promise<Map<string, number>> {
        const result = new Map<string, number>();
        for (const sheet of list) {
          const mapping = sheet.columnMapping as { email: string; valorBruto?: string };
          let sheetData;
          try {
            // Sempre do Drive: a fonte Kiwify (que traria os dados em memória)
            // sai antes desta rota, no `aFonteEhKiwify` acima.
            sheetData = await readSheetData(sheet.spreadsheetId, sheet.sheetName);
          } catch {
            continue;
          }
          const { headers, rows } = sheetData;
          const emailIdx = headers.indexOf(mapping.email);
          const brutoIdx = mapping.valorBruto ? headers.indexOf(mapping.valorBruto) : -1;
          if (emailIdx === -1) continue;
          for (const row of rows) {
            const email = (row[emailIdx] ?? "").trim().toLowerCase();
            if (!email) continue;
            const valor = brutoIdx !== -1 ? parseNumber(row[brutoIdx] ?? "") : 0;
            result.set(email, (result.get(email) ?? 0) + valor);
          }
        }
        return result;
      }

      const captureBuyers = await buildBuyers(captureSheets);
      const mainBuyers = await buildBuyers(mainSheets);

      let crossBuyers = 0;
      let crossRevenue = 0;
      for (const email of captureBuyers.keys()) {
        if (mainBuyers.has(email)) {
          crossBuyers++;
          crossRevenue += mainBuyers.get(email) ?? 0;
        }
      }

      const captureRevenue = Array.from(captureBuyers.values()).reduce((a, b) => a + b, 0);
      const mainRevenue = Array.from(mainBuyers.values()).reduce((a, b) => a + b, 0);
      const conversionRate = captureBuyers.size > 0 ? (crossBuyers / captureBuyers.size) * 100 : 0;

      return {
        captureBuyers: captureBuyers.size,
        mainBuyers: mainBuyers.size,
        crossBuyers,
        captureRevenue,
        mainRevenue,
        crossRevenue,
        conversionRate,
        hasCapture: captureSheets.length > 0,
        hasMain: mainSheets.length > 0,
      };
    }
  );

  // GET /api/projects/:projectId/funnels/:funnelId/stages/:stageId/hot-cold-buyers
  // Retorna distribuição Hot/Cold/Outros dos compradores agrupando pelo utm_term
  // da planilha de stage-sales (subtype capture ou main_product). Dedupe por email
  // (1 comprador, mesmo que apareça em múltiplas linhas).
  fastify.get(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/hot-cold-buyers",
    async (request, reply) => {
      const params = paramsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const query = querySchema.safeParse(request.query);
      if (!query.success) return reply.code(400).send({ error: "Query inválida" });

      const project = await getProjectAccess(params.data.projectId, request.userId, request.userRole);
      if (!project) return reply.code(404).send({ error: "Projeto não encontrado" });

      const [stage] = await fastify.db
        .select({ id: funnelStages.id, stageType: funnelStages.stageType })
        .from(funnelStages)
        .innerJoin(funnels, eq(funnels.id, funnelStages.funnelId))
        .where(
          and(
            eq(funnelStages.id, params.data.stageId),
            eq(funnelStages.funnelId, params.data.funnelId),
            eq(funnels.projectId, params.data.projectId)
          )
        )
        .limit(1);

      const empty = {
        hot: 0,
        cold: 0,
        outros: 0,
        total: 0,
        items: { hot: [] as string[], cold: [] as string[], outros: [] as string[] },
        hasMapping: false as const,
        semDados: true as const,
      };

      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });
      if (!temDashboardDeVendas(stage.stageType)) return empty;

      const [spreadsheet] = await fontesDeVendaDaEtapa(
        fastify.db,
        params.data.projectId,
        params.data.stageId,
        await fastify.db
          .select()
          .from(stageSalesSpreadsheets)
          .where(
            and(
              eq(stageSalesSpreadsheets.stageId, params.data.stageId),
              eq(stageSalesSpreadsheets.subtype, query.data.subtype)
            )
          )
          .limit(1),
        query.data.subtype,
      );

      if (!spreadsheet) return empty;

      const mapping = spreadsheet.columnMapping as {
        email: string;
        dataVenda?: string;
        utm_term?: string;
      };

      if (!mapping.utm_term) {
        return { ...empty, hasMapping: false as const };
      }

      let sheetData;
      try {
        sheetData = spreadsheet.dados ?? (await readSheetData(spreadsheet.spreadsheetId, spreadsheet.sheetName));
      } catch {
        return { ...empty, hasMapping: true as const };
      }

      const { headers, rows } = sheetData;
      if (rows.length === 0) {
        return { ...empty, hasMapping: true as const, semDados: false as const };
      }

      function colIdx(fieldName: string | undefined): number {
        if (!fieldName) return -1;
        return headers.indexOf(fieldName);
      }

      const emailIdx = colIdx(mapping.email);
      const dataIdx = colIdx(mapping.dataVenda);
      const utmTermIdx = colIdx(mapping.utm_term);

      if (emailIdx === -1 || utmTermIdx === -1) {
        return { ...empty, hasMapping: true as const, semDados: false as const };
      }

      let cutoffDate: Date | null = null;
      if (query.data.days && dataIdx !== -1) {
        cutoffDate = new Date();
        cutoffDate.setDate(cutoffDate.getDate() - query.data.days);
      }

      // Dedup por email — 1 comprador único, mesmo que comprou várias vezes.
      // Usa a última utm_term observada (ordem natural do array de rows).
      const emailToTerm = new Map<string, string>();
      for (const row of rows) {
        const email = (row[emailIdx] ?? "").trim().toLowerCase();
        if (!email) continue;

        if (cutoffDate && dataIdx !== -1) {
          const dt = parseDate(row[dataIdx]);
          if (!dt || dt < cutoffDate) continue;
        }

        const term = (row[utmTermIdx] ?? "").trim();
        emailToTerm.set(email, term);
      }

      const result = {
        hot: 0,
        cold: 0,
        outros: 0,
        total: 0,
        items: { hot: [] as string[], cold: [] as string[], outros: [] as string[] },
        hasMapping: true as const,
        semDados: false as const,
      };

      for (const term of emailToTerm.values()) {
        const normalized = term.toLowerCase();
        let category: "hot" | "cold" | "outros";
        if (normalized.includes("hot")) category = "hot";
        else if (normalized.includes("cold")) category = "cold";
        else category = "outros";

        result[category]++;
        result.total++;

        if (term.length > 0 && result.items[category].length < 50) {
          if (!result.items[category].includes(term)) {
            result.items[category].push(term);
          }
        }
      }

      return result;
    }
  );

  // GET /api/projects/:projectId/funnels/:funnelId/stages/:stageId/sales-data-daily
  fastify.get(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/sales-data-daily",
    async (request, reply) => {
      const params = paramsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const query = querySchema.safeParse(request.query);
      if (!query.success) return reply.code(400).send({ error: "Query inválida" });

      const project = await getProjectAccess(params.data.projectId, request.userId, request.userRole);
      if (!project) return reply.code(404).send({ error: "Projeto não encontrado" });

      const [stage] = await fastify.db
        .select({ id: funnelStages.id, stageType: funnelStages.stageType })
        .from(funnelStages)
        .innerJoin(funnels, eq(funnels.id, funnelStages.funnelId))
        .where(
          and(
            eq(funnelStages.id, params.data.stageId),
            eq(funnelStages.funnelId, params.data.funnelId),
            eq(funnels.projectId, params.data.projectId)
          )
        )
        .limit(1);

      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      if (!temDashboardDeVendas(stage.stageType)) return { byDay: {} as Record<string, number>, semDados: true };

      const spreadsheets = await fontesDeVendaDaEtapa(
        fastify.db,
        params.data.projectId,
        params.data.stageId,
        await fastify.db
          .select()
          .from(stageSalesSpreadsheets)
          .where(
            and(
              eq(stageSalesSpreadsheets.stageId, params.data.stageId),
              eq(stageSalesSpreadsheets.subtype, query.data.subtype)
            )
          ),
        query.data.subtype,
      );

      if (spreadsheets.length === 0) return { byDay: {} as Record<string, number>, semDados: true };

      let cutoffDate: Date | null = null;
      if (query.data.days) {
        cutoffDate = new Date();
        cutoffDate.setDate(cutoffDate.getDate() - query.data.days);
      }

      // Faturamento por dia = soma do bruto das linhas na data da própria linha
      // (de TODAS as planilhas conectadas). Local date (não UTC) pra evitar
      // shift de vendas BRT pós-21h pro dia seguinte.
      //
      // Story 41.12 (R5-1): a recompra do MESMO produto pela mesma pessoa não
      // soma — a mesma decisão de sobrevivente do card (`sales-data`), tomada na
      // planilha inteira antes do recorte de `days`, para que o gráfico some o
      // mesmo que o card. Produtos diferentes da mesma pessoa seguem somando.
      const byDay: Record<string, number> = {};
      let counted = 0;

      const lidas: {
        spreadsheet: (typeof spreadsheets)[number];
        headers: string[];
        rows: string[][];
        mapping: {
          email: string;
          transactionId?: string;
          productName?: string;
          valorBruto?: string;
          dataVenda?: string;
          status?: string;
        };
      }[] = [];
      for (const spreadsheet of spreadsheets) {
        let sheetData;
        try {
          sheetData = spreadsheet.dados ?? (await readSheetData(spreadsheet.spreadsheetId, spreadsheet.sheetName));
        } catch {
          continue;
        }
        const mapping = spreadsheet.columnMapping as (typeof lidas)[number]["mapping"];
        lidas.push({ spreadsheet, headers: sheetData.headers, rows: sheetData.rows, mapping });
      }
      const decisaoCamada2 = decidirCamada2DasPlanilhas(
        lidas
          .filter((l) => l.rows.length > 0)
          .map((l) => ({
            chave: l.spreadsheet.id,
            nome: l.spreadsheet.sheetName,
            headers: l.headers,
            rows: l.rows,
            mapping: l.mapping,
          })),
        parseNumber,
        [],
        { valeNaEtapa: camada2ValeNaEtapa(stage.stageType) },
      );

      for (const { spreadsheet, headers, rows, mapping } of lidas) {
        if (rows.length === 0) continue;

        function colIdx(fieldName: string | undefined): number {
          if (!fieldName) return -1;
          return headers.indexOf(fieldName);
        }

        const emailIdx = colIdx(mapping.email);
        const txIdx = colIdx(mapping.transactionId);
        const brutoIdx = colIdx(mapping.valorBruto);
        const dataIdx = colIdx(mapping.dataVenda);
        const statusIdx = colIdx(mapping.status);

        if (dataIdx === -1) continue;

        // Pass 1: ids reembolsados → exclui tanto a linha refunded quanto a compra
        // "paid" pareada (mesmo id) da série de receita no tempo.
        const refundedTxIds = new Set<string>();
        if (statusIdx !== -1 && txIdx !== -1) {
          for (const row of rows) {
            if (isRefundBucket(classifyRefundStatus(row[statusIdx], true))) {
              const txId = (row[txIdx] ?? "").trim();
              if (txId) refundedTxIds.add(txId);
            }
          }
        }

      for (const [rowIndex, row] of rows.entries()) {
        const rowDate = parseDate(row[dataIdx]);
        if (!rowDate) continue;
        if (cutoffDate && rowDate < cutoffDate) continue;
        if (decisaoCamada2.removidas.has(refDaLinha(spreadsheet.id, rowIndex))) continue;

        // Mantém filtro de email vazio: linhas sem email são geralmente eventos
        // não-venda (boleto gerado, carrinho, etc) e poluiriam o faturamento.
        // Se o cliente quiser incluí-las, removemos o guard depois.
        if (emailIdx !== -1) {
          const email = (row[emailIdx] ?? "").trim();
          if (!email) continue;
        }

        // Reembolso/chargeback não entram na série de receita no tempo — nem a
        // linha refunded, nem a compra "paid" pareada (mesmo id).
        if (statusIdx !== -1) {
          if (isRefundBucket(classifyRefundStatus(row[statusIdx], true))) continue;
          if (txIdx !== -1) {
            const txId = (row[txIdx] ?? "").trim();
            if (txId && refundedTxIds.has(txId)) continue;
          }
        }

        const bruto = parseNumber(row[brutoIdx] ?? "");
        if (bruto <= 0) continue;

        const y = rowDate.getFullYear();
        const m = String(rowDate.getMonth() + 1).padStart(2, "0");
        const d = String(rowDate.getDate()).padStart(2, "0");
        const key = `${y}-${m}-${d}`;
        byDay[key] = (byDay[key] ?? 0) + bruto;
        counted++;
      }
      }

      if (counted === 0) return { byDay: {} as Record<string, number>, semDados: false };

      return { byDay, semDados: false };
    }
  );
});
