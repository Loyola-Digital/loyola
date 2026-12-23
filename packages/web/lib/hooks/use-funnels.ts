"use client";

import { useApiClient } from "@/lib/hooks/use-api-client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { Funnel, FunnelType, FunnelCampaign, OrphanCampaignsResponse } from "@loyola-x/shared";
import { CHAVE_CREATIVE_PERFORMANCE } from "@/lib/utils/recomputo-creative-performance";

// ============================================================
// TYPES
// ============================================================

export interface CreateFunnelInput {
  name: string;
  type: FunnelType;
  metaAccountId?: string | null;
  campaigns?: FunnelCampaign[];
}

export interface UpdateFunnelInput {
  name?: string;
  type?: FunnelType;
  metaAccountId?: string | null;
  campaigns?: FunnelCampaign[];
  googleAdsAccountId?: string | null;
  googleAdsCampaigns?: FunnelCampaign[];
  switchyFolderIds?: { id: number; name: string }[];
  switchyLinkedLinks?: { uniq: number; id: string; domain: string }[];
  compareFunnelId?: string | null;
  /** aaaa-mm-dd — Dia 1 do funil comparado. Null volta ao 1º dia com anúncio. */
  compareStartDate?: string | null;
  matchCode?: string | null;
  /** Story 18.19 fix: Meta Total + Data Final do gráfico de tendência */
  leadsGoalMeta?: number | null;
  leadsGoalDataFinal?: string | null;
  /** Story 18.40 fix: Gasto Total Projetado para gráfico cost-based */
  leadsGoalGastoTotal?: number | null;
}

export function useOrphanCampaigns(projectId: string | null, funnelId: string | null) {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: ["orphan-campaigns", projectId, funnelId],
    queryFn: () =>
      apiClient<OrphanCampaignsResponse>(
        `/api/projects/${projectId}/funnels/${funnelId}/orphan-campaigns`,
      ),
    enabled: !!projectId && !!funnelId,
    staleTime: 60 * 1000, // 1min — só pra evitar refetch em hover/scroll
  });
}

/**
 * Oculta campanhas órfãs do banner (Epic 25). Persiste no funil → some pra todos
 * os usuários do projeto. Invalida a query do banner pra refletir na hora.
 */
export function useDismissOrphanCampaigns(projectId: string, funnelId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (campaignIds: string[]) =>
      apiClient<{ ok: boolean; dismissedCount: number }>(
        `/api/projects/${projectId}/funnels/${funnelId}/orphan-campaigns/dismiss`,
        {
          method: "POST",
          body: JSON.stringify({ campaignIds }),
        },
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["orphan-campaigns", projectId, funnelId] });
    },
  });
}

export interface MetaCampaignOption {
  id: string;
  name: string;
  status: string;
  objective: string;
  /**
   * Story 29.83 — conta de origem. Opcionais: a API anterior ao contrato v52
   * não os manda, e o seletor então mostra a lista sem grupos, como antes.
   */
  accountId?: string;
  accountName?: string;
  metaAccountId?: string;
}

export interface MetaAdAccountOption {
  id: string;
  accountName: string;
  metaAccountId: string;
}

export interface MetaAdAccountError {
  accountId: string;
  accountName: string;
  metaAccountId: string;
  error: string;
}

export interface CampaignPickerResponse {
  campaigns: MetaCampaignOption[];
  accountLinked: boolean;
  /** Story 29.83 (contrato v52) — ausentes na API antiga. */
  accounts?: MetaAdAccountOption[];
  accountErrors?: MetaAdAccountError[];
}

// ============================================================
// FUNNEL HOOKS
// ============================================================

const FUNNEL_STALE_TIME = 5 * 60 * 1000; // 5min

export function useFunnels(
  projectId: string | null,
  archived: "false" | "all" = "false",
) {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: ["funnels", projectId, archived],
    queryFn: () =>
      apiClient<Funnel[]>(`/api/projects/${projectId}/funnels?archived=${archived}`),
    enabled: !!projectId,
    staleTime: FUNNEL_STALE_TIME,
  });
}

export function useFunnel(projectId: string | null, funnelId: string | null) {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: ["funnel", projectId, funnelId],
    queryFn: () =>
      apiClient<Funnel>(`/api/projects/${projectId}/funnels/${funnelId}`),
    enabled: !!projectId && !!funnelId,
    staleTime: FUNNEL_STALE_TIME,
    select: (funnel) => ({
      funnel,
      campaignIds: funnel.campaigns.map((c) => c.id),
      funnelType: funnel.type,
    }),
  });
}

export function useCreateFunnel(projectId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateFunnelInput) =>
      apiClient<Funnel>(`/api/projects/${projectId}/funnels`, {
        method: "POST",
        body: JSON.stringify(data),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["funnels", projectId] });
    },
  });
}

export function useUpdateFunnel(projectId: string, funnelId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: UpdateFunnelInput) =>
      apiClient<Funnel>(`/api/projects/${projectId}/funnels/${funnelId}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    onSuccess: (_funil, enviado) => {
      queryClient.invalidateQueries({ queryKey: ["funnels", projectId] });
      queryClient.invalidateQueries({ queryKey: ["funnel", projectId, funnelId] });
      // Story 18.109: etapa sem campanhas próprias usa as do funil.
      if (enviado.campaigns !== undefined) {
        queryClient.invalidateQueries({ queryKey: [CHAVE_CREATIVE_PERFORMANCE, funnelId] });
      }
      // Banner de campanhas órfãs (Epic 25) — invalidar quando matchCode,
      // nome do funil ou campaigns mudam
      queryClient.invalidateQueries({ queryKey: ["orphan-campaigns", projectId, funnelId] });
    },
  });
}

export function useDeleteFunnel(projectId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (funnelId: string) =>
      apiClient<void>(`/api/projects/${projectId}/funnels/${funnelId}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["funnels", projectId] });
    },
  });
}

/**
 * Story 10.8 — Reordena funis do projeto. Recebe array com TODOS os IDs
 * na nova ordem. Backend valida hard rule "perpétuos antes de lançamentos".
 */
export function useReorderFunnels(projectId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) =>
      apiClient<{ success: true }>(
        `/api/projects/${projectId}/funnels/reorder`,
        { method: "PUT", body: JSON.stringify({ ids }) },
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["funnels", projectId] });
    },
  });
}

// ============================================================
// Story 10.9 — Soft archive
// ============================================================

/** Lista funis arquivados do projeto (separado de useFunnels que retorna ativos). */
export function useArchivedFunnels(projectId: string | null) {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: ["funnels-archived", projectId],
    queryFn: () =>
      apiClient<Funnel[]>(`/api/projects/${projectId}/funnels?archived=true`),
    enabled: !!projectId,
    staleTime: FUNNEL_STALE_TIME,
  });
}

function invalidateFunnelLists(
  queryClient: ReturnType<typeof useQueryClient>,
  projectId: string,
) {
  queryClient.invalidateQueries({ queryKey: ["funnels", projectId] });
  queryClient.invalidateQueries({ queryKey: ["funnels-archived", projectId] });
}

export function useArchiveFunnel(projectId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (funnelId: string) =>
      apiClient<{ success: true; archivedAt: string }>(
        `/api/projects/${projectId}/funnels/${funnelId}/archive`,
        { method: "PUT" },
      ),
    onSuccess: () => invalidateFunnelLists(queryClient, projectId),
  });
}

export function useUnarchiveFunnel(projectId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (funnelId: string) =>
      apiClient<{ success: true }>(
        `/api/projects/${projectId}/funnels/${funnelId}/unarchive`,
        { method: "PUT" },
      ),
    onSuccess: () => invalidateFunnelLists(queryClient, projectId),
  });
}

// ============================================================
// CAMPAIGN PICKER (Story 10.2)
// ============================================================

export function useCampaignPicker(projectId: string | null) {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: ["meta-campaigns", projectId],
    queryFn: () =>
      apiClient<CampaignPickerResponse>(
        `/api/projects/${projectId}/meta-campaigns`
      ),
    enabled: !!projectId,
    staleTime: FUNNEL_STALE_TIME,
    select: (data) => ({
      campaigns: data.campaigns.filter((c) => c.status !== "DELETED"),
      isLoading: false,
      accountLinked: data.accountLinked,
      // Story 29.83 — `?? []`: com a API antiga (contrato < 52) não vêm.
      accounts: data.accounts ?? [],
      accountErrors: data.accountErrors ?? [],
    }),
  });
}

// ============================================================
// GOOGLE ADS CAMPAIGN PICKER
// ============================================================

interface GoogleCampaignPickerResponse {
  campaigns: { id: string; name: string; status: string }[];
  accountLinked: boolean;
  accountId: string | null;
  /**
   * Story 42.8 — o motivo da falha, quando a busca não foi possível. A rota
   * sempre devolveu este campo (`funnels.ts:952`); era o `select` abaixo que o
   * descartava, fazendo um erro de autenticação chegar à tela como ausência de
   * campanha.
   */
  error?: string | null;
}

export function useGoogleAdsCampaignPicker(projectId: string | null) {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: ["google-ads-campaigns-picker", projectId],
    queryFn: () =>
      apiClient<GoogleCampaignPickerResponse>(
        `/api/projects/${projectId}/google-ads-campaigns`
      ),
    enabled: !!projectId,
    staleTime: FUNNEL_STALE_TIME,
    select: (data) => ({
      campaigns: data.campaigns.filter((c) => c.status !== "REMOVED"),
      accountLinked: data.accountLinked,
      accountId: data.accountId,
      // Story 42.8: a rota sempre devolveu o motivo da falha aqui; o `select`
      // o descartava, e o seletor concluía "sem campanhas" de um erro de
      // autenticação.
      error: data.error ?? null,
    }),
  });
}
