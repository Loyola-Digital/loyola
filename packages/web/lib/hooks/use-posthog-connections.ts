"use client";

/**
 * Story 51.1 — a credencial do PostHog, preenchida na tela de Ajustes.
 *
 * Mesmo desenho de `use-whatsapp-accounts.ts`. Via `useApiClient` (Clerk JWT +
 * NEXT_PUBLIC_API_URL): `fetch` cru é bloqueado em produção pela Vercel.
 */

import { useApiClient } from "@/lib/hooks/use-api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export interface PosthogConnection {
  id: string;
  connectionName: string;
  host: string;
  /** O id numérico do projeto no PostHog (ex.: `388531`). */
  projectId: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  projects: { projectId: string; projectName: string }[];
}

export interface CreatePosthogConnectionInput {
  connectionName: string;
  host: string;
  projectId: string;
  apiKey: string;
}

const CHAVE = ["posthog-connections"];

export function usePosthogConnections() {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: CHAVE,
    queryFn: () => apiClient<PosthogConnection[]>("/api/posthog/connections"),
  });
}

export function useCreatePosthogConnection() {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreatePosthogConnectionInput) =>
      apiClient<PosthogConnection & { nomeNoPosthog: string; fuso: string }>(
        "/api/posthog/connections",
        { method: "POST", body: JSON.stringify(data) },
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: CHAVE });
    },
  });
}

export function useDeletePosthogConnection() {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiClient(`/api/posthog/connections/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: CHAVE });
    },
  });
}

export function useLinkPosthogProject() {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ connectionId, projectId }: { connectionId: string; projectId: string }) =>
      apiClient(`/api/posthog/connections/${connectionId}/projects/${projectId}`, {
        method: "POST",
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: CHAVE });
    },
  });
}

export function useUnlinkPosthogProject() {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ connectionId, projectId }: { connectionId: string; projectId: string }) =>
      apiClient(`/api/posthog/connections/${connectionId}/projects/${projectId}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: CHAVE });
    },
  });
}
