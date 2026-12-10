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
 * - com as abas lidas há 30 s ou mais, a API já leria a planilha de novo e contaria
 *   leads que o "Leads" não tem. Então, quando há o que pedir (outro período, a virada
 *   do dia), elas são relidas ANTES, uma vez, e o pedido sai com a versão nova;
 * - o `ate` é o mesmo "hoje" da contagem, e não outra leitura do relógio.
 */
import { useEffect, useMemo, useState } from "react";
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

/** O mesmo prazo do cache de `readSheetData` na API e do `staleTime` das abas. */
const VALIDADE_DAS_ABAS = 30 * 1000;

/** A leitura das planilhas de onde sai o "Leads" (ver `useCrossReferenceLeads`). */
export interface PlanilhasDosLeads {
  leitura: LeituraDosLeads;
  relendo: boolean;
  versao: string;
  /** A hora da leitura mais antiga entre as abas. */
  lidasEm: number;
  /** Relê a listagem e as abas. Não rejeita: a falha aparece em `leitura`. */
  reler: () => Promise<unknown>;
}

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
  leads: PlanilhasDosLeads;
}): FaixasDosLeadsDaConsulta {
  const apiClient = useApiClient();
  const papel = useUserRole();

  // A releitura feita daqui vale a partir do FIM dela: com uma aba que demora mais de
  // 30 s, a primeira a chegar já nasceria vencida, e a releitura não teria fim.
  const [relidasEm, setRelidasEm] = useState(0);
  const podePedir =
    ativo && !modoRotulo && papel !== null && papel !== "guest" && leads.leitura === "ok" && !leads.relendo;
  const abasRecentes = Date.now() - Math.max(leads.lidasEm, relidasEm) < VALIDADE_DAS_ABAS;

  const { data, error, isPending, fetchStatus } = useQuery({
    queryKey: ["lead-scoring-faixas-por-lp", projectId, funnelId, stageId, days, ate, leads.versao],
    queryFn: () =>
      apiClient<RespostaFaixasPorLpDosLeads>(
        `/api/projects/${projectId}/funnels/${funnelId}/stages/${stageId}/lead-scoring/faixas-por-lp?days=${days}&ate=${ate}`,
      ),
    enabled: podePedir && abasRecentes,
    staleTime: VALIDADE_DAS_ABAS,
    // Fora da tela por mais que isso, um período (ou o erro dele) é pedido de novo.
    gcTime: VALIDADE_DAS_ABAS,
    retry: false,
    // Reler só a faixa a deixaria mais nova que o "Leads" ao lado.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  // Só quando falta a resposta desta janela. Com ela na tela, as duas colunas já são
  // do mesmo momento, e a idade das abas não importa.
  const precisaReler = podePedir && !abasRecentes && isPending && fetchStatus === "idle";
  const { reler } = leads;
  useEffect(() => {
    if (precisaReler) void reler().then(() => setRelidasEm(Date.now()));
    // `reler` muda a cada render; quem decide é `precisaReler`.
  }, [precisaReler]);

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
