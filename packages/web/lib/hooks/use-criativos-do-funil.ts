/**
 * Story 18.113 (T6) — a seção "Criativos do funil":
 * `GET /api/projects/:projectId/funnels/:funnelId/criativos?days=N` (ou
 * `?periodo=lancamento`).
 *
 * - O convidado não faz o pedido (AC12): a API responderia 403.
 * - 503 `calculando` (a conta passou de 30 s e segue em segundo plano na API):
 *   tenta de novo UMA vez, depois de 10 s, e a tela fica no esqueleto enquanto
 *   isso (o react-query mantém o pedido pendente durante a nova tentativa).
 * - O resto — API atrás, eco da janela, motivos do AC11 — é decidido em
 *   `decidirCriativosDoFunil`, que é puro e testado.
 */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CriativosDoFunilResposta } from "@loyola-x/shared/src/criativos-do-funil";
import { useApiClient } from "@/lib/hooks/use-api-client";
import { useUserRole } from "@/lib/hooks/use-user-role";
import {
  DEMORA_DA_NOVA_TENTATIVA_MS,
  decidirCriativosDoFunil,
  deveTentarDeNovo,
  parametroDoPeriodo,
  podePedirOsCriativos,
  type EstadoDosCriativosDoFunil,
  type PeriodoDosCriativos,
} from "@/lib/utils/criativos-do-funil";

/** A resposta fica guardada 2 h na API; aqui, 5 min antes de pedir de novo. */
const VALIDADE_NA_TELA = 5 * 60 * 1000;

export function useCriativosDoFunil(
  projectId: string,
  funnelId: string,
  periodo: PeriodoDosCriativos,
): { estado: EstadoDosCriativosDoFunil; recarregar: () => void } {
  const apiClient = useApiClient();
  const papel = useUserRole();

  const { data, error, refetch } = useQuery({
    queryKey: ["criativos-do-funil", projectId, funnelId, periodo],
    queryFn: () =>
      apiClient<CriativosDoFunilResposta>(
        `/api/projects/${projectId}/funnels/${funnelId}/criativos?${parametroDoPeriodo(periodo)}`,
      ),
    enabled: podePedirOsCriativos(papel) && !!projectId && !!funnelId,
    retry: deveTentarDeNovo,
    retryDelay: DEMORA_DA_NOVA_TENTATIVA_MS,
    staleTime: VALIDADE_NA_TELA,
    refetchOnWindowFocus: false,
  });

  const estado = useMemo(
    () => decidirCriativosDoFunil({ papel, dados: data, erro: error, pedido: periodo }),
    [papel, data, error, periodo],
  );
  return { estado, recarregar: () => void refetch() };
}
