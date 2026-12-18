"use client";

/**
 * Story 18.44 / 18.46: Hook para agregação de performance de Landing Pages (LPs)
 *
 * Story 18.83 — a LP é o link que a pessoa viu:
 * - Com a API nova, a resposta traz `lpPorAnuncio` (uma entrada por anúncio, com
 *   a URL de destino do criativo). Cada linha é uma URL normalizada; gasto,
 *   cliques, LP View, pixel, vendas e ingressos entram POR ANÚNCIO, e o lead
 *   pago entra pelo `utm_content` dele — todos pelo mesmo mapa `ad_id → URL`,
 *   que também aplica a correção manual por campanha (`lpCampaignUrls` da
 *   etapa). A regra mora em `lib/utils/lps-do-lancamento.ts`, com teste.
 * - Com a API anterior (sem `lpPorAnuncio`), segue o caminho da 18.46: uma linha
 *   por rótulo `lpX` do nome da campanha (sem lpX → LPA) — a tela fica como era,
 *   sem erro.
 * - Filtro de público (hot/cold/todos): gasto e vendas pela temperatura da
 *   CAMPANHA; o lead pelo texto do próprio lead (PO-07).
 * - Story 18.94 — filtro de mídia (Vídeo/Estático/Todos) pelo nome do anúncio,
 *   que vem dos `creatives` da mesma resposta. Só existe no caminho por URL: o
 *   `lpBreakdown` da API anterior é LP × temperatura, sem anúncio — lá, Vídeo e
 *   Estático mostram o vazio em vez de números que não são do recorte.
 */

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useApiClient } from "@/lib/hooks/use-api-client";
import type { VendasPorLpDaEtapa } from "@/lib/utils/vendas-por-lp";
import { useCrossReferenceLeads } from "@/lib/hooks/useCrossReferenceLeads";
import { useFunnelStage } from "@/lib/hooks/use-funnel-stages";
import {
  montarLinhasDeLpPorRotulo,
  montarLinhasDeLpPorUrl,
  nomesPorAnuncio,
  type LpRow,
} from "@/lib/utils/lps-do-lancamento";
import {
  faixasDaResposta,
  pessoasForaDaTabela,
  type FaixasDosLeadsNaTela,
  type FaixasPorLpDaEtapa,
} from "@/lib/utils/faixas-por-lp";
import { useFaixasDosLeadsPorLp } from "@/lib/hooks/use-faixas-dos-leads-por-lp";
import type { TipoDeMidia } from "@/lib/utils/filtro-de-midia-do-criativo";
import {
  opcoesDaQueryCreativePerformance,
  type StageCreativePerformanceResponse,
} from "@/lib/hooks/useStageCreativePerformance";
import type { CacheDaResposta } from "@/lib/utils/recomputo-creative-performance";

export type { LpRow };

interface LpPerformanceResult {
  lps: LpRow[];
  isLoading: boolean;
  error?: string;
  /** Story 18.81: `_cache` da resposta — a tela avisa quando é cache vencido. */
  cache?: CacheDaResposta;
  /**
   * Story 18.83: `url` = linhas por URL do anúncio (API nova); `rotulo` = por
   * `lpX` do nome da campanha (API anterior). A tabela escolhe o lápis ou a
   * correção por campanha por aqui.
   */
  modo: "url" | "rotulo";
  /** Correções por campanha em vigor na etapa (campaign_id → URL). */
  correcoes: Record<string, string>;
  /** Story 18.104: estado da atribuição de venda (ausente = API anterior). */
  vendasPorLp?: VendasPorLpDaEtapa;
  /**
   * Story 18.107: o estado das faixas por LP. `undefined` = resposta ainda não
   * chegou; `null` = a resposta chegou SEM o campo (API anterior ao contrato 70).
   */
  faixasPorLp?: FaixasPorLpDaEtapa | null;
  /** Story 18.112: o estado das faixas da Gratuita. Ausente = não foram pedidas. */
  faixasDosLeads?: FaixasDosLeadsNaTela;
}

interface UseLpPerformanceDataOptions {
  projectId: string;
  funnelId: string;
  stageId: string;
  days?: number;
  publicoFilter?: "hot" | "cold" | "todos";
  /** Story 18.94: Vídeo / Estático / Todos pelo nome do anúncio. */
  midiaFilter?: TipoDeMidia;
  /** Story 18.112: pede as faixas dos leads por LP. Só a etapa `free` (AC4). */
  comFaixasDosLeads?: boolean;
  /** Story 18.115: a etapa de Vendas pede a venda do Produto Principal. */
  venda?: "produto_principal";
}

export function useLpPerformanceData({
  projectId,
  funnelId,
  stageId,
  days = 30,
  publicoFilter = "todos",
  midiaFilter = "todos",
  comFaixasDosLeads = false,
  venda,
}: UseLpPerformanceDataOptions): LpPerformanceResult {
  const apiClient = useApiClient();

  // creative-performance traz `lpPorAnuncio` (18.83) e `lpBreakdown` (18.46).
  // Story 18.81: MESMA query da tabela de Criativos (queryKey compartilhada) —
  // um request por página, e o Atualizar recomputa as duas de uma vez.
  // Story 18.115: com `venda` (etapa de Vendas) a query é OUTRA — chave própria
  // e sem consumir o Atualizar dos Criativos, que segue no ingresso.
  const creativesQuery = useQuery<StageCreativePerformanceResponse, Error>({
    ...opcoesDaQueryCreativePerformance(apiClient, funnelId, stageId, days, venda),
    enabled: !!funnelId && !!stageId,
  });

  // Leads por LP (via planilha n8n), quebrados por temperatura
  const leadsQuery = useCrossReferenceLeads({
    projectId,
    funnelId,
    stageId,
    days,
  });

  // Story 18.83 (AC5): a correção manual por campanha vive na etapa. A query é
  // a mesma que o dashboard já usa (queryKey compartilhada) — sem fetch novo.
  const { data: stage } = useFunnelStage(projectId, funnelId, stageId);
  const correcoes = useMemo(() => stage?.lpCampaignUrls ?? {}, [stage?.lpCampaignUrls]);

  const lpPorAnuncio = creativesQuery.data?.lpPorAnuncio;
  const creatives = creativesQuery.data?.creatives;
  const nomeDoAnuncio = useMemo(() => nomesPorAnuncio(creatives), [creatives]);

  // Story 18.112: as faixas dos MESMOS leads (mesma janela, mesmas abas), por
  // anúncio. `lpPorAnuncio` ausente numa resposta que chegou = modo rótulo.
  const faixasDaConsulta = useFaixasDosLeadsPorLp({
    projectId,
    funnelId,
    stageId,
    days,
    ate: leadsQuery.hoje,
    ativo: comFaixasDosLeads,
    modoRotulo: !!creativesQuery.data && !lpPorAnuncio,
    leads: leadsQuery.planilhasDosLeads,
  });
  const faixasPorAnuncio =
    comFaixasDosLeads && faixasDaConsulta.tipo === "ok" ? faixasDaConsulta.porAnuncio : undefined;
  const faixasDosLeads = useMemo((): FaixasDosLeadsNaTela | undefined => {
    if (!comFaixasDosLeads) return undefined;
    if (faixasDaConsulta.tipo !== "ok") return faixasDaConsulta;
    return {
      tipo: "ok",
      semLinha: faixasDaConsulta.semLinha,
      foraDaTabela: pessoasForaDaTabela(faixasDaConsulta.porAnuncio, lpPorAnuncio?.anuncios ?? []),
    };
  }, [comFaixasDosLeads, faixasDaConsulta, lpPorAnuncio]);

  const result = useMemo(() => {
    // Imposto Meta aplica a partir de 2026; o breakdown é agregado no período,
    // sem data por linha — usamos a data atual (lançamentos correntes são 2026+).
    const taxDate = new Date().toISOString().slice(0, 10);

    if (lpPorAnuncio) {
      return {
        lps: montarLinhasDeLpPorUrl({
          lpPorAnuncio,
          correcoes,
          leadsPorAnuncio: leadsQuery.leadsPagosPorAnuncio,
          publico: publicoFilter,
          dataDoImposto: taxDate,
          midia: midiaFilter,
          nomeDoAnuncio,
          faixasDosLeads: faixasPorAnuncio,
        }),
        modo: "url" as const,
      };
    }

    const breakdown = creativesQuery.data?.lpBreakdown;
    // Story 18.94 (AC10): sem anúncio no breakdown não há como recortar.
    if (!breakdown || breakdown.length === 0 || midiaFilter !== "todos") {
      return { lps: [] as LpRow[], modo: "rotulo" as const };
    }

    // Story 18.107: a conta do rótulo mora em `montarLinhasDeLpPorRotulo`
    // (com teste); o filtro de público e as faixas andam juntos lá.
    const lps = montarLinhasDeLpPorRotulo({
      breakdown,
      leadsByLp: leadsQuery.leadsByLp,
      publico: publicoFilter,
      dataDoImposto: taxDate,
    });

    return { lps, modo: "rotulo" as const };
  }, [
    lpPorAnuncio,
    correcoes,
    creativesQuery.data?.lpBreakdown,
    leadsQuery.leadsByLp,
    leadsQuery.leadsPagosPorAnuncio,
    publicoFilter,
    midiaFilter,
    nomeDoAnuncio,
    faixasPorAnuncio,
  ]);

  return {
    lps: result.lps,
    modo: result.modo,
    correcoes,
    isLoading: creativesQuery.isLoading || leadsQuery.isLoading,
    error: creativesQuery.error?.message || leadsQuery.error,
    cache: creativesQuery.data?._cache,
    vendasPorLp: creativesQuery.data?.vendasPorLp,
    // Story 18.107 (AC5): a API antiga é decidida pelo campo no TOPO da resposta.
    faixasPorLp: faixasDaResposta(creativesQuery.data),
    faixasDosLeads,
  };
}
