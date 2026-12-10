/**
 * Story 18.112 — Faixa A+B, Faixa C e Faixa D por anúncio na Captação Gratuita, para
 * a tabela "Desempenho de Testes de LPs".
 *
 * A célula compara duas leituras da mesma planilha: o "Leads", contado aqui, e a
 * faixa, contada na API. Para as duas serem do mesmo momento e da mesma janela:
 *
 * - o pedido só sai depois que a web leu TODAS as abas e nenhuma está relendo;
 * - a chave leva a `versao` dessas abas: quando elas mudam (o botão Atualizar, por
 *   exemplo), a faixa antiga sai da tela e sai um pedido novo, DEPOIS delas. Por
 *   isso a chave não está na lista do `RefreshDataButton`: lá ela seria relida em
 *   paralelo com as abas, com a versão velha;
 * - o `ate` é o mesmo "hoje" da contagem, e não outra leitura do relógio.
 */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { inicioDaJanela } from "@loyola-x/shared/src/janela-de-dias";
import type { RespostaFaixasPorLpDosLeads } from "@loyola-x/shared";
import { useApiClient } from "@/lib/hooks/use-api-client";
import { useUserRole } from "@/lib/hooks/use-user-role";
import {
  decidirFaixasDosLeads,
  type FaixasDosLeadsDaConsulta,
  type LeituraDosLeads,
} from "@/lib/utils/faixas-por-lp";

export function useFaixasDosLeadsPorLp({
  projectId,
  funnelId,
  stageId,
  days,
  ate,
  ativo,
  modoRotulo,
  leads,
}: {
  projectId: string;
  funnelId: string;
  stageId: string;
  days: number;
  /** O "hoje" com que a coluna "Leads" foi contada. */
  ate: string;
  /** Só a etapa `free` pede (AC4). */
  ativo: boolean;
  modoRotulo: boolean;
  leads: { leitura: LeituraDosLeads; relendo: boolean; versao: string };
}): FaixasDosLeadsDaConsulta {
  const apiClient = useApiClient();
  const papel = useUserRole();

  const { data, error } = useQuery({
    queryKey: ["lead-scoring-faixas-por-lp", projectId, funnelId, stageId, days, ate, leads.versao],
    queryFn: () =>
      apiClient<RespostaFaixasPorLpDosLeads>(
        `/api/projects/${projectId}/funnels/${funnelId}/stages/${stageId}/lead-scoring/faixas-por-lp?days=${days}&ate=${ate}`,
      ),
    enabled:
      ativo && !modoRotulo && papel !== null && papel !== "guest" && leads.leitura === "ok" && !leads.relendo,
    staleTime: 30 * 1000,
    retry: false,
    // Reler só a faixa a deixaria mais nova que o "Leads" ao lado.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  return useMemo(() => {
    const erro = error as (Error & { status?: number }) | null;
    return decidirFaixasDosLeads({
      modoRotulo,
      papel,
      leitura: leads.leitura,
      dados: data,
      erro: erro ? { status: erro.status ?? 0, mensagem: erro.message } : null,
      pedida: { desde: inicioDaJanela(days, ate), ate },
    });
  }, [modoRotulo, papel, leads.leitura, data, error, days, ate]);
}
