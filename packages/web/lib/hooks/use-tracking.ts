"use client";

/**
 * Tracking próprio da campanha — o script nosso colado no GTM.
 *
 * Os tipos moram aqui, e não no `@loyola-x/shared`, por decisão de build: import
 * de VALOR do shared quebra o `next build` (ver memória `web-shared-type-only`),
 * e um tipo que só esta tela usa não paga a ida ao pacote compartilhado.
 *
 * O `resumo` tem `staleTime` curto porque metade do valor dele é o "ao vivo":
 * quem acabou de colar a tag no GTM precisa ver o primeiro evento aparecer sem
 * recarregar a página na mão.
 */

import { useApiClient } from "@/lib/hooks/use-api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

/** 20s. É o "ao vivo" — cache longo aqui é o mesmo que não ter ao vivo. */
const STALE_RESUMO = 20 * 1000;
const STALE_CONFIG = 60 * 1000;

export interface TrackingConfig {
  ativo: boolean;
  /** Null para convidado: a chave é o que permite injetar evento no funil. */
  chave: string | null;
  /** A linha para colar na tag de HTML personalizado do GTM. */
  snippet: string | null;
  ultimoEventoEm: string | null;
  /**
   * Os pedaços de caminho que são desta campanha.
   *
   * VAZIO = modo descoberta: o GTM é do domínio inteiro, então o painel mostra
   * tudo que chega, inclusive de outras campanhas do mesmo expert. É assim que
   * se descobre quais caminhos existem para então selecionar.
   */
  caminhos: string[];
}

export interface TrackingPagina {
  path: string;
  stageId: string | null;
  stageName: string | null;
  visitantes: number;
  pageviews: number;
  leads: number;
  /** 0..1 */
  taxaLead: number;
  /** Percentual médio da página rolado. Null = ninguém rolou ainda. */
  scrollMedio: number | null;
  tempoMedioSegundos: number;
}

export interface TrackingResumo {
  periodo: { dias: number };
  /** A seleção em vigor neste resumo. Vazia = modo descoberta. */
  caminhos: string[];
  /** Páginas que chegaram e a seleção deixou de fora. */
  foraDaCampanha: { path: string; visitantes: number; pageviews: number }[];
  aoVivo: {
    visitantes: number;
    pageviews: number;
    porPagina: { path: string; visitantes: number }[];
  };
  totais: {
    visitantes: number;
    sessoes: number;
    pageviews: number;
    leads: number;
    taxaLead: number;
    scrollMedio: number | null;
    tempoMedioSegundos: number;
    cliques: number;
    /** Clique fora de elemento interativo — "achei que isso era botão". */
    cliquesMortos: number;
    /** 3+ cliques no mesmo ponto em 1s. */
    cliquesRaiva: number;
  };
  porDia: { dia: string; visitantes: number; pageviews: number; leads: number }[];
  porPagina: TrackingPagina[];
  porAparelho: { aparelho: string; visitantes: number; leads: number; taxaLead: number }[];
  porOrigem: {
    origem: string;
    midia: string | null;
    visitantes: number;
    leads: number;
    taxaLead: number;
  }[];
  porCampanha: {
    campanha: string;
    conteudo: string | null;
    visitantes: number;
    leads: number;
    taxaLead: number;
  }[];
}

export interface TrackingCliques {
  periodo: { dias: number };
  filtro: { path: string | null; aparelho: string | null };
  /**
   * O fundo e a régua do mapa de calor, por aparelho.
   *
   * `x`/`y` são fração 0..1 do documento, então para virar posição faltam o
   * `host` (a URL que o mapa carrega atrás) e a `altura` (o denominador do
   * `y`). A altura é por aparelho porque a mesma página é mais alta no celular.
   * Vazio quando nenhuma página está escolhida.
   */
  pagina: {
    aparelho: string;
    host: string | null;
    altura: number | null;
    /** Zero = os eventos são anteriores à coleta de altura (migration 0189). */
    comAltura: number;
  }[];
  porElemento: {
    seletor: string;
    rotulo: string | null;
    path: string;
    aparelho: string;
    cliques: number;
    visitantes: number;
    interativo: boolean;
    raiva: number;
    /** Fração 0..1 do documento — a posição média deste elemento. */
    x: number | null;
    y: number | null;
  }[];
  pontos: { x: number; y: number; aparelho: string; path: string }[];
}

/**
 * Um lead que o coletor captou no `submit` do formulário.
 *
 * É o único lugar deste tracking com dado pessoal: ele vive em
 * `tracking_leads`, tabela separada dos eventos. `campos` traz o resto do
 * formulário pela chave que o HTML da LP deu a cada campo — senha e cartão são
 * recusados no navegador e de novo no servidor, então nunca aparecem aqui.
 */
export interface TrackingLead {
  id: number;
  nome: string | null;
  email: string | null;
  /** Só dígitos: a máscara da LP não casa com a planilha de vendas. */
  telefone: string | null;
  campos: Record<string, string>;
  path: string;
  aparelho: string;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmContent: string | null;
  referrer: string | null;
  criadoEm: string;
}

export interface TrackingLeads {
  periodo: { dias: number };
  /** Linhas cruas — reenviar o formulário conta aqui. */
  envios: number;
  /** Pessoas distintas. É este que casa com a taxa de conversão. */
  pessoas: number;
  /** Desduplicada, mais recente primeiro, teto de 500. */
  leads: TrackingLead[];
}

function base(projectId: string, funnelId: string): string {
  return `/api/projects/${projectId}/funnels/${funnelId}/tracking`;
}

export function useTrackingConfig(projectId: string, funnelId: string) {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: ["tracking-config", projectId, funnelId],
    queryFn: () => apiClient<TrackingConfig>(base(projectId, funnelId)),
    staleTime: STALE_CONFIG,
    enabled: Boolean(projectId && funnelId),
  });
}

export function useTrackingResumo(
  projectId: string,
  funnelId: string,
  dias: number,
  ativo: boolean,
) {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: ["tracking-resumo", projectId, funnelId, dias],
    queryFn: () => apiClient<TrackingResumo>(`${base(projectId, funnelId)}/resumo?days=${dias}`),
    staleTime: STALE_RESUMO,
    // Recarrega sozinho enquanto a aba está aberta: é o que faz o "ao vivo" ser
    // ao vivo durante a validação da tag.
    refetchInterval: ativo ? 30 * 1000 : false,
    enabled: Boolean(projectId && funnelId) && ativo,
  });
}

export function useTrackingCliques(
  projectId: string,
  funnelId: string,
  dias: number,
  filtro: { path?: string; aparelho?: string },
  ativo: boolean,
) {
  const apiClient = useApiClient();
  const qs = new URLSearchParams({ days: String(dias) });
  if (filtro.path) qs.set("path", filtro.path);
  if (filtro.aparelho) qs.set("aparelho", filtro.aparelho);
  return useQuery({
    queryKey: ["tracking-cliques", projectId, funnelId, dias, filtro.path ?? "", filtro.aparelho ?? ""],
    queryFn: () => apiClient<TrackingCliques>(`${base(projectId, funnelId)}/cliques?${qs}`),
    staleTime: STALE_RESUMO,
    enabled: Boolean(projectId && funnelId) && ativo,
  });
}

/**
 * Os leads captados.
 *
 * Fica numa query separada do resumo porque é a única que carrega dado pessoal:
 * assim a lista só é buscada quando a seção está na tela, e não a cada
 * recarga automática do "ao vivo".
 */
export function useTrackingLeads(
  projectId: string,
  funnelId: string,
  dias: number,
  ativo: boolean,
) {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: ["tracking-leads", projectId, funnelId, dias],
    queryFn: () => apiClient<TrackingLeads>(`${base(projectId, funnelId)}/leads?days=${dias}`),
    staleTime: STALE_RESUMO,
    enabled: Boolean(projectId && funnelId) && ativo,
  });
}

/**
 * Liga o tracking, ou rotaciona a chave quando `rotacionar` é `true`.
 *
 * Ligar duas vezes NÃO troca a chave — um duplo clique não pode invalidar a tag
 * que já está no GTM do expert.
 */
export function useAtivarTracking(projectId: string, funnelId: string) {
  const apiClient = useApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (rotacionar?: boolean) =>
      apiClient<TrackingConfig>(
        `${base(projectId, funnelId)}${rotacionar ? "?rotacionar=1" : ""}`,
        { method: "POST" },
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tracking-config", projectId, funnelId] });
      qc.invalidateQueries({ queryKey: ["tracking-resumo", projectId, funnelId] });
    },
  });
}

/**
 * Salva quais caminhos são desta campanha.
 *
 * É filtro de LEITURA: desmarcar devolve o dado, nada é descartado na coleta.
 * Por isso invalida o resumo — a mudança aparece no número na hora.
 */
export function useSalvarCaminhos(projectId: string, funnelId: string) {
  const apiClient = useApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (caminhos: string[]) =>
      apiClient<{ caminhos: string[] }>(`${base(projectId, funnelId)}/caminhos`, {
        method: "PUT",
        body: JSON.stringify({ caminhos }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tracking-config", projectId, funnelId] });
      qc.invalidateQueries({ queryKey: ["tracking-resumo", projectId, funnelId] });
      qc.invalidateQueries({ queryKey: ["tracking-cliques", projectId, funnelId] });
      qc.invalidateQueries({ queryKey: ["tracking-leads", projectId, funnelId] });
    },
  });
}

/** Desliga a coleta. Os eventos já gravados ficam. */
export function useDesligarTracking(projectId: string, funnelId: string) {
  const apiClient = useApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient<TrackingConfig>(base(projectId, funnelId), { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tracking-config", projectId, funnelId] });
    },
  });
}
