/**
 * Story 18.103 — Leads A+B e Leads D por dia, para a tabela "Dados diários".
 *
 * Pede à API a janela da TABELA (`days` dias terminando no hoje do navegador,
 * como `filterSheetRowsByDays`) e entrega o estado das colunas já decidido por
 * `estadoDasFaixas` (que confere a janela devolvida, AC8).
 */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useApiClient } from "@/lib/hooks/use-api-client";
import {
  estadoDasFaixas,
  hojeDoNavegador,
  janelaPedida,
  type EstadoDasFaixas,
  type RespostaFaixasPorDia,
} from "@/lib/utils/faixas-por-dia";

export function useFaixasPorDia(
  projectId: string,
  funnelId: string,
  stageId: string | null | undefined,
  days: number,
  ativo: boolean,
): EstadoDasFaixas {
  const apiClient = useApiClient();
  const ate = hojeDoNavegador();
  const pedida = useMemo(() => janelaPedida(days, ate), [days, ate]);

  const consulta = useQuery({
    queryKey: ["lead-scoring-faixas-por-dia", projectId, funnelId, stageId, days, ate],
    queryFn: () =>
      apiClient<RespostaFaixasPorDia>(
        `/api/projects/${projectId}/funnels/${funnelId}/stages/${stageId}/lead-scoring/faixas-por-dia?days=${days}&ate=${ate}`,
      ),
    enabled: ativo && !!stageId,
    staleTime: 60 * 1000,
    retry: false,
  });

  const erro = consulta.error as (Error & { status?: number }) | null;
  return estadoDasFaixas({
    carregando: consulta.isLoading,
    dados: consulta.data,
    erro: erro ? { status: erro.status ?? 0, mensagem: erro.message } : null,
    pedida,
  });
}
