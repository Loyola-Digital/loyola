"use client";

import { useApiClient } from "@/lib/hooks/use-api-client";
import { useCallback } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { FunnelStage } from "@loyola-x/shared";
import { mesclarCorrecao } from "@/lib/utils/lps-do-lancamento";
import { CHAVE_CREATIVE_PERFORMANCE } from "@/lib/utils/recomputo-creative-performance";

const STAGE_STALE_TIME = 2 * 60 * 1000; // 2 min

export interface CreateStageInput {
  name: string;
  stageType?: "paid" | "free" | "application" | "sales" | "cpl" | "event" | "event_capture" | "debriefing" | "comercial" | "lyrio" | "mapa" | "redirect";
  /**
   * Migration 0169: o código que as campanhas desta etapa têm no nome
   * (ex. `fz-a1`). Vazio/`null` = casa pelo código do funil + fase, como antes.
   */
  matchCode?: string | null;
  metaAccountId?: string | null;
  campaigns?: { id: string; name: string }[];
  googleAdsAccountId?: string | null;
  googleAdsCampaigns?: { id: string; name: string }[];
  switchyFolderIds?: { id: number; name: string }[];
  switchyLinkedLinks?: { uniq: number; id: string; domain: string }[];
  /** Etapa `redirect`: as campanhas do SendFlow (os grupos de WhatsApp). */
  sendflowReleases?: { id: string; name: string }[];
  ga4PageFilter?: string | null;
  /** Story 18.56: URL manual por LP (chave = lpName trim+lowercase; valor vazio remove). */
  lpLinks?: Record<string, string>;
  /** Story 18.83: correção manual por campanha (chave = campaign_id; valor vazio remove). */
  lpCampaignUrls?: Record<string, string>;
  /** Controle Diário: observação por dia (chave = data YYYY-MM-DD; valor vazio remove). */
  dayNotes?: Record<string, string>;
  /** Story 50.3: disparos de X1 ocultos nesta etapa. Lista COMPLETA (merge no client). */
  x1Ocultos?: string[];
}

export type UpdateStageInput = Partial<CreateStageInput>;

export function useFunnelStages(projectId: string | null, funnelId: string | null) {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: ["funnel-stages", projectId, funnelId],
    queryFn: () =>
      apiClient<FunnelStage[]>(
        `/api/projects/${projectId}/funnels/${funnelId}/stages`
      ),
    enabled: !!projectId && !!funnelId,
    staleTime: STAGE_STALE_TIME,
  });
}

export function useFunnelStage(
  projectId: string | null,
  funnelId: string | null,
  stageId: string | null
) {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: ["funnel-stage", projectId, funnelId, stageId],
    queryFn: () =>
      apiClient<FunnelStage>(
        `/api/projects/${projectId}/funnels/${funnelId}/stages/${stageId}`
      ),
    enabled: !!projectId && !!funnelId && !!stageId,
    staleTime: STAGE_STALE_TIME,
  });
}

export function useCreateStage(projectId: string, funnelId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateStageInput) =>
      apiClient<FunnelStage>(
        `/api/projects/${projectId}/funnels/${funnelId}/stages`,
        { method: "POST", body: JSON.stringify(data) }
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["funnel-stages", projectId, funnelId] });
      // Banner de campanhas órfãs (Epic 25) precisa re-checar quando stage muda
      queryClient.invalidateQueries({ queryKey: ["orphan-campaigns", projectId, funnelId] });
    },
  });
}

export function useUpdateStage(projectId: string, funnelId: string, stageId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: UpdateStageInput) =>
      apiClient<FunnelStage>(
        `/api/projects/${projectId}/funnels/${funnelId}/stages/${stageId}`,
        { method: "PUT", body: JSON.stringify(data) }
      ),
    onSuccess: (_etapa, enviado) => {
      queryClient.invalidateQueries({ queryKey: ["funnel-stages", projectId, funnelId] });
      queryClient.invalidateQueries({ queryKey: ["funnel-stage", projectId, funnelId, stageId] });
      // Story 18.109: campanhas novas mudam as tabelas de LPs e de Criativos (as
      // duas vendas: a chave é prefixo). Só com `campaigns` no pedido — nota do
      // dia, link de LP e X1 passam por aqui e não devem reler a Meta.
      if (enviado.campaigns !== undefined) {
        queryClient.invalidateQueries({ queryKey: [CHAVE_CREATIVE_PERFORMANCE, funnelId, stageId] });
      }
      // Story 18.108 (gate REL-001): a página da etapa (ga4PageFilter) é o filtro
      // das visitas da Consolidada; sem isto, salvar a página na aba Analytics
      // deixava a Dados diários "sem filtro" por até 10 min (staleTime do hook).
      queryClient.invalidateQueries({ queryKey: ["visitas-da-lp", projectId, funnelId, stageId] });
      // Banner de campanhas órfãs (Epic 25) precisa re-checar quando campanhas
      // da etapa mudam — sem isso, banner persiste até F5
      queryClient.invalidateQueries({ queryKey: ["orphan-campaigns", projectId, funnelId] });
      // Story 50.3: a tabela de X1 filtra pelos `x1Ocultos` da etapa no servidor
      // (entram na chave do cache) — sem invalidar, esconder um disparo só
      // apareceria no F5.
      queryClient.invalidateQueries({ queryKey: ["disparos-x1", funnelId, stageId] });
    },
  });
}

export function useDeleteStage(projectId: string, funnelId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (stageId: string) =>
      apiClient<void>(
        `/api/projects/${projectId}/funnels/${funnelId}/stages/${stageId}`,
        { method: "DELETE" }
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["funnel-stages", projectId, funnelId] });
      queryClient.invalidateQueries({ queryKey: ["orphan-campaigns", projectId, funnelId] });
    },
  });
}

export function useReorderStages(projectId: string, funnelId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (stageIds: string[]) =>
      apiClient<{ success: boolean }>(
        `/api/projects/${projectId}/funnels/${funnelId}/stages/reorder`,
        { method: "POST", body: JSON.stringify({ stageIds }) }
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["funnel-stages", projectId, funnelId] });
    },
  });
}

/**
 * Story 18.83 (AC5) — grava/remove (url vazia) a correção manual de UMA
 * campanha da tabela de LPs.
 *
 * O PUT substitui o mapa inteiro, então o merge por chave acontece aqui. Depois
 * de gravar, o mini-funil da etapa é invalidado: ele aplica a mesma correção no
 * servidor (PO-15b), e sem isso o card da linha nova ficaria até 5 min sem o
 * lead que a linha ganhou.
 */
export function useSalvarCorrecaoDeLp(projectId: string, funnelId: string, stageId: string) {
  const updateStage = useUpdateStage(projectId, funnelId, stageId);
  const queryClient = useQueryClient();
  const { mutateAsync } = updateStage;
  return useCallback(
    async (atuais: Record<string, string>, campaignId: string, url: string) => {
      await mutateAsync({ lpCampaignUrls: mesclarCorrecao(atuais, campaignId, url) });
      await queryClient.invalidateQueries({ queryKey: ["lp-funnel", projectId, funnelId, stageId] });
    },
    [mutateAsync, queryClient, projectId, funnelId, stageId],
  );
}
