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
import {
  caminhoDaConsultaDasLps,
  estadoDasVisitasPorPagina,
  type EstadoDasVisitasPorPagina,
} from "@/lib/utils/consolidada-por-lp";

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

/**
 * Story 18.110 — visitantes de cada LP da tabela "Desempenho de Testes de LPs"
 * e do conjunto delas (Tx Conv. Consolidada por LP).
 *
 * Mesma rota e mesma janela da `useVisitasDaLp`, com as `lpKey` das linhas em
 * `paginas` (repetido). `habilitado = false` (modo rótulo, filtro Hot/Cold ou
 * Vídeo/Estático ligado, nenhuma página) não consulta: a tabela já mostra o
 * motivo sem precisar das visitas. Sem `refetchInterval`; a API guarda 10 min.
 */
export function useVisitasDasLps(
  projectId: string,
  funnelId: string,
  stageId: string | null | undefined,
  days: number,
  lpKeys: readonly string[],
  habilitado: boolean,
): EstadoDasVisitasPorPagina {
  const apiClient = useApiClient();
  const ate = hojeDoNavegador();
  const pedida = useMemo(() => janelaPedida(days, ate), [days, ate]);
  const ativo = habilitado && !!stageId && lpKeys.length > 0;

  const consulta = useQuery({
    queryKey: ["visitas-da-lp", "paginas", projectId, funnelId, stageId, days, ate, lpKeys.join("\n")],
    queryFn: () =>
      apiClient<RespostaVisitasDaLp>(
        caminhoDaConsultaDasLps({ projectId, funnelId, stageId: stageId!, days, ate, lpKeys }),
      ),
    enabled: ativo,
    staleTime: 10 * 60 * 1000,
    retry: false,
  });

  const erro = consulta.error as (Error & { status?: number }) | null;
  return useMemo<EstadoDasVisitasPorPagina>(
    () =>
      // Desabilitado: a tabela decide pelo motivo da linha (sem_url, filtro…).
      !ativo
        ? { tipo: "carregando" }
        : estadoDasVisitasPorPagina({
            carregando: consulta.isLoading,
            dados: consulta.data,
            erro: erro ? { status: erro.status ?? 0, mensagem: erro.message } : null,
            pedida,
          }),
    [ativo, consulta.isLoading, consulta.data, erro, pedida],
  );
}
