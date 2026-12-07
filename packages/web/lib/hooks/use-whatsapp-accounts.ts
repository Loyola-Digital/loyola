"use client";

/**
 * Story 50.1 — a credencial da conta de WhatsApp (de onde vêm os disparos de X1).
 *
 * Mesmo desenho de `use-meta-ads.ts`. Via `useApiClient` (Clerk JWT +
 * NEXT_PUBLIC_API_URL): `fetch` cru é bloqueado em produção pela Vercel, porque
 * o backend mora em outro hostname.
 */

import { useApiClient } from "@/lib/hooks/use-api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export interface WhatsappAccount {
  id: string;
  accountName: string;
  wabaId: string;
  /** Moeda da conta na Meta — a do Danilo é USD. */
  currency: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  projects: { projectId: string; projectName: string }[];
}

export interface CreateWhatsappAccountInput {
  accountName: string;
  wabaId: string;
  accessToken: string;
}

const CHAVE = ["whatsapp-accounts"];

export function useWhatsappAccounts() {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: CHAVE,
    queryFn: () => apiClient<WhatsappAccount[]>("/api/whatsapp/accounts"),
  });
}

export function useCreateWhatsappAccount() {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateWhatsappAccountInput) =>
      apiClient<WhatsappAccount & { nomeNaMeta: string }>("/api/whatsapp/accounts", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: CHAVE });
    },
  });
}

export function useDeleteWhatsappAccount() {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiClient(`/api/whatsapp/accounts/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: CHAVE });
    },
  });
}

export function useLinkWhatsappProject() {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ accountId, projectId }: { accountId: string; projectId: string }) =>
      apiClient(`/api/whatsapp/accounts/${accountId}/projects/${projectId}`, {
        method: "POST",
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: CHAVE });
    },
  });
}

export function useUnlinkWhatsappProject() {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ accountId, projectId }: { accountId: string; projectId: string }) =>
      apiClient(`/api/whatsapp/accounts/${accountId}/projects/${projectId}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: CHAVE });
    },
  });
}
