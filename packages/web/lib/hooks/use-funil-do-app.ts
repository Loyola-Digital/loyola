"use client";

/**
 * Story 51.2 — o funil do app do Lyrio, do PostHog.
 *
 * Tipos declarados aqui, e não importados de `@loyola-x/shared`: import de VALOR
 * do shared quebra o `next build` (passa no tsc e falha no bundle).
 */

import { useQuery } from "@tanstack/react-query";
import { useApiClient } from "@/lib/hooks/use-api-client";

export interface DegrauDoFunil {
  evento: string;
  rotulo: string;
  pessoas: number;
  /** Razão sobre o degrau anterior. `null` no primeiro e quando o anterior é 0. */
  taxaDoAnterior: number | null;
  taxaDoTopo: number | null;
}

export interface ItemDeUso {
  evento: string;
  rotulo: string;
  pessoas: number;
}

export interface FunilDoApp {
  stageId: string;
  days: number;
  degraus: DegrauDoFunil[];
  uso: ItemDeUso[];
  maiorVazamento: { de: string; para: string; pessoas: number } | null;
  semDado: boolean;
  vazio: "sem-credencial" | null;
  _cache?: { hit: boolean; stale?: boolean; computedAt: string };
}

export function useFunilDoApp({
  funnelId,
  stageId,
  days = 30,
  enabled = true,
}: {
  funnelId: string;
  stageId: string;
  days?: number;
  enabled?: boolean;
}) {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: ["funil-do-app", funnelId, stageId, days],
    enabled: enabled && Boolean(funnelId && stageId),
    queryFn: () =>
      apiClient<FunilDoApp>(
        `/api/funnels/${funnelId}/stages/${stageId}/funil-do-app?days=${days}`,
      ),
  });
}
