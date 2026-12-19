"use client";

/**
 * Story 18.24: Hook para fetch de dados de criativos
 * Usa React Query para cache e refetch automático.
 *
 * Usa useApiClient (Clerk JWT + NEXT_PUBLIC_API_URL) em vez de fetch raw —
 * caso contrário em prod a Vercel bloqueia o request (DNS_HOSTNAME_RESOLVED_PRIVATE)
 * porque o backend mora em outro hostname.
 */

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useApiClient } from "@/lib/hooks/use-api-client";
import { useCrossReferenceLeads } from "@/lib/hooks/useCrossReferenceLeads";
import { useFunnelSpreadsheets } from "@/lib/hooks/use-funnel-spreadsheets";
import { useDadosDasPlanilhasDeLeads } from "@/lib/hooks/use-planilhas-de-leads";
import { escolherPlanilhasDeLeads } from "@/lib/utils/planilhas-de-leads";
import { applyMetaAdsTax } from "@/lib/utils/funnel-metrics";
import { aplicarLeadsDaPlanilha } from "@/lib/utils/leads-dos-criativos";
import {
  CHAVE_CREATIVE_PERFORMANCE,
  chaveDeRecomputo,
  montarUrlCreativePerformance,
  pedidosDeRecomputo,
  type CacheDaResposta,
} from "@/lib/utils/recomputo-creative-performance";
import type { LpPorAnuncio } from "@/lib/utils/lps-do-lancamento";
import type { VendasPorLpDaEtapa } from "@/lib/utils/vendas-por-lp";
import type { FaixasDaLinha, FaixasPorLpDaEtapa } from "@/lib/utils/faixas-por-lp";

export interface CreativePerformanceData {
  /** O representante do grupo (`group.adIds[0]` na rota) — NÃO é a lista. */
  adId: string;
  adName: string;
  /**
   * Story 18.89 — todos os ad_ids do criativo (mesmo Ad Name). Ausente quando
   * a API é anterior ao contrato 53; aí o web reconstrói pelo nome.
   */
  adIds?: string[];
  spend: number;
  impressions: number;
  clicks: number;
  leads: number;
  revenue: number;
  utmTerm: string | null;
  // Story 18.46: identificação de LP por Campaign Name (AC3) + LP View real (AC4)
  campaignName?: string | null;
  landingPageViews?: number;
  // Story 18.55: Único/Total por criativo (vendas atribuídas via co= da venda;
  // presentes só quando o backend atribuiu por sale_content)
  ingressosUnicos?: number;
  ingressosTotais?: number;
  revenueTotal?: number;
  revenueUnico?: number;
  // Story 18.61: estado atual do criativo na Meta (agregação OR por ad_id no
  // backend) + adsets onde está ativo (tooltip). Aditivo; ausência → "—".
  status?: "active" | "paused" | "unknown";
  activeAdsets?: string[];
  // Story 18.65: retenção de vídeo (crus) — Hook/Hold/Body Conv. derivam no front.
  videoViews3s?: number;
  videoViews75?: number;
  /**
   * Prévia do criativo no Facebook. Ausente para imagem/carrossel e quando o
   * video_id não está no cache. Aponta para o vídeo do ad_id de maior
   * investimento do grupo — um mesmo ad_name tem vários ad_ids, cada um com um
   * vídeo diferente.
   */
  previewUrl?: string;
  /**
   * Story 18.88 — o post publicado (coluna Preview): Instagram, depois
   * Facebook, do ad_id de maior investimento entre os que têm link. Ausente
   * quando não há post no cache ou a API é anterior ao contrato v29 → "—".
   */
  postUrl?: string;
}

// Story 18.46: corte por LP × temperatura (para a tabela de Testes de LPs)
export interface LpBreakdownRow {
  lpName: string; // "LPA"
  temperature: "hot" | "cold" | "unknown";
  spend: number;
  clicks: number;
  impressions: number;
  landingPageViews: number;
  /** Leads do pixel das campanhas da LP — usado quando a LP não tem formulário. */
  pixelLeads?: number;
  // Story 18.50: vendas/faturamento por LP (atribuídos via co= → campanha)
  vendas?: number;
  faturamento?: number;
  // Story 18.60: Ing. Únicos/Totais + Fat. Único/Total por LP (18.55 por ad_id → LP)
  ingressosUnicos?: number;
  ingressosTotais?: number;
  revenueUnico?: number;
  revenueTotal?: number;
  /** Story 18.107: únicos da LP×temperatura por faixa (ausente = nenhum, ou API < 70). */
  faixas?: FaixasDaLinha;
}

export interface StageCreativePerformanceResponse {
  stageId: string;
  stageType: string;
  days: number;
  creatives: CreativePerformanceData[];
  lpBreakdown?: LpBreakdownRow[];
  /**
   * Story 18.83: o material da tabela de LPs POR ANÚNCIO, com a URL de destino
   * de cada um. Ausente = API anterior à 18.83 → a tabela segue pelo
   * `lpBreakdown` (rótulo da campanha), como era.
   */
  lpPorAnuncio?: LpPorAnuncio;
  /**
   * Story 18.104: se a venda chegou às LPs e o que ficou de fora. Ausente =
   * API anterior ao contrato 65 (a tabela de LPs fica como era).
   */
  vendasPorLp?: VendasPorLpDaEtapa;
  /**
   * Story 18.107: o estado das faixas por LP (Paga). Ausente = API anterior ao
   * contrato 70 — as colunas de faixa mostram "—" com o aviso de API atrás.
   */
  faixasPorLp?: FaixasPorLpDaEtapa;
  summary: {
    totalSpend: number;
    totalLeads: number;
    totalRevenue: number;
  };
  /**
   * Transparencia: filtro de campanha aplicado pelo backend.
   * - `source: 'stage'` -> usou funnelStages.campaigns
   * - `source: 'funnel'` -> stage estava vazio, caiu pra funnels.campaigns
   * - `source: 'none'` -> nem stage nem funnel tem campanha (resposta vazia)
   */
  appliedFilter?: {
    source: "stage" | "funnel" | "none";
    campaigns: { id: string; name: string }[];
  };
  /**
   * Story 18.81: de onde veio a resposta. `stale: true` = a Meta falhou e a
   * rota serviu o cache VENCIDO em vez de erro — a tela precisa dizer isso.
   */
  _cache?: CacheDaResposta;
}

/**
 * Story 18.81: a query de `creative-performance` é UMA só, compartilhada pela
 * tabela de Criativos e pela de LPs (antes eram dois requests idênticos por
 * página, com queryKeys diferentes). Uma query só é o que garante que o pedido
 * de recomputo do botão Atualizar vale para as duas tabelas ao mesmo tempo —
 * com duas, a primeira consumiria o pedido e a segunda leria o cache velho.
 *
 * `refresh=1` entra na URL só quando o botão pediu (ver
 * recomputo-creative-performance.ts); navegação normal lê o cache de 2h.
 */
export function opcoesDaQueryCreativePerformance(
  apiClient: <T>(path: string) => Promise<T>,
  funnelId: string,
  stageId: string,
  days: number,
  /**
   * Story 18.115: a tabela de LPs da etapa de Vendas pede o Produto Principal.
   * Com ele, a chave do react-query é outra (não divide o cache com a tabela de
   * Criativos) e o pedido não consome o Atualizar dela. Ausente = como sempre.
   */
  venda?: "produto_principal",
) {
  return {
    queryKey: venda
      ? ([CHAVE_CREATIVE_PERFORMANCE, funnelId, stageId, days, venda] as const)
      : ([CHAVE_CREATIVE_PERFORMANCE, funnelId, stageId, days] as const),
    queryFn: () =>
      apiClient<StageCreativePerformanceResponse>(
        montarUrlCreativePerformance({
          funnelId,
          stageId,
          days,
          recomputar: venda ? false : pedidosDeRecomputo.consumir(chaveDeRecomputo(stageId, days)),
          venda,
        }),
      ),
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    // Endpoint pode custar até ~25s no 1º compute (Meta ao vivo). Sem cap, o
    // retry padrão (3×) multiplicava isso e parecia "loading infinito".
    retry: 1,
  };
}

interface UseStageCreativePerformanceOptions {
  projectId?: string;
  funnelId: string;
  stageId: string;
  days?: number;
  enabled?: boolean;
}

export function useStageCreativePerformance({
  projectId,
  funnelId,
  stageId,
  days = 30,
  enabled = true,
}: UseStageCreativePerformanceOptions) {
  const apiClient = useApiClient();

  // Fetch base creative performance data (query compartilhada com a tabela de LPs)
  const baseQuery = useQuery<StageCreativePerformanceResponse, Error>({
    ...opcoesDaQueryCreativePerformance(apiClient, funnelId, stageId, days),
    enabled: enabled && !!funnelId && !!stageId,
  });

  // Story 18.43: For free stages, enrich leads via crossref.
  // Hooks NÃO podem ser chamados condicionalmente (regras do React), então
  // chamamos sempre. Quando não há projectId passamos "" e os queries internos
  // ficam desabilitados (ver guard `enabled` em useFunnelSurveys).
  const crossrefQuery = useCrossReferenceLeads({
    projectId: projectId ?? "",
    funnelId,
    stageId,
    days,
  });

  // Story 18.89: a planilha de leads da etapa, lida como o Top Criativos lê
  // (`row.named` pelo mapeamento de colunas — inclui `utm_source` em `s=`).
  // Mesma queryKey da galeria: na página que tem as duas, é um request só.
  // Hook desligado (`enabled: false`) → projectId vazio desliga as duas queries.
  const projectIdDaPlanilha = enabled && stageId ? (projectId ?? "") : "";
  const planilhasDaEtapa = useFunnelSpreadsheets(projectIdDaPlanilha, funnelId, stageId);
  // Story 18.100 (AC1/AC2): todas as planilhas `leads` da etapa, unidas — a
  // MESMA escolha e a mesma união do Top Criativos.
  const planilhasVinculadas = useMemo(
    () => escolherPlanilhasDeLeads(planilhasDaEtapa.data?.spreadsheets),
    [planilhasDaEtapa.data],
  );
  const planilhaDeLeads = useDadosDasPlanilhasDeLeads(
    projectIdDaPlanilha,
    funnelId,
    planilhasVinculadas,
  );

  // Combine base data with crossref leads
  const enrichedData = useMemo(() => {
    if (!baseQuery.data) return baseQuery.data;

    // Imposto Meta Ads de 12,15% (2026+): o spend cru da API não inclui. Aplica ao
    // spend de cada criativo + summary pra bater com o card "Investimento" e a
    // Dados Diários (que já usam applyMetaAdsTax). Como o spend é agregado no
    // período, usamos a data atual (lançamentos correntes são 2026+).
    const taxDate = new Date().toISOString().slice(0, 10);
    const taxed: StageCreativePerformanceResponse = {
      ...baseQuery.data,
      creatives: baseQuery.data.creatives.map((c) => ({
        ...c,
        spend: applyMetaAdsTax(c.spend, taxDate),
      })),
      summary: {
        ...baseQuery.data.summary,
        totalSpend: applyMetaAdsTax(baseQuery.data.summary.totalSpend, taxDate),
      },
    };

    // If no projectId, return taxed base data as-is
    if (!projectId) {
      return taxed;
    }

    // Story 18.89: Leads pela MESMA conta do Top Criativos — mesma planilha,
    // mesma janela, pagos, cada e-mail uma vez, somando todos os ad_ids do
    // criativo. Antes caía nos leads do crossref indexados por `creative.adId`,
    // a contagem de UM anúncio (o representante da linha), sempre que a aba
    // não tinha a coluna "Ad Name" — e cobria até o número certo da API.
    const comLeads = aplicarLeadsDaPlanilha(
      taxed.creatives,
      planilhaDeLeads.data,
      days,
      crossrefQuery.adNameByContent,
    );

    // Term (hot/cold) segue vindo do crossref (spend já com imposto via `taxed`)
    const enrichedCreatives = comLeads.map((creative) => ({
      ...creative,
      utmTerm: crossrefQuery.terms[creative.adId] ?? creative.utmTerm,
    }));

    // Recalculate summary totals
    const totalLeads = enrichedCreatives.reduce((sum, c) => sum + c.leads, 0);

    return {
      ...taxed,
      creatives: enrichedCreatives,
      summary: {
        ...taxed.summary,
        totalLeads,
      },
    };
  }, [
    baseQuery.data,
    projectId,
    days,
    planilhaDeLeads.data,
    crossrefQuery.adNameByContent,
    crossrefQuery.terms,
  ]);

  return {
    ...baseQuery,
    data: enrichedData,
    // Story 18.47: faixas por Ad Name (da aba de pesquisa) + labels dinâmicos.
    bandsByAdName: crossrefQuery.bandsByAdName,
    bandLabels: crossrefQuery.bandLabels,
    // Story 18.63: diagnóstico p/ o estado informativo quando não há faixas.
    bandsDiagnostic: crossrefQuery.bandsDiagnostic,
    // Story 18.89: espera a planilha de leads — senão a tabela mostra o número
    // da API e troca pelo da planilha um instante depois.
    isLoading: projectId
      ? (baseQuery.isLoading ||
        crossrefQuery.isLoading ||
        planilhasDaEtapa.isLoading ||
        (planilhasVinculadas.length > 0 && planilhaDeLeads.isLoading))
      : baseQuery.isLoading,
    error: baseQuery.error || (projectId && crossrefQuery.error ? new Error(crossrefQuery.error) : undefined),
  };
}
