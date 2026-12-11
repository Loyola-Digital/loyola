// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider, focusManager, onlineManager } from "@tanstack/react-query";
import type { CriativosDoFunilResposta, LinhaDoCriativo } from "@loyola-x/shared/src/criativos-do-funil";
import FunnelCriativosPage from "@/app/(app)/projects/[id]/funnels/[funnelId]/criativos/page";
import { SecaoDosCriativos } from "@/components/funnels/criativos-do-funil/secao-dos-criativos";
import {
  montarRotaDosCriativos,
  type BancoFalso,
  type LinhaDoBanco,
} from "../../../../api/src/__tests__/fixtures/rota-criativos-do-funil-18113";

/**
 * Story 18.113 (T5–T9, AC1, AC6, AC7, AC9, AC11, AC12) — a página real, o hook
 * real e, no primeiro bloco, a rota REAL da API (`inject`) sobre o banco falso
 * que honra o `where`. Contatos fictícios. Cada caso diz a mutação que o derruba.
 */
const { apiClient, abas, estado } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  abas: new Map<string, { headers: string[]; rows: string[][] }>(),
  estado: { papel: "admin" as string | null, funnelType: "launch" },
}));
vi.mock("@/lib/hooks/use-api-client", () => ({ useApiClient: () => apiClient }));
vi.mock("@/lib/hooks/use-user-role", () => ({ useUserRole: () => estado.papel }));
vi.mock("next/navigation", () => ({ useParams: () => ({ id: P, funnelId: F }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...resto }: { href: string; children: ReactNode }) => (
    <a href={href} {...resto}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/hooks/use-funnels", () => ({
  useFunnel: () => ({ data: { funnel: { name: "BBE Dez/26" }, funnelType: estado.funnelType }, isLoading: false }),
}));
vi.mock("@/components/layout/titulo-da-aba", () => ({ useTituloDaAba: () => undefined }));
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
        objectType: adId.endsWith("1") ? "VIDEO" : "SHARE",
        videoId: adId.endsWith("1") ? `v-${adId}` : null,
      })),
    },
  }),
  useVideoSource: (_p: string | null, videoId: string | null) => ({
    data: videoId ? { sourceUrl: "https://video.exemplo.test/v.mp4", embedHtml: null, permalinkUrl: null, picture: null } : undefined,
  }),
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
const SURVEY = "44444444-4444-4444-8444-444444444444";
const X = "120250000000000001"; // vídeo
const Y = "120250000000000002";
const Z = "120250000000000003";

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
  banco.meta_ad_insights_daily = [
    insight(X, "Vídeo 1", "2025-11-10", 100),
    insight(Y, "Imagem 2 - Copy", "2025-11-10", 30),
    insight(Z, "Vídeo 3", "2025-11-10", 40),
  ];
  banco.meta_campaign_insights_daily = [{ projectId: P, campaignId: "c-grat", dateStart: "2025-11-10", spend: "170" }];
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
  banco.funnel_surveys = [{ id: SURVEY, spreadsheetId: "pesq", sheetName: "R", columnMapping: {} }];
  banco.kiwify_stage_configs = [];
  banco.kiwify_sales = [];
  banco.public_metrics_cache = [];

  abas.clear();
  const lead = (n: number, ad: string) => ["12/11/2025", `p${n}@exemplo.test`, ad, "meta"];
  abas.set("leads-g", {
    headers: ["data", "e-mail", "content", "source"],
    // 5 pelo Vídeo 1 (CPL R$ 20), 6 pela Imagem 2 — um deles pelo NOME com "Copy" (CPL R$ 5).
    rows: [
      ...[1, 2, 3, 4, 5].map((n) => lead(n, X)),
      ...[6, 7, 8, 9, 10].map((n) => lead(n, Y)),
      lead(11, "Imagem 2 - Copy 2"),
      lead(12, "outro"), // pago sem anúncio do funil → não identificado
    ],
  });
  abas.set("vendas-carr", {
    headers: ["Email", "Bruto", "Tx", "Produto", "Data"],
    rows: [
      ["p1@exemplo.test", "997,00", "t1", "Curso", "25/11/2025"],
      ["p2@exemplo.test", "997,00", "t2", "Curso", "26/11/2025"],
    ],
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

const pagina = () =>
  render(
    <QueryClientProvider client={client}>
      <FunnelCriativosPage />
    </QueryClientProvider>,
  );
const pedidosDosCriativos = () => apiClient.mock.calls.map((c) => String(c[0])).filter((c) => c.includes("/criativos?"));

beforeAll(async () => {
  app = await montarRotaDosCriativos({ banco, papel: () => "admin" });
});
afterAll(async () => {
  await app?.close();
});
beforeEach(() => {
  estado.papel = "admin";
  estado.funnelType = "launch";
  apiClient.mockReset();
  apiClient.mockImplementation(pelaRotaReal);
  prepararFunil();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  focusManager.setFocused(true);
  onlineManager.setOnline(true);
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.useRealTimers();
});

describe("Story 18.113 — a página, da rota real até a tela", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2025-11-30T15:00:00Z"));
  });

  // Mutação: pôr a data pedida (e não a ecoada) na linha de contexto; somar o imposto de novo na web.
  it("a linha de contexto vem do eco, e os cartões e a tabela vêm das somas da API", async () => {
    pagina();
    await screen.findByText("BBE Dez/26 · Meta Ads · Últimos 30 dias (01/11 a 30/11)");
    expect(pedidosDosCriativos()).toEqual([`/api/projects/${P}/funnels/${F}/criativos?days=30`]);
    const cpl = screen.getByRole("region", { name: "Menor custo por lead" });
    expect(within(cpl).getByText("Imagem 2")).toBeTruthy();
    expect(within(cpl).getByText(/^R\$\s5,00$/)).toBeTruthy();
    expect(within(cpl).getByText(/^6 leads · R\$\s30,00$/)).toBeTruthy();
    const roas = screen.getByRole("region", { name: "Maior ROAS" });
    expect(within(roas).getByText("Vídeo 1")).toBeTruthy();
    expect(within(roas).getByText("19.94x")).toBeTruthy();
    const ab = screen.getByRole("region", { name: "Maior % Faixa A+B" });
    expect(within(ab).getByText(/Conecte a pesquisa na aba Lead Scoring/)).toBeTruthy();
    // Investimento do Total = o da API (sem imposto em 2025), sem reaplicar.
    const total = document.querySelector('[data-linha="total"]')!;
    expect(total.querySelector('[data-coluna="investimento"]')!.textContent).toMatch(/^R\$\s170,00$/);
    expect(total.querySelector('[data-coluna="leads"]')!.textContent).toBe("12");
    const nao = document.querySelector('[data-linha="nao-identificado"]')!;
    expect(nao.querySelector('[data-coluna="leads"]')!.textContent).toBe("1");
    expect(nao.querySelector('[data-coluna="investimento"]')!.textContent).toBe("—");
  });

  // TEST-005 do gate. Mutações: a seção passa `null` como motivo das faixas à tabela;
  // o Total ignora o motivo. Nos dois, "Leads com faixa" mostraria 0, e não "—".
  it("sem Lead Scoring: as colunas de faixa ficam em '—' com o motivo, nas linhas, no não identificado e no Total", async () => {
    pagina();
    await screen.findByText(/Últimos 30 dias/);
    for (const tipo of ["criativo", "nao-identificado", "total"]) {
      const tr = document.querySelector(`[data-linha="${tipo}"]`)!;
      for (const coluna of ["leadsComFaixa", "pctAB"]) {
        const celula = tr.querySelector(`[data-coluna="${coluna}"] span`) as HTMLElement;
        expect(celula.textContent).toBe("—");
        expect(celula.title).toMatch(/^Conecte a pesquisa na aba Lead Scoring/);
      }
    }
  });

  it("pesquisa que falha: o aviso com a etapa, e '—' na coluna e no Total", async () => {
    banco.stage_lead_scoring_schemas = [
      {
        stageId: GRATUITA,
        surveyId: SURVEY,
        tallyFormId: null,
        schemaJson: {
          bands: ["A", "B", "C", "D"].map((id) => ({ id, range: { min: 0, max: 0 }, recommended_action: "" })),
          precomputed_band_column: "faixa",
        },
      },
    ];
    pagina(); // a aba "pesq" não existe: a leitura da pesquisa falha
    await screen.findByText("A pesquisa destas etapas não pôde ser lida, e as faixas ficam em branco: Gratuita.");
    const total = document.querySelector('[data-linha="total"] [data-coluna="leadsComFaixa"] span') as HTMLElement;
    expect(total.textContent).toBe("—");
    expect(total.title).toMatch(/Gratuita não pôde ser lida/);
    // As outras colunas seguem com número.
    expect(document.querySelector('[data-linha="total"] [data-coluna="leads"]')!.textContent).toBe("12");
  });

  // Mutação: aceitar a resposta sem conferir o eco (a API antiga ignora `periodo=lancamento`).
  it("(t) a API que ignora o 'Lançamento inteiro' e responde 30 dias → '—' na seção, com as duas janelas", async () => {
    apiClient.mockImplementation((c: string) => pelaRotaReal(c.replace("periodo=lancamento", "days=30")));
    pagina();
    await screen.findByText("BBE Dez/26 · Meta Ads · Últimos 30 dias (01/11 a 30/11)");
    fireEvent.click(screen.getByRole("button", { name: "Lançamento inteiro" }));
    await screen.findByText(/A tela pediu "Lançamento inteiro", e a API respondeu para "Últimos 30 dias/);
    expect(screen.queryByRole("region", { name: "Menor custo por lead" })).toBeNull();
    expect(screen.getByText("BBE Dez/26 · Meta Ads · —")).toBeTruthy();
  });

  it("'Lançamento inteiro' pede `periodo=lancamento` e mostra as datas ecoadas", async () => {
    pagina();
    await screen.findByText(/Últimos 30 dias/);
    fireEvent.click(screen.getByRole("button", { name: "Lançamento inteiro" }));
    await screen.findByText("BBE Dez/26 · Meta Ads · Lançamento inteiro (10/11/25 a 30/11/25)");
    expect(pedidosDosCriativos()).toContain(`/api/projects/${P}/funnels/${F}/criativos?periodo=lancamento`);
  });

  // Mutação: deixar o preset habilitado quando a API disse que o funil nunca gastou.
  it("(t) funil sem gasto: 'Lançamento inteiro' desabilitado, com o title", async () => {
    banco.meta_campaign_insights_daily = [];
    pagina();
    await screen.findByText(/Últimos 30 dias/);
    const botao = screen.getByRole("button", { name: "Lançamento inteiro" }) as HTMLButtonElement;
    await waitFor(() => expect(botao.disabled).toBe(true));
    expect(botao.title).toBe("Nenhuma campanha do funil gastou ainda.");
  });

  // Mutação: pedir para o convidado (a API responderia 403).
  it("(k) convidado: nenhum pedido, e a seção diz que não está disponível", async () => {
    estado.papel = "guest";
    pagina();
    await screen.findByText("A seção Criativos não está disponível para convidados.");
    expect(pedidosDosCriativos()).toEqual([]);
  });

  it("API atrás (404 Not Found) → aviso no lugar da seção", async () => {
    apiClient.mockRejectedValue(erro(404, "Not Found"));
    pagina();
    await screen.findByText(/A API ainda não tem as rotas de criativos do funil/);
  });
});

describe("Story 18.113 — REL-001: 'Lançamento inteiro' no dia 30 do lançamento", () => {
  // Em 09/12, os 30 dias começam em 10/11 — o primeiro dia com gasto da fixture. As duas
  // janelas têm as mesmas datas. Mutação: tirar o preset (ou o `days`) da chave do cache
  // da API — um serve o eco do outro, e a tela põe a seção em "—".
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2025-12-09T15:00:00Z"));
  });

  it("30 dias e depois 'Lançamento inteiro': cada um com o seu eco e com número", async () => {
    pagina();
    await screen.findByText("BBE Dez/26 · Meta Ads · Últimos 30 dias (10/11 a 09/12)");
    fireEvent.click(screen.getByRole("button", { name: "Lançamento inteiro" }));
    await screen.findByText("BBE Dez/26 · Meta Ads · Lançamento inteiro (10/11/25 a 09/12/25)");
    expect(screen.getByRole("region", { name: "Menor custo por lead" })).toBeTruthy();
    expect(screen.queryByText(/A tela pediu/)).toBeNull();
  });

  it("'Lançamento inteiro' calculado antes (cache da API) e depois a página em 30 dias", async () => {
    const antes = await pelaRotaReal(`/api/projects/${P}/funnels/${F}/criativos?periodo=lancamento`);
    expect(antes.janela).toMatchObject({ preset: "lancamento", inicio: "2025-11-10" });
    pagina();
    await screen.findByText("BBE Dez/26 · Meta Ads · Últimos 30 dias (10/11 a 09/12)");
    expect(screen.getByRole("region", { name: "Menor custo por lead" })).toBeTruthy();
    expect(screen.queryByText(/A tela pediu/)).toBeNull();
  });
});

describe("Story 18.113 — 503 'calculando': uma nova tentativa depois de 10 s, no esqueleto", () => {
  const calculando = () => erro(503, "A conta ainda está sendo feita.", { error: "x", motivo: "calculando" });

  // Mutação: `retry: false` (o 503 aparece na hora), ou tentar sem a demora.
  it("mantém o esqueleto e tenta de novo uma vez", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(new Date("2025-11-30T15:00:00Z"));
    const pronta = await pelaRotaReal(`/api/projects/${P}/funnels/${F}/criativos?days=30`);
    apiClient.mockReset();
    apiClient.mockRejectedValueOnce(calculando()).mockResolvedValueOnce(pronta);
    pagina();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(apiClient).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-esqueleto]")).not.toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(apiClient).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-esqueleto]")).not.toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_500);
    });
    expect(apiClient).toHaveBeenCalledTimes(2);
    expect(document.querySelector("[data-esqueleto]")).toBeNull();
    expect(screen.getByRole("region", { name: "Menor custo por lead" })).toBeTruthy();
  });

  it("a segunda também 'calculando' → mensagem, sem número; só duas tentativas", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    apiClient.mockReset();
    apiClient.mockRejectedValue(calculando());
    pagina();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(25_000);
    });
    expect(apiClient).toHaveBeenCalledTimes(2);
    expect(screen.getByText("A conta ainda está sendo feita na API. Tente de novo em instantes.")).toBeTruthy();
  });

  it("503 falha_leitura → a etapa na mensagem, sem nova tentativa", async () => {
    apiClient.mockRejectedValue(erro(503, "x", { error: "x", motivo: "falha_leitura", fonte: "Carrinho" }));
    pagina();
    await screen.findByText("Não foi possível ler as planilhas da etapa Carrinho. Nenhum número parcial é mostrado.");
    expect(apiClient).toHaveBeenCalledTimes(1);
  });
});

// ── A seção, com uma resposta de 12 criativos ─────────────────
const linha = (n: number, s: Partial<LinhaDoCriativo> = {}): LinhaDoCriativo => ({
  chave: `Criativo ${String(n).padStart(2, "0")}`,
  nome: `Criativo ${String(n).padStart(2, "0")}`,
  adIdRepresentante: `12025000000000${String(n).padStart(4, "0")}`,
  anuncios: 2,
  campanhas: 1,
  investimento: 1000 - n * 10,
  leads: 10 + n,
  leadsComFaixa: 10,
  leadsAB: 5,
  vendas: 2,
  faturamento: 3000,
  ...s,
});
const DOZE: CriativosDoFunilResposta = {
  janela: { preset: "dias", days: 30, inicio: "2025-11-01", fim: "2025-11-30" },
  primeiroDiaComGasto: "2025-09-01",
  motivo: null,
  linhas: [...Array.from({ length: 11 }, (_, i) => linha(i + 1)), linha(12, { investimento: 0, leads: 4 })],
  naoIdentificado: { leads: 3, leadsComFaixa: 1, leadsAB: 1, vendas: 1, faturamento: 47 },
  total: { investimento: 10340, leads: 200, leadsComFaixa: 121, leadsAB: 61, vendas: 25, faturamento: 36047 },
  conciliacao: { gastoDasCampanhas: 10340, gastoDosAnuncios: 10340, diferenca: 0, fecha: true },
  fontes: { temLeadScoring: true, temVendas: true },
  avisos: {
    etapasSemPlanilhaDeLeads: [],
    etapasComFalhaNaPesquisa: [],
    planilhasSemColunaDeData: [],
    vendasSemEmail: 0,
    linhasSemData: 0,
    leadsDeOutrasOrigensPagas: 0,
    planilhasSemUtmSource: [],
  },
  metaAtualizadoEm: null,
  _cache: { hit: false, computedAt: "2025-11-30T15:00:00.000Z" },
};

const secao = () =>
  render(
    <QueryClientProvider client={client}>
      <SecaoDosCriativos projectId={P} estado={{ tipo: "ok", dados: DOZE }} onRecarregar={() => undefined} />
    </QueryClientProvider>,
  );
const nomesNaTabela = () =>
  [...document.querySelectorAll('[data-linha="criativo"] td:first-child p:first-child')].map((p) => p.textContent);

describe("Story 18.113 — a tabela (AC7)", () => {
  // Mutação: ordenação sem foco mantido, "—" no topo, ou sem inverter.
  it("ordena por botão acessível, mantém o foco, inverte e deixa o '—' no fim", () => {
    secao();
    expect(nomesNaTabela()[0]).toBe("Criativo 01"); // investimento, do maior
    const cpl = document.querySelector('[data-ordenar="cpl"]') as HTMLButtonElement;
    expect(cpl.title).toBe("Investimento ÷ leads");
    cpl.focus();
    fireEvent.click(cpl);
    expect(document.activeElement).toBe(document.querySelector('[data-ordenar="cpl"]'));
    expect(cpl.closest("th")!.getAttribute("aria-sort")).toBe("ascending");
    fireEvent.click(screen.getByRole("button", { name: "Mostrar todas as 12 linhas" }));
    let nomes = nomesNaTabela();
    expect(nomes).toHaveLength(12);
    expect(nomes[0]).toBe("Criativo 11"); // menor CPL: 890 / 21
    expect(nomes[11]).toBe("Criativo 12"); // sem gasto: "—" no fim
    fireEvent.click(cpl);
    expect(cpl.closest("th")!.getAttribute("aria-sort")).toBe("descending");
    nomes = nomesNaTabela();
    expect(nomes[0]).toBe("Criativo 01");
    expect(nomes[11]).toBe("Criativo 12");
    expect(document.activeElement).toBe(cpl);
  });

  it("top 10 com o botão, a linha de não identificado e o Total em negrito; títulos com a conta", () => {
    secao();
    expect(nomesNaTabela()).toHaveLength(10);
    fireEvent.click(screen.getByRole("button", { name: "Mostrar todas as 12 linhas" }));
    expect(nomesNaTabela()).toHaveLength(12);
    fireEvent.click(screen.getByRole("button", { name: "Mostrar só as 10 primeiras" }));
    expect(nomesNaTabela()).toHaveLength(10);
    expect(screen.getByText("Meta Ads, anúncio não identificado")).toBeTruthy();
    expect(document.querySelector('[data-linha="total"]')!.className).toMatch(/font-bold/);
    expect((document.querySelector('[data-ordenar="pctAB"]') as HTMLElement).title).toBe(
      "Leads A+B ÷ leads com faixa. Quem não respondeu a pesquisa não entra.",
    );
    // Grupos com cabeçalho.
    expect(screen.getByRole("columnheader", { name: "Captação" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Receita" })).toBeTruthy();
    expect(screen.getAllByText("vídeo · 2 anúncios em 1 campanha").length).toBeGreaterThan(0);
  });

  it("o criativo sem gasto tem CPL e ROAS em '—' com o motivo", () => {
    secao();
    fireEvent.click(screen.getByRole("button", { name: "Mostrar todas as 12 linhas" }));
    const linha12 = [...document.querySelectorAll('[data-linha="criativo"]')].find((tr) => tr.textContent?.includes("Criativo 12"))!;
    const cpl = linha12.querySelector('[data-coluna="cpl"] span') as HTMLElement;
    expect(cpl.textContent).toBe("—");
    expect(cpl.title).toBe("Sem gasto no período: o custo fica em branco, e não em zero.");
    expect(linha12.querySelector('[data-coluna="roas"]')!.textContent).toBe("—");
  });
});

describe("Story 18.113 — a prévia (AC9)", () => {
  // Mutação: não fechar no Esc, ou deixar o vídeo montado depois de fechar.
  it("abre pela miniatura com as métricas ao lado; fecha no Esc e o vídeo sai", async () => {
    secao();
    fireEvent.click(screen.getAllByRole("button", { name: "Abrir a prévia de Criativo 01" })[0]);
    const janela = await screen.findByRole("dialog");
    expect(within(janela).getByText("Criativo 01")).toBeTruthy();
    expect(janela.querySelector('video[src="https://video.exemplo.test/v.mp4"]')).not.toBeNull();
    const metricas = janela.querySelector('[data-previa="metricas"]')!;
    expect(metricas.textContent).toMatch(/Investimento/);
    expect(metricas.textContent).toMatch(/% Faixa A\+B50,00%/);
    expect(metricas.textContent).toMatch(/ROAS3\.03x/);
    fireEvent.keyDown(janela, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.querySelector("video")).toBeNull();
  });

  it("fecha no ✕", async () => {
    secao();
    fireEvent.click(screen.getAllByRole("button", { name: "Abrir a prévia de Criativo 02" })[0]);
    const janela = await screen.findByRole("dialog");
    expect(janela.querySelector('[data-previa="imagem"]')).not.toBeNull();
    fireEvent.click(within(janela).getByRole("button", { name: "Fechar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("Story 18.113 — o fio do cartão no hub do funil", () => {
  // Mutação: tirar a condição do cartão na página do funil.
  it("o hub mostra o CriativosCard só pela regra `mostraCartaoDosCriativos(tipo, papel)`", () => {
    const hub = readFileSync(
      resolve(__dirname, "../../../app/(app)/projects/[id]/funnels/[funnelId]/page.tsx"),
      "utf8",
    );
    expect(hub).toMatch(
      /\{mostraCartaoDosCriativos\(funnelData\.funnelType, role\) && <CriativosCard projectId=\{params\.id\} funnelId=\{params\.funnelId\} \/>\}/,
    );
    expect(hub.match(/<CriativosCard /g)).toHaveLength(1);
  });
});
