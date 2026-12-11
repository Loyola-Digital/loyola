// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider, focusManager, onlineManager } from "@tanstack/react-query";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { AbaDosCriativos } from "@/components/funnels/criativos-do-funil/aba-dos-criativos";
import { criativosHref } from "@/lib/utils/criativos-do-funil";
import {
  montarRotaDosCriativos,
  type BancoFalso,
  type LinhaDoBanco,
} from "../../../../api/src/__tests__/fixtures/rota-criativos-do-funil-18113";

/**
 * Story 18.114 (AC3, AC4, AC6, AC7) — a aba "Criativos" do grupo Dados, na
 * página da etapa: o painel real dentro de um `TabsContent` real, o hook real e
 * a rota REAL da API (`inject`) sobre o banco falso da 18.113. Contatos
 * fictícios. Cada caso diz a mutação que o derruba.
 */
const { apiClient, abas, estado } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  abas: new Map<string, { headers: string[]; rows: string[][] }>(),
  estado: { papel: "admin" as string | null },
}));
vi.mock("@/lib/hooks/use-api-client", () => ({ useApiClient: () => apiClient }));
vi.mock("@/lib/hooks/use-user-role", () => ({ useUserRole: () => estado.papel }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...resto }: { href: string; children: ReactNode }) => (
    <a href={href} {...resto}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/hooks/use-traffic-analytics", () => ({
  useAdCreatives: (_p: string, ids: string[]) => ({
    data: {
      creatives: ids.map((adId) => ({
        adId,
        thumbnailUrl: `https://cdn.exemplo.test/${adId}.jpg`,
        imageUrl: null,
        title: null,
        body: null,
        linkUrl: null,
        ctaType: null,
        objectType: "SHARE",
        videoId: null,
      })),
    },
  }),
  useVideoSource: () => ({ data: undefined }),
}));
vi.mock("../../../../api/src/services/google-sheets", () => ({
  readSheetData: async (id: string) => {
    const aba = abas.get(id);
    if (!aba) throw new Error(`aba ${id} fora do ar`);
    return aba;
  },
}));
vi.mock("../../../../api/src/services/traffic-analytics", async (original) => ({
  ...(await original<typeof import("../../../../api/src/services/traffic-analytics")>()),
  getAllMetaAccountsForProject: async () => [{ id: "conta-1" }],
}));

const P = "11111111-1111-4111-8111-111111111111";
const F = "22222222-2222-4222-8222-222222222222";
const GRATUITA = "33333333-3333-4333-8333-000000000001";
const CARRINHO = "33333333-3333-4333-8333-000000000003";
const X = "120250000000000001";
const Y = "120250000000000002";

const banco: BancoFalso = {};
const insight = (adId: string, adName: string, dia: string, spend: number): LinhaDoBanco => ({
  projectId: P,
  adId,
  adName,
  campaignId: "c-grat",
  dateStart: dia,
  spend: String(spend),
});

function prepararFunil() {
  for (const k of Object.keys(banco)) delete banco[k];
  banco.funnels = [{ id: F, projectId: P, name: "BBE Dez/26", type: "launch", campaigns: [] }];
  banco.funnel_stages = [
    { id: GRATUITA, funnelId: F, name: "Gratuita", stageType: "free", campaigns: [{ id: "c-grat", name: "c" }], sortOrder: 0, createdAt: "2025-10-01" },
    { id: CARRINHO, funnelId: F, name: "Carrinho", stageType: "sales", campaigns: [], sortOrder: 1, createdAt: "2025-10-02" },
  ];
  banco.meta_ad_insights_daily = [insight(X, "Vídeo 1", "2025-11-10", 100), insight(Y, "Imagem 2", "2025-11-10", 30)];
  banco.meta_campaign_insights_daily = [{ projectId: P, campaignId: "c-grat", dateStart: "2025-11-10", spend: "130" }];
  banco.meta_sync_state = [{ projectId: P, lastSuccessAt: new Date("2025-11-30T10:00:00Z") }];
  banco.funnel_spreadsheets = [
    {
      id: "leads-g",
      label: "Leads LP",
      type: "leads",
      funnelId: F,
      stageId: GRATUITA,
      spreadsheetId: "leads-g",
      sheetName: "A",
      columnMapping: { date: "data", email: "e-mail", utm_content: "content", utm_source: "source" },
      createdAt: "2025-10-01",
    },
  ];
  banco.stage_sales_spreadsheets = [
    {
      id: "vendas-carr",
      stageId: CARRINHO,
      subtype: "main_product",
      spreadsheetId: "vendas-carr",
      spreadsheetName: "Vendas",
      sheetName: "Aba",
      columnMapping: { email: "Email", valorBruto: "Bruto", transactionId: "Tx", productName: "Produto", dataVenda: "Data" },
      orderBumpProducts: [],
      productTypes: null,
      createdAt: new Date("2025-10-01T00:00:00Z"),
    },
  ];
  banco.stage_lead_scoring_schemas = [];
  banco.funnel_surveys = [];
  banco.kiwify_stage_configs = [];
  banco.kiwify_sales = [];
  banco.public_metrics_cache = [];

  abas.clear();
  const lead = (n: number, ad: string) => ["12/11/2025", `p${n}@exemplo.test`, ad, "meta"];
  abas.set("leads-g", {
    headers: ["data", "e-mail", "content", "source"],
    // 5 pelo Vídeo 1 (CPL R$ 20), 6 pela Imagem 2 (CPL R$ 5).
    rows: [...[1, 2, 3, 4, 5].map((n) => lead(n, X)), ...[6, 7, 8, 9, 10, 11].map((n) => lead(n, Y))],
  });
  abas.set("vendas-carr", {
    headers: ["Email", "Bruto", "Tx", "Produto", "Data"],
    rows: [["p1@exemplo.test", "997,00", "t1", "Curso", "25/11/2025"]],
  });
}

let app: Awaited<ReturnType<typeof montarRotaDosCriativos>>;
let client: QueryClient;
const erro = (status: number, mensagem: string, body?: unknown) => Object.assign(new Error(mensagem), { status, body });
const pelaRotaReal = async (caminho: string) => {
  const r = await app.inject({ method: "GET", url: caminho });
  if (r.statusCode >= 400) throw erro(r.statusCode, r.json().error, r.json());
  return r.json();
};
const pedidosDosCriativos = () => apiClient.mock.calls.map((c) => String(c[0])).filter((c) => c.includes("/criativos?"));

/** A aba como a página da etapa a monta: `TabsContent value="criativos"`, sem `forceMount`. */
const etapa = (abaAtiva: string) => (
  <QueryClientProvider client={client}>
    <Tabs value={abaAtiva}>
      <TabsContent value="meta-ads">dashboard do Meta Ads</TabsContent>
      <TabsContent value="criativos" className="mt-6">
        <AbaDosCriativos projectId={P} funnelId={F} />
      </TabsContent>
    </Tabs>
  </QueryClientProvider>
);

const CONTEXTO = "Todas as etapas do funil · Meta Ads · Últimos 30 dias (01/11 a 30/11)";

beforeAll(async () => {
  app = await montarRotaDosCriativos({ banco, papel: () => "admin" });
});
afterAll(async () => {
  await app?.close();
});
beforeEach(() => {
  estado.papel = "admin";
  apiClient.mockReset();
  apiClient.mockImplementation(pelaRotaReal);
  prepararFunil();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  focusManager.setFocused(true);
  onlineManager.setOnline(true);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2025-11-30T15:00:00Z"));
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.useRealTimers();
});

describe("Story 18.114 — o painel na aba (AC3)", () => {
  // Mutação: a aba passar o nome do funil (ou a etapa) como escopo; tirar o seletor ou o link.
  it("contexto 'Todas as etapas do funil' com o eco, frescor, seletor, seção e o link para a página", async () => {
    render(etapa("criativos"));
    const contexto = await screen.findByText(CONTEXTO);
    expect(contexto.hasAttribute("data-contexto")).toBe(true);
    // O frescor do gasto vem logo abaixo, como na página.
    expect(contexto.nextElementSibling?.textContent).toBeTruthy();
    expect(pedidosDosCriativos()).toEqual([`/api/projects/${P}/funnels/${F}/criativos?days=30`]);

    const periodo = screen.getByRole("group", { name: "Período" });
    expect(within(periodo).getByRole("button", { name: "Lançamento inteiro" })).toBeTruthy();

    const cpl = screen.getByRole("region", { name: "Menor custo por lead" });
    expect(within(cpl).getByText("Imagem 2")).toBeTruthy();
    expect(within(cpl).getByText(/^R\$\s5,00$/)).toBeTruthy();

    const link = screen.getByRole("link", { name: /Abrir em página própria/ });
    expect(link.getAttribute("href")).toBe(criativosHref(P, F));
  });

  // Mutação: pedir para o convidado (a regra do hook da 18.113).
  it("convidado: nenhum pedido à rota dos criativos", async () => {
    estado.papel = "guest";
    render(etapa("criativos"));
    await screen.findByText("A seção Criativos não está disponível para convidados.");
    expect(pedidosDosCriativos()).toEqual([]);
  });
});

describe("Story 18.114 — o pedido só sai com a aba ativa (AC6)", () => {
  // Mutação: `forceMount` no `TabsContent` (ou montar o painel fora dele).
  it("abrir a etapa em outra aba não pede; abrir Criativos pede; sair desmonta", async () => {
    const { rerender } = render(etapa("meta-ads"));
    await screen.findByText("dashboard do Meta Ads");
    expect(screen.queryByText(/Todas as etapas do funil/)).toBeNull();
    expect(pedidosDosCriativos()).toEqual([]);

    rerender(etapa("criativos"));
    await screen.findByText(CONTEXTO);
    expect(pedidosDosCriativos()).toHaveLength(1);

    rerender(etapa("meta-ads"));
    await screen.findByText("dashboard do Meta Ads");
    expect(screen.queryByText(/Todas as etapas do funil/)).toBeNull();
  });
});

describe("Story 18.114 — o fio na página da etapa e na página da 18.113", () => {
  const ler = (caminho: string) => readFileSync(resolve(__dirname, caminho), "utf8");
  const etapaPage = () => ler("../../../app/(app)/projects/[id]/funnels/[funnelId]/stages/[stageId]/page.tsx");

  // Mutações: passar um papel fixo ao menu; montar o `TabsContent` por outra regra que não o menu; `forceMount`.
  it("a etapa passa o papel ao menu e monta a aba só quando o menu a tem, sem forceMount", () => {
    const src = etapaPage();
    expect(src).toMatch(/const papel = useUserRole\(\);/);
    expect(src).toMatch(/montarMenuDeAbas\(\{[^}]*\bpapel,\s*\}\)/);
    expect(src).toMatch(
      /\{grupoDaAba\(menuDeAbas, "criativos"\) !== null && \(\s*<TabsContent value="criativos" className="mt-6">\s*<AbaDosCriativos projectId=\{params\.id\} funnelId=\{params\.funnelId\} \/>\s*<\/TabsContent>\s*\)\}/,
    );
    expect(src.match(/<AbaDosCriativos /g)).toHaveLength(1);
    // O `TabsContent` da aba é exatamente o da regex acima: sem `forceMount` nas props.
    expect(src.match(/<TabsContent value="criativos"[^>]*>/g)).toEqual(['<TabsContent value="criativos" className="mt-6">']);
  });

  // AC4 / decisão 4 — um painel só: a página e a aba não montam a seção por conta própria.
  it("a página da 18.113 e a aba usam o mesmo PainelDosCriativos, sem cópia da seção", () => {
    const pagina = ler("../../../app/(app)/projects/[id]/funnels/[funnelId]/criativos/page.tsx");
    const aba = ler("../criativos-do-funil/aba-dos-criativos.tsx");
    for (const src of [pagina, aba]) {
      expect(src).toMatch(/<PainelDosCriativos\b/);
      expect(src).not.toMatch(/SecaoDosCriativos|SeletorDePeriodo|useCriativosDoFunil/);
    }
  });
});
