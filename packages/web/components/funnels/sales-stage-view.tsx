"use client";

import { useEffect, useState } from "react";
import { Settings2, BarChart3, FileSpreadsheet, MessageCircle, Plus, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DayRangePicker } from "@/components/ui/day-range-picker";
import { useUpdateStage } from "@/lib/hooks/use-funnel-stages";
import { useCampaignPicker } from "@/lib/hooks/use-funnels";
import { MultiSalesSpreadsheets } from "./multi-sales-spreadsheets";
import { StageSalesSection } from "./stage-sales-section";
import { StageSalesSpreadsheetSection } from "./stage-sales-spreadsheet-section";
import { FonteDeVendasDaEtapa } from "./fonte-de-vendas-da-etapa";
import { FunnelSpreadsheetsTab } from "./funnel-spreadsheets-tab";
import { CampaignSelector } from "./campaign-selector";
import { StageDeleteSection } from "./stage-delete-section";
import { CampaignLogButton } from "./campaign-log-link";
import { LinksButton } from "./links-link";
import { TrackingButton } from "./tracking-link";
import { SalesMetaKpis } from "./sales-meta-kpis";
import { MauticStageTab } from "./mautic-stage-tab";
import { SalesConversionCard } from "./sales-conversion-card";
import { SalesDailyComparisonChart } from "./sales-daily-comparison-chart";
import { SalesDailyTable } from "./sales-daily-table";
import { ApplicationsDailyChart } from "./applications-daily-chart";
import { ApplicationsListTable } from "@/components/funnels/applications-list-table";
import { ApplicationBandsCard } from "./application-bands-card";
import { BuyersOriginCard } from "./buyers-origin-card";
import { AnaliseDeOrigem } from "./analise-de-origem";
import { useBuyersOrigin } from "@/lib/hooks/use-sales-journey";
import { LeadJourneyPanel } from "./lead-journey-panel";
import { ManualPixSalesSection } from "./manual-pix-sales-section";
import { SalesStagePublicosSection } from "./sales-stage-publicos-section";
import { ManualSaleDialog } from "./manual-sale-dialog";
import { X1DisparosTable } from "./x1-disparos-table";
import { LpPerformanceSection } from "./launch-dashboard";
import { Ga4StageTab } from "./ga4-stage-tab";
import { abaInicialDaEtapaDeVendas } from "./abas-da-etapa-de-vendas";
import { useFunnelAdsetsMap } from "@/lib/hooks/use-funnel-adsets-map";
import { toast } from "sonner";
import type { FunnelCampaign, FunnelStage, ManualSale } from "@loyola-x/shared";

interface SalesStageViewProps {
  projectId: string;
  funnelId: string;
  funnelName: string;
  stage: FunnelStage;
}

export function SalesStageView({ projectId, funnelId, funnelName, stage }: SalesStageViewProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [stageName, setStageName] = useState("");
  const [days, setDays] = useState(90);
  const [manualSaleOpen, setManualSaleOpen] = useState(false);
  const [editingSale, setEditingSale] = useState<ManualSale | null>(null);

  const updateStage = useUpdateStage(projectId, funnelId, stage.id);

  // Story 18.115: `?tab=ga4` abre a Analytics aqui também (o mesmo link da
  // Captação). Lido depois de montar: no servidor não há URL de navegador.
  const [aba, setAba] = useState("dashboard");
  useEffect(() => {
    setAba(abaInicialDaEtapaDeVendas(new URLSearchParams(window.location.search).get("tab")));
  }, []);

  // Etapa sales tem campanhas Meta próprias (vinculadas via settings) pra
  // calcular ROAS/CPA/CPL cruzando com a planilha de vendas.
  const campaignIds = stage.campaigns.map((c) => c.id);
  const { adsetsMap } = useFunnelAdsetsMap(projectId, campaignIds, days);
  const { data: metaPicker } = useCampaignPicker(settingsOpen ? projectId : null);

  /**
   * Story 18.77 — a mesma query que o `BuyersOriginCard` já faz, com a mesma
   * chave: o react-query dedupe as duas, então a seção não custa uma segunda
   * leitura das planilhas. O `analiseDeOrigem` veio junto na resposta.
   */
  const { data: buyersOrigin } = useBuyersOrigin(projectId, funnelId, stage.id, days);

  async function handleSaveName() {
    if (!stageName.trim() || stageName.trim() === stage.name) return;
    await updateStage.mutateAsync({ name: stageName.trim() });
    toast.success("Nome atualizado");
  }

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs text-muted-foreground mb-0.5">{funnelName}</p>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold">{stage.name}</h1>
            <span className="text-[10px] px-1.5 py-0.5 rounded-full font-medium bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400">
              Vendas
            </span>
          </div>
          <p className="text-sm text-muted-foreground">Etapa de vendas — apenas planilha, sem tráfego.</p>
        </div>

        <div className="flex items-center gap-2">
          <CampaignLogButton projectId={projectId} funnelId={funnelId} />
          <LinksButton projectId={projectId} funnelId={funnelId} />
          <TrackingButton projectId={projectId} funnelId={funnelId} />
          <DayRangePicker days={days} onDaysChange={setDays} />

          <Button
            size="sm"
            variant="outline"
            className="gap-1.5"
            onClick={() => setManualSaleOpen(true)}
          >
            <Plus className="h-3.5 w-3.5" />
            Lançar venda manual
          </Button>

          <Sheet open={settingsOpen} onOpenChange={(open) => {
            setSettingsOpen(open);
            if (open) setStageName(stage.name);
          }}>
            <SheetTrigger asChild>
              <Button variant="outline" size="sm" className="gap-1.5">
                <Settings2 className="h-3.5 w-3.5" />
                Configurar
              </Button>
            </SheetTrigger>
            <SheetContent className="w-full sm:max-w-md overflow-y-auto">
              <SheetHeader>
                <SheetTitle>Configurações da Etapa</SheetTitle>
              </SheetHeader>
              <div className="space-y-6 mt-6">
                <div className="space-y-2">
                  <Label htmlFor="settings-stage-name">Nome da etapa</Label>
                  <div className="flex gap-2">
                    <Input
                      id="settings-stage-name"
                      value={stageName}
                      onChange={(e) => setStageName(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && handleSaveName()}
                    />
                    <Button
                      size="sm"
                      onClick={handleSaveName}
                      disabled={updateStage.isPending || !stageName.trim() || stageName.trim() === stage.name}
                    >
                      Salvar
                    </Button>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="text-sm font-medium">Campanhas Meta Ads</Label>
                  <p className="text-[11px] text-muted-foreground">
                    Vincule as campanhas que representam o investimento dessa etapa pra calcular ROAS, CPA e CPL.
                  </p>
                  {metaPicker ? (
                    <CampaignSelector
                      campaigns={metaPicker.campaigns ?? []}
                      accountLinked={metaPicker.accountLinked}
                      accounts={metaPicker.accounts}
                      accountErrors={metaPicker.accountErrors}
                      value={stage.campaigns}
                      onChange={(campaigns: FunnelCampaign[]) => {
                        updateStage.mutate(
                          { campaigns },
                          { onSuccess: () => toast.success("Campanhas atualizadas") },
                        );
                      }}
                    />
                  ) : (
                    <p className="text-xs text-muted-foreground">Carregando campanhas...</p>
                  )}
                </div>

                <StageDeleteSection
                  projectId={projectId}
                  funnelId={funnelId}
                  stageId={stage.id}
                  stageName={stage.name}
                />
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </div>

      {/* Tabs: Dashboard | Planilha */}
      <Tabs value={aba} onValueChange={setAba} className="w-full">
        <TabsList>
          <TabsTrigger value="dashboard" className="gap-1.5">
            <BarChart3 className="h-3.5 w-3.5 text-primary" />
            Dashboard
          </TabsTrigger>
          <TabsTrigger value="spreadsheet" className="gap-1.5">
            <FileSpreadsheet className="h-3.5 w-3.5 text-green-600" />
            Planilha
          </TabsTrigger>
          {/* O disparo de X1 é canal pago, como o Meta Ads: existe na etapa de
              Vendas igual existe na captação. Esta etapa não passa por
              `montarMenuDeAbas()` (render dedicado, ver `page.tsx`), então a
              aba X1 precisa ser declarada aqui — sem isso a tabela só aparecia
              na captação, e quem dispara pro carrinho não via o próprio
              disparo. */}
          <TabsTrigger value="x1" className="gap-1.5">
            <MessageCircle className="h-3.5 w-3.5 text-green-600" />
            X1
          </TabsTrigger>
          <TabsTrigger value="mautic" className="gap-1.5">
            <Mail className="h-3.5 w-3.5 text-primary" />
            Mautic
          </TabsTrigger>
          {/* Story 18.115: a mesma aba Analytics da Captação (Plausible ou
              GA4). O filtro de página é o DESTA etapa: aqui entram as LPs de
              venda principal. `value` "ga4" pelo mesmo motivo do menu de abas. */}
          <TabsTrigger value="ga4" className="gap-1.5">
            <BarChart3 className="h-3.5 w-3.5 text-orange-500" />
            Analytics
          </TabsTrigger>
        </TabsList>

        <TabsContent value="dashboard" className="mt-6 space-y-6">
          <SalesMetaKpis
            projectId={projectId}
            funnelId={funnelId}
            stageId={stage.id}
            campaignIds={campaignIds}
            days={days}
          />
          <SalesConversionCard
            projectId={projectId}
            funnelId={funnelId}
            stageId={stage.id}
          />
          {/* Story 18.95 — o dia a dia da etapa (Meta × vendas do Produto
              Principal) logo antes do ritmo contra o lançamento anterior. */}
          <SalesDailyTable
            projectId={projectId}
            funnelId={funnelId}
            stageId={stage.id}
            campaignIds={campaignIds}
            days={days}
          />
          {/* Ritmo de venda contra o lançamento anterior, alinhado em D-day. */}
          <SalesDailyComparisonChart
            projectId={projectId}
            funnelId={funnelId}
            stageId={stage.id}
          />
          {/* Story 18.115 — as LPs das campanhas Meta DA ETAPA, com a venda do
              Produto Principal atribuída pelo co=. A Consolidada lê cada LP
              pelo caminho da própria URL no Plausible do projeto (não usa o
              filtro de página da aba Analytics). Sem campanhas próprias, a rota
              cairia nas do funil (as da Captação): a seção não monta. */}
          {campaignIds.length > 0 ? (
            <LpPerformanceSection
              projectId={projectId}
              funnelId={funnelId}
              stageId={stage.id}
              days={days}
              stageType={stage.stageType}
            />
          ) : (
            <p className="text-xs text-muted-foreground border-t border-border/30 pt-4">
              Desempenho de LPs: vincule as campanhas Meta desta etapa em <strong>Configurar</strong>{" "}
              para ver as LPs da venda.
            </p>
          )}
          {/* Aplicações por dia (captação do comercial) — ao lado do volume de
              vendas. Uma linha por planilha de aplicação do funil (ex.: form com
              ticket / sem ticket); o endpoint lê todas as planilhas
              `applications` do funil, então renderizar a partir da etapa de
              Vendas funciona. */}
          <ApplicationsDailyChart
            projectId={projectId}
            funnelId={funnelId}
            stageId={stage.id}
          />
          {/* Story 43.7 — logo abaixo do gráfico, e de propósito: o gráfico diz
              "quantas por dia, por página" e a tabela diz "quem, e de que
              página veio". Ler a segunda pergunta na sequência da primeira é o
              que permite conferir uma linha do gráfico contra as pessoas que a
              compõem. */}
          <ApplicationsListTable
            projectId={projectId}
            funnelId={funnelId}
            stageId={stage.id}
          />
          {/* Mesmas formas do gráfico acima, agora por faixa de qualificação e
              cruzadas com venda — o volume sozinho não diz qual página traz
              lead melhor. */}
          <ApplicationBandsCard
            projectId={projectId}
            funnelId={funnelId}
            stageId={stage.id}
          />
          {/* Story 18.77 — qual origem CONVERTE, não só qual traz volume. Vem
              logo antes do card de origem dos compradores porque as duas leem o
              mesmo cruzamento: aquele mostra de onde vieram, este mostra a que
              taxa cada origem converteu. */}
          <AnaliseDeOrigem data={buyersOrigin} />
          {/* De onde veio quem comprou + busca da jornada de um e-mail. */}
          <div className="grid gap-4 lg:grid-cols-2">
            <BuyersOriginCard
              projectId={projectId}
              funnelId={funnelId}
              stageId={stage.id}
              days={days}
            />
            <LeadJourneyPanel
              projectId={projectId}
              funnelId={funnelId}
              stageId={stage.id}
            />
          </div>
          {/* "Produto Principal" agrega main_product + TMB pra bater com o total
              do topo (SalesMetaKpis também usa main_product,tmb). O TMB isolado
              continua na seção abaixo como detalhamento. */}
          <StageSalesSection
            projectId={projectId}
            funnelId={funnelId}
            stageId={stage.id}
            subtype="main_product,tmb"
            title="Produto Principal"
            days={days}
            adsetsMap={adsetsMap}
          />
          <StageSalesSection
            projectId={projectId}
            funnelId={funnelId}
            stageId={stage.id}
            subtype="capture"
            title="Produto de Captação"
            days={days}
            adsetsMap={adsetsMap}
          />
          <StageSalesSection
            projectId={projectId}
            funnelId={funnelId}
            stageId={stage.id}
            subtype="tmb"
            title="TMB"
            days={days}
            adsetsMap={adsetsMap}
          />
          {/* Story 18.70 (AC4-AC6) — AOV por público e Combo. Fica depois das
              seções por planilha e antes das vendas manuais porque responde
              "quem comprou", não "o que foi vendido". */}
          <SalesStagePublicosSection
            projectId={projectId}
            funnelId={funnelId}
            stageId={stage.id}
            days={days}
          />
          <ManualPixSalesSection
            projectId={projectId}
            funnelId={funnelId}
            stageId={stage.id}
            days={days}
            onLaunchClick={() => setManualSaleOpen(true)}
            onEditSale={(sale) => {
              setEditingSale(sale);
              setManualSaleOpen(true);
            }}
          />
        </TabsContent>

        <TabsContent value="spreadsheet" className="mt-6 space-y-4">
          {/* A fonte vem ANTES das planilhas: é ela que decide se as planilhas
              abaixo são lidas ou ignoradas. */}
          <FonteDeVendasDaEtapa projectId={projectId} funnelId={funnelId} stageId={stage.id} />
          <div className="border-t border-border/30" />
          <StageSalesSpreadsheetSection
            projectId={projectId}
            funnelId={funnelId}
            stageId={stage.id}
            stageType={stage.stageType}
            subtype="capture"
            title="Produto de Captação"
          />
          <div className="border-t border-border/30" />
          <StageSalesSpreadsheetSection
            projectId={projectId}
            funnelId={funnelId}
            stageId={stage.id}
            stageType={stage.stageType}
            subtype="main_product"
            title="Produto Principal"
          />
          <div className="border-t border-border/30" />
          <StageSalesSpreadsheetSection
            projectId={projectId}
            funnelId={funnelId}
            stageId={stage.id}
            stageType={stage.stageType}
            subtype="tmb"
            title="TMB"
          />
          <div className="border-t border-border/30" />
          {/* Leads da página de vendas.
              As três seções acima são planilhas de VENDA (produto vendido); a
              página de vendas também CAPTA — quem se cadastrou e ainda não
              comprou. São `funnel_spreadsheets` (tipo "leads"), a mesma coisa
              que a Captação Paga usa, e é o que alimenta a origem do comprador
              e a jornada do lead. A etapa de Vendas renderiza esta view e sai
              antes da aba genérica de planilhas, então este vínculo não existia
              em lugar nenhum daqui. */}
          <div className="space-y-1">
            <h3 className="text-sm font-semibold">Captação da página de vendas</h3>
            <p className="text-[11px] text-muted-foreground">
              Planilha de <strong>leads</strong> — quem se cadastrou na página, tenha comprado ou
              não. Diferente de <strong>Produto de Captação</strong> acima, que é a planilha de
              venda do ingresso. Os leads daqui entram automaticamente no cruzamento de origem do
              comprador e na jornada do lead.
            </p>
          </div>
          <FunnelSpreadsheetsTab projectId={projectId} funnelId={funnelId} stageId={stage.id} />
          <div className="border-t border-border/30 pt-4" />
          <details className="group">
            <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground select-none">
              Outras planilhas (avançado)
            </summary>
            <div className="mt-3">
              <MultiSalesSpreadsheets
                projectId={projectId}
                funnelId={funnelId}
                stageId={stage.id}
              />
            </div>
          </details>
        </TabsContent>

        <TabsContent value="x1" className="mt-6">
          <X1DisparosTable projectId={projectId} funnelId={funnelId} stageId={stage.id} />
        </TabsContent>

        <TabsContent value="mautic" className="mt-6">
          <MauticStageTab projectId={projectId} funnelId={funnelId} stageId={stage.id} />
        </TabsContent>

        <TabsContent value="ga4" className="mt-6">
          <Ga4StageTab projectId={projectId} funnelId={funnelId} stageId={stage.id} />
        </TabsContent>
      </Tabs>

      <ManualSaleDialog
        projectId={projectId}
        funnelId={funnelId}
        stageId={stage.id}
        open={manualSaleOpen}
        onOpenChange={(open) => {
          setManualSaleOpen(open);
          if (!open) setEditingSale(null);
        }}
        editingSale={editingSale}
      />
    </div>
  );
}
