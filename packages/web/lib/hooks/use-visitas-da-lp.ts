/**
 * Story 18.108 — visitantes da LP (Plausible) para a Tx Conv. Consolidada.
 *
 * Pede à API a janela da TABELA (`days` dias terminando no hoje do navegador,
 * a mesma régua da rota `faixas-por-dia`) e entrega o estado já decidido por
 * `estadoDasVisitas`, que confere a janela devolvida (AC2).
 *
 * Sem `refetchInterval`: o painel do Plausible é "tempo real" (30 s / 60 s), a
 * tabela não. A API guarda a resposta por 10 minutos (AC6).
 */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useApiClient } from "@/lib/hooks/use-api-client";
import { hojeDoNavegador, janelaPedida } from "@/lib/utils/faixas-por-dia";
import {
  estadoDasVisitas,
  type EstadoDasVisitas,
  type RespostaVisitasDaLp,
} from "@/lib/utils/visitas-da-lp";

export function useVisitasDaLp(
  projectId: string,
  funnelId: string,
  stageId: string | null | undefined,
  days: number,
): EstadoDasVisitas {
  const apiClient = useApiClient();
  const ate = hojeDoNavegador();
  const pedida = useMemo(() => janelaPedida(days, ate), [days, ate]);

  const consulta = useQuery({
    queryKey: ["visitas-da-lp", projectId, funnelId, stageId, days, ate],
    queryFn: () =>
      apiClient<RespostaVisitasDaLp>(
        `/api/projects/${projectId}/funnels/${funnelId}/stages/${stageId}/visitas-da-lp?days=${days}&ate=${ate}`,
      ),
    enabled: !!stageId,
    staleTime: 10 * 60 * 1000,
    retry: false,
  });

  const erro = consulta.error as (Error & { status?: number }) | null;
  // Memo: o estado entra em `useMemo` do dashboard; um objeto novo a cada
  // render refaria as linhas da tabela à toa.
  return useMemo<EstadoDasVisitas>(() => {
    // Sem etapa não há página para contar: fica o que a tela mostrava (pendente).
    if (!stageId) return { tipo: "sem", motivo: "pendente" };
    return estadoDasVisitas({
      carregando: consulta.isLoading,
      dados: consulta.data,
      erro: erro ? { status: erro.status ?? 0, mensagem: erro.message } : null,
      pedida,
    });
  }, [stageId, consulta.isLoading, consulta.data, erro, pedida]);
}
