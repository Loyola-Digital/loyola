"use client";

/**
 * Story 18.43: Hook para cruzamento de leads entre Meta Ads e planilha de Captação Gratuita
 *
 * Busca surveys vinculadas ao funil (FunnelSurveys), lê a planilha,
 * e conta linhas agrupadas por `ad_id` para cada criativo.
 *
 * Normaliza IDs (trim, lowercase) para evitar drift.
 * Aplica filtro de período ANTES do cruzamento.
 */

import { useMemo } from "react";
import { useQueries } from "@tanstack/react-query";
import { useFunnelSurveys } from "@/lib/hooks/use-google-sheets";
import { useSheetData } from "@/lib/hooks/use-google-sheets";
import type { SheetData } from "@/lib/hooks/use-google-sheets";
import { useApiClient } from "@/lib/hooks/use-api-client";
import { useFunnelSpreadsheets } from "@/lib/hooks/use-funnel-spreadsheets";
import { useAbasCruasDasPlanilhas } from "@/lib/hooks/use-planilhas-de-leads";
import {
  CAMPOS_DO_PONTO_4,
  CAMPOS_DOS_NOMES,
  planilhasDeLeadsDaEtapa,
  unirAbasCruasDeLeads,
} from "@/lib/utils/planilhas-de-leads";
import { utmContentEfetivo } from "@/lib/utils/normalize-answer";
import { useResolveMetaNames } from "@/lib/hooks/use-funnel-adsets-map";
import {
  contarLeadsDaPlanilha,
  hojeNoNavegador,
  type LeadsPorTemperatura,
} from "@/lib/utils/contagem-de-leads";
import type { PlanilhasDosLeads } from "@/lib/hooks/use-faixas-dos-leads-por-lp";

// Story 18.47: extrai um mapa ad_id (content/utm_content) → Ad Name de uma aba
// (leads OU sales). Usado para nomear as respostas da pesquisa (que só têm
// utm_content). Localiza colunas por cabeçalho (robusto entre etapas).
function extractAdNamesFromSheet(
  data: { headers?: string[]; rows?: string[][] } | null | undefined,
): Record<string, string> {
  const map: Record<string, string> = {};
  const rows = data?.rows;
  const headers = data?.headers;
  if (!rows || !headers) return map;
  const norm = (s: string) => (s ?? "").trim().toLowerCase();
  // utm_content aparece como "content", "utm_content" ou "co=" (decisão Danilo).
  const contentIdx = headers.findIndex((h) => ["content", "utm_content", "co="].includes(norm(h)));
  const adNameIdx = headers.findIndex((h) =>
    ["ad name", "ad_name", "adname", "nome do anúncio", "nome do anuncio"].includes(norm(h)),
  );
  if (contentIdx === -1 || adNameIdx === -1) return map;
  for (const row of rows) {
    const adId = utmContentEfetivo(row[contentIdx] ?? "");
    const adName = (row[adNameIdx] ?? "").trim();
    if (adId && adName && !map[adId]) map[adId] = adName;
  }
  return map;
}

interface CrossReferencedLeads {
  leads: Record<string, number>; // { ad_id: count }
  // Story 18.47: contagem de leads por Ad Name (soma TODOS os ad_ids/utm_content
  // daquele criativo). Corrige o bug de contar só 1 ad_id por ad_name. A planilha
  // n8n-leads-lp-cap-grat já traz a coluna "Ad Name".
  leadsByAdName: Record<string, number>; // { adName: count }
  // Story 18.47: mapa ad_id (utm_content) → Ad Name, lido da aba de leads.
  // Usado para dar nome de criativo às respostas da pesquisa (que só têm utm_content).
  adNameByContent: Record<string, string>;
  // Story 18.47: faixas (A/B/C/D…) por Ad Name, vindas da aba de PESQUISA
  // (coluna "Faixa N"), cruzadas via utm_content → Ad Name. + labels dinâmicos.
  bandsByAdName: Record<string, Record<string, number>>; // { adName: { faixa: count } }
  bandLabels: string[];
  // Story 18.63: diagnóstico leve p/ o estado informativo quando NÃO há faixas.
  // Baseado só em dados que o client já tem — permite distinguir "sem pesquisa
  // vinculada" de "planilha sem coluna Ad Name" de "sem respostas cruzadas".
  bandsDiagnostic: {
    surveysLinked: number; // pesquisas vinculadas ao stage (funnelSurveys)
    hasLeadsSheet: boolean; // planilha de leads/sales vinculada ao stage
    hasAdNameMap: boolean; // cruzamento utm_content → Ad Name resolveu ≥1 entrada
    surveyHasRows: boolean; // alguma aba de pesquisa retornou linhas
  };
  terms: Record<string, string>; // { ad_id: "hot" | "cold" }
  termsMapping: Record<string, string>; // { ad_id: full utm_term string }
  // Story 18.46 (AC6/AC7): contagem de leads por LP via utm_content, quebrada
  // por temperatura (hot/cold) para o filtro de público.
  // { "lpa": { hot: N, cold: M, total: N+M } }
  leadsByLp: Record<string, LeadsPorTemperatura>;
  /**
   * Story 18.83 (AC4): leads PAGOS por `ad_id` (`utm_content`), com a
   * temperatura do texto. A tabela de LPs do lançamento soma por URL do anúncio.
   * Story 18.100 (AC4e, A-6): só os que passaram pela página — sem as linhas do
   * Lead Form (`lpredirect`); ver `contagem-de-leads.ts`.
   */
  leadsPagosPorAnuncio: Record<string, LeadsPorTemperatura>;
  totalLeads: number;
  /** Story 18.112: o "hoje" do navegador com que os leads foram contados. */
  hoje: string;
  /**
   * Story 18.112: a leitura das planilhas de onde saem os leads (e só delas; a
   * pesquisa não entra). Quem compara outra conta com a destes leads espera o
   * `ok` sem `relendo`, e refaz a conta quando a `versao` muda.
   */
  planilhasDosLeads: PlanilhasDosLeads;
  isLoading: boolean;
  error?: string;
}

interface UseCrossReferenceLeadsOptions {
  projectId: string;
  funnelId: string;
  stageId: string;
  days?: number;
}

export function useCrossReferenceLeads({
  projectId,
  funnelId,
  stageId,
  days = 30,
}: UseCrossReferenceLeadsOptions): CrossReferencedLeads {
  // Buscar surveys vinculadas ao stage
  const surveysQuery = useFunnelSurveys(projectId, funnelId, stageId);
  const surveys = surveysQuery.data?.surveys ?? [];

  // Story 18.47: usa as planilhas/abas VINCULADAS por etapa (sem hardcode de nome).
  // Generaliza para qualquer etapa (free/paid): cada uma vincula suas próprias abas.
  // - LEADS: "Planilhas vinculadas" (funnelSpreadsheets, type=leads) → content + Ad Name.
  // - PESQUISA: "Pesquisas vinculadas" (funnelSurveys) → utm_content + Faixa.
  const spreadsheetsQuery = useFunnelSpreadsheets(projectId, funnelId, stageId);
  // Gratuita vincula a contagem como `leads` (n8n-leads-lp-cap-grat); a etapa
  // Paga vincula como `sales` (n8n-kiwify-captação — mesma estrutura content +
  // Ad Name, com faturamento extra). Pega o que existir.
  //
  // Story 18.100 (AC1/AC4d): TODAS as planilhas `leads` da etapa, cada uma pelo
  // seu `column_mapping`, unidas no layout comum. Sem nenhuma `leads`, a de
  // `sales`, exatamente como hoje (regra (4) do AC4d).
  const planilhasDeLeads = useMemo(
    () => planilhasDeLeadsDaEtapa(spreadsheetsQuery.data?.spreadsheets),
    [spreadsheetsQuery.data],
  );
  const semPlanilhaDeLeads = planilhasDeLeads.length === 0;
  // Story 18.47: a aba que tem content + Ad Name varia por etapa — na Gratuita é
  // a de `leads`; na Paga é a de `sales` (n8n-kiwify-captação, a de leads é popup).
  // Lemos as duas e combinamos o mapa ad_id → Ad Name.
  const salesSheet = spreadsheetsQuery.data?.spreadsheets?.find((s) => s.type === "sales");

  const leadsSheet = semPlanilhaDeLeads ? salesSheet : planilhasDeLeads[0];
  const abasDeLeads = useAbasCruasDasPlanilhas(planilhasDeLeads);
  const salesSheetQuery = useSheetData(
    salesSheet?.spreadsheetId ?? null,
    salesSheet?.sheetName ?? null,
  );

  // As abas `leads` unidas: uma vez no layout da CONTAGEM (com a reserva 5/7 de
  // hoje) e uma no dos NOMES (sem reserva, como a leitura de nomes sempre foi).
  const idsDasPlanilhas = planilhasDeLeads.map((p) => p.id).join(",");
  const leadsUnidos = useMemo(() => {
    if (semPlanilhaDeLeads) return null;
    if (abasDeLeads.abas.some((a) => !a)) return null;
    const fontes = planilhasDeLeads.map((p, i) => ({
      headers: abasDeLeads.abas[i]?.headers ?? [],
      rows: abasDeLeads.abas[i]?.rows ?? [],
      columnMapping: p.columnMapping,
    }));
    return {
      contagem: unirAbasCruasDeLeads(fontes, CAMPOS_DO_PONTO_4),
      nomes: unirAbasCruasDeLeads(fontes, CAMPOS_DOS_NOMES),
    };
    // `versao` e os ids resumem as abas e as planilhas.
  }, [abasDeLeads.versao, idsDasPlanilhas, semPlanilhaDeLeads]);

  // O que o ponto 4 lê: as `leads` unidas, ou — sem `leads` — a aba de vendas
  // (no fallback de hoje, `leadsSheet` e `salesSheet` eram a MESMA planilha).
  const planilhaParaContar = semPlanilhaDeLeads ? salesSheetQuery.data : leadsUnidos?.contagem;
  const planilhaParaNomes = semPlanilhaDeLeads ? salesSheetQuery.data : leadsUnidos?.nomes;

  // Story 18.50: processa TODAS as pesquisas vinculadas (não só surveys[0]).
  // Um stage pode vincular mais de uma aba de pesquisa (ex.: "Pesquisa-Captação"
  // + "Pesquisa-Captação - Alunos"); usar só a primeira fazia as Faixas sumirem
  // quando a 1ª aba (ordem do endpoint não é garantida) não tinha respostas
  // pagas. Buscamos todas e agregamos as faixas das que tiverem dados válidos.
  const apiClient = useApiClient();
  const surveyResults = useQueries({
    queries: surveys.map((s) => ({
      queryKey: ["google-sheets-data", s.spreadsheetId, s.sheetName],
      queryFn: () =>
        apiClient<SheetData>(
          `/api/google-sheets/spreadsheets/${s.spreadsheetId}/sheets/${encodeURIComponent(s.sheetName)}/data`,
        ),
      enabled: !!s.spreadsheetId && !!s.sheetName,
      staleTime: 30 * 1000,
    })),
  });

  // Story 18.65 (fix ponto 8): resolve Ad Name via Meta a partir do utm_content
  // (ad_id), para as faixas cruzarem MESMO quando a planilha não tem a coluna
  // "Ad Name". Coleta os ad_ids das pesquisas + planilhas e resolve pelo cache
  // de nomes da Meta (meta_entity_names_cache, 24h) — sem chamada Meta ao vivo.
  const surveyDatasForIds = surveyResults.map((r) => r.data);
  const surveyIdsKey = surveyResults.map((r) => r.dataUpdatedAt).join(",");
  const contentAdIds = useMemo(() => {
    const ids = new Set<string>();
    const norm = (s: string) => (s ?? "").trim().toLowerCase();
    const collect = (data: { headers?: string[]; rows?: string[][] } | null | undefined) => {
      const rows = data?.rows;
      const headers = data?.headers;
      if (!rows || !headers) return;
      const idx = headers.findIndex((h) => ["utm_content", "content", "co="].includes(norm(h)));
      if (idx === -1) return;
      for (const row of rows) {
        const adId = utmContentEfetivo(row[idx] ?? "");
        if (adId) ids.add(adId);
      }
    };
    for (const d of surveyDatasForIds) collect(d);
    collect(planilhaParaNomes);
    collect(salesSheetQuery.data);
    return [...ids];
  }, [surveyIdsKey, planilhaParaNomes, salesSheetQuery.data]);

  const { namesMap: metaAdNames } = useResolveMetaNames(projectId, contentAdIds, "ad");

  // Story 18.47 + 18.65: mapa ad_id → Ad Name. Base = nomes da Meta (fix ponto 8);
  // a planilha (quando tem a coluna "Ad Name") tem PRIORIDADE — preserva 100% o
  // comportamento dos stages que já funcionavam, e o Meta só preenche os ad_ids
  // que a planilha não nomeia.
  const adNameByContent = useMemo<Record<string, string>>(() => {
    // O serviço devolve name===id quando não resolve — descartamos esses.
    const fromMeta: Record<string, string> = {};
    for (const [id, name] of metaAdNames) {
      if (name && name !== id) fromMeta[id] = name;
    }
    return {
      ...fromMeta,
      ...extractAdNamesFromSheet(salesSheetQuery.data),
      ...extractAdNamesFromSheet(planilhaParaNomes),
    };
  }, [planilhaParaNomes, salesSheetQuery.data, metaAdNames]);

  // Computar cruzamento: coluna 5 = utm_content (adId), coluna 7 = utm_term (lpa/hot/cold/etc).
  // A contagem mora em `lib/utils/contagem-de-leads.ts` — com teste; aqui só
  // a chamada, para o hook e o teste falarem da MESMA regra.
  //
  // Story 18.85 (AC2/PO-07): a contagem respeita o `days` do seletor, pela
  // coluna de data MAPEADA da planilha (`columnMapping.date`). O memo depende
  // de `days` e da coluna — senão trocar o seletor não reconta.
  // Story 18.100: nas `leads` unidas, a coluna de data é a canônica do layout
  // comum (`date`), presente só se alguma planilha mapeia `date`.
  const colunaDeData = semPlanilhaDeLeads
    ? salesSheet?.columnMapping?.date
    : leadsUnidos?.contagem.colunaDeData;
  // Story 18.112: fora do memo e nas dependências. Dentro dele, a virada do dia com
  // a tela aberta não recontava, e o "Leads" ficava na janela de ontem.
  const hoje = hojeNoNavegador();
  const result = useMemo(
    () =>
      contarLeadsDaPlanilha(planilhaParaContar as unknown as { headers?: string[]; rows?: string[][] }, {
        days,
        colunaDeData,
        hoje,
      }),
    [planilhaParaContar, days, colunaDeData, hoje],
  );

  // Story 18.47: faixas por Ad Name a partir da aba de PESQUISA.
  // Cada linha = um respondente, com utm_content (ad_id) + "Faixa N".
  // Filtra pago (utm_source = meta), cruza utm_content → Ad Name (aba de leads),
  // e agrupa a contagem de faixas por criativo.
  // Story 18.50: dados de todas as pesquisas (referência estável p/ o useMemo).
  const surveysData = surveyResults.map((r) => r.data);
  const surveysDataKey = surveyResults.map((r) => r.dataUpdatedAt).join(",");

  const bandsResult = useMemo(() => {
    const bandsByAdName: Record<string, Record<string, number>> = {};
    const labels = new Set<string>();
    const norm = (s: string) => (s ?? "").trim().toLowerCase();

    // Story 18.50: agrega as faixas de TODAS as pesquisas vinculadas. Abas sem
    // colunas válidas (utm_content/faixa) ou sem respostas pagas contribuem 0,
    // então somar todas é seguro e robusto à ordem de vínculo.
    for (const data of surveysData) {
      const rows = data?.rows;
      const headers = (data as unknown as { headers?: string[] })?.headers;
      if (!rows || !headers || rows.length === 0) continue;

      const utmContentIdx = headers.findIndex((h) => ["utm_content", "content", "co="].includes(norm(h)));
      const utmSourceIdx = headers.findIndex((h) => ["utm_source", "source", "s="].includes(norm(h)));
      // Coluna de faixa: prefere "Faixa 1" (existe nas duas etapas); senão a 1ª
      // coluna que começa com "faixa" (a Paga tem "Faixa" e "Faixa 1").
      let faixaIdx = headers.findIndex((h) => norm(h) === "faixa 1");
      if (faixaIdx === -1) faixaIdx = headers.findIndex((h) => norm(h).startsWith("faixa"));

      if (utmContentIdx === -1 || faixaIdx === -1) continue;

      for (const row of rows) {
        // Só leads pagos do Meta (utm_content = ad_id). ig/orgânico fora.
        if (utmSourceIdx !== -1 && norm(row[utmSourceIdx] ?? "") !== "meta") continue;

        const adId = utmContentEfetivo(row[utmContentIdx] ?? "");
        if (!adId) continue;

        const faixa = (row[faixaIdx] ?? "").trim().toUpperCase();
        if (!faixa) continue;

        // Nome do criativo via cruzamento com a aba de leads (utm_content → Ad Name).
        const adName = adNameByContent[adId];
        if (!adName) continue;

        labels.add(faixa);
        if (!bandsByAdName[adName]) bandsByAdName[adName] = {};
        bandsByAdName[adName][faixa] = (bandsByAdName[adName][faixa] ?? 0) + 1;
      }
    }

    return { bandsByAdName, bandLabels: Array.from(labels).sort() };
  }, [surveysDataKey, adNameByContent]);


  const isLoading =
    surveysQuery.isLoading ||
    spreadsheetsQuery.isLoading ||
    (semPlanilhaDeLeads ? false : abasDeLeads.isLoading) ||
    (salesSheet ? salesSheetQuery.isLoading : false) ||
    surveyResults.some((r) => r.isLoading);
  const error =
    surveysQuery.error?.message ||
    (semPlanilhaDeLeads ? salesSheetQuery.error?.message : abasDeLeads.error?.message);

  // Story 18.112: a listagem, mais as abas `leads` ou (sem nenhuma) a de vendas.
  // Etapa sem planilha nenhuma está lida: quem diz "sem planilha" é a API.
  const leiturasDosLeads = !semPlanilhaDeLeads ? [abasDeLeads] : salesSheet ? [salesSheetQuery] : [];
  const leituraFalhou = !!spreadsheetsQuery.error || leiturasDosLeads.some((l) => !!l.error);
  const leituraPendente = !spreadsheetsQuery.data || leiturasDosLeads.some((l) => l.isLoading);
  const planilhasDosLeads: PlanilhasDosLeads = {
    leitura: leituraFalhou ? "falhou" : leituraPendente ? "carregando" : "ok",
    relendo: spreadsheetsQuery.isFetching || leiturasDosLeads.some((l) => l.isFetching),
    versao: [
      spreadsheetsQuery.dataUpdatedAt,
      semPlanilhaDeLeads ? `${salesSheet?.id ?? ""}:${salesSheetQuery.dataUpdatedAt}` : `${idsDasPlanilhas}:${abasDeLeads.versao}`,
    ].join("|"),
    lidasEm: !semPlanilhaDeLeads ? abasDeLeads.lidasEm : salesSheet ? salesSheetQuery.dataUpdatedAt : Infinity,
    reler: () =>
      Promise.all([
        spreadsheetsQuery.refetch(),
        !semPlanilhaDeLeads ? abasDeLeads.reler() : salesSheet ? salesSheetQuery.refetch() : undefined,
      ]),
  };

  // Story 18.63: diagnóstico do estado das faixas (só client-side data).
  const bandsDiagnostic = useMemo(
    () => ({
      surveysLinked: surveys.length,
      hasLeadsSheet: !!leadsSheet,
      hasAdNameMap: Object.keys(adNameByContent).length > 0,
      surveyHasRows: surveysData.some((d) => ((d?.rows?.length ?? 0) > 0)),
    }),
    [surveys.length, leadsSheet, adNameByContent, surveysDataKey],
  );

  return {
    leads: result.leads,
    hoje,
    planilhasDosLeads,
    leadsByAdName: result.leadsByAdName,
    adNameByContent,
    bandsByAdName: bandsResult.bandsByAdName,
    bandLabels: bandsResult.bandLabels,
    bandsDiagnostic,
    terms: result.terms,
    termsMapping: result.termsMapping,
    leadsByLp: result.leadsByLp,
    leadsPagosPorAnuncio: result.leadsPagosPorAnuncio,
    totalLeads: result.totalLeads,
    isLoading,
    error: error ? error : undefined,
  };
}
