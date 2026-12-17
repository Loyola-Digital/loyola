"use client";

/**
 * Story 50.3 — os disparos de X1 da etapa.
 *
 * Via `useApiClient` (Clerk JWT + NEXT_PUBLIC_API_URL): `fetch` cru é bloqueado
 * em produção pela Vercel, porque o backend mora em outro hostname.
 *
 * Tipos declarados aqui, e não importados de `@loyola-x/shared`: import de VALOR
 * do shared quebra o `next build` (passa no tsc e falha no bundle).
 */

import { useQuery } from "@tanstack/react-query";
import { useApiClient } from "@/lib/hooks/use-api-client";

/** Por que a linha não tem venda. `null` = tem. */
export type MotivoSemVenda =
  | "sem-botao"
  | "fora-do-switchy"
  | "destino-sem-term"
  | "sem-planilha"
  | "sem-coluna-de-termo";

export interface LinhaDeDisparo {
  templateId: string;
  nome: string;
  botao: string | null;
  enviadas: number;
  entregues: number;
  lidas: number;
  cliques: number;
  cliquesUnicos: number;
  custo: number;
  custoPorClique: number | null;
  utmCampaign: string | null;
  utmTerm: string | null;
  semVenda: MotivoSemVenda | null;
  vendas: number | null;
  faturamento: number | null;
  custoPorVenda: number | null;
  /** Quantos disparos da tabela dividem o mesmo `utmTerm`. 1 = só este. */
  termoCompartilhadoCom: number;
  /** O termo saiu de um segmento do NOME do modelo, não do utm do botão. */
  termoPeloNome: boolean;
}

/** Um disparo que a etapa escondeu (`x1Ocultos`). */
export interface DisparoOculto {
  templateId: string;
  nome: string;
  enviadas: number;
}

export interface DisparosDeX1 {
  stageId: string;
  days: number;
  /** Moeda da conta de WhatsApp. Sem câmbio configurado, a tabela fica nela. */
  moeda: string;
  linhas: LinhaDeDisparo[];
  totais: {
    enviadas: number;
    custo: number;
    /** Vendas DISTINTAS — não a soma da coluna (termo compartilhado repete). */
    vendas: number | null;
    faturamento: number | null;
  };
  /**
   * Escondidos nesta etapa. Fora da tabela e dos totais, aqui para desfazer.
   *
   * Opcional porque a API pode servir um payload gravado por uma versão anterior
   * do cache — é o que o caminho stale-on-error faz quando a Meta está fora do
   * ar. Quem lê usa `?? []`.
   */
  ocultos?: DisparoOculto[];
  vazio: "sem-codigo" | "sem-credencial" | "sem-disparo" | "tudo-oculto" | null;
  _cache?: { hit: boolean; stale?: boolean; computedAt: string };
}

export function useDisparosDeX1({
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
    queryKey: ["disparos-x1", funnelId, stageId, days],
    enabled: enabled && Boolean(funnelId && stageId),
    queryFn: () =>
      apiClient<DisparosDeX1>(
        `/api/funnels/${funnelId}/stages/${stageId}/x1?days=${days}`,
      ),
  });
}
