/**
 * Story 18.24: Endpoint para Desempenho de Criativos por Stage
 * GET /api/funnels/:funnelId/stages/:stageId/creative-performance
 *
 * Cruza Meta Ads Insights (spend/impressions/clicks/ad_name) com a planilha
 * de leads (utm_content → ad_id, utm_term, email) e a planilha de vendas
 * (email → faturamento) pra montar a tabela de desempenho por criativo.
 */

import { z } from "zod";
import { eq, and, inArray } from "drizzle-orm";
import fp from "fastify-plugin";
import {
  funnels,
  funnelStages,
  stageSalesSpreadsheets,
  publicMetricsCache,
  metaAdCreativesCache,
} from "../db/schema.js";
import { readSheetData } from "../services/google-sheets.js";
import { fetchAllAdInsights, fetchCampaignInsights } from "../services/meta-ads.js";
import { getAdEffectiveStatusFromDb } from "../services/meta-db-source.js";
import { getMetaAccountForProject } from "../services/traffic-analytics.js";
import {
  computeCreativeSalesMetrics,
  type CreativeSalesMetrics,
} from "../utils/creative-sales-metrics.js";
import { utmContentEfetivo, normalizeNumericId } from "../utils/utm-value.js";
import {
  chaveDoNomeSeUnico,
  nomesQueIdentificamUmCriativo,
  parseValorPlanilha,
} from "@loyola-x/shared";
import {
  classificarLinkDoCache,
  condicaoDoCacheDeCriativos,
  listasDaCura,
  type LinkDoAnuncio,
} from "../services/lp-do-anuncio.js";
import { avaliarCura, curarCacheDeLpEmSegundoPlano } from "../services/lp-cache-selfheal.js";
import { montarLpPorAnuncio } from "../utils/lp-por-anuncio.js";
import {
  CREATIVE_PERF_SCOPE,
  esquecerCreativePerformanceDaEtapa,
  impressaoDasCampanhas,
} from "../utils/cache-da-creative-performance.js";
import {
  atribuirVendasAosAnuncios,
  escolherPlanilhaDaVendaPorLp,
  estadoDaAtribuicao,
  subtiposDaVendaPorLp,
  type VendaPedida,
  type VendasPorLpDaEtapa,
} from "../utils/vendas-por-lp.js";
import { recortarLinhasPelaJanela } from "../utils/janela-das-linhas.js";
import { businessToday } from "../utils/sale-date.js";
import { buscarPlanilhasDeLeads, lerPlanilhasDeLeads } from "../utils/planilhas-de-leads.js";
import { postDoAnuncio, postDoGrupo } from "../utils/post-do-criativo.js";
import {
  COLUNAS_DAS_FAIXAS,
  contarFaixasDosUnicos,
  estadoDasFaixasPorLp,
  somarFaixasPorChave,
  type FaixasDaLinha,
  type FaixasPorLpDaEtapa,
} from "../utils/faixas-por-lp.js";
import { respostasComFaixaDaEtapa, type RespostasComFaixaDaEtapa } from "./lead-scoring.js";
import {
  chavesDeLeadsPagosPorAnuncio,
  chavesDeLeadsPagosPorNome,
  leadsPagosDoCriativo,
} from "../utils/leads-pagos-por-criativo.js";

/**
 * Story 18.83 (AC10) — versão da chave do cache de 2 h desta rota.
 *
 * `:v2` = payload com `pixelLeads` no lpBreakdown (18.81). `:v3` = payload com
 * `lpPorAnuncio` (a URL de cada anúncio). Sem trocar a chave, o cache servia a
 * resposta SEM URL por até 2 h depois do deploy — foi exatamente o que
 * aconteceu com o `pixelLeads` na 18.81. Exportada para o teste travar a versão.
 *
 * `:v4` (Story 18.85) = vendas, ingressos e leads recortados pela janela do
 * seletor. Sem subir, o cache serviria números sem janela por até 2 h.
 *
 * `:v5` (Story 18.89) = leads pagos, cada e-mail uma vez no criativo, também
 * nas etapas SEM planilha de vendas, e a lista `adIds` por criativo. Sem subir,
 * o cache serviria `leads: 0` (e sem `adIds`) por até 2 h depois do deploy.
 *
 * `:v6` (Story 18.97) = cada anúncio de `lpPorAnuncio` com `status` (Ativo/
 * Pausado da Meta). Sem subir, o cache serviria a coluna Status da tabela de
 * LPs em "—" por até 2 h depois do deploy.
 *
 * `:v7` (Story 18.100) = os leads por criativo saem de TODAS as planilhas
 * `leads` da etapa (layout comum, sem o prefixo `ag:` do Lead Form), não de
 * uma só. Sem subir, o cache serviria os leads de uma planilha só por até 2 h
 * depois do deploy.
 *
 * `:v8` (Story 18.102) = os leads por criativo contam também a linha cujo
 * `utm_content` é o NOME do anúncio (quando o nome identifica um grupo só).
 * Sem subir, o cache serviria o número só por ad_id (1 lead no `bbe-m1-out26`)
 * por até 2 h depois do deploy.
 *
 * `:v9` (Story 18.104) = a resposta ganha `vendasPorLp` (estado da atribuição
 * e o que ficou de fora), e a venda chega à LP também sem planilha de leads.
 * Sem subir, o cache serviria a resposta sem o campo (a tabela fica como era)
 * por até 2 h depois do deploy.
 *
 * `:v10` (Story 18.107) = a resposta ganha `faixasPorLp` e as contagens
 * `faixas` por anúncio e por LP×temperatura. Sem subir, o cache serviria a
 * resposta sem o campo, e as colunas de faixa mostrariam o aviso de API atrás
 * por até 2 h depois do deploy.
 *
 * A troca esfria também a tabela de Criativos (mesma entrada): a primeira
 * abertura depois do deploy paga a Meta ao vivo.
 */
export const VERSAO_DO_CACHE_CREATIVE_PERFORMANCE = "v10";

/**
 * Story 18.115: a venda do Produto Principal (`?venda=produto_principal`) tem
 * entrada própria; a de captação mantém a chave de antes (nenhum cache esfria).
 * As duas começam por `${stageId}:` — `esquecerCreativePerformanceDaEtapa`
 * apaga as duas quando uma planilha da etapa muda.
 *
 * Story 18.109: `campanhas` = os ids das campanhas APLICADAS (as da etapa ou,
 * sem elas, as do funil). Trocar as campanhas troca a chave, então a resposta
 * das antigas não é servida nem como fresca nem como vencida. O formato da
 * resposta não mudou: a versão fica em `v10`.
 */
export function chaveDoCacheCreativePerformance(
  stageId: string,
  days: number,
  venda: VendaPedida = "captacao",
  campanhas?: readonly string[],
): string {
  const daVenda = venda === "captacao" ? "" : `${venda}:`;
  const dasCampanhas = campanhas ? `:${impressaoDasCampanhas(campanhas)}` : "";
  return `${stageId}:${days}:${daVenda}${VERSAO_DO_CACHE_CREATIVE_PERFORMANCE}${dasCampanhas}`;
}

const paramsSchema = z.object({
  funnelId: z.string().uuid(),
  stageId: z.string().uuid(),
});

const querySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
  // refresh=1 ignora o cache e recomputa ao vivo (botão Atualizar).
  refresh: z.coerce.boolean().optional().default(false),
  // Story 18.115: de qual planilha sai a venda (ver `VendaPedida`).
  venda: z.enum(["captacao", "produto_principal"]).optional().default("captacao"),
});

// Cache DB-first (Story perf): este endpoint chama a Meta AO VIVO
// (fetchAllAdInsights + fetchCampaignInsights) + lê 2 planilhas por request —
// caro e lento a cada abertura do dash. Guardamos a resposta montada em
// public_metrics_cache e servimos instantâneo por CACHE_TTL. A 1ª abertura
// (ou refresh) paga; as próximas leem do banco. Zero mudança nos números.
// Story 18.104: o escopo mora com a invalidação (`cache-da-creative-performance.ts`).
// TTL longo: depois de semeado uma vez, o dash abre INSTANTÂNEO por 2h sem
// re-bater na Meta (o botão Atualizar força fresco na hora). Evita o "loading
// infinito" que vinha de recomputar ao vivo a cada abertura.
const CREATIVE_PERF_TTL_MS = 2 * 60 * 60 * 1000; // 2h
// Orçamento de tempo pras chamadas à Meta: sob rate limit elas retentam com
// backoff (até minutos) e o request ficava preso. Estourou → serve o cache
// vencido (se houver) e não trava o usuário.
const META_FETCH_BUDGET_MS = 25_000;

class MetaBudgetExceeded extends Error {
  constructor() {
    super("Meta fetch excedeu o orçamento de tempo");
    this.name = "MetaBudgetExceeded";
  }
}

function withBudget<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new MetaBudgetExceeded()), ms);
    p.then(
      (v) => { clearTimeout(t); resolve(v); },
      (e) => { clearTimeout(t); reject(e); },
    );
  });
}

interface CreativePerformanceResponse {
  /** Representante do grupo (`group.adIds[0]`) — link da Ads Library. */
  adId: string;
  /** Story 18.89: todos os ad_ids do criativo (mesmo Ad Name). */
  adIds: string[];
  adName: string;
  spend: number;
  impressions: number;
  clicks: number;
  leads: number;
  revenue: number;
  utmTerm: string | null;
  // Story 18.46: identificação de LP (AC3) e LP View real (AC4)
  campaignName: string | null;
  landingPageViews: number;
  // Story 18.55: Único/Total por criativo (só quando revenueSource=sale_content;
  // regras da 18.51a espelhadas em utils/creative-sales-metrics.ts)
  ingressosUnicos?: number;
  ingressosTotais?: number;
  revenueTotal?: number;
  revenueUnico?: number;
  // Story 18.61: estado atual do criativo na Meta, agregado por regra OR sobre
  // os ad_ids do grupo. "active" se ≥1 ad_id ACTIVE; "paused" se todos os ad_ids
  // conhecidos são não-ACTIVE; "unknown" quando nenhum ad_id tem status no cache.
  status?: "active" | "paused" | "unknown";
  // Story 18.61: adset_name distintos dos ad_ids ativos (tooltip). Só presente
  // quando status === "active".
  activeAdsets?: string[];
  // Story 18.65: retenção de vídeo (crus, somáveis) — 3s (video_view no actions)
  // e 75% (videoMetrics.p75). O front deriva Hook/Hold/Body Conv. a partir deles.
  videoViews3s?: number;
  videoViews75?: number;
  /**
   * Story 44.1 — 25% e 100%, já persistidos em `meta_ad_insights_daily.video_metrics`
   * (`extractVideoMetrics`, `meta-ads.ts:810`). O `p25` é o insumo da "conversão
   * do hook" (25% ÷ 3s); o `p100` fecha a curva de retenção.
   *
   * ⚠️ `undefined` ≠ `0`, de propósito. A Story 43.3 (QA-26) grava assim: campo
   * que a Meta não reportou some do jsonb, e é assim que o consumidor distingue
   * "não veio dado" de "ninguém assistiu". Somar `?? 0` no acumulador destruiria
   * a distinção — por isso o grupo só recebe valor quando ALGUM anúncio dele
   * tinha o campo.
   */
  videoViews25?: number;
  videoViews100?: number;
  /**
   * Link de prévia do criativo no Facebook (`/watch/?v=<video_id>`).
   *
   * Ausente quando o criativo não é vídeo (imagem/carrossel não têm essa URL)
   * ou quando o `video_id` ainda não está no cache. Cobertura medida no dg-pg04
   * em jul/2026: 298 de 412 ad_ids (72%).
   *
   * ⚠️ Um mesmo `ad_name` costuma ter vários `ad_id`, **cada um com um vídeo
   * diferente** — no dg-pg04, `adv11--ia--pg04--cap-ads-claude` tem 4 vídeos
   * distintos. Como a tabela agrupa por nome, o link aponta para o vídeo do
   * `ad_id` de **maior investimento** do grupo: é o mais representativo do que
   * o número da linha está medindo.
   */
  previewUrl?: string;
  /**
   * Story 18.88 — o post publicado do criativo (coluna Preview): Instagram,
   * depois Facebook, do ad_id de maior investimento entre os que têm link.
   * Ausente quando nenhum ad_id do grupo tem post no cache. Ver
   * `utils/post-do-criativo.ts`.
   */
  postUrl?: string;
}

/**
 * Story 18.46 (AC4): extrai Landing Page Views do array `actions` do Meta Ads.
 * Meta retorna `{ action_type: "landing_page_view", value: "123" }`.
 */
/**
 * Leads do PIXEL (`offsite_conversion.fb_pixel_lead`), não `lead` — este soma
 * formulário instantâneo da Meta junto. É a contagem da página que não tem
 * formulário próprio (a LPB do FZM3): sem planilha, o pixel é o único rastro.
 */
function parsePixelLeads(
  actions: { action_type: string; value: string }[] | undefined,
): number {
  const a = actions?.find((x) => x.action_type === "offsite_conversion.fb_pixel_lead");
  return a ? parseNumber(a.value) : 0;
}

function parseLandingPageViews(
  actions: { action_type: string; value: string }[] | undefined,
): number {
  if (!actions) return 0;
  const lpv = actions.find((a) => a.action_type === "landing_page_view");
  return lpv ? parseNumber(lpv.value) : 0;
}

/**
 * Story 18.59 (AC3/AC4): extrai Cliques no Link do array `actions` do Meta Ads.
 * Meta retorna `{ action_type: "link_click", value: "22" }`. Igual à seção de
 * LPs (que usa inline_link_clicks), o CTR/CPC dos criativos deve usar cliques
 * no link — `ad.clicks` (cliques totais: perfil, reações etc.) inflava o
 * denominador e distorcia o CTR vs Gerenciador de Anúncios.
 */
function parseLinkClicks(
  actions: { action_type: string; value: string }[] | undefined,
): number {
  if (!actions) return 0;
  const lc = actions.find((a) => a.action_type === "link_click");
  return lc ? parseNumber(lc.value) : 0;
}

/**
 * Story 18.65: extrai "Reproduções de vídeo de 3 segundos" do array `actions`.
 * A Meta expõe isso como `{ action_type: "video_view", value: "..." }` — o
 * `video_view` do Gerenciador é a métrica de 3-second video plays. Já vem no
 * `actions` buscado (fields inclui `actions`) — zero chamada nova à Meta.
 */
function parseVideo3sViews(
  actions: { action_type: string; value: string }[] | undefined,
): number {
  if (!actions) return 0;
  const v = actions.find((a) => a.action_type === "video_view");
  return v ? parseNumber(v.value) : 0;
}

function parseNumber(val: string | undefined): number {
  // Story 18.71 (achado): o corpo anterior trocava só a PRIMEIRA vírgula e
  // deixava o ponto de milhar, então "1.097,00" virava 1,097. Ver
  // `shared/src/numero-ptbr.ts`.
  return parseValorPlanilha(val);
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Espelho do helper do creative-revenue.ts: planilhas exportadas do Google
 * Sheets as vezes prefixam IDs numéricos com `_` (forçar texto). Limpa pra
 * cruzar com ad_id puro do Meta.
 */

/**
 * Story 18.50: extrai LP (lpX no nome → LPA se ausente, decisão Danilo) e
 * temperatura (hot/cold/unknown) do nome da campanha. É a MESMA regra usada
 * pelo corte de spend (lpBreakdown) e pela atribuição de vendas (via co= →
 * campanha do anúncio), garantindo que spend e faturamento batam por LP.
 */
function lpAndTempFromCampaignName(campaignName: string | null | undefined): {
  lpName: string;
  temperature: "hot" | "cold" | "unknown";
} {
  const cn = (campaignName || "").toLowerCase();
  const m = cn.match(/lp([a-z])/);
  const lpName = m ? `LP${m[1].toUpperCase()}` : "LPA";
  const temperature: "hot" | "cold" | "unknown" = cn.includes("hot")
    ? "hot"
    : cn.includes("cold")
      ? "cold"
      : "unknown";
  return { lpName, temperature };
}

export default fp(async function stageCreativePerformanceRoutes(fastify) {
  fastify.get<{
    Params: z.infer<typeof paramsSchema>;
    Querystring: z.infer<typeof querySchema>;
  }>(
    "/api/funnels/:funnelId/stages/:stageId/creative-performance",
    async (request, reply) => {
      const paramsResult = paramsSchema.safeParse(request.params);
      if (!paramsResult.success) {
        return reply.code(400).send({
          error: "Parametros invalidos",
          details: paramsResult.error.flatten().fieldErrors,
        });
      }
      const { funnelId, stageId } = paramsResult.data;

      const queryResult = querySchema.safeParse(request.query);
      if (!queryResult.success) {
        return reply.code(400).send({
          error: "Query invalida",
          details: queryResult.error.flatten().fieldErrors,
        });
      }
      const { days, refresh, venda } = queryResult.data;
      // Fora do try pra o catch (serve-stale-on-error) enxergar.
      let staleCached: { payload: unknown; computedAt: Date } | null = null;

      try {
        // 1. Valida stage dentro do funil + obtem projectId do funil
        const [stage] = await fastify.db
          .select({
            id: funnelStages.id,
            stageType: funnelStages.stageType,
            campaigns: funnelStages.campaigns,
          })
          .from(funnelStages)
          .where(
            and(eq(funnelStages.id, stageId), eq(funnelStages.funnelId, funnelId)),
          )
          .limit(1);

        if (!stage) {
          return reply.code(404).send({ error: "Stage nao encontrado" });
        }

        const [funnel] = await fastify.db
          .select({
            id: funnels.id,
            projectId: funnels.projectId,
            campaigns: funnels.campaigns,
          })
          .from(funnels)
          .where(eq(funnels.id, funnelId))
          .limit(1);

        if (!funnel) {
          return reply.code(404).send({ error: "Funil nao encontrado" });
        }

        // As campanhas aplicadas: as da etapa (override) ou, sem elas, as do
        // funil. Resolvidas ANTES do cache porque entram na chave (18.109).
        const stageCampaigns = stage.campaigns ?? [];
        const funnelCampaigns = funnel.campaigns ?? [];
        const usingStage = stageCampaigns.length > 0;
        const appliedCampaigns = usingStage ? stageCampaigns : funnelCampaigns;
        const campaignIdsForFetch = appliedCampaigns.map((c) => c.id);
        // Versão da chave: ver `VERSAO_DO_CACHE_CREATIVE_PERFORMANCE`.
        const cacheKey = chaveDoCacheCreativePerformance(stageId, days, venda, campaignIdsForFetch);

        // Cache DB-first: serve instantâneo se houver resposta fresca (< TTL) e
        // não for refresh. `staleCached` guarda a linha (mesmo vencida) pra usar
        // como fallback se a Meta travar/rate-limit — nunca deixar o dash preso.
        {
          const [cached] = await fastify.db
            .select({ payload: publicMetricsCache.payload, computedAt: publicMetricsCache.computedAt })
            .from(publicMetricsCache)
            .where(
              and(
                eq(publicMetricsCache.projectId, funnel.projectId),
                eq(publicMetricsCache.scope, CREATIVE_PERF_SCOPE),
                eq(publicMetricsCache.key, cacheKey),
              ),
            )
            .limit(1);
          if (cached) {
            staleCached = { payload: cached.payload, computedAt: cached.computedAt };
            if (!refresh && Date.now() - new Date(cached.computedAt).getTime() < CREATIVE_PERF_TTL_MS) {
              return reply.code(200).send({
                ...(cached.payload as Record<string, unknown>),
                _cache: { hit: true, computedAt: cached.computedAt },
              });
            }
          }
        }

        // 2. Meta Ads account ligado ao projeto
        const metaAccount = await getMetaAccountForProject(
          fastify.db,
          funnel.projectId,
        );

        // Sem conta Meta → response vazio (graceful)
        if (!metaAccount) {
          return reply.code(200).send({
            stageId,
            stageType: stage.stageType,
            days,
            creatives: [],
            summary: { totalSpend: 0, totalLeads: 0, totalRevenue: 0 },
          });
        }

        // 3. Fetch insights filtrado por campaign IDs.
        // Sem filtro => fetchAllAdInsights traria a conta Meta inteira (bug
        // original: tabela mostrava ads de outros lancamentos).

        // Sem campanhas configuradas em nenhum nivel -> resposta vazia.
        // Evita o pior caso (puxar TODOS os ads da conta).
        if (campaignIdsForFetch.length === 0) {
          return reply.code(200).send({
            stageId,
            stageType: stage.stageType,
            days,
            creatives: [],
            summary: { totalSpend: 0, totalLeads: 0, totalRevenue: 0 },
            appliedFilter: { source: "none" as const, campaigns: [] },
          });
        }

        const filteredAds = await withBudget(
          fetchAllAdInsights(
            metaAccount.metaAccountId,
            metaAccount.accessToken,
            days,
            campaignIdsForFetch,
          ),
          META_FETCH_BUDGET_MS,
        );

        // 4. Planilhas de leads e vendas do stage (mesmo padrao do creative-revenue).
        // Story 18.100 (AC7): TODAS as planilhas `leads` da etapa, em
        // `created_at, id` — antes era `.limit(1)` sem ordem, e a segunda
        // planilha (o Lead Form da Meta) ficava de fora.
        const planilhasDeLeads = await buscarPlanilhasDeLeads(fastify.db, stageId);
        const leadsSheet = planilhasDeLeads.length > 0;

        // Story 18.115: a planilha de venda é a que a tela pediu — `capture`
        // (padrão) ou o Produto Principal (`main_product`, tabela de LPs da
        // etapa de Vendas). A atribuição abaixo é a mesma para as duas.
        const subtiposDaVenda = subtiposDaVendaPorLp(venda);
        const salesSheet = escolherPlanilhaDaVendaPorLp(
          await fastify.db
            .select()
            .from(stageSalesSpreadsheets)
            .where(
              and(
                eq(stageSalesSpreadsheets.stageId, stageId),
                inArray(stageSalesSpreadsheets.subtype, [...subtiposDaVenda]),
              ),
            ),
          venda,
        );

        // 5. Indices de adId → leads/revenue/utmTerm. Vazios quando nao ha
        // planilhas — nesse caso retornamos so spend/impressions/clicks do Meta.
        const leadsByAdId = new Map<
          string,
          { count: number; emails: Set<string>; utmTermCounts: Map<string, number> }
        >();
        const revenueByAdId = new Map<string, number>();
        // Story 18.89: ad_id → chaves (e-mail) dos leads PAGOS — a coluna Leads.
        // O `count` acima segue contando todas as linhas (só diagnóstico).
        let chavesPagasPorAnuncio = new Map<string, Set<string>>();
        // Story 18.49: rastreia de onde veio o revenue (co= da venda vs email do lead)
        let revenueSource: "sale_content" | "lead_email" | "none" = "none";
        // Story 18.55: Único/Total por criativo — preenchido só no modo sale_content
        let creativeSaleMetrics: CreativeSalesMetrics | null = null;

        // Story 18.50: vendas/faturamento por LP×temperatura, atribuídas via
        // co= da venda → campanha do anúncio (mesma fonte de LP que o spend).
        const salesByLp = new Map<string, { vendas: number; faturamento: number }>();
        // Story 18.60: Ing. Únicos/Totais + Fat. Único/Total por LP×temperatura,
        // agregados dos mapas por ad_id da 18.55. Populado logo após
        // computeCreativeSalesMetrics (mesma cadeia adId → campanha → LP).
        const salesUniqueByLp = new Map<
          string,
          { ingressosUnicos: number; ingressosTotais: number; revenueUnico: number; revenueTotal: number }
        >();
        // Story 18.50: mapa ad_id → campaign_name (dos insights do Meta) pra
        // herdar a LP da venda a partir do co=. Vendas cujo co= não casa com
        // anúncio do stage (orgânico/recuperação) ficam de fora naturalmente.
        const campaignByAdId = new Map<string, string>();
        // Story 18.83 (AC4): a MESMA venda dedupada do 18.50, guardada por
        // anúncio em vez de por rótulo — a tabela de LPs agrupa por URL no web.
        // Mesmo universo: só `ad_id` das campanhas da etapa (`campaignByAdId`).
        const vendasPorAnuncio = new Map<string, { vendas: number; faturamento: number }>();
        for (const ad of filteredAds) {
          const aid = normalizeNumericId(ad.ad_id || "");
          if (aid && ad.campaign_name && !campaignByAdId.has(aid)) {
            campaignByAdId.set(aid, ad.campaign_name);
          }
        }

        // Story 18.89 (AC3): os leads saem da aba de leads e NÃO dependem da
        // planilha de vendas. Antes este bloco exigia as duas (`leadsSheet &&
        // salesSheet`) e a etapa sem `stage_sales_spreadsheets` capture — 11
        // de 20 medidas em 19/10/2026 — devolvia `leads: 0` em todo criativo.
        // O que depende de venda (faturamento, ingressos, LP) segue guardado
        // pelos próprios `if (salesData && …)` abaixo.
        //
        // Story 18.104 (AC8): as duas leituras são independentes. Antes era um
        // `Promise.all` dentro de `if (leadsSheet)`: sem planilha de leads, ou
        // com a de leads falhando, a venda nem era lida e a tabela de LPs
        // mostrava 0 venda em toda LP, sem dizer por quê.
        // Story 18.107 (AC2): na Captação Paga, as respostas do Lead Scoring da
        // etapa, com a faixa da Dados diários. A leitura começa aqui, junto com
        // as planilhas, e só é aguardada depois da atribuição das vendas. Nunca
        // rejeita: falha vira `erro` (o estado `falha_pesquisa`, AC5).
        const ehPaga = stage.stageType === "paid";
        const leituraDaPesquisa: Promise<RespostasComFaixaDaEtapa | null> = ehPaga
          ? respostasComFaixaDaEtapa(fastify.db, stageId, funnel.projectId).catch(
              (erro: unknown): RespostasComFaixaDaEtapa => ({ configurado: true, erro }),
            )
          : Promise.resolve(null);

        const [leituraLeads, leituraVendas] = await Promise.allSettled([
          leadsSheet ? lerPlanilhasDeLeads(planilhasDeLeads) : Promise.resolve(null),
          salesSheet
            ? readSheetData(salesSheet.spreadsheetId, salesSheet.sheetName)
            : Promise.resolve(null),
        ]);
        if (leituraLeads.status === "rejected") {
          fastify.log.warn(
            { err: leituraLeads.reason },
            "creative-performance: falha lendo a planilha de leads — seguindo com leads=0",
          );
        }
        if (leituraVendas.status === "rejected") {
          fastify.log.warn(
            { err: leituraVendas.reason },
            "creative-performance: falha lendo a planilha de vendas — vendas por LP em \"—\"",
          );
        }
        const leadsData = leituraLeads.status === "fulfilled" ? leituraLeads.value : null;
        const salesData = leituraVendas.status === "fulfilled" ? leituraVendas.value : null;

        const salesMapping = salesData && salesSheet ? (salesSheet.columnMapping as {
          email: string;
          transactionId?: string;
          valorBruto?: string;
          valorLiquido?: string;
          utm_content?: string;
          // Story 18.55: produto (order bump) e data (compra mais recente)
          productName?: string;
          dataVenda?: string;
        }) : null;

        function findCol(headers: string[], name: string | undefined): number {
          if (!name) return -1;
          const normalized = name.trim().toLowerCase();
          return headers.findIndex(
            (h) => h.trim().toLowerCase() === normalized,
          );
        }

        const saleEmailIdx = salesMapping ? findCol(salesData!.headers, salesMapping.email) : -1;
        const saleBrutoIdx = salesMapping ? findCol(salesData!.headers, salesMapping.valorBruto) : -1;
        const saleLiquidoIdx = salesMapping ? findCol(salesData!.headers, salesMapping.valorLiquido) : -1;
        const saleUtmContentIdx = salesMapping ? findCol(salesData!.headers, salesMapping.utm_content) : -1;
        const saleTxIdx = salesMapping ? findCol(salesData!.headers, salesMapping.transactionId) : -1;
        // Story 18.55: colunas de produto (order bump) e data da venda
        const saleProductIdx = salesMapping ? findCol(salesData!.headers, salesMapping.productName) : -1;
        const saleDataIdx = salesMapping ? findCol(salesData!.headers, salesMapping.dataVenda) : -1;

        // Story 18.85 (AC1/AC3): vendas, ingressos e leads no MESMO período
        // do investimento ao lado — `inicioDaJanela(days, hoje)` no fuso do
        // negócio. As LINHAS são recortadas antes de qualquer contagem
        // (inclusive do `computeCreativeSalesMetrics`): como a janela termina
        // hoje, a compra mais recente de quem comprou no período está no
        // período, e o Único não muda de dono. Coluna de data não mapeada ou
        // ausente do cabeçalho → sem recorte (PO-04).
        const hoje = businessToday();
        const vendasNaJanela = salesData
          ? recortarLinhasPelaJanela(salesData.rows, saleDataIdx, days, hoje)
          : null;

        // 5a-bis. Story 18.49: atribuição DIRETA de revenue pelo `co=`
        // (utm_content) da própria VENDA → ad_id → ad_name. Resolve
        // Faturamento/ROAS zerados na Paga: o comprador frequentemente NÃO é
        // um lead popup, então o cruzamento por email do lead (5a/5b) falhava
        // e o revenue caía pra 0. Quando há `co=` na venda, esta fonte
        // SUBSTITUI o cruzamento por email (evita dupla contagem). Sem `co=`,
        // mantém o fallback legacy.
        //
        // Story 18.104: a regra (dedup, recompra, valor ≤ 0 fora) mora em
        // `atribuirVendasAosAnuncios`, que também conta o que ficou de fora
        // (AC4/AC5). O estado diz à tabela de LPs se o 0 é zero (AC3).
        let revenueFromSaleContent = false;
        const vendasPorLp: VendasPorLpDaEtapa = {
          estado: estadoDaAtribuicao({
            temPlanilha: !!salesSheet,
            leu: !!salesData,
            indiceUtmContent: saleUtmContentIdx,
          }),
          semValor: 0,
          semAnuncio: 0,
        };
        if (salesData && salesMapping && saleUtmContentIdx !== -1) {
          const atribuidas = atribuirVendasAosAnuncios(
            vendasNaJanela!.linhas,
            {
              utmContent: saleUtmContentIdx,
              email: saleEmailIdx,
              bruto: saleBrutoIdx,
              liquido: saleLiquidoIdx,
              tx: saleTxIdx,
            },
            (adId) => campaignByAdId.has(adId),
          );
          vendasPorLp.semValor = atribuidas.semValor;
          vendasPorLp.semAnuncio = atribuidas.semAnuncio;
          // Story 18.50/18.83: a mesma venda por anúncio (tabela por URL) e
          // por LP×temperatura do nome da campanha (`lpBreakdown`).
          for (const [adId, v] of atribuidas.porAnuncio) {
            vendasPorAnuncio.set(adId, v);
            const { lpName, temperature } = lpAndTempFromCampaignName(campaignByAdId.get(adId));
            const key = `${lpName}__${temperature}`;
            const agg = salesByLp.get(key) ?? { vendas: 0, faturamento: 0 };
            agg.vendas += v.vendas;
            agg.faturamento += v.faturamento;
            salesByLp.set(key, agg);
          }

          // Story 18.55: Único/Total por criativo (regras 18.51a).
          creativeSaleMetrics = computeCreativeSalesMetrics(
            vendasNaJanela!.linhas,
            {
              utmContent: saleUtmContentIdx,
              email: saleEmailIdx,
              bruto: saleBrutoIdx,
              liquido: saleLiquidoIdx,
              tx: saleTxIdx,
              product: saleProductIdx,
              date: saleDataIdx,
            },
            (salesSheet?.orderBumpProducts as string[] | null | undefined) ?? [],
          );
          // AC1: revenue legado = Fat. Total. Vs 18.49: recompra deixa de
          // acumular no último ad (last-write) — cada compra fica no
          // criativo do próprio co=. Total do stage inalterado.
          for (const [adId, v] of creativeSaleMetrics.revenueTotalByAdId) {
            revenueByAdId.set(adId, v);
          }
          // Story 18.60: agrega os 4 mapas por ad_id (18.55) em LP×temperatura,
          // reusando a mesma cadeia adId → campanha → LP da atribuição acima.
          // O ÚNICO já foi resolvido a 1 adId por email em
          // computeCreativeSalesMetrics, então somar por LP não duplica.
          const addUniqueToLp = (
            adIdMap: Map<string, number>,
            field: "ingressosUnicos" | "ingressosTotais" | "revenueUnico" | "revenueTotal",
          ) => {
            for (const [adId, val] of adIdMap) {
              const campaignName = campaignByAdId.get(adId);
              if (!campaignName) continue;
              const { lpName, temperature } = lpAndTempFromCampaignName(campaignName);
              const key = `${lpName}__${temperature}`;
              const agg = salesUniqueByLp.get(key) ?? {
                ingressosUnicos: 0,
                ingressosTotais: 0,
                revenueUnico: 0,
                revenueTotal: 0,
              };
              agg[field] += val;
              salesUniqueByLp.set(key, agg);
            }
          };
          addUniqueToLp(creativeSaleMetrics.ingressosTotaisByAdId, "ingressosTotais");
          addUniqueToLp(creativeSaleMetrics.ingressosUnicosByAdId, "ingressosUnicos");
          addUniqueToLp(creativeSaleMetrics.revenueTotalByAdId, "revenueTotal");
          addUniqueToLp(creativeSaleMetrics.revenueUnicoByAdId, "revenueUnico");
          revenueFromSaleContent = true;
          revenueSource = "sale_content";
        }

        // Story 18.107 (AC1, AC2, AC5): faixas por LP na Captação Paga. As
        // pessoas são os únicos do "Ing. Únicos" (`adIdDoUnicoPorEmail`, a MESMA
        // decisão de `computeCreativeSalesMetrics`), no anúncio do `co=` da
        // captura que os fez únicos; o universo de anúncios é o do
        // `addUniqueToLp` (`campaignByAdId`).
        const pesquisaDaEtapa = await leituraDaPesquisa;
        if (pesquisaDaEtapa && "erro" in pesquisaDaEtapa) {
          fastify.log.warn(
            { err: pesquisaDaEtapa.erro, stageId },
            "creative-performance: falha lendo a pesquisa do Lead Scoring — faixas por LP em \"—\"",
          );
        }
        const faixasPorLp: FaixasPorLpDaEtapa = {
          colunas: COLUNAS_DAS_FAIXAS,
          estado: estadoDasFaixasPorLp({
            ehPaga,
            leadScoringConectado: !!pesquisaDaEtapa?.configurado,
            atribuicaoRodou: creativeSaleMetrics !== null,
            pesquisaLida: !!pesquisaDaEtapa && "respostas" in pesquisaDaEtapa,
          }),
          respostas: 0,
          casadas: 0,
          semLinha: 0,
        };
        let faixasPorAnuncio = new Map<string, FaixasDaLinha>();
        let faixasPorChaveDeLp = new Map<string, FaixasDaLinha>();
        if (
          faixasPorLp.estado === "ok" &&
          creativeSaleMetrics &&
          pesquisaDaEtapa &&
          "respostas" in pesquisaDaEtapa
        ) {
          const contagem = contarFaixasDosUnicos(
            pesquisaDaEtapa.respostas,
            creativeSaleMetrics.adIdDoUnicoPorEmail,
            (adId) => campaignByAdId.has(adId),
          );
          faixasPorAnuncio = contagem.porAnuncio;
          faixasPorChaveDeLp = somarFaixasPorChave(contagem.porAnuncio, (adId) => {
            const campaignName = campaignByAdId.get(adId);
            if (!campaignName) return null;
            const { lpName, temperature } = lpAndTempFromCampaignName(campaignName);
            return `${lpName}__${temperature}`;
          });
          faixasPorLp.respostas = contagem.respostas;
          faixasPorLp.casadas = contagem.casadas;
          faixasPorLp.semLinha = contagem.semLinha;
        }

        if (leadsSheet) {
          // Debug: Log sheet data info
          if (leadsData) {
            fastify.log.info({
              debug: "creative-performance",
              stageId,
              stageType: stage.stageType,
              leadsSheetRows: leadsData.rows.length,
              leadsSheetHeaders: leadsData.headers,
              leadsColumnMapping: leadsData.columnMapping,
              leadsSheets: leadsData.fontes,
            });
          } else {
            fastify.log.info({
              debug: "creative-performance",
              stageId,
              stageType: stage.stageType,
              message: "leadsData is null after readSheetData",
            });
          }

          if (leadsData) {
            // Story 18.100: o mapeamento canônico da união (cada campo → o seu
            // cabeçalho no layout comum); o `findCol` abaixo segue igual.
            const leadsMapping = leadsData.columnMapping as {
              email?: string;
              utm_content?: string;
              // Story 18.89: só lead pago conta (regra do Top Criativos).
              utm_source?: string;
              utm_term?: string;
              // Story 18.85: a data do lead (o `$type` da coluna já tem o campo).
              date?: string;
            };
            const leadEmailIdx = findCol(leadsData.headers, leadsMapping.email);
            const leadUtmContentIdx = findCol(
              leadsData.headers,
              leadsMapping.utm_content,
            );
            const leadUtmTermIdx = findCol(leadsData.headers, leadsMapping.utm_term);
            const leadUtmSourceIdx = findCol(leadsData.headers, leadsMapping.utm_source);
            const leadDateIdx = findCol(leadsData.headers, leadsMapping.date);
            const leadsNaJanela = recortarLinhasPelaJanela(leadsData.rows, leadDateIdx, days, hoje);
            // Story 18.89 (AC1): leads pagos por anúncio, com a chave de dedup
            // (e-mail) — o grupo soma os seus anúncios sem contar a mesma
            // pessoa duas vezes (`leadsPagosDoCriativo`, passo 7).
            chavesPagasPorAnuncio = chavesDeLeadsPagosPorAnuncio(leadsNaJanela.linhas, {
              utmContent: leadUtmContentIdx,
              utmSource: leadUtmSourceIdx,
              email: leadEmailIdx,
            });

            // 5a. Agrega vendas por email (bruto preferido; liquido como fallback)
            // Fallback legacy (Gratuita / planilhas sem `co=`): cruza email do
            // lead × venda. Só roda quando NÃO atribuímos via `co=` da venda.
            const salesByEmail = new Map<string, number>();
            if (!revenueFromSaleContent && salesData && salesMapping && saleEmailIdx !== -1) {
              for (const row of vendasNaJanela!.linhas) {
                const email = normalizeEmail(row[saleEmailIdx] ?? "");
                if (!email) continue;
                const bruto =
                  saleBrutoIdx !== -1 ? parseNumber(row[saleBrutoIdx]) : 0;
                const liquido =
                  saleLiquidoIdx !== -1 ? parseNumber(row[saleLiquidoIdx]) : 0;
                const value = bruto > 0 ? bruto : liquido;
                salesByEmail.set(
                  email,
                  (salesByEmail.get(email) ?? 0) + value,
                );
              }
            }

            // 5b. Walk leads — conta leads por adId, dedup email pra revenue,
            // captura moda do utm_term por adId e filtra por utm_campaign.
            fastify.log.info({
              debug: "creative-performance-leads-walk",
              stageId,
              leadUtmContentIdx,
              totalLeadsRows: leadsData.rows.length,
              // Story 18.85 (PO-03): o que a janela tirou — só no log, a
              // resposta não ganha campo (não sobe o contrato).
              janelaLeads: { ...leadsNaJanela, linhas: leadsNaJanela.linhas.length },
              janelaVendas: vendasNaJanela
                ? { ...vendasNaJanela, linhas: vendasNaJanela.linhas.length }
                : null,
            });

            if (leadUtmContentIdx !== -1) {
              for (const row of leadsNaJanela.linhas) {
                const adIdRaw = row[leadUtmContentIdx] ?? "";
                const adId = utmContentEfetivo(adIdRaw);
                if (!adId) continue;

                const email =
                  leadEmailIdx !== -1
                    ? normalizeEmail(row[leadEmailIdx] ?? "")
                    : "";
                const utmTerm =
                  leadUtmTermIdx !== -1
                    ? (row[leadUtmTermIdx] ?? "").trim()
                    : "";

                let agg = leadsByAdId.get(adId);
                if (!agg) {
                  agg = {
                    count: 0,
                    emails: new Set(),
                    utmTermCounts: new Map(),
                  };
                  leadsByAdId.set(adId, agg);
                }
                agg.count += 1;
                if (utmTerm) {
                  agg.utmTermCounts.set(
                    utmTerm,
                    (agg.utmTermCounts.get(utmTerm) ?? 0) + 1,
                  );
                }
                if (!email) continue;

                // Revenue (fallback legacy): dedup por email dentro do ad.
                // Story 18.49: pulado quando o revenue veio do `co=` da venda.
                if (!revenueFromSaleContent && !agg.emails.has(email)) {
                  agg.emails.add(email);
                  const saleValue = salesByEmail.get(email);
                  if (saleValue && saleValue > 0) {
                    revenueByAdId.set(
                      adId,
                      (revenueByAdId.get(adId) ?? 0) + saleValue,
                    );
                    revenueSource = "lead_email";
                  }
                }
              }
            }
          }
        }

        // 6. Agrupa por ad_name (mesmo padrao da Top Creatives Gallery).
        // Quando o mesmo criativo e usado em N adsets, Meta cria N ad_ids
        // distintos com mesmo ad_name. Agrupar por ad_id quebra essa visao
        // (mesmo nome aparece N vezes). Agrupar por ad_name consolida no
        // criativo unico — match com a galeria.
        type AdNameGroup = {
          adName: string;
          adIds: string[]; // pra cruzamento com leads/revenue
          spend: number;
          impressions: number;
          clicks: number;
          // Story 18.46: campaign_name (AC3) e landing_page_view agregado (AC4)
          campaignName: string | null;
          landingPageViews: number;
          // Story 18.65: retenção de vídeo (3s do actions, 75% do videoMetrics)
          videoViews3s: number;
          videoViews75: number;
          // Story 44.1: 25% e 100%. `undefined` enquanto NENHUM anúncio do grupo
          // reportou — ver a nota em `videoViews25` no tipo público.
          videoViews25: number | undefined;
          videoViews100: number | undefined;
          /** Spend por ad_id — define qual vídeo do grupo vira a prévia. */
          spendByAdId: Map<string, number>;
        };
        const groupedByName = new Map<string, AdNameGroup>();

        // Story 18.61: adset_name por ad_id (dos insights já buscados — sem novo
        // I/O à Meta) para o tooltip "Ativo em: <adsets>" (AC4).
        const adsetNameByAdId = new Map<string, string>();

        for (const ad of filteredAds) {
          const adId = ad.ad_id || "";
          const adName = (ad.ad_name || "").trim() || "(sem nome)";
          if (!adId) continue;

          if (ad.adset_name && !adsetNameByAdId.has(adId)) {
            adsetNameByAdId.set(adId, ad.adset_name);
          }

          let group = groupedByName.get(adName);
          if (!group) {
            group = {
              adName,
              adIds: [],
              spend: 0,
              impressions: 0,
              clicks: 0,
              campaignName: null,
              landingPageViews: 0,
              videoViews3s: 0,
              videoViews75: 0,
              // Story 44.1: começam `undefined` — viram número só se algum
              // anúncio do grupo tiver reportado o campo.
              videoViews25: undefined,
              videoViews100: undefined,
              spendByAdId: new Map(),
            };
            groupedByName.set(adName, group);
          }
          group.adIds.push(adId);

          const spend = parseFloat(ad.spend || "0");
          const impressions = parseFloat(ad.impressions || "0");
          // Story 18.59 (AC3): cliques no link (action link_click já buscada) em
          // vez de ad.clicks (totais) — alinha CTR/CPC ao Gerenciador e à tabela
          // de LPs. Zero chamadas novas à Meta API (AC4).
          const clicks = parseLinkClicks(ad.actions);

          if (!isNaN(spend)) {
            group.spend += spend;
            group.spendByAdId.set(adId, (group.spendByAdId.get(adId) ?? 0) + spend);
          }
          if (!isNaN(impressions)) group.impressions += impressions;
          if (!isNaN(clicks)) group.clicks += clicks;

          // Story 18.46: captura campaign_name (primeiro não-vazio) e soma LP Views
          if (!group.campaignName && ad.campaign_name) {
            group.campaignName = ad.campaign_name;
          }
          group.landingPageViews += parseLandingPageViews(ad.actions);
          // Story 18.65: 3s (video_view no actions) + 75% (videoMetrics.p75) —
          // ambos já disponíveis no insight buscado; nenhuma chamada nova à Meta.
          group.videoViews3s += parseVideo3sViews(ad.actions);
          group.videoViews75 += ad.videoMetrics?.p75 ?? 0;
          // Story 44.1: só soma quando o campo VEIO. `+= x ?? 0` transformaria
          // "a Meta não reportou" em zero, e essa distinção não se recupera.
          if (ad.videoMetrics?.p25 !== undefined) {
            group.videoViews25 = (group.videoViews25 ?? 0) + ad.videoMetrics.p25;
          }
          if (ad.videoMetrics?.p100 !== undefined) {
            group.videoViews100 = (group.videoViews100 ?? 0) + ad.videoMetrics.p100;
          }
        }

        // Story 18.61: estado atual (effective_status) por ad_id, lido do cache
        // (meta_entity_names_cache, entity_type='ad'). NUNCA chama a Meta no
        // request do dashboard (regra batch+cache) — o backfill de nomes mantém
        // o status quente. Ausência de status = "unknown" → "—" no frontend.
        const allAdIds = filteredAds
          .map((ad) => ad.ad_id || "")
          .filter((id) => id.length > 0);
        const statusByAdId = await getAdEffectiveStatusFromDb(
          fastify.db,
          funnel.projectId,
          allAdIds,
        );

        // video_id por ad_id, do cache de criativos (meta_ad_creatives_cache).
        // Mesma regra do status: NUNCA chama a Meta no request do dashboard —
        // o cache é mantido pelos jobs de sync. Sem cache, a linha simplesmente
        // não ganha link.
        const videoIdByAdId = new Map<string, string>();
        // Story 18.83 (AC1): a URL de destino sai da MESMA leitura do cache
        // (PO-13) — `creative.linkUrl`, com a causa quando não há (29.43).
        // Chave normalizada como o `campaignByAdId`, para casar com a venda.
        const linkPorAnuncio = new Map<string, LinkDoAnuncio>();
        // Story 18.88 (AC1): o post publicado por ad_id, da MESMA leitura do
        // cache — sem consulta nova e sem chamada à Meta.
        const postPorAdId = new Map<string, string>();
        if (allAdIds.length > 0) {
          const idsUnicos = Array.from(new Set(allAdIds));
          const linhas = await fastify.db
            .select({
              adId: metaAdCreativesCache.adId,
              creative: metaAdCreativesCache.creative,
            })
            .from(metaAdCreativesCache)
            .where(condicaoDoCacheDeCriativos(funnel.projectId, idsUnicos));
          const linhaPorId = new Map(linhas.map((l) => [l.adId, l]));
          for (const l of linhas) {
            const v = l.creative?.videoId;
            if (v) videoIdByAdId.set(l.adId, v);
            const post = postDoAnuncio(l.creative);
            if (post) postPorAdId.set(l.adId, post);
          }
          for (const id of idsUnicos) {
            linkPorAnuncio.set(normalizeNumericId(id), classificarLinkDoCache(linhaPorId.get(id)));
          }
        }

        // 7. Monta resposta — uma linha por ad_name.
        // O filtro de campanha ja foi aplicado no fetchAllAdInsights (Meta API
        // filtra por campaign.id deterministicamente).
        // Leads/revenue/utmTerm consolidam de TODOS os ad_ids que compartilham
        // o mesmo nome (mesma logica da Top Creatives Gallery).
        const creatives: CreativePerformanceResponse[] = [];
        // Story 18.102: linhas com o NOME do anúncio no `utm_content` contam no
        // grupo de mesmo nome — só quando o nome identifica um grupo só (os
        // grupos usam `trim()` sem baixar a caixa; `AD01` e `ad01` são dois).
        const chavesPagasPorNome = chavesDeLeadsPagosPorNome(chavesPagasPorAnuncio);
        const nomesUnicos = nomesQueIdentificamUmCriativo(groupedByName.keys());
        for (const group of groupedByName.values()) {
          // Story 18.89 (AC1): pagos, cada e-mail uma vez no criativo, somando
          // TODOS os seus anúncios — a conta do Top Criativos.
          const totalLeads = leadsPagosDoCriativo(chavesPagasPorAnuncio, group.adIds, {
            chavesPorNome: chavesPagasPorNome,
            chaveDoNome: chaveDoNomeSeUnico(group.adName, nomesUnicos),
          });
          let totalRevenue = 0;
          // Story 18.55: Único/Total consolidados de todos os ad_ids do grupo
          let groupIngressosUnicos = 0;
          let groupIngressosTotais = 0;
          let groupRevenueTotal = 0;
          let groupRevenueUnico = 0;
          const aggregatedTermCounts = new Map<string, number>();

          for (const adId of group.adIds) {
            const leadsAgg = leadsByAdId.get(adId);
            if (leadsAgg) {
              for (const [term, count] of leadsAgg.utmTermCounts.entries()) {
                aggregatedTermCounts.set(
                  term,
                  (aggregatedTermCounts.get(term) ?? 0) + count,
                );
              }
            }
            totalRevenue += revenueByAdId.get(adId) ?? 0;
            if (creativeSaleMetrics) {
              groupIngressosUnicos += creativeSaleMetrics.ingressosUnicosByAdId.get(adId) ?? 0;
              groupIngressosTotais += creativeSaleMetrics.ingressosTotaisByAdId.get(adId) ?? 0;
              groupRevenueTotal += creativeSaleMetrics.revenueTotalByAdId.get(adId) ?? 0;
              groupRevenueUnico += creativeSaleMetrics.revenueUnicoByAdId.get(adId) ?? 0;
            }
          }

          // Determina topUtmTerm (moda) sobre o conjunto agregado
          let topUtmTerm: string | null = null;
          if (aggregatedTermCounts.size > 0) {
            let bestCount = -1;
            for (const [term, count] of aggregatedTermCounts.entries()) {
              if (count > bestCount) {
                bestCount = count;
                topUtmTerm = term;
              }
            }
          }

          // Story 18.61: regra OR de status por ad_name. "active" se ALGUM ad_id
          // do grupo estiver ACTIVE; "paused" se todos os ad_ids conhecidos são
          // não-ACTIVE; "unknown" quando NENHUM ad_id tem status no cache.
          const activeAdIds = group.adIds.filter(
            (id) => statusByAdId.get(id) === "ACTIVE",
          );
          const knownAdIds = group.adIds.filter((id) => statusByAdId.has(id));
          let status: "active" | "paused" | "unknown";
          if (activeAdIds.length > 0) status = "active";
          else if (knownAdIds.length > 0) status = "paused";
          else status = "unknown";
          // adset_name distintos dos ad_ids ativos (tooltip AC4) — só quando Ativo.
          const activeAdsets =
            status === "active"
              ? Array.from(
                  new Set(
                    activeAdIds
                      .map((id) => adsetNameByAdId.get(id))
                      .filter((n): n is string => !!n),
                  ),
                )
              : [];

          // Prévia: o vídeo do ad_id de MAIOR investimento do grupo. Um mesmo
          // ad_name tem vários ad_ids com vídeos diferentes, e o de maior spend
          // é o que mais responde pelos números da linha. Empate ou grupo sem
          // vídeo nenhum → sem link, e o nome fica texto puro.
          let previewUrl: string | undefined;
          let melhorSpend = -1;
          for (const id of group.adIds) {
            const v = videoIdByAdId.get(id);
            if (!v) continue;
            const sp = group.spendByAdId.get(id) ?? 0;
            if (sp > melhorSpend) {
              melhorSpend = sp;
              previewUrl = `https://www.facebook.com/watch/?v=${v}`;
            }
          }
          // Story 18.88 (AC1): o post do ad_id de maior investimento entre os
          // que têm link — mesma regra do vídeo acima.
          const postUrl = postDoGrupo(group.adIds, group.spendByAdId, postPorAdId);

          // adId representativo = primeiro adId do grupo (uso pra link Ads Library)
          creatives.push({
            adId: group.adIds[0],
            // Story 18.89: o grupo inteiro — o web soma os leads da planilha
            // por todos os anúncios do criativo, não pelo representante acima.
            adIds: [...new Set(group.adIds)],
            adName: group.adName,
            spend: group.spend,
            impressions: group.impressions,
            clicks: group.clicks,
            leads: totalLeads,
            revenue: totalRevenue,
            utmTerm: topUtmTerm,
            campaignName: group.campaignName,
            landingPageViews: group.landingPageViews,
            // Story 18.65: retenção de vídeo (crus) p/ Hook/Hold/Body no front
            videoViews3s: group.videoViews3s,
            videoViews25: group.videoViews25,
            videoViews100: group.videoViews100,
            videoViews75: group.videoViews75,
            ...(previewUrl ? { previewUrl } : {}),
            ...(postUrl ? { postUrl } : {}),
            // Story 18.61: status agregado (OR) + adsets ativos (aditivo)
            status,
            ...(activeAdsets.length > 0 ? { activeAdsets } : {}),
            // Story 18.55: só no modo sale_content (senão os campos ficam fora
            // da resposta e o frontend mantém o comportamento legado)
            ...(creativeSaleMetrics
              ? {
                  ingressosUnicos: groupIngressosUnicos,
                  ingressosTotais: groupIngressosTotais,
                  revenueTotal: groupRevenueTotal,
                  revenueUnico: groupRevenueUnico,
                }
              : {}),
          });
        }

        const totalSpend = creatives.reduce((s, c) => s + (c.spend || 0), 0);
        const totalLeads = creatives.reduce((s, c) => s + (c.leads || 0), 0);
        const totalRevenue = creatives.reduce((s, c) => s + (c.revenue || 0), 0);

        // Story 18.46: corte por LP (campaign_name contém lpX) × temperatura.
        // Usa insights por CAMPANHA (não por ad): no nível de ad o Meta infla
        // link_click (conta cliques por adset/posicionamento sem dedup), o que
        // divergia do card de Connect Rate do funil. O nível campanha bate com
        // o card (mesma fonte: useCampaignDailyInsightsBulk). NÃO altera `creatives`.
        type LpBreakdownRow = {
          lpName: string; // "LPA"
          temperature: "hot" | "cold" | "unknown";
          spend: number;
          clicks: number;
          impressions: number;
          landingPageViews: number;
          /** Leads do pixel das campanhas da LP (ver `parsePixelLeads`). */
          pixelLeads: number;
          // Story 18.50: vendas/faturamento por LP (atribuídos via co= → campanha)
          vendas: number;
          faturamento: number;
          // Story 18.60: Ing. Únicos/Totais + Fat. Único/Total por LP (18.55 por ad_id → LP)
          ingressosUnicos?: number;
          ingressosTotais?: number;
          revenueUnico?: number;
          revenueTotal?: number;
          /** Story 18.107: pessoas do "Ing. Únicos" da LP por faixa (ausente = nenhuma). */
          faixas?: FaixasDaLinha;
        };
        const campaignInsights = await withBudget(
          fetchCampaignInsights(
            metaAccount.metaAccountId,
            metaAccount.accessToken,
            days,
            undefined,
            undefined,
            campaignIdsForFetch, // Story 18.46: filtra na query (traz lpc/lpd de baixo volume)
          ),
          META_FETCH_BUDGET_MS,
        );
        const allowedCampaignIds = new Set(campaignIdsForFetch);
        const lpBreakdownMap = new Map<string, LpBreakdownRow>();
        for (const ci of campaignInsights) {
          // Só campanhas do funil/stage (mesmo conjunto do fetch de ads)
          if (allowedCampaignIds.size > 0 && !allowedCampaignIds.has(ci.campaign_id)) continue;
          const cn = (ci.campaign_name || "").toLowerCase();
          const m = cn.match(/lp([a-z])/);
          // Sem lpX no campaign_name → LPA (decisão Danilo 2026-06-12)
          const lpName = m ? `LP${m[1].toUpperCase()}` : "LPA";
          const temperature: "hot" | "cold" | "unknown" = cn.includes("hot")
            ? "hot"
            : cn.includes("cold")
              ? "cold"
              : "unknown";
          const key = `${lpName}__${temperature}`;
          let agg = lpBreakdownMap.get(key);
          if (!agg) {
            agg = { lpName, temperature, spend: 0, clicks: 0, impressions: 0, landingPageViews: 0, pixelLeads: 0, vendas: 0, faturamento: 0 };
            lpBreakdownMap.set(key, agg);
          }
          const s = parseFloat(ci.spend || "0");
          const i = parseFloat(ci.impressions || "0");
          if (!isNaN(s)) agg.spend += s;
          if (!isNaN(i)) agg.impressions += i;
          // Story 18.46: "Inline Link Clicks" do nível campanha — bate com o
          // que o gestor exporta do Ads Manager (ex: 4075 no total).
          const ilc = parseFloat(ci.inline_link_clicks || "0");
          if (!isNaN(ilc)) agg.clicks += ilc;
          agg.landingPageViews += parseLandingPageViews(ci.actions);
          agg.pixelLeads += parsePixelLeads(ci.actions);
        }
        // Story 18.50: injeta vendas/faturamento por LP×temperatura (atribuídos
        // via co= → campanha). Cria linha nova se a LP só tem venda e nenhum
        // spend no corte por campanha (raro, mas mantém o faturamento visível).
        for (const [key, sv] of salesByLp.entries()) {
          let agg = lpBreakdownMap.get(key);
          if (!agg) {
            const [lpName, temperature] = key.split("__");
            agg = {
              lpName,
              temperature: temperature as "hot" | "cold" | "unknown",
              spend: 0,
              clicks: 0,
              impressions: 0,
              landingPageViews: 0,
              pixelLeads: 0,
              vendas: 0,
              faturamento: 0,
            };
            lpBreakdownMap.set(key, agg);
          }
          agg.vendas += sv.vendas;
          agg.faturamento += sv.faturamento;
        }
        // Story 18.60: injeta Ing. Únicos/Totais + Fat. Único/Total por LP×temperatura.
        for (const [key, uv] of salesUniqueByLp.entries()) {
          let agg = lpBreakdownMap.get(key);
          if (!agg) {
            const [lpName, temperature] = key.split("__");
            agg = {
              lpName,
              temperature: temperature as "hot" | "cold" | "unknown",
              spend: 0,
              clicks: 0,
              impressions: 0,
              landingPageViews: 0,
              pixelLeads: 0,
              vendas: 0,
              faturamento: 0,
            };
            lpBreakdownMap.set(key, agg);
          }
          agg.ingressosUnicos = (agg.ingressosUnicos ?? 0) + uv.ingressosUnicos;
          agg.ingressosTotais = (agg.ingressosTotais ?? 0) + uv.ingressosTotais;
          agg.revenueUnico = (agg.revenueUnico ?? 0) + uv.revenueUnico;
          agg.revenueTotal = (agg.revenueTotal ?? 0) + uv.revenueTotal;
        }
        // Story 18.107: as faixas na MESMA chave do "Ing. Únicos" (LP×temperatura).
        // Toda chave daqui já existe: só há faixa onde há único (`salesUniqueByLp`).
        for (const [key, f] of faixasPorChaveDeLp) {
          const agg = lpBreakdownMap.get(key);
          if (agg) agg.faixas = { ...f };
        }
        const lpBreakdown = Array.from(lpBreakdownMap.values());

        // Story 18.83: a tabela de LPs passa a identificar a página pela URL do
        // anúncio. O `lpBreakdown` (rótulo da campanha) continua na resposta
        // para o web ANTERIOR a esta story — web e API sobem em deploys
        // separados, e um painel antigo diante desta API segue funcionando.
        const lpPorAnuncio = montarLpPorAnuncio({
          anuncios: filteredAds,
          campanhas: campaignInsights,
          campanhasPermitidas: campaignIdsForFetch,
          links: linkPorAnuncio,
          // Story 18.97: o status de cada anúncio, do mapa já lido acima (18.61).
          status: statusByAdId,
          vendas: {
            vendas: vendasPorAnuncio,
            ingressos: creativeSaleMetrics,
          },
          // Story 18.107: as faixas na MESMA chave do "Ing. Únicos" (anúncio).
          faixas: faixasPorAnuncio,
        });

        // Story 18.83 (AC8): a leitura da tabela aciona a mesma auto-cura do
        // perpétuo (29.56) — sem ela, os anúncios de cache velho do lançamento
        // nunca saem de "Sem link resolvido" (o sync diário só busca criativo
        // de anúncio com gasto). Teto de 100 e cooldown de 10 min por projeto
        // valem aqui também; o disparo NÃO é aguardado.
        {
          const { staleInCache, missingFromCache } = listasDaCura(linkPorAnuncio);
          const agoraMs = Date.now();
          const { fila } = avaliarCura(funnel.projectId, agoraMs, staleInCache, missingFromCache);
          if (fila.length > 0) {
            curarCacheDeLpEmSegundoPlano(
              {
                db: fastify.db,
                projectId: funnel.projectId,
                metaAccountId: metaAccount.metaAccountId,
                accessToken: metaAccount.accessToken,
                staleInCache,
                missingFromCache,
                agoraMs,
              },
              (erro) => fastify.log.warn({ erro, projectId: funnel.projectId }, "[18.83] cura do cache de LP falhou"),
              // Story 18.109: a resposta desta leitura foi guardada com "Sem link
              // resolvido"; com as URLs gravadas, a próxima abertura recalcula.
              () =>
                esquecerCreativePerformanceDaEtapa(fastify.db, funnel.projectId, stageId, (err) =>
                  fastify.log.warn({ err }, "[18.109] falha ao esquecer a creative-performance depois da cura"),
                ),
            );
          }
        }

        const payload = {
          stageId,
          stageType: stage.stageType,
          days,
          creatives,
          lpBreakdown,
          lpPorAnuncio,
          // Story 18.107 (AC5, AC6): o estado das faixas por LP e as respostas
          // sem linha. A presença do campo é o que separa a API antiga.
          faixasPorLp,
          // Story 18.104 (AC3–AC5): por que as vendas por LP são o que são.
          vendasPorLp,
          summary: {
            totalSpend,
            totalLeads,
            totalRevenue,
          },
          // Transparencia: mostra ao frontend qual filtro de campanha foi
          // aplicado, pra usuario poder validar que esta vendo o conjunto certo.
          appliedFilter: {
            source: usingStage ? ("stage" as const) : ("funnel" as const),
            campaigns: appliedCampaigns,
          },
          // DEBUG: Include debug info in response for troubleshooting zero leads
          _debug: {
            leadsSheetExists: leadsSheet,
            salesSheetExists: !!salesSheet,
            // Story 18.49: fonte do revenue (co= da venda vs email do lead)
            revenueSource,
            revenueByAdIdCount: revenueByAdId.size,
            totalRevenue,
            leadsByAdIdCount: leadsByAdId.size,
            leadsByAdId: Array.from(leadsByAdId.entries()).map(([adId, agg]) => ({
              adId,
              count: agg.count,
            })),
          },
        };

        // Grava no cache (upsert) pra as próximas aberturas do dash serem
        // instantâneas. Fire-and-forget: falha de cache não derruba a resposta.
        const now = new Date();
        void fastify.db
          .insert(publicMetricsCache)
          .values({ projectId: funnel.projectId, scope: CREATIVE_PERF_SCOPE, key: cacheKey, payload, computedAt: now })
          .onConflictDoUpdate({
            target: [publicMetricsCache.projectId, publicMetricsCache.scope, publicMetricsCache.key],
            set: { payload, computedAt: now },
          })
          .catch((err) => fastify.log.error({ err }, "[creative-performance] falha ao gravar cache"));

        return reply.code(200).send({ ...payload, _cache: { hit: false, computedAt: now } });
      } catch (error) {
        // Serve-stale-on-error: se a Meta travou/rate-limit (orçamento estourado)
        // ou qualquer falha, devolve o cache vencido em vez de 500 — o dash NÃO
        // fica preso em "loading infinito". Fresco vem no próximo Atualizar.
        if (staleCached) {
          fastify.log.warn(
            { err: error instanceof Error ? error.message : String(error) },
            "[creative-performance] falha ao computar ao vivo — servindo cache vencido",
          );
          return reply.code(200).send({
            ...(staleCached.payload as Record<string, unknown>),
            _cache: { hit: true, stale: true, computedAt: staleCached.computedAt },
          });
        }
        fastify.log.error(error);
        // Sem cache algum + falha na Meta: resposta vazia graciosa (não 500 —
        // o frontend mostra "sem dados" em vez de girar/retentar infinito).
        return reply.code(200).send({
          stageId,
          days,
          creatives: [],
          lpBreakdown: [],
          summary: { totalSpend: 0, totalLeads: 0, totalRevenue: 0 },
          _cache: { hit: false, error: true },
        });
      }
    },
  );
});
