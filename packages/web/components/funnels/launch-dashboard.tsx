"use client";

import * as React from "react";
import { useState, useMemo, useCallback } from "react";
import {
  ehSomavel,
  serieAcumulada,
  type MetricaComparada,
} from "@/lib/utils/comparacao-acumulada";
import { comImpostoMeta } from "@/lib/utils/meta-tax";
import {
  DollarSign,
  MousePointerClick,
  Percent,
  ShoppingCart,
  Layers,
  LinkIcon,
  Users,
  Target,
  BarChart3,
  Link2,
  Banknote,
  UserCheck,
} from "lucide-react";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from "recharts";
import { Skeleton } from "@/components/ui/skeleton";
import { DayRangePicker } from "@/components/ui/day-range-picker";
import {
  useTrafficOverview,
  useTrafficCampaigns,
  useCampaignDailyInsightsBulk,
  type CampaignDailyInsight,
} from "@/lib/hooks/use-traffic-analytics";
import { ConversionFunnel } from "./conversion-funnel";
import { estadoDeSaturacao, linkClicksFromInsight, linkCtr } from "./saturacao";
import { CrossedFunnelDailyTable } from "./crossed-funnel-daily-table";
import { LotesDeIngresso } from "@/components/funnels/lotes-de-ingresso";
import { LeadsByUtmTable } from "./leads-by-utm-table";
import { CplComparisonChart } from "./cpl-comparison-chart";
import { LeadsCumulativeChart } from "./leads-cumulative-chart";
import { LeadsTrendAndGoalChart } from "./leads-trend-and-goal-chart";
import { LeadsProjectionCostBasedChart } from "./leads-projection-cost-based-chart";
import { HotColdSpendDonut } from "./hot-cold-spend-donut";
import { HotColdCountDonut } from "./hot-cold-count-donut";
import { TopCreativesGallery } from "./top-creatives-gallery";
import { RefreshDataButton } from "./refresh-data-button";
import { MetaFreshnessBadge } from "./meta-freshness-badge";
import { CampaignSelector } from "./campaign-selector";
import type { Funnel, FunnelCampaign, StageType, ComparisonDayMetrics } from "@loyola-x/shared";
// Story 19.14: subpath do módulo folha — import de VALOR do `shared` só resolve
// no webpack do Next por aqui (mesmo motivo documentado em `contract.ts`).
import { ehCaptacaoPaga } from "@loyola-x/shared/src/stage-types";
import { useMetaAdsComparison } from "@/lib/hooks/use-meta-ads-comparison";
import { StageSalesSection } from "./stage-sales-section";
// Stories 18.66/18.67 — order bump: representatividade e público. A regra é do
// backend (`utils/order-bump.ts`); aqui só a apresentação.
import { aovCardProps, comboCardProps, orderBumpCardProps, OrderBumpVazio, PublicosTable } from "./order-bump-analysis";
import { KiwifyReconciliationCard } from "./kiwify-reconciliation-card";
import { StageCreativePerformanceTable } from "./stage-creative-performance-table";
import { CamadasDeVideoSection } from "./camadas-de-video-section";
import { LpPerformanceTable } from "@/lib/components/funnels/lp-performance-table";
import { useLpPerformanceData } from "@/lib/hooks/useLpPerformanceData";
import {
  FILTRO_DE_MIDIA_PADRAO,
  type TipoDeMidia,
} from "@/lib/utils/filtro-de-midia-do-criativo";
import { FiltroDeMidiaBotoes } from "./filtro-de-midia-botoes";
import { useUserRole } from "@/lib/hooks/use-user-role";
import { useLpFunnel, useLpFunnelView } from "@/lib/hooks/use-sales-journey";
// Story 18.56: links manuais por LP (lê o stage e salva via PUT existente)
import { useFunnelStage, useSalvarCorrecaoDeLp, useUpdateStage } from "@/lib/hooks/use-funnel-stages";
import { useCampaignPicker, useUpdateFunnel } from "@/lib/hooks/use-funnels";
import { useCrossedFunnelMetrics } from "@/lib/hooks/use-crossed-funnel-metrics";
import { overrideCplWithUniqueIngressos } from "@/lib/utils/funnel-metrics";
import { txConvMidiaPaga } from "@loyola-x/shared/src/taxa-conversao-lp";
import { deveMostrarDadosDiarios } from "@/lib/utils/dados-diarios-visivel";
import { useSurveyAggregation } from "@/lib/hooks/use-survey-aggregation";
import { useFaixasPorDia } from "@/lib/hooks/use-faixas-por-dia";
import { useVisitasDaLp, useVisitasDasLps } from "@/lib/hooks/use-visitas-da-lp";
import { lpKeysDasVisitas } from "@/lib/utils/consolidada-por-lp";
import { aplicarVisitasNaDadosDiarios, consolidadaComVendas, consolidadaDoPeriodo } from "@/lib/utils/visitas-da-lp";
import { deveMostrarColunasDeFaixa, estadoNaEtapa } from "@/lib/utils/faixas-por-dia";
import { useStageSalesData } from "@/lib/hooks/use-stage-sales-data";
import { useStageSalesByDay } from "@/lib/hooks/use-stage-sales-by-day";
import { useStageHotColdBuyers } from "@/lib/hooks/use-stage-hot-cold-buyers";
import {
  useFunnelGroupsLink,
  useFunnelGroupsDaily,
} from "@/lib/hooks/use-funnel-groups";
import { useOrganicLeadsByDay } from "@/lib/hooks/use-organic-leads-by-day";
import { useFunnelAdsetsMap } from "@/lib/hooks/use-funnel-adsets-map";
import { SurveyQualificationSection } from "./survey-qualification-section";
import { GruposDoSendflow } from "./grupos-do-sendflow";
import { MetricTooltip } from "@/components/metrics/metric-tooltip";
import { FormulaChartTooltip } from "@/components/metrics/formula-chart-tooltip";
import {
  buildFunnelSpendFormula,
  buildFunnelLeadsFormula,
  buildFunnelCplFormula,
  buildFunnelConnectRateFormula,
  buildFunnelCtrFormula,
  buildFunnelCpcFormula,
  buildFunnelCpmFormula,
  buildFunnelSurveyFormula,
  buildFunnelDailyFormula,
} from "@/lib/formulas/funnels";
import { ClipboardList, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { fmtCurrency as fmtCurrencyCompleto, fmtInt, fmtPercent as fmtPercentCompleto } from "@/lib/utils/format-number";
import { linhaDedupPessoaProduto, textoDedupDosTotais } from "@/lib/utils/dedup-pessoa-produto";

interface LaunchDashboardProps {
  funnel: Funnel;
  projectId: string;
  stageId?: string;
  stageType?: StageType;
  onCampaignsChange?: (campaigns: FunnelCampaign[]) => void;
}

// Story 18.73: os três formatadores saíram daqui para `lib/utils/format-number`,
// onde o runner do web alcança. O corpo antigo abreviava acima de mil — 1.147 e
// 1.199 viravam ambos "1.1K" — e devolvia "—" para zero, apagando o criativo que
// gastou sem faturar.
const fmtCurrency = fmtCurrencyCompleto;
const fmtNumber = fmtInt;
const fmtPercent = fmtPercentCompleto;

function safeNum(val: string | undefined): number {
  return val ? parseFloat(val) : 0;
}

export function LaunchDashboard({ funnel, projectId, stageId, stageType, onCampaignsChange }: LaunchDashboardProps) {
  const [days, setDays] = useState(90);
  const [showCampaignManager, setShowCampaignManager] = useState(false);
  const { data: pickerData } = useCampaignPicker(showCampaignManager ? projectId : null);
  const updateFunnel = useUpdateFunnel(projectId, funnel.id);
  const campaignIds = funnel.campaigns.map((c) => c.id);
  const campaignIdSet = new Set(campaignIds);

  /**
   * Story 19.14: Captação Paga e Captação de Evento se comportam igual aqui —
   * mesmos hooks, mesmos KPIs, mesmas seções. Uma constante só, declarada antes
   * dos hooks, em vez de repetir a chamada em cada argumento (QA-19.14-03).
   */
  const ehPaga = ehCaptacaoPaga(stageType);

  const { data: overview, isLoading: overviewLoading } = useTrafficOverview(
    projectId, days, campaignIds.length > 0 ? campaignIds : null,
  );
  const { data: salesData, isError: salesError } = useStageSalesData(
    ehPaga ? projectId : null,
    ehPaga ? funnel.id : null,
    ehPaga ? (stageId ?? null) : null,
    "capture",
    days,
  );
  const { data: stageHotColdBuyers } = useStageHotColdBuyers(
    ehPaga ? projectId : null,
    ehPaga ? funnel.id : null,
    ehPaga ? (stageId ?? null) : null,
    "capture",
    days,
  );
  const { data: salesByDayData } = useStageSalesByDay(
    ehPaga ? projectId : null,
    ehPaga ? funnel.id : null,
    ehPaga ? (stageId ?? null) : null,
    days,
  );
  const salesByDay = salesByDayData && !salesByDayData.semDados ? salesByDayData.byDay : null;
  // Story 18.51b: só passa os recortes único/total quando há planilha de vendas
  // com dados. Sem planilha, o backend devolve EMPTY_RESPONSE com objetos vazios
  // ({}), não undefined — passar `undefined` aqui aciona o AC-BUG.1 (tabela mostra
  // "—" em vez de 0/leads sob rótulo "Ingressos").
  const salesTableData = salesData && !salesData.semDados ? salesData : undefined;
  const metrics = useCrossedFunnelMetrics(
    projectId,
    funnel,
    days,
    stageId ?? null,
    salesData && !salesData.semDados ? salesData : null,
    salesByDay,
  );
  // Story 18.52: na Captação Paga, CPL Pago/Geral e Tx Conv. usam ingressos
  // ÚNICOS (não leads). Recalculamos as rows aqui e passamos as MESMAS rows para
  // a tabela e os gráficos de CPL — assim tabela e gráficos ficam coerentes.
  const ingUnicosByDay = ehPaga ? salesTableData?.ingressosUnicosByDay : undefined;
  const paidRows = useMemo(() => {
    if (!ingUnicosByDay) return metrics.rows;
    return metrics.rows.map((r) => {
      const iu = ingUnicosByDay[r.date];
      const pagos = iu ? iu.pago : 0;
      const org = iu ? iu.org : 0;
      const semTrack = iu ? iu.semTrack : 0;
      // Sobrescreve leads→ingressos únicos: além do CPL (helper), o gráfico de
      // Projeção por custo (useLeadsProjection) deriva o CPL de leadsPagos/Org/
      // SemTrack, então precisa desses campos = ingressos únicos na Paga. A tabela
      // não é afetada — na Paga com vendas ela usa ingressosUnicosByDay direto.
      return {
        ...overrideCplWithUniqueIngressos(r, pagos, pagos + org + semTrack),
        leadsPagos: pagos,
        leadsOrg: org,
        leadsSemTrack: semTrack,
      };
    });
  }, [metrics.rows, ingUnicosByDay]);
  // Story 18.91 (AC7): no Funil da Paga a barra é Ingressos únicos — os pagos
  // são o numerador da Mídia Paga; todas as origens, da Consolidada.
  const ingressosNoPeriodo = useMemo(() => {
    if (!ingUnicosByDay) return null;
    const all = Object.values(ingUnicosByDay);
    const pagos = all.reduce((s, v) => s + v.pago, 0);
    return { pagos, totais: all.reduce((s, v) => s + v.pago + v.org + v.semTrack, 0) };
  }, [ingUnicosByDay]);
  const paidTotals = useMemo(() => {
    if (!ingUnicosByDay) return metrics.totals;
    const all = Object.values(ingUnicosByDay);
    const pagos = all.reduce((s, v) => s + v.pago, 0);
    const totais = all.reduce((s, v) => s + v.pago + v.org + v.semTrack, 0);
    return overrideCplWithUniqueIngressos(metrics.totals, pagos, totais);
  }, [metrics.totals, ingUnicosByDay]);
  // Story 18.108: a Consolidada com os visitantes da LP (Plausible). Só a tabela
  // recebe as linhas com a taxa — os gráficos seguem com `paidRows`. O Total e o
  // Funil dividem o MESMO resultado do período pelos visitantes do período (nunca
  // a soma dos dias): ingressos únicos de todas as origens na Paga, leads na
  // Gratuita. Na Paga sem ingressos a Consolidada fica sem número (gate REQ-001):
  // o `?? 0` abaixo nunca chega à tela, porque o estado não é "ok".
  const visitasDaLp = useVisitasDaLp(projectId, funnel.id, stageId, days);
  const estadoDaConsolidada = useMemo(
    () =>
      consolidadaComVendas(visitasDaLp, {
        ehPaga,
        temIngressos: !!ingressosNoPeriodo,
        erro: salesError,
        semDados: !!salesData?.semDados,
      }),
    [visitasDaLp, ehPaga, ingressosNoPeriodo, salesError, salesData?.semDados],
  );
  const resultadoDoPeriodo = ehPaga ? (ingressosNoPeriodo?.totais ?? 0) : metrics.totalLeads;
  const dadosDiariosComVisitas = useMemo(
    () => aplicarVisitasNaDadosDiarios(paidRows, paidTotals, estadoDaConsolidada, resultadoDoPeriodo),
    [paidRows, paidTotals, estadoDaConsolidada, resultadoDoPeriodo],
  );

  const survey = useSurveyAggregation(projectId, funnel.id, stageId ?? null);
  // Story 18.103: Leads A+B e Leads D na "Dados diários" — só Paga e Gratuita (AC1).
  const mostraFaixas = deveMostrarColunasDeFaixa(stageType, !!stageId);
  // Story 18.105 (AC8): na Paga, resposta sem `fonte: "compradores"` (API antiga) vira "—".
  const faixas = estadoNaEtapa(useFaixasPorDia(projectId, funnel.id, stageId, days, mostraFaixas), stageType);
  const { data: campaignData } = useTrafficCampaigns(projectId, days);
  const { data: dailyData, isLoading: dailyLoading, isError: dailyError } =
    useCampaignDailyInsightsBulk(projectId, campaignIds.length > 0 ? campaignIds : null, days);
  const { data: compData } = useMetaAdsComparison(
    projectId, funnel.id, stageId ?? null, funnel.compareFunnelId, days,
  );

  // Grupos: card "Pessoas no grupo" (último relatório). Renderiza só se vinculado.
  const groupsLinkQuery = useFunnelGroupsLink(projectId, funnel.id);
  const isGroupsLinked = !!groupsLinkQuery.data;
  const groupsDateRange = useMemo(() => {
    const to = new Date();
    const from = new Date(to.getTime() - days * 24 * 60 * 60 * 1000);
    return {
      from: from.toISOString().slice(0, 10),
      to: to.toISOString().slice(0, 10),
    };
  }, [days]);
  const groupsDailyQuery = useFunnelGroupsDaily(projectId, funnel.id, {
    from: groupsDateRange.from,
    to: groupsDateRange.to,
    enabled: isGroupsLinked,
  });
  const groupsKpis = groupsDailyQuery.data?.kpis ?? null;
  const showGroupParticipants = isGroupsLinked && groupsKpis !== null && groupsKpis.participants > 0;

  // Breakdown por campanha (cada campanha = "grupo" no contexto Loyola) pra
  // mostrar no tooltip do card "Pessoas no grupo". Pega o último ponto da
  // série de cada campanha e ordena por participantes desc.
  const groupsBreakdownRows = useMemo(() => {
    const campaigns = groupsDailyQuery.data?.campaigns ?? [];
    if (campaigns.length === 0) return [];
    return campaigns
      .map((c) => {
        const last = c.series[c.series.length - 1];
        return { name: c.campaignName, participants: last?.participants ?? 0 };
      })
      .filter((r) => r.participants > 0)
      .sort((a, b) => b.participants - a.participants);
  }, [groupsDailyQuery.data]);

  // Pesquisas orgânicas: linha "Leads Gratuitos" no chart de Leads Acumulados
  const organicLeads = useOrganicLeadsByDay(projectId, funnel.id, stageId ?? null);

  // Map adset_id → adset_name pra resolver utm_medium nos tooltips e tabelas.
  // utm_medium na planilha de leads/vendas armazena o adset_id; aqui resolvemos
  // pro nome humano e re-agrupamos pelos mesmos nomes.
  const { adsetsMap } = useFunnelAdsetsMap(projectId, campaignIds, days);

  const hasComparison = !!(compData && !compData.semDados);
  const compTotals = hasComparison ? compData!.totals : null;
  const compDays = hasComparison ? compData!.days : null;

  function calcDelta(current: number | null | undefined, comparison: number | null): number {
    if (current == null || comparison == null || comparison === 0) return 0;
    return ((current - comparison) / Math.abs(comparison)) * 100;
  }

  const compSpend = compTotals ? compTotals.spend : null;
  const compCtr = compTotals && compTotals.impressions > 0
    ? (compTotals.clicks / compTotals.impressions) * 100
    : null;
  const compCpc = compTotals && compTotals.clicks > 0
    ? compTotals.spend / compTotals.clicks
    : null;
  const compCpm = compTotals && compTotals.impressions > 0
    ? (compTotals.spend / compTotals.impressions) * 1000
    : null;
  // Na Captação Paga a pesquisa é respondida por quem COMPROU o ingresso, não
  // pelo lead de popup — o denominador da taxa de resposta são os ingressos
  // únicos (e-mails distintos que compraram, order bumps fora). Mesma virada de
  // base que a Story 18.52 fez no CPL/Tx Conv. Na Gratuita segue por leads, e aí
  // o numerador continua sendo o match respostas↔planilha de leads.
  const isPaidCapture = ehPaga;
  const compradoresUnicos = useMemo(
    () =>
      Object.values(salesData?.ingressosUnicosByDay ?? {}).reduce(
        (s, v) => s + v.pago + v.org + v.semTrack,
        0,
      ),
    [salesData],
  );
  const surveyDenominator = isPaidCapture ? compradoresUnicos : metrics.totalLeads;
  const surveyNumerator = isPaidCapture ? survey.totalResponses : survey.matchedResponses;
  const surveyResponseRate = surveyNumerator > 0 && surveyDenominator > 0
    ? Math.min((surveyNumerator / surveyDenominator) * 100, 100)
    : null;

  // Filter campaign table to only funnel campaigns
  const funnelCampaigns = useMemo(() => {
    if (!campaignData) return [];
    return campaignData.campaigns.filter((c) => campaignIdSet.has(c.campaignId));
  }, [campaignData, campaignIdSet]);

  if (campaignIds.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border/30 p-12 text-center space-y-2">
        <LinkIcon className="h-8 w-8 mx-auto text-muted-foreground" />
        <p className="text-muted-foreground">Nenhuma campanha vinculada a este funil.</p>
        <p className="text-sm text-muted-foreground">Edite o funil para vincular campanhas do Meta Ads.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header: period selector + refresh + campaign manager */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <DayRangePicker days={days} onDaysChange={setDays} />
          <RefreshDataButton />
          <MetaFreshnessBadge projectId={projectId} />
        </div>
        <Button
          variant="outline"
          size="sm"
          className="gap-1.5 text-xs"
          onClick={() => setShowCampaignManager(!showCampaignManager)}
        >
          <Settings2 className="h-3.5 w-3.5" />
          {funnel.campaigns.length} campanha{funnel.campaigns.length !== 1 ? "s" : ""}
        </Button>
      </div>

      {/* Campaign manager (expandable) */}
      {showCampaignManager && pickerData && (
        <div className="rounded-xl border border-border/30 bg-card/60 p-4 space-y-3">
          <p className="text-xs font-medium text-muted-foreground">Gerenciar campanhas do funil</p>
          <CampaignSelector
            campaigns={pickerData.campaigns ?? []}
            accountLinked={pickerData.accountLinked}
            accounts={pickerData.accounts}
            accountErrors={pickerData.accountErrors}
            value={funnel.campaigns}
            onChange={(campaigns: FunnelCampaign[]) => {
              if (onCampaignsChange) {
                onCampaignsChange(campaigns);
              } else {
                updateFunnel.mutate(
                  { campaigns },
                  { onSuccess: () => toast.success("Campanhas atualizadas!") }
                );
              }
            }}
          />
        </div>
      )}

      {/* Aviso: etapa equivalente não encontrada no funil de comparação */}
      {compData && compData.semDados && compData.reason === "no_matching_stage" && (
        <p className="text-xs text-muted-foreground/70 border border-border/20 rounded-lg px-3 py-2">
          Nenhuma etapa do tipo equivalente encontrada no funil de comparação.
        </p>
      )}

      {/* KPI Cards — Meta only.
          Se overview vier null (Meta API sem dados pro range escolhido — comum em
          filtros estreitos como "Hoje" antes do dado processar), renderiza cards
          com zeros em vez de esconder a seção. */}
      {overviewLoading || metrics.isLoading ? (
        <div className="grid gap-3 grid-cols-2 sm:grid-cols-4 xl:grid-cols-7">
          {Array.from({ length: 7 }).map((_, i) => <Skeleton key={i} className="h-20 rounded-xl" />)}
        </div>
      ) : (
        (() => {
          const f = { days, funnelType: "launch" as const, funnelName: funnel?.name };
          const showFaturamento = ehPaga && !!stageId && !!salesData && !salesData.semDados;
          const showVendaIngressos = metrics.totalVendas !== null;
          const showTaxaCheckout = metrics.checkoutConversionRate !== null;
          // Story 18.51c: cards de ingressos/faturamento único vs total. Somam os
          // *ByDay (mesma base do footer da tabela 18.51b) — NÃO os escalares
          // ingressosUnicos/faturamentoUnico — pra bater exatamente com a tabela e
          // o gráfico quando há venda sem dataVenda (carry-forward QA #2/#3).
          const sumOrigem = (v?: { pago: number; org: number; semTrack: number }) =>
            v ? v.pago + v.org + v.semTrack : 0;
          const sumAllOrigem = (rec?: Record<string, { pago: number; org: number; semTrack: number }>) =>
            rec ? Object.values(rec).reduce((s, v) => s + sumOrigem(v), 0) : 0;
          const sumAllNum = (rec?: Record<string, number>) =>
            rec ? Object.values(rec).reduce((s, v) => s + v, 0) : 0;
          const ingressosUnicosCard = sumAllOrigem(salesData?.ingressosUnicosByDay);
          const ingressosTotaisCard = sumAllOrigem(salesData?.ingressosTotaisByDay);
          const faturamentoUnicoCard = sumAllNum(salesData?.faturamentoUnicoByDay);
          const faturamentoTotalCard = sumAllNum(salesData?.faturamentoTotalByDay);
          // Tooltip "Ingressos totais" = detalhamento por produto (mesmo formato da
          // tabela 18.51b). Reusado nos cards Ingressos e Venda ingressos.
          const ingressosTotaisTooltip = (() => {
            // Story 41.12 (AC8): a recompra do mesmo produto pela mesma pessoa
            // não soma — uma linha diz quanto saiu (ausente na API antiga).
            const dedup = linhaDedupPessoaProduto(salesData?.dedupPessoaProduto);
            const rodape = dedup ? `\n\n${dedup}` : "";
            // UX-001 (gate 41.12): com a camada 2, "sem dedup" deixou de ser verdade.
            const cabeca = `Ingressos totais = todas as vendas (todos os produtos); ${textoDedupDosTotais(salesData?.dedupPessoaProduto)}.`;
            const pp = salesData?.ingressosPorProduto;
            if (!pp || pp.length === 0) {
              return cabeca + rodape;
            }
            const linhas = pp
              .map((p) => `  ${p.produto}${p.isOrderBump ? " (order bump)" : ""}: ${fmtNumber(p.count)}`)
              .join("\n");
            return cabeca + "\nPor produto:\n" + linhas + rodape;
          })();
          const ingressosUnicosTooltip =
            "Ingressos únicos = e-mails distintos que compraram o produto da captação (order bumps não contam). Por e-mail, a compra mais recente.";
          const showIngressos = showFaturamento;
          // Story 18.52 AC2/AC3: na Paga o CPL usa ingressos únicos (paidTotals já
          // recalculado) e os rótulos viram "CPL Pago Único" / "CPL Geral Único".
          // `isPaidCapture` vem do escopo do componente (usado também na pesquisa).
          const cplPagoVal = isPaidCapture ? paidTotals.cplPg : metrics.cplPago;
          const cplGeralVal = isPaidCapture ? paidTotals.cplG : metrics.cplGeral;
          const cplPagoLabel = isPaidCapture ? "CPL Pago Único" : "CPL Pago";
          const cplGeralLabel = isPaidCapture ? "CPL Geral Único" : "CPL Geral";
          // Story 18.66 — `null` quando a etapa não tem produto marcado como
          // order bump, que é o caso de 17 das 20 planilhas em produção.
          const obCard = orderBumpCardProps(salesData?.orderBump);
          // AOV no topo: valor médio do pedido. Independe de order bump
          // configurado — é receita ÷ compradores — então aparece mesmo nas
          // etapas sem bump marcado.
          const aovCard = aovCardProps(salesData?.orderBump);
          // Story 18.69 — o combo tem card próprio, ao lado do order bump.
          const comboCard = comboCardProps(salesData?.orderBump);
          let colCount = 7; // base: Investimento, Leads, CPL, Connect, CTR, CPC, CPM
          if (showFaturamento) colCount++;
          if (obCard) colCount++;
          if (aovCard) colCount++;
          if (comboCard) colCount++;
          // Story 18.52 AC6: card "Ingressos" removido — não conta mais no grid.
          if (showVendaIngressos) colCount++;
          if (showTaxaCheckout) colCount++;
          if (surveyResponseRate !== null) colCount++;
          if (showGroupParticipants) colCount++;
          // Mapa estático — Tailwind JIT não detecta classes dinâmicas em template strings.
          // Breakpoints: xl (1280px) pra grids até 8 cols, 2xl (1536px) pra 9-12 cols.
          // Em telas < xl (notebooks comuns 1024-1279) quebra em sm:grid-cols-4 pra evitar scroll horizontal.
          const gridClass =
            colCount <= 7 ? "grid-cols-2 sm:grid-cols-4 xl:grid-cols-7"
              : colCount === 8 ? "grid-cols-2 sm:grid-cols-4 xl:grid-cols-8"
                : colCount === 9 ? "grid-cols-2 sm:grid-cols-4 2xl:grid-cols-9"
                  : colCount === 10 ? "grid-cols-2 sm:grid-cols-4 2xl:grid-cols-10"
                    : colCount === 11 ? "grid-cols-2 sm:grid-cols-4 2xl:grid-cols-11"
                      : "grid-cols-2 sm:grid-cols-4 2xl:grid-cols-12";
          return (
            <div className={`grid gap-3 ${gridClass}`}>
              <MetricTooltip label="Investimento" value={fmtCurrency(metrics.spend)} formula={buildFunnelSpendFormula(metrics.spend, f)}>
                <KpiCard icon={DollarSign} label="Investimento" value={fmtCurrency(metrics.spend)} hintTooltip
                  comparison={compSpend !== null && metrics.spend != null ? {
                    display: fmtCurrency(compSpend),
                    delta: calcDelta(metrics.spend, compSpend),
                    higherIsBetter: false,
                  } : undefined}
                />
              </MetricTooltip>
              {/* AOV — valor médio do pedido. Ao lado do Faturamento Total
                  porque é a mesma receita vista por comprador. */}
              {aovCard && (
                <KpiCard
                  icon={ShoppingCart}
                  label="AOV"
                  value={aovCard.value}
                  title={aovCard.title}
                  hintTooltip
                  subValue={
                    <span className="block text-[10px] text-muted-foreground">{aovCard.sub}</span>
                  }
                />
              )}
              {/* Story 18.69 — o combo substitui o ingresso com o extra
                  embutido. NUNCA somado ao order bump: são duas ofertas. */}
              {comboCard && (
                <KpiCard
                  icon={Layers}
                  label="Combo"
                  value={comboCard.value}
                  title={comboCard.title}
                  hintTooltip
                  subValue={
                    <span className="block space-y-0.5">
                      <span className="block tabular-nums">{comboCard.valor}</span>
                      <span className="block text-[10px] text-muted-foreground">{comboCard.adesao}</span>
                    </span>
                  }
                />
              )}
              {/* Story 18.66 — quanto do faturamento veio da caixinha do
                  checkout. Ao lado do Faturamento Total, que é o denominador. */}
              {obCard && (
                <KpiCard
                  icon={Percent}
                  label="Order Bump"
                  value={obCard.value}
                  title={obCard.title}
                  hintTooltip
                  subValue={
                    <span className="block space-y-0.5">
                      <span className="block tabular-nums">{obCard.valorAcessorio}</span>
                      <span className="block text-[10px] text-muted-foreground">{obCard.adesao}</span>
                      {obCard.avulso && (
                        <span className="block text-[10px] text-amber-600 dark:text-amber-400">
                          {obCard.avulso}
                        </span>
                      )}
                    </span>
                  }
                />
              )}
              {showFaturamento && (
                <KpiCard
                  icon={Banknote}
                  label="Faturamento Total"
                  value={fmtCurrency(faturamentoTotalCard)}
                  title={
                    `Faturamento Total: todos os produtos (captação + order bumps); ${textoDedupDosTotais(salesData?.dedupPessoaProduto)}.\n` +
                    "Distribuição por origem abaixo (base: Total).\n" +
                    "Único: produto da captação, dedup por e-mail (compra mais recente)."
                  }
                  subValue={
                    (() => {
                      // Story 18.54 AC1: valor principal = Total; origem abaixo; Único
                      // no rodapé. Percentuais com base no Total exibido (soma dos *ByDay).
                      const total = faturamentoTotalCard;
                      const byFonte = new Map(
                        (salesData?.porUtmSource ?? []).map(item => [item.fonte, item])
                      );
                      const order = ["Pago", "Orgânico", "Sem Track"];
                      return (
                        <>
                          {order.map(fonte => {
                            const item = byFonte.get(fonte);
                            const bruto = item?.bruto ?? 0;
                            const pct = total > 0 ? ((bruto / total) * 100).toFixed(2) : "0";
                            return (
                              <div key={fonte}>
                                {fonte}: {fmtCurrency(bruto)} ({pct}%)
                              </div>
                            );
                          })}
                          <div className="font-medium text-foreground">
                            Único: {fmtCurrency(faturamentoUnicoCard)}
                          </div>
                        </>
                      );
                    })()
                  }
                  hintTooltip
                />
              )}
              <MetricTooltip label="Leads" value={metrics.hasLinkedSheet ? fmtNumber(metrics.totalLeads) : "—"} formula={metrics.hasLinkedSheet ? buildFunnelLeadsFormula(metrics.totalLeads, f, { pagos: metrics.leadsPagos, org: metrics.leadsOrg, semTrack: metrics.leadsSemTrack }) : undefined}>
                <KpiCard
                  icon={Users}
                  label={ehPaga ? "Leads Popup" : "Leads únicos"}
                  value={metrics.hasLinkedSheet ? fmtNumber(metrics.totalLeads) : "—"}
                  subValue={metrics.hasLinkedSheet
                    ? (
                      <>
                        <div>Pagos: {fmtNumber(metrics.leadsPagos)}</div>
                        <div>Org: {fmtNumber(metrics.leadsOrg)}</div>
                        <div>S/ Track: {fmtNumber(metrics.leadsSemTrack)}</div>
                      </>
                    )
                    : "Vincule uma planilha"}
                  hintTooltip={metrics.hasLinkedSheet}
                />
              </MetricTooltip>
              {/* Story 18.52 AC6: card "Ingressos" removido (consolidado aqui). */}
              {ehPaga && metrics.totalVendas !== null && (
                <KpiCard
                  icon={Banknote}
                  label="Venda Ingressos Únicos"
                  value={fmtNumber(showIngressos ? ingressosUnicosCard : metrics.totalVendas)}
                  title={showIngressos ? ingressosUnicosTooltip + "\n\n" + ingressosTotaisTooltip : undefined}
                  subValue={
                    <>
                      {showIngressos && (
                        <div title={ingressosTotaisTooltip} className="cursor-help">
                          Ingresso+OrderBump: {fmtNumber(ingressosTotaisCard)}
                        </div>
                      )}
                      {/* Ingressos emitidos, direto dos lotes do evento na
                          Kiwify. Aparece SEMPRE que existe — a primeira versão
                          só mostrava quando diferia do número de vendas, e
                          bastava os dois coincidirem num recorte para a linha
                          sumir sem explicação.

                          É o total do EVENTO, não do período: os lotes contam
                          desde a abertura das vendas, e o filtro de dias acima
                          não se aplica a ele. */}
                      {salesData?.ingressosReais != null && (
                        <div
                          className="cursor-help font-medium text-primary"
                          title={
                            "Ingressos emitidos segundo os lotes do evento na Kiwify.\n" +
                            "Difere das vendas porque uma compra pode levar vários ingressos.\n" +
                            "É o total do evento — não segue o filtro de período."
                          }
                        >
                          Ingressos emitidos: {fmtNumber(salesData.ingressosReais)}
                          <span className="ml-1 font-normal text-muted-foreground">(evento todo)</span>
                        </div>
                      )}
                    </>
                  }
                  hintTooltip={showIngressos}
                />
              )}
              <MetricTooltip label={cplPagoLabel} value={metrics.hasLinkedSheet ? fmtCurrency(cplPagoVal) : "—"} formula={!isPaidCapture && metrics.hasLinkedSheet ? buildFunnelCplFormula(metrics.spend, metrics.leadsPagos, f, "pago") : undefined}>
                <KpiCard
                  icon={Target}
                  label={cplPagoLabel}
                  value={metrics.hasLinkedSheet ? fmtCurrency(cplPagoVal) : "—"}
                  title={isPaidCapture
                    ? "CPL Pago Único = Investimento ÷ Ingressos únicos pagos.\nCPL Geral Único = Investimento ÷ Ingressos únicos totais (pago+org+sem track)."
                    : undefined}
                  subValue={metrics.hasLinkedSheet
                    ? `${cplGeralLabel}: ${fmtCurrency(cplGeralVal)}`
                    : "Vincule uma planilha"}
                  hintTooltip={metrics.hasLinkedSheet}
                />
              </MetricTooltip>
              <MetricTooltip label="Connect Rate" value={fmtPercent(metrics.connectRate)} formula={buildFunnelConnectRateFormula(metrics.connectRate, f)}>
                <KpiCard icon={Link2} label="Connect Rate" value={fmtPercent(metrics.connectRate)}
                  valueClassName={metrics.connectRate != null ? (metrics.connectRate > 70 ? "text-emerald-500" : "text-amber-500") : undefined}
                  hintTooltip />
              </MetricTooltip>
              <MetricTooltip label="CTR" value={fmtPercent(metrics.ctr)} formula={buildFunnelCtrFormula(metrics.ctr, f)}>
                <KpiCard icon={Percent} label="CTR" value={fmtPercent(metrics.ctr)} hintTooltip
                  comparison={compCtr !== null && metrics.ctr != null ? {
                    display: fmtPercent(compCtr),
                    delta: calcDelta(metrics.ctr, compCtr),
                    higherIsBetter: true,
                  } : undefined}
                />
              </MetricTooltip>
              <MetricTooltip label="CPC" value={fmtCurrency(metrics.cpc)} formula={buildFunnelCpcFormula(metrics.cpc, f)}>
                <KpiCard icon={MousePointerClick} label="CPC" value={fmtCurrency(metrics.cpc)} hintTooltip
                  comparison={compCpc !== null && metrics.cpc != null ? {
                    display: fmtCurrency(compCpc),
                    delta: calcDelta(metrics.cpc, compCpc),
                    higherIsBetter: false,
                  } : undefined}
                />
              </MetricTooltip>
              <MetricTooltip label="CPM" value={fmtCurrency(metrics.cpm)} formula={buildFunnelCpmFormula(metrics.cpm, f)}>
                <KpiCard icon={BarChart3} label="CPM" value={fmtCurrency(metrics.cpm)} hintTooltip
                  comparison={compCpm !== null && metrics.cpm != null ? {
                    display: fmtCurrency(compCpm),
                    delta: calcDelta(metrics.cpm, compCpm),
                    higherIsBetter: false,
                  } : undefined}
                />
              </MetricTooltip>
              {ehPaga && metrics.checkoutConversionRate !== null && (
                <KpiCard
                  icon={Percent}
                  label="Taxa Checkout"
                  value={fmtPercent(metrics.checkoutConversionRate)}
                  subValue={metrics.vendasPago !== null && metrics.checkoutVisits ? `${fmtNumber(metrics.vendasPago)} ÷ ${fmtNumber(metrics.checkoutVisits)}` : "—"}
                />
              )}
              {surveyResponseRate !== null && survey && (
                <MetricTooltip
                  label="Pesquisa"
                  value={`${surveyResponseRate.toFixed(1)}%`}
                  formula={buildFunnelSurveyFormula(surveyNumerator, surveyDenominator, isPaidCapture ? "compradores" : "leads")}
                >
                  <div className={`rounded-xl border p-3 hover:border-border/50 transition-colors cursor-help ${surveyResponseRate >= 30 ? "border-emerald-500/30 bg-emerald-500/5" : surveyResponseRate >= 10 ? "border-amber-500/30 bg-amber-500/5" : "border-red-500/30 bg-red-500/5"}`}>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Pesquisa</span>
                      <ClipboardList className="h-3.5 w-3.5 text-muted-foreground/50" />
                    </div>
                    <p className="text-xl font-bold tracking-tight underline decoration-dotted decoration-muted-foreground/40 underline-offset-4">{surveyResponseRate.toFixed(1)}%</p>
                    {isPaidCapture ? (
                      <>
                        <p className="text-[9px] text-muted-foreground">{fmtNumber(compradoresUnicos)} compradores únicos</p>
                        <p className="text-[9px] text-muted-foreground">{fmtNumber(survey.totalResponses)} respostas da pesquisa</p>
                      </>
                    ) : (
                      <>
                        <p className="text-[9px] text-muted-foreground">{metrics.totalLeads} leads no total</p>
                        <p className="text-[9px] text-muted-foreground">{survey.matchedResponses} com match · {survey.unmatchedResponses} sem match</p>
                      </>
                    )}
                  </div>
                </MetricTooltip>
              )}
              {showGroupParticipants && groupsKpis && (
                <GroupsKpiCardWithTooltip
                  participants={groupsKpis.participants}
                  deltaParticipants={groupsKpis.deltaParticipants}
                  asOf={groupsKpis.asOf}
                  rows={groupsBreakdownRows}
                />
              )}
            </div>
          );
        })()
      )}

      {/*
        Quais ingressos saíram, lote a lote.

        Vem logo depois dos números do topo porque responde a pergunta que o
        "Ingressos emitidos: 28" abre e não fecha: 28 de quê. A planilha de
        vendas não tem essa quebra — a venda da Kiwify não diz de qual lote é
        o ingresso.
      */}
      {(salesData?.lotesDeIngresso?.length ?? 0) > 0 && (
        <LotesDeIngresso lotes={salesData!.lotesDeIngresso!} />
      )}

      {/* Dados diários — tabela cruzada (Story 18.3). Story 18.86: na Paga
          aparece também só com a planilha de vendas, sem a de leads. */}
      {deveMostrarDadosDiarios({
        ehPaga,
        temPlanilhaDeLeads: metrics.hasLinkedSheet,
        temVendas: salesTableData !== undefined,
        qtdDias: metrics.rows.length,
      }) ? (
        <CrossedFunnelDailyTable
          rows={dadosDiariosComVisitas.rows}
          totals={dadosDiariosComVisitas.totals}
          surveyTotal={survey.totalResponses}
          surveyMatched={survey.matchedResponses}
          surveyUnmatched={survey.unmatchedResponses}
          salesByDay={salesByDay ?? undefined}
          ingressosUnicosByDay={salesTableData?.ingressosUnicosByDay}
          ingressosTotaisByDay={salesTableData?.ingressosTotaisByDay}
          faturamentoUnicoByDay={salesTableData?.faturamentoUnicoByDay}
          faturamentoTotalByDay={salesTableData?.faturamentoTotalByDay}
          ingressosPorProduto={salesTableData?.ingressosPorProduto}
          adsetsMap={adsetsMap}
          projectId={projectId}
          funnelId={funnel.id}
          stageType={stageType}
          faixas={mostraFaixas ? faixas : undefined}
        />
      ) : null}

      {/* Leads captados por UTM — explorador da planilha de leads conectada */}
      {metrics.hasLinkedSheet && (
        <LeadsByUtmTable projectId={projectId} funnelId={funnel.id} stageId={stageId} days={days} />
      )}

      {/* CPL Pago vs CPL Geral (Story 18.4) — Story 18.52: rows com CPL por ingressos únicos na Paga */}
      {metrics.hasLinkedSheet && metrics.rows.length > 0 ? (
        <CplComparisonChart rows={paidRows} isPaidCapture={ehPaga} />
      ) : null}

      {/* Leads Acumulados (Story 18.4) — Story 18.53: paidRows + rótulos "Ingressos" na Paga */}
      {metrics.hasLinkedSheet && metrics.rows.length > 0 ? (
        <LeadsCumulativeChart
          rows={paidRows}
          leadsGratuitosByDay={organicLeads.hasOrganicSurveys ? organicLeads.byDay : undefined}
          isPaidCapture={ehPaga}
        />
      ) : null}

      {/* Story 18.57: na Paga, os blocos de análise de mídia ficam em sequência
          logo abaixo de Ingressos Acumulados — Testes de LPs e, na sequência,
          Desempenho de Criativos (extraído de dentro de "Vendas de Captação"). */}
      {ehPaga && stageId && (
        <LpPerformanceSection
          projectId={projectId}
          funnelId={funnel.id}
          stageId={stageId}
          days={days}
          stageType={stageType}
        />
      )}
      {/* Story 43.8 — as três camadas do vídeo, ao lado da tabela de criativos.
          A tabela responde "quanto rendeu"; esta seção responde ONDE o vídeo
          perde o espectador, que é o que orienta o recorte.

          Vale para Paga e para Gratuita: a leitura é sobre o CRIATIVO, e o
          criativo é o mesmo dos dois lados. */}
      {stageId && <CamadasDeVideoSection projectId={projectId} campaignIds={campaignIds} />}

      {ehPaga && stageId && (
        <div className="space-y-4 pt-2 border-t border-border/30">
          <h3 className="text-base font-semibold">Desempenho de Criativos (Meta Ads)</h3>
          <StageCreativePerformanceTable
            projectId={projectId}
            funnelId={funnel.id}
            stageId={stageId}
            days={days}
            stageType={stageType}
          />
        </div>
      )}

      {/* Leads: Tendência + Meta (Story 18.19) + Inputs por Etapa (Story 18.27) — Story 18.53 */}
      {metrics.hasLinkedSheet && metrics.rows.length > 0 ? (
        <LeadsTrendAndGoalChart rows={paidRows} funnelId={funnel.id} funnel={funnel} projectId={projectId} stageId={stageId} isPaidCapture={ehPaga} />
      ) : null}

      {/* NOVO: Leads Projeção Baseada em Custo (Story 18.39) */}
      {metrics.hasLinkedSheet && metrics.rows.length > 0 ? (
        <LeadsProjectionCostBasedChart rows={paidRows} funnelId={funnel.id} funnel={funnel} projectId={projectId} stageId={stageId} isPaidCapture={ehPaga} />
      ) : null}

      {/* CTR × CPM — Saturation Chart */}
      <SecaoDeSaturacao
        dailyData={dailyData}
        carregando={dailyLoading}
        falhou={dailyError}
        comparisonDays={compDays ?? undefined}
        compFunnelName={compData?.compareFunnelName}
      />

      {/* Comparação de Lançamentos (atual × comparado) — só quando há funil de comparação */}
      {hasComparison && compDays && dailyData && dailyData.length > 0 && (
        <FunnelComparisonChart
          data={dailyData}
          comparisonDays={compDays}
          compFunnelName={compData?.compareFunnelName}
          atualSalesByDay={compData?.atualSalesByDay}
          compareStartDate={funnel.compareStartDate ?? null}
          onCompareStartDateChange={(novaData) =>
            updateFunnel.mutate(
              { compareStartDate: novaData },
              {
                onSuccess: () =>
                  toast.success(
                    novaData
                      ? `Dia 1 da comparação: ${novaData.split("-").reverse().join("/")}`
                      : "Comparação voltou ao 1º dia com anúncio",
                  ),
                onError: (e) => toast.error(e instanceof Error ? e.message : "Não consegui salvar"),
              },
            )
          }
        />
      )}


      {/* Donut Hot/Cold/Outros + Funil de Conversão lado-a-lado 50/50 (Story 18.4) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {funnelCampaigns.length > 0 ? (
          <HotColdSpendDonut campaigns={funnelCampaigns} />
        ) : (
          <div className="rounded-xl border border-border/30 bg-card/60 p-5">
            <h3 className="text-sm font-semibold mb-4">Distribuição de Investimento</h3>
            <EmptyState />
          </div>
        )}

        <div className="rounded-xl border border-border/30 bg-card/60 p-5">
          <h3 className="text-sm font-semibold mb-4">Funil de Conversão</h3>
          <ConversionFunnel
            impressions={overview?.totalImpressions ?? 0}
            linkClicks={overview?.totalLinkClicks ?? null}
            landingPageViews={overview?.totalLandingPageViews ?? null}
            leads={ehPaga ? (ingressosNoPeriodo?.totais ?? null) : metrics.totalLeads}
            checkoutVisits={ehPaga ? metrics.checkoutVisits : null}
            sales={ehPaga ? metrics.totalVendas : null}
            leadsLabel={ehPaga ? "Ingressos únicos" : undefined}
            taxasDaLp={{
              midiaPaga: txConvMidiaPaga(
                ehPaga ? (ingressosNoPeriodo?.pagos ?? 0) : metrics.leadsPagos,
                overview?.totalLandingPageViews ?? 0,
              ),
              consolidada: consolidadaDoPeriodo(resultadoDoPeriodo, estadoDaConsolidada),
            }}
          />
        </div>
      </div>

      {/* Hot/Cold Leads (sempre) + Hot/Cold Compradores (apenas paid) — categorização por utm_term */}
      {(metrics.hotColdLeads || metrics.hotColdBuyers) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {metrics.hotColdLeads ? (
            <HotColdCountDonut
              aggregate={metrics.hotColdLeads}
              title="Distribuição de Leads (Hot/Cold)"
              noun={{ singular: "lead", plural: "leads" }}
            />
          ) : (
            <div className="rounded-xl border border-border/30 bg-card/60 p-5">
              <h3 className="text-sm font-semibold mb-4">Distribuição de Leads (Hot/Cold)</h3>
              <p className="py-8 text-center text-sm text-muted-foreground">
                Mapeie a coluna <span className="font-mono">utm_term</span> na planilha de leads para ver a distribuição.
              </p>
            </div>
          )}

          {ehPaga && (() => {
            // Prioriza planilha de stage_sales (Captação) — onde o usuário mapeia utm_term.
            // Fallback pra planilha funnel-spreadsheet (sales/custom) caso a stage não tenha
            // mapping mas o funil tenha.
            const stageBuyers = stageHotColdBuyers?.hasMapping
              ? {
                  hot: stageHotColdBuyers.hot,
                  cold: stageHotColdBuyers.cold,
                  outros: stageHotColdBuyers.outros,
                  total: stageHotColdBuyers.total,
                  items: stageHotColdBuyers.items,
                }
              : null;
            const buyers = stageBuyers ?? metrics.hotColdBuyers;
            return buyers ? (
              <HotColdCountDonut
                aggregate={buyers}
                title="Distribuição de Compradores (Hot/Cold)"
                noun={{ singular: "comprador", plural: "compradores" }}
              />
            ) : (
              <div className="rounded-xl border border-border/30 bg-card/60 p-5">
                <h3 className="text-sm font-semibold mb-4">Distribuição de Compradores (Hot/Cold)</h3>
                <p className="py-8 text-center text-sm text-muted-foreground">
                  Mapeie a coluna <span className="font-mono">utm_term</span> na planilha de vendas (Captação) para ver a distribuição.
                </p>
              </div>
            );
          })()}
        </div>
      )}

      {/* Aplicações por dia foi movido para a etapa de Vendas (perto do volume
          de vendas) — ver sales-stage-view.tsx. */}

      {/* Resultados da Pesquisa — Qualificação do público (Story 18.6 sub-feature 3.a) */}
      <SurveyQualificationSection
        isLoading={survey.isLoading}
        hasSurveys={survey.totalResponses > 0 || !!survey.fallbackReason}
        data={{
          byQuestion: survey.byQuestion,
          byQuestionByOrigin: survey.byQuestionByOrigin,
          questions: survey.questions,
          totalResponses: survey.totalResponses,
          usingFallback: survey.usingFallback,
          fallbackReason: survey.fallbackReason,
          matchedResponses: survey.matchedResponses,
          unmatchedResponses: survey.unmatchedResponses,
        }}
      />

      {/* Dashboard Financeiro — apenas etapas pagas (Story 19.6) */}
      {ehPaga && stageId && (
        <div className="space-y-6 pt-2 border-t border-border/30">
          <h3 className="text-base font-semibold">Vendas</h3>

          {/* Conferência com a Kiwify: mora aqui, no topo de "Vendas", porque é
              onde a dúvida sobre o número aparece. Antes ficava só na etapa do
              tipo `sales`, que a Captação Paga e a de Evento nem usam — a
              configuração existia e ninguém achava. */}
          <KiwifyReconciliationCard projectId={projectId} funnelId={funnel.id} stageId={stageId} />
          {/* Story 18.57: tabela de Criativos saiu daqui — vive standalone
              abaixo dos Testes de LPs (após Ingressos Acumulados) */}
          <StageSalesSection
            projectId={projectId}
            funnelId={funnel.id}
            stageId={stageId}
            subtype="capture"
            title="Vendas de Captação"
            days={days}
            stageType={stageType}
            adsetsMap={adsetsMap}
            showCreativeTable={false}
          />
          {/* Story 18.67 — onde o order bump funciona e quanto vale um
              comprador de cada origem. Fica no bloco de Vendas porque as duas
              perguntas são sobre quem comprou, não sobre quem chegou. */}
          <PublicosTable
            publicos={salesData?.publicos}
            temBump={salesData?.orderBump?.temConfiguracao ?? false}
            temCombo={(salesData?.orderBump?.comboReceita ?? 0) > 0}
          />
          {/* Story 18.66 (AC6) — a configuração existe desde a 18.51 e está
              vazia em quase todo lugar. Provavelmente porque ninguém sabe. */}
          <OrderBumpVazio ob={salesData?.orderBump} />
          <div className="border-t border-border/20" />
          <StageSalesSection
            projectId={projectId}
            funnelId={funnel.id}
            stageId={stageId}
            subtype="main_product"
            title="Produto Principal"
            days={days}
            adsetsMap={adsetsMap}
          />
        </div>
      )}

      {/* Grupos — tracking de participantes via planilha (Story 26.1) */}
      <GruposDoSendflow projectId={projectId} funnelId={funnel.id} />

      {/* Story 18.41: Creative Performance Table for Free stages */}
      {stageType === "free" && stageId && (
        <div className="space-y-4 pt-2 border-t border-border/30">
          <h3 className="text-base font-semibold">Desempenho de Criativos (Meta Ads)</h3>
          <StageCreativePerformanceTable
            projectId={projectId}
            funnelId={funnel.id}
            stageId={stageId}
            days={days}
            stageType={stageType}
          />
        </div>
      )}

      {/* Story 18.44: LP Performance Table (Testes de Landing Pages)
          Story 18.57: na Paga a seção mudou pra baixo de Ingressos Acumulados;
          aqui só as demais etapas (Gratuita etc.) — sem duplicar. */}
      {stageId && stageType && !ehPaga && (
        <LpPerformanceSection
          projectId={projectId}
          funnelId={funnel.id}
          stageId={stageId}
          days={days}
          stageType={stageType}
        />
      )}

      {/* Top Creatives Gallery (Story 18.4) */}
      <TopCreativesGallery
        projectId={projectId}
        days={days}
        campaignIds={campaignIds}
        funnelId={funnel.id}
        stageId={stageId}
        stageType={stageType}
        funnelContext={{ days, funnelType: "launch", funnelName: funnel?.name }}
        surveyDataByAdId={survey.byAdId}
        surveyDataByAdIdDynamic={survey.byAdIdDynamic}
        surveyQuestions={survey.questions}
      />
    </div>
  );
}

// ============================================================
// Sub-components
// ============================================================

const KpiCard = React.forwardRef<HTMLDivElement, {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  subValue?: React.ReactNode;
  hintTooltip?: boolean;
  /** Story 18.52: classe extra no valor (ex.: cor do Connect Rate). */
  valueClassName?: string;
  comparison?: { display: string; delta: number; higherIsBetter: boolean };
} & React.HTMLAttributes<HTMLDivElement>>(function KpiCard(
  { icon: Icon, label, value, subValue, hintTooltip, valueClassName, comparison, className, ...rest },
  ref,
) {
  return (
    <div
      ref={ref}
      {...rest}
      className={`rounded-xl border border-border/30 bg-gradient-to-br from-card/80 to-card/40 p-3 hover:border-border/50 transition-colors ${hintTooltip ? "cursor-help" : ""} ${className ?? ""}`}
    >
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{label}</span>
        <Icon className="h-3.5 w-3.5 text-muted-foreground/50" />
      </div>
      <p className={`text-xl font-bold tracking-tight ${valueClassName ?? ""} ${hintTooltip ? "underline decoration-dotted decoration-muted-foreground/40 underline-offset-4" : ""}`}>{value}</p>
      {comparison && (
        <div className="text-[10px] text-muted-foreground mt-0.5 flex items-center gap-1.5 leading-tight">
          <span>vs {comparison.display}</span>
          {comparison.delta !== 0 && (
            <span className={
              (comparison.delta > 0) === comparison.higherIsBetter
                ? "text-emerald-400"
                : "text-red-400"
            }>
              {comparison.delta > 0 ? "▲" : "▼"} {Math.abs(comparison.delta).toFixed(1)}%
            </span>
          )}
        </div>
      )}
      {subValue && (
        <div className="text-[10px] text-muted-foreground mt-0.5 leading-tight">{subValue}</div>
      )}
    </div>
  );
});

/**
 * A seção "CTR × CPM — Indicador de Saturação" inteira: título, selo e gráfico.
 *
 * Story 29.85: o lançamento e o Perpétuo usam ESTE componente, não cópias. A
 * falha na consulta aparece como erro: mostrar "Sem dados" num erro faria o
 * gestor concluir que não houve veiculação.
 */
export function SecaoDeSaturacao({
  dailyData,
  carregando,
  falhou,
  comparisonDays,
  compFunnelName,
}: {
  dailyData: CampaignDailyInsight[] | undefined;
  carregando: boolean;
  falhou: boolean;
  comparisonDays?: ComparisonDayMetrics[];
  compFunnelName?: string;
}) {
  return (
    <div className="rounded-xl border border-border/30 bg-card/60 p-5">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h3 className="text-sm font-semibold">CTR × CPM — Indicador de Saturação</h3>
          <p className="text-[11px] text-muted-foreground mt-0.5">Quando CTR cai e CPM sobe, seus anúncios estão saturando</p>
        </div>
        {!falhou && <SaturationBadge dailyData={dailyData ?? null} />}
      </div>
      {carregando ? (
        <Skeleton className="h-56" />
      ) : falhou ? (
        <p className="py-8 text-center text-sm text-destructive">
          Não consegui carregar os dados diários da Meta. Tente atualizar.
        </p>
      ) : dailyData && dailyData.length > 0 ? (
        <CtrCpmChart
          data={dailyData}
          comparisonDays={comparisonDays}
          compFunnelName={compFunnelName}
        />
      ) : <EmptyState />}
    </div>
  );
}

function EmptyState() {
  return (
    <div className="py-8 text-center">
      <p className="text-sm text-muted-foreground">Sem dados no período selecionado.</p>
      <p className="text-xs text-muted-foreground mt-1">Tente selecionar um período diferente.</p>
    </div>
  );
}

/**
 * Wrapper do KpiCard "Pessoas no grupo" que mostra tooltip com breakdown
 * por grupo seguindo a posição do cursor. Usa position fixed com offset
 * pra ficar próximo do mouse (CSS-only não permite isso — precisa state).
 */
function GroupsKpiCardWithTooltip({
  participants,
  deltaParticipants,
  asOf,
  rows,
}: {
  participants: number;
  deltaParticipants: number;
  asOf: string | null;
  rows: { name: string; participants: number }[];
}) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const hasTooltip = rows.length > 0;

  // Clamp posição pra não cortar nas bordas direita/inferior da viewport.
  // Tooltip ~280px de largura × ~24px*N+44 de altura. Estimativa simples: se
  // cursor está no quarto direito da viewport, mostra à esquerda do cursor.
  function clampPosition(p: { x: number; y: number }): { x: number; y: number } {
    if (typeof window === "undefined") return p;
    const TOOLTIP_W = 280;
    const TOOLTIP_H = Math.max(120, 24 * rows.length + 60);
    const margin = 8;
    const x = p.x + 12 + TOOLTIP_W > window.innerWidth - margin
      ? p.x - TOOLTIP_W - 12
      : p.x + 12;
    const y = p.y + 12 + TOOLTIP_H > window.innerHeight - margin
      ? p.y - TOOLTIP_H - 12
      : p.y + 12;
    return { x: Math.max(margin, x), y: Math.max(margin, y) };
  }

  const clamped = pos ? clampPosition(pos) : null;

  return (
    <div
      onMouseMove={hasTooltip ? (e) => setPos({ x: e.clientX, y: e.clientY }) : undefined}
      onMouseLeave={() => setPos(null)}
    >
      <KpiCard
        icon={UserCheck}
        label="Pessoas no grupo"
        value={participants.toLocaleString("pt-BR")}
        hintTooltip={hasTooltip}
        subValue={
          <>
            {deltaParticipants !== 0 && (
              <div className={deltaParticipants > 0 ? "text-emerald-400" : "text-red-400"}>
                {deltaParticipants > 0 ? "▲" : "▼"} {Math.abs(deltaParticipants).toLocaleString("pt-BR")} no período
              </div>
            )}
            {asOf && (
              <div className="text-muted-foreground">
                {(() => {
                  const [y, m, d] = asOf.split("-");
                  return `Última sync: ${d}/${m}/${y.slice(2)}`;
                })()}
              </div>
            )}
          </>
        }
      />
      {hasTooltip && clamped && (
        <div
          className="fixed pointer-events-none z-50 rounded-md border border-border bg-popover text-popover-foreground shadow-lg p-3 text-xs min-w-[240px] max-w-[320px]"
          style={{ left: clamped.x, top: clamped.y }}
        >
          <div className="font-semibold mb-1.5">Por grupo</div>
          <div className="space-y-1">
            {rows.map((r) => (
              <div key={r.name} className="flex justify-between gap-3">
                <span className="text-muted-foreground truncate flex-1">{r.name}</span>
                <span className="font-medium tabular-nums shrink-0">
                  {r.participants.toLocaleString("pt-BR")}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================
// CTR × CPM — Saturation Chart (ref: Samuel Diogenes)
// ============================================================

export function CtrCpmChart({
  data,
  comparisonDays,
  compFunnelName,
}: {
  data: CampaignDailyInsight[];
  comparisonDays?: ComparisonDayMetrics[];
  compFunnelName?: string;
}) {
  const chartData = data.map((d, idx) => {
    const dateLabel = d.date_start.slice(5, 10);
    // CTR de LINK (clique no link ÷ impressões) — tráfego real, não clique total.
    const ctr = linkCtr(d);
    const cpm = safeNum(d.cpm);
    return {
      date: dateLabel,
      ctr,
      cpm,
      compCtr: comparisonDays?.[idx]?.ctr ?? undefined,
      // CPM do antigo não vem pronto no payload de comparação — deriva de spend/impressions.
      compCpm:
        comparisonDays?.[idx] && comparisonDays[idx].impressions > 0
          ? (comparisonDays[idx].spend / comparisonDays[idx].impressions) * 1000
          : undefined,
      formulasByKey: {
        ctr: buildFunnelDailyFormula("CTR", "Meta Ads API · derivado (link_click ÷ impressions × 100)", ctr, false, dateLabel),
        cpm: buildFunnelDailyFormula("CPM", "Meta Ads API · derivado (spend ÷ impressions × 1000)", cpm, true, dateLabel),
      },
    };
  });

  return (
    <ResponsiveContainer width="100%" height={260}>
      <LineChart data={chartData}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
        <XAxis
          dataKey="date"
          tick={{ fontSize: 11, fill: "#fff" }}
          stroke="var(--color-muted-foreground)"
        />
        <YAxis
          yAxisId="ctr"
          tick={{ fontSize: 11, fill: "#fff" }}
          stroke="hsl(200 80% 60%)"
          tickFormatter={(v) => `${v.toFixed(1)}%`}
          label={{ value: "CTR %", angle: -90, position: "insideLeft", style: { fontSize: 11, fill: "hsl(200 80% 60%)" } }}
        />
        <YAxis
          yAxisId="cpm"
          orientation="right"
          tick={{ fontSize: 11, fill: "#fff" }}
          stroke="hsl(0 72% 55%)"
          tickFormatter={(v) => `R$${v.toFixed(0)}`}
          label={{ value: "CPM R$", angle: 90, position: "insideRight", style: { fontSize: 11, fill: "hsl(0 72% 55%)" } }}
        />
        <Tooltip content={<FormulaChartTooltip />} />
        <Legend wrapperStyle={{ color: "#fff" }} />
        <Line
          yAxisId="ctr"
          type="monotone"
          dataKey="ctr"
          stroke="hsl(200 80% 60%)"
          strokeWidth={2.5}
          dot={{ r: 3, fill: "hsl(200 80% 60%)" }}
          activeDot={{ r: 5 }}
          name="CTR"
        />
        <Line
          yAxisId="cpm"
          type="monotone"
          dataKey="cpm"
          stroke="hsl(0 72% 55%)"
          strokeWidth={2.5}
          dot={{ r: 3, fill: "hsl(0 72% 55%)" }}
          activeDot={{ r: 5 }}
          name="CPM"
        />
        {comparisonDays && (
          <Line
            yAxisId="ctr"
            type="monotone"
            dataKey="compCtr"
            stroke="hsl(30 100% 60%)"
            strokeWidth={2}
            strokeDasharray="5 3"
            dot={false}
            activeDot={{ r: 4 }}
            name={compFunnelName ? `CTR — ${compFunnelName}` : "CTR (Comparação)"}
          />
        )}
        {comparisonDays && (
          <Line
            yAxisId="cpm"
            type="monotone"
            dataKey="compCpm"
            stroke="hsl(0 72% 72%)"
            strokeWidth={2}
            strokeDasharray="5 3"
            dot={false}
            activeDot={{ r: 4 }}
            name={compFunnelName ? `CPM — ${compFunnelName}` : "CPM (Comparação)"}
          />
        )}
      </LineChart>
    </ResponsiveContainer>
  );
}

// Comparação de funis/lançamentos — alinha os dois pelo DIA do lançamento
// (Dia 1, Dia 2...), pois as datas reais diferem. Seletor de métrica reaproveita
// os dados do /meta-ads-comparison (mídia + leads do pixel + faturamento/vendas
// do cache sales-daily somado por etapa).
type CompMetricKey =
  | "spend" | "ctr" | "cpc" | "cpm" | "clicks" | "impressions"
  | "leads" | "cpl" | "faturamento" | "vendas" | "cpv";
const COMPARISON_METRICS: {
  key: CompMetricKey;
  label: string;
  kind: "currency" | "percent" | "int";
  /** Aparece no hover. CPL e CPV têm o mesmo numerador e denominadores bem
   *  diferentes — sem a fórmula à vista os dois se confundem. */
  formula?: string;
}[] = [
  { key: "spend", label: "Investimento", kind: "currency" },
  { key: "faturamento", label: "Faturamento", kind: "currency" },
  { key: "vendas", label: "Vendas", kind: "int" },
  { key: "cpv", label: "CPV", kind: "currency", formula: "Custo por venda = Investimento ÷ Vendas" },
  { key: "leads", label: "Leads", kind: "int" },
  { key: "cpl", label: "CPL", kind: "currency", formula: "Custo por lead = Investimento ÷ Leads do pixel" },
  { key: "ctr", label: "CTR", kind: "percent" },
  { key: "cpc", label: "CPC", kind: "currency" },
  { key: "cpm", label: "CPM", kind: "currency" },
  { key: "clicks", label: "Cliques", kind: "int" },
  { key: "impressions", label: "Impressões", kind: "int" },
];

/** Leads do pixel: só o evento `lead` (mesma regra do backend). */
function leadsFromActions(d: CampaignDailyInsight): number {
  const lead = d.actions?.find((a) => a.action_type === "lead");
  return lead ? Number(lead.value) || 0 : 0;
}

function atualMetricValue(
  d: CampaignDailyInsight,
  key: CompMetricKey,
  salesByDay?: Record<string, { faturamento: number; vendas: number }>,
): number | undefined {
  // O investimento vem LÍQUIDO da Meta; a tabela diária desta mesma etapa
  // mostra com imposto. O gráfico mostrava sem, e o mesmo dia aparecia como
  // R$ 238,67 aqui e R$ 271,68 ali — os dois "certos" pela própria conta.
  const spendComImposto = comImpostoMeta(safeNum(d.spend), d.date_start);
  switch (key) {
    case "spend": return spendComImposto;
    case "leads": return leadsFromActions(d);
    case "cpl": {
      const leads = leadsFromActions(d);
      return leads > 0 ? spendComImposto / leads : undefined;
    }
    case "cpc": {
      const cliques = safeNum(d.clicks);
      return cliques > 0 ? spendComImposto / cliques : undefined;
    }
    case "cpm": {
      const impressoes = safeNum(d.impressions);
      return impressoes > 0 ? (spendComImposto / impressoes) * 1000 : undefined;
    }
    // CTR do gráfico de comparação usa CLIQUE NO LINK, não o clique total.
    case "ctr": return linkCtr(d);
    case "faturamento": return salesByDay?.[d.date_start]?.faturamento ?? 0;
    case "vendas": return salesByDay?.[d.date_start]?.vendas ?? 0;
    // Custo por VENDA. O CPL divide pelo lead do popup, que entra em volume
    // muito maior — o custo parece baixo mesmo num dia sem venda nenhuma.
    case "cpv": {
      const vendas = salesByDay?.[d.date_start]?.vendas ?? 0;
      return vendas > 0 ? spendComImposto / vendas : undefined;
    }
    default: return safeNum(d[key]);
  }
}
function compMetricValue(c: ComparisonDayMetrics, key: CompMetricKey): number | undefined {
  // Mesma convenção do lado atual: a rota devolve líquido, o imposto entra aqui.
  const spendComImposto = comImpostoMeta(c.spend, c.date);
  switch (key) {
    case "spend": return spendComImposto;
    case "ctr": return c.ctr;
    case "cpc": return c.clicks > 0 ? spendComImposto / c.clicks : undefined;
    case "clicks": return c.clicks;
    case "impressions": return c.impressions;
    // CPM não vem no payload de comparação — deriva de spend/impressions.
    case "cpm": return c.impressions > 0 ? (spendComImposto / c.impressions) * 1000 : 0;
    // Payload antigo em cache pode não ter os campos novos — vira gap, não zero fake.
    case "leads": return c.leads ?? undefined;
    // O CPL do payload foi calculado com o spend líquido; refazer aqui mantém
    // as duas linhas do gráfico na mesma base.
    case "cpl": return c.leads && c.leads > 0 ? spendComImposto / c.leads : undefined;
    case "faturamento": return c.faturamento ?? undefined;
    case "vendas": return c.vendas ?? undefined;
    case "cpv": return c.vendas && c.vendas > 0 ? spendComImposto / c.vendas : undefined;
  }
}
function fmtCompMetric(v: number | null | undefined, kind: "currency" | "percent" | "int"): string {
  if (v == null) return "—";
  if (kind === "currency") return fmtCurrency(v);
  if (kind === "percent") return fmtPercent(v);
  return Math.round(v).toLocaleString("pt-BR");
}

/** @see lib/utils/comparacao-acumulada — por que taxa não se soma. */
export function FunnelComparisonChart({
  data,
  comparisonDays,
  compFunnelName,
  atualSalesByDay,
  compareStartDate,
  onCompareStartDateChange,
}: {
  data: CampaignDailyInsight[];
  comparisonDays: ComparisonDayMetrics[];
  compFunnelName?: string;
  atualSalesByDay?: Record<string, { faturamento: number; vendas: number }>;
  /** Dia 1 do lançamento comparado. Vazio = primeiro dia com veiculação. */
  compareStartDate?: string | null;
  onCompareStartDateChange?: (data: string | null) => void;
}) {
  const [metric, setMetric] = useState<CompMetricKey>("spend");
  const [modo, setModo] = useState<"dia" | "acumulado">("dia");
  const meta = COMPARISON_METRICS.find((m) => m.key === metric)!;

  /**
   * Onde começa o lançamento comparado.
   *
   * O alinhamento padrão é pelo primeiro dia de VEICULAÇÃO, o que pressupõe que
   * os dois lançamentos passaram a valer no primeiro anúncio. Quando o anterior
   * rodou tráfego semanas antes de abrir carrinho, esse D1 é um dia sem venda —
   * e a comparação nasce torta, com o lançamento novo parecendo melhor por
   * estar sendo comparado com o aquecimento do outro.
   *
   * Escolhendo a data, o D1 do comparado passa a ser o dia que o time considera
   * o começo de verdade. Os dias anteriores saem da série (não viram zero: zero
   * seria "não vendeu", quando o certo é "ainda não tinha começado").
   */
  const comparados = useMemo(() => {
    if (!compareStartDate) return comparisonDays;
    return comparisonDays.filter((d) => !d.date || d.date >= compareStartDate);
  }, [comparisonDays, compareStartDate]);

  /** Datas oferecidas no seletor — só dias que o lançamento comparado teve. */
  const datasDisponiveis = useMemo(
    () => comparisonDays.map((d) => d.date).filter((d): d is string => Boolean(d)),
    [comparisonDays],
  );

  const maxLen = Math.max(data.length, comparados.length);

  /**
   * Acumulado a partir dos COMPONENTES de cada dia, não do valor já calculado.
   *
   * CPL, CPC, CPM e CTR são razões: somá-las não significa nada e a média das
   * médias mente. Com os brutos, o acumulado é investimento acumulado ÷ leads
   * acumulados — que é a pergunta real ("a esta altura, estamos melhor que o
   * lançamento passado?"). Ver `lib/utils/comparacao-acumulada`.
   */
  const acumAtual = useMemo(
    () =>
      serieAcumulada(
        Array.from({ length: maxLen }, (_, i) => {
          const d = data[i];
          if (!d) return null;
          return {
            spend: comImpostoMeta(safeNum(d.spend), d.date_start),
            impressions: safeNum(d.impressions),
            // Clique no LINK, para casar com o CTR diário desta comparação.
            clicks: linkClicksFromInsight(d),
            leads: leadsFromActions(d),
            faturamento: atualSalesByDay?.[d.date_start]?.faturamento ?? 0,
            vendas: atualSalesByDay?.[d.date_start]?.vendas ?? 0,
          };
        }),
        metric as MetricaComparada,
      ),
    [data, maxLen, metric, atualSalesByDay],
  );

  const acumComp = useMemo(
    () =>
      serieAcumulada(
        Array.from({ length: maxLen }, (_, i) => {
          const c = comparados[i];
          if (!c) return null;
          return {
            spend: comImpostoMeta(c.spend, c.date),
            impressions: c.impressions,
            clicks: c.clicks,
            leads: c.leads ?? 0,
            faturamento: c.faturamento ?? 0,
            vendas: c.vendas ?? 0,
          };
        }),
        metric as MetricaComparada,
      ),
    [comparados, maxLen, metric],
  );

  const chartData = Array.from({ length: maxLen }, (_, idx) => ({
    dia: `Dia ${idx + 1}`,
    atual:
      modo === "acumulado"
        ? acumAtual[idx]
        : data[idx]
          ? atualMetricValue(data[idx], metric, atualSalesByDay)
          : undefined,
    comp:
      modo === "acumulado"
        ? acumComp[idx]
        : comparados[idx]
          ? compMetricValue(comparados[idx], metric)
          : undefined,
  }));

  return (
    <div className="rounded-xl border border-border/30 bg-card/60 p-5">
      <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
        <div>
          <h3 className="text-sm font-semibold">Comparação de Lançamentos</h3>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            Este funil × {compFunnelName ?? "comparação"} — alinhado por dia do lançamento (datas diferentes)
            {compareStartDate && (
              <>
                {" · "}
                {compFunnelName ?? "comparação"} contando de{" "}
                {compareStartDate.split("-").reverse().join("/")}
              </>
            )}
            {modo === "acumulado" && (
              <>
                {" · "}
                {ehSomavel(metric as MetricaComparada)
                  ? "somado desde o dia 1"
                  : "razão dos acumulados até cada dia"}
              </>
            )}
          </p>
        </div>
        <div className="flex gap-1 flex-wrap">
          {/* Dia responde "como foi ontem"; acumulado responde "a esta altura,
              estamos à frente do lançamento passado?" — que é a pergunta que
              decide acelerar ou segurar investimento. */}
          {/* Dia 1 do lançamento comparado. Só aparece quando as datas vieram
              na resposta — sem elas não há como reancorar. */}
          {onCompareStartDateChange && datasDisponiveis.length > 0 && (
            <div className="mr-2 flex min-w-0 items-center gap-1">
              {/* No celular o nome do funil comparado é longo demais para caber
                  ao lado de dez botões de métrica — fica só "Dia 1", e o nome
                  segue visível no subtítulo logo acima. */}
              <label className="shrink-0 text-[11px] text-muted-foreground" htmlFor="comp-inicio">
                Dia 1<span className="hidden sm:inline"> de {compFunnelName ?? "comparação"}</span>:
              </label>
              <select
                id="comp-inicio"
                className="h-7 rounded-md border border-border/50 bg-background px-1.5 text-xs"
                value={compareStartDate ?? ""}
                onChange={(e) => onCompareStartDateChange(e.target.value || null)}
              >
                <option value="">1º dia com anúncio</option>
                {datasDisponiveis.map((d) => (
                  <option key={d} value={d}>
                    {d.split("-").reverse().join("/")}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="mr-2 inline-flex rounded-md border border-border/50 p-0.5">
            {(["dia", "acumulado"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setModo(m)}
                className={`rounded px-2 py-1 text-xs transition-colors ${
                  modo === m ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {m === "dia" ? "Por dia" : "Acumulado"}
              </button>
            ))}
          </div>
          {COMPARISON_METRICS.map((m) => (
            <Button
              key={m.key}
              size="sm"
              variant={metric === m.key ? "secondary" : "ghost"}
              className="h-7 text-xs px-2"
              title={m.formula}
              onClick={() => setMetric(m.key)}
            >
              {m.label}
            </Button>
          ))}
        </div>
      </div>
      <ResponsiveContainer width="100%" height={260}>
        <LineChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
          <XAxis dataKey="dia" tick={{ fontSize: 11, fill: "#fff" }} stroke="var(--color-muted-foreground)" />
          <YAxis
            tick={{ fontSize: 11, fill: "#fff" }}
            stroke="var(--color-muted-foreground)"
            tickFormatter={(v) =>
              meta.kind === "currency"
                ? `R$${Math.round(v)}`
                : meta.kind === "percent"
                  ? `${v.toFixed(1)}%`
                  : `${Math.round(v)}`
            }
          />
          <Tooltip
            formatter={(value) => fmtCompMetric(Number(value), meta.kind)}
            contentStyle={{ background: "var(--color-popover)", border: "1px solid var(--color-border)", borderRadius: 8, fontSize: 12, color: "var(--color-popover-foreground)" }}
            labelStyle={{ color: "var(--color-popover-foreground)" }}
            itemStyle={{ color: "var(--color-popover-foreground)" }}
          />
          <Legend wrapperStyle={{ color: "#fff" }} />
          <Line
            type="monotone"
            dataKey="atual"
            stroke="hsl(200 80% 60%)"
            strokeWidth={2.5}
            dot={{ r: 3, fill: "hsl(200 80% 60%)" }}
            activeDot={{ r: 5 }}
            name="Este funil"
            connectNulls
          />
          <Line
            type="monotone"
            dataKey="comp"
            stroke="hsl(30 100% 60%)"
            strokeWidth={2}
            strokeDasharray="5 3"
            dot={false}
            activeDot={{ r: 4 }}
            name={compFunnelName ?? "Comparação"}
            connectNulls
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function SaturationBadge({ dailyData }: { dailyData: CampaignDailyInsight[] | null }) {
  // Story 29.85: a regra mora em `saturacao.ts` e lê o CTR do link — a mesma
  // série que o `CtrCpmChart` desenha ao lado.
  const leitura = estadoDeSaturacao(dailyData);
  if (!leitura) return null;
  const { status, ctrFirst, ctrSecond, ctrChange, cpmFirst, cpmSecond, cpmChange } = leitura;

  const config = {
    saturating: {
      label: "⚠ Saturando",
      classes: "bg-red-500/15 text-red-400 border-red-500/20",
      cardBorder: "border-red-500/30",
      title: "Anúncios saturando",
      desc: "CTR caindo e CPM subindo ao mesmo tempo — sinal claro de saturação.",
      tip: "Troque criativos ou pause públicos exaustos.",
    },
    "ctr-drop": {
      label: "⚡ Atenção",
      classes: "bg-amber-500/15 text-amber-400 border-amber-500/20",
      cardBorder: "border-amber-500/30",
      title: "CTR em queda",
      desc: "O público pode estar cansando dos criativos atuais.",
      tip: "Teste novos ângulos de copy e criativos.",
    },
    "cpm-rise": {
      label: "⚡ Atenção",
      classes: "bg-amber-500/15 text-amber-400 border-amber-500/20",
      cardBorder: "border-amber-500/30",
      title: "CPM subindo",
      desc: "Custo de entrega aumentando — concorrência ou frequência alta.",
      tip: "Diversifique públicos ou ajuste lances.",
    },
    healthy: {
      label: "✓ Saudável",
      classes: "bg-emerald-500/15 text-emerald-400 border-emerald-500/20",
      cardBorder: "border-emerald-500/30",
      title: "Métricas estáveis",
      desc: "Sem sinais de saturação no período analisado.",
      tip: "Continue monitorando para detectar mudanças cedo.",
    },
  };

  const c = config[status];

  return (
    <div className="relative group">
      <span className={`text-[11px] font-medium px-2.5 py-1 rounded-full border cursor-pointer ${c.classes}`}>
        {c.label}
      </span>

      {/* Hover card */}
      <div className={`absolute right-0 top-full mt-2 w-72 rounded-xl border bg-card shadow-xl p-4 z-50 opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto transition-opacity duration-150 ${c.cardBorder}`}>
        <p className="text-sm font-semibold mb-2">{c.title}</p>
        <p className="text-xs text-muted-foreground mb-3">{c.desc}</p>

        <div className="space-y-1.5 mb-3">
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">CTR</span>
            <span>
              {ctrFirst.toFixed(2)}% → {ctrSecond.toFixed(2)}%{" "}
              <span className={ctrChange < 0 ? "text-red-400" : "text-emerald-400"}>
                ({ctrChange >= 0 ? "+" : ""}{ctrChange.toFixed(1)}%)
              </span>
            </span>
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">CPM</span>
            <span>
              R${cpmFirst.toFixed(2)} → R${cpmSecond.toFixed(2)}{" "}
              <span className={cpmChange > 0 ? "text-red-400" : "text-emerald-400"}>
                ({cpmChange >= 0 ? "+" : ""}{cpmChange.toFixed(1)}%)
              </span>
            </span>
          </div>
        </div>

        <p className="text-[11px] text-muted-foreground border-t border-border/30 pt-2">
          💡 {c.tip}
        </p>
      </div>
    </div>
  );
}

// Story 18.44: LP Performance Section
interface LpPerformanceSectionProps {
  projectId: string;
  funnelId: string;
  stageId: string;
  days: number;
  /**
   * Story 19.14: opcional porque `ehCaptacaoPaga()` é predicado comum, não type
   * guard — o `&&` do call site não estreita mais `StageType | undefined` como
   * a comparação literal `=== "paid"` estreitava. O componente já lida com o
   * caso (`isPaid` vira false), então aceitar `undefined` é honesto; forçar um
   * `!` no call site esconderia a mesma coisa atrás de uma asserção.
   */
  stageType?: StageType;
}

/** Exportada para o teste de fio da Story 18.112 (da rota até a célula). */
export function LpPerformanceSection({
  projectId,
  funnelId,
  stageId,
  days,
  stageType,
}: LpPerformanceSectionProps) {
  // Story 18.46 (AC7): filtro de público efetivo, controlado nesta seção
  const [publicoFilter, setPublicoFilter] = useState<"todos" | "hot" | "cold">("todos");
  // Story 18.94: Vídeo / Estático / Todos pelo nome do anúncio — vale junto com o Hot/Cold.
  const [midiaFilter, setMidiaFilter] = useState<TipoDeMidia>(FILTRO_DE_MIDIA_PADRAO);

  const { lps, isLoading, correcoes, faixasPorLp, faixasDosLeads, vendasPorLp } = useLpPerformanceData({
    projectId,
    funnelId,
    stageId,
    days,
    publicoFilter,
    midiaFilter,
    // Story 18.112 (AC4): só a Captação Gratuita. O `stageType` é o da seção: a
    // tabela recebe "free" também na Aplicação.
    comFaixasDosLeads: stageType === "free",
    // Story 18.115: a etapa de Vendas pede a venda do Produto Principal.
    venda: stageType === "sales" ? "produto_principal" : undefined,
  });

  // Story 18.110: os visitantes de cada LP (Plausible) para a Consolidada. Só
  // com os dois filtros em Todos — Hot/Cold e Vídeo/Estático recortam o
  // resultado, não as visitas (AC6), e a tabela mostra o motivo sem consultar.
  const filtrosDaConsolidada = useMemo(
    () => ({ publico: publicoFilter, midia: midiaFilter }),
    [publicoFilter, midiaFilter],
  );
  const lpKeysDaConsolidada = useMemo(() => lpKeysDasVisitas(lps), [lps]);
  const visitasDasLps = useVisitasDasLps(
    projectId,
    funnelId,
    stageId,
    days,
    lpKeysDaConsolidada,
    publicoFilter === "todos" && midiaFilter === "todos",
  );

  // Mini-funil por LP: lê todas as planilhas do funil, então só busca depois que
  // alguém expande a primeira linha.
  const [funilPedido, setFunilPedido] = useState(false);
  const lpFunnel = useLpFunnel(projectId, funnelId, stageId, days, funilPedido);
  const funil = useLpFunnelView(lpFunnel.data);

  // Story 18.56: links manuais por LP (funnel_stages.lp_links). O stage já é
  // cacheado pelo React Query (staleTime 2min) — sem fetch novo por render.
  const { data: stage } = useFunnelStage(projectId, funnelId, stageId);
  const updateStage = useUpdateStage(projectId, funnelId, stageId);
  const lpLinks = stage?.lpLinks ?? {};

  const handleSaveLpLink = useCallback(
    async (lpName: string, url: string) => {
      // Merge por chave: só a LP editada muda; vazio remove (backend descarta).
      const next = { ...lpLinks, [lpName.trim().toLowerCase()]: url.trim() };
      await updateStage.mutateAsync({ lpLinks: next });
    },
    [lpLinks, updateStage],
  );

  // Story 18.83 (AC5): correção manual por campanha — mapa inteiro no PUT,
  // merge por chave aqui; vazio remove. Guest não edita (o PUT devolve 403, e
  // a tela nem oferece — mesma regra do `lp_links`).
  const papel = useUserRole();
  const salvarCorrecao = useSalvarCorrecaoDeLp(projectId, funnelId, stageId);
  const handleSalvarCorrecao = useCallback(
    (campaignId: string, url: string) => salvarCorrecao(correcoes, campaignId, url),
    [correcoes, salvarCorrecao],
  );

  // Story 18.115: a etapa de Vendas usa as colunas de venda da Paga, contando o
  // Produto Principal (a API lê `main_product` nela). Sem faixas e sem Leads.
  const ehEtapaDeVendas = stageType === "sales";
  const isPaid = ehCaptacaoPaga(stageType) || ehEtapaDeVendas;

  return (
    <div className="space-y-4 pt-2 border-t border-border/30">
      <div className="flex items-center justify-between gap-4">
        <h3 className="text-base font-semibold">Desempenho de Testes de LPs</h3>
        <div className="flex items-center gap-2">
          <FiltroDeMidiaBotoes valor={midiaFilter} onChange={setMidiaFilter} />
          {/* Story 18.46 (AC7): botões temáticos iguais aos de Criativos */}
          <div className="flex items-center gap-1 rounded-md border border-border/40 p-0.5">
            {(["todos", "hot", "cold"] as const).map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => setPublicoFilter(opt)}
                className={`px-2.5 h-6 rounded text-[11px] font-medium transition-colors ${
                  publicoFilter === opt
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted/50"
                }`}
              >
                {opt === "todos" ? "Todos" : opt === "hot" ? "🔥 Hot" : "❄️ Cold"}
              </button>
            ))}
          </div>
        </div>
      </div>

      {isLoading ? (
        <div className="p-4 text-center text-muted-foreground">Carregando dados de LPs...</div>
      ) : (
        <LpPerformanceTable
          rows={lps}
          stageType={isPaid ? "paid" : "free"}
          produtoDaVenda={ehEtapaDeVendas ? "produto_principal" : "ingresso"}
          vendasPorLp={vendasPorLp}
          // Story 18.107: Faixa A+B / C / D por LP (só a Paga mostra).
          // Story 18.111 (AC5): a etapa de evento não tem as colunas. A regra usa o
          // `stageType` da seção: o convertido acima diz "paid" também para ela.
          faixasPorLp={deveMostrarColunasDeFaixa(stageType, true) ? faixasPorLp : undefined}
          // Story 18.112: as da Gratuita, sobre os leads da linha (ausente nas demais).
          faixasDosLeads={faixasDosLeads}
          // Story 18.110: a Consolidada por LP (visitas do Plausible + filtros da seção).
          visitasDasLps={visitasDasLps}
          filtrosDaConsolidada={filtrosDaConsolidada}
          isLoading={false}
          lpLinks={lpLinks}
          onSaveLpLink={handleSaveLpLink}
          onSalvarCorrecao={papel && papel !== "guest" ? handleSalvarCorrecao : undefined}
          funnelByLp={funil.byLp}
          funnelLoading={lpFunnel.isLoading}
          refConversao={funil.refConversao}
          pctHeranca={funil.pctHeranca}
          temFonte={funil.temFonte}
          fontesPorEtapa={funil.fontesPorEtapa}
          onFirstExpand={() => setFunilPedido(true)}
        />
      )}
    </div>
  );
}
