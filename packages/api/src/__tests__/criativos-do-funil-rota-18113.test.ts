/**
 * Story 18.113 — a rota `GET …/funnels/:funnelId/criativos` com banco e planilhas
 * falsos, do pedido até a resposta (AC2, AC5, AC8, AC11, AC12, AC13 g, j, k, m, q,
 * r, t, u).
 *
 * Funil de lançamento com 3 etapas: Gratuita (planilha de leads + Lead Scoring),
 * Paga (ingressos) e Carrinho (produto principal). Hoje = 30/11/2025, então a
 * janela de 30 dias vai de 01/11 a 30/11 e o imposto da Meta não entra.
 * Contatos fictícios. Cada teste diz a mutação que o derruba.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "../db/schema.js";
import type { Database } from "../db/client.js";
import type { LeadScoringSchema } from "../routes/lead-scoring.js";
import {
  CRIATIVOS_DO_FUNIL_SCOPE,
  chaveDoCacheCriativosDoFunil,
  condicaoDoCacheDoFunil,
} from "../utils/cache-dos-criativos-do-funil.js";
import { montarRotaDosCriativos, type BancoFalso, type LinhaDoBanco } from "./fixtures/rota-criativos-do-funil-18113.js";

type Aba = { headers: string[]; rows: string[][] };
const planilhas = new Map<string, Aba>();
const falhar = new Set<string>();
const atrasar = new Map<string, number>();
const lidas: string[] = [];
vi.mock("../services/google-sheets.js", () => ({
  readSheetData: vi.fn(async (id: string) => {
    lidas.push(id);
    const ms = atrasar.get(id);
    if (ms) await new Promise((r) => setTimeout(r, ms));
    if (falhar.has(id)) throw new Error("planilha fora do ar");
    const p = planilhas.get(id);
    if (!p) throw new Error(`planilha ${id} não preparada`);
    return p;
  }),
}));

let contas: unknown[] = [];
const contasPedidas = vi.fn();
vi.mock("../services/traffic-analytics.js", async (original) => ({
  ...(await original<typeof import("../services/traffic-analytics.js")>()),
  getAllMetaAccountsForProject: vi.fn(async () => {
    contasPedidas();
    return contas;
  }),
}));

const fontesChamadas: { stageId: string; papel: string }[] = [];
vi.mock("../services/kiwify-vendas-cache.js", async (original) => {
  const m = await original<typeof import("../services/kiwify-vendas-cache.js")>();
  return {
    ...m,
    fontesDeVendaDaEtapa: vi.fn((...args: Parameters<typeof m.fontesDeVendaDaEtapa>) => {
      fontesChamadas.push({ stageId: args[2], papel: args[4] });
      return m.fontesDeVendaDaEtapa(...args);
    }),
  };
});

const P = "11111111-1111-4111-8111-111111111111";
const OUTRO_P = "11111111-1111-4111-8111-999999999999";
const F = "22222222-2222-4222-8222-222222222222";
const F_PERPETUO = "22222222-2222-4222-8222-333333333333";
const GRATUITA = "33333333-3333-4333-8333-000000000001";
const PAGA = "33333333-3333-4333-8333-000000000002";
const CARRINHO = "33333333-3333-4333-8333-000000000003";
const SURVEY = "44444444-4444-4444-8444-444444444444";

const X = "120250000000000001";
const X_COPIA = "120250000000000011";
const Y = "120250000000000002";
const R = "120250000000000003";
const OUTRO = "120250000000000099";

const banco: BancoFalso = {};
const consultas: string[] = [];
let papel = "admin";

const camp = (id: string) => ({ id, name: `Campanha ${id}` });
const insight = (adId: string, adName: string, campaignId: string, dateStart: string, spend: number, projectId = P): LinhaDoBanco => ({
  projectId,
  adId,
  adName,
  campaignId,
  dateStart,
  spend: String(spend),
});
const diaDaCampanha = (campaignId: string, dateStart: string, spend: number, projectId = P): LinhaDoBanco => ({
  projectId,
  campaignId,
  dateStart,
  spend: String(spend),
});
const planilhaDeVenda = (id: string, stageId: string, subtype: string): LinhaDoBanco => ({
  id,
  stageId,
  subtype,
  spreadsheetId: id,
  spreadsheetName: `Vendas ${id}`,
  sheetName: "Aba",
  columnMapping: { email: "Email", valorBruto: "Bruto", transactionId: "Tx", productName: "Produto", dataVenda: "Data", utm_content: "co" },
  orderBumpProducts: [],
  productTypes: null,
  createdAt: new Date("2025-10-01T00:00:00Z"),
});
const CAB_VENDA = ["Email", "Bruto", "Tx", "Produto", "Data", "co"];
const CAB_LEAD = ["data", "e-mail", "fone", "content", "source"];
const schemaComColuna: LeadScoringSchema = {
  bands: ["A", "B", "C", "D"].map((id) => ({ id, range: { min: 0, max: 0 }, recommended_action: "" })),
  precomputed_band_column: "faixa",
};

/** Uma venda do cache da Kiwify (`kiwify_sales`). */
const kw = (saleId: string, productId: string, email: string, centavos: number, dia: string, utmContent: string, status = "paid") => ({
  projectId: P,
  productId,
  offerId: null,
  saleId,
  status,
  customerEmail: email,
  brutoCentavos: centavos,
  liquidoCentavos: centavos - 500,
  paymentMethod: "pix",
  utmSource: "meta",
  utmMedium: "",
  utmTerm: "",
  utmContent,
  aprovadaEm: new Date(`${dia}T12:00:00Z`),
  criadaEm: new Date(`${dia}T11:00:00Z`),
  productName: productId === "prod-ing" ? "Ingresso" : "Curso",
});

// Os contatos da fixture: nenhum pode aparecer na resposta (AC13 j).
const PESSOAIS = [
  "ana@exemplo.test",
  "bia@exemplo.test",
  "caio@exemplo.test",
  "dora@exemplo.test",
  "org@exemplo.test",
  "11 97777-6666",
  "97776666",
  "77776666",
];

function prepararFunil() {
  for (const k of Object.keys(banco)) delete banco[k];
  banco.funnels = [
    { id: F, projectId: P, name: "BBE Dez/26", type: "launch", campaigns: [camp("c-funil")] },
    { id: F_PERPETUO, projectId: P, name: "Perpétuo", type: "perpetual", campaigns: [camp("c-grat")] },
  ];
  banco.funnel_stages = [
    // Fora de ordem de propósito: a ordem é a da grade (`sortOrder`), e a de criação
    // (`createdAt`) é outra — Carrinho, Paga, Gratuita (TEST-004 do gate).
    { id: CARRINHO, funnelId: F, name: "Carrinho", stageType: "sales", campaigns: [camp("c-carr")], sortOrder: 2, createdAt: "2025-10-01" },
    { id: GRATUITA, funnelId: F, name: "Gratuita", stageType: "free", campaigns: [camp("c-grat")], sortOrder: 0, createdAt: "2025-10-03" },
    // A Paga também tem a c-grat: a campanha conta uma vez (AC13 g).
    { id: PAGA, funnelId: F, name: "Paga", stageType: "paid", campaigns: [camp("c-paga"), camp("c-grat")], sortOrder: 1, createdAt: "2025-10-02" },
  ];
  banco.meta_ad_insights_daily = [
    insight(X, "Vídeo 3", "c-grat", "2025-11-10", 100),
    insight(X_COPIA, "Vídeo 3 - Cópia", "c-paga", "2025-11-11", 50),
    // Campanha só do funil, sem etapa (AC13 m).
    insight(Y, "Imagem 7", "c-funil", "2025-11-12", 40),
    insight(R, "Remarketing", "c-carr", "2025-11-20", 30),
    insight(X, "Vídeo 3", "c-grat", "2025-09-01", 10), // fora dos 30 dias, dentro do "Lançamento inteiro"
    insight(OUTRO, "Outro funil", "c-outra", "2025-11-10", 999),
    insight(X, "Vídeo 3", "c-grat", "2025-11-10", 777, OUTRO_P),
  ];
  banco.meta_campaign_insights_daily = [
    diaDaCampanha("c-grat", "2025-08-01", 0), // gasto zero não abre o lançamento
    diaDaCampanha("c-grat", "2025-09-01", 10),
    diaDaCampanha("c-grat", "2025-11-10", 100),
    diaDaCampanha("c-paga", "2025-11-11", 50),
    diaDaCampanha("c-funil", "2025-11-12", 40),
    diaDaCampanha("c-carr", "2025-11-20", 30),
    diaDaCampanha("c-outra", "2025-07-01", 500),
  ];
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
      columnMapping: { date: "data", email: "e-mail", phone: "fone", utm_content: "content", utm_source: "source" },
      createdAt: "2025-10-01",
    },
  ];
  banco.stage_sales_spreadsheets = [
    planilhaDeVenda("vendas-paga", PAGA, "capture"),
    planilhaDeVenda("vendas-tmb", PAGA, "tmb"),
    planilhaDeVenda("vendas-carr", CARRINHO, "main_product"),
    planilhaDeVenda("vendas-sales", CARRINHO, "sales"),
  ];
  banco.stage_lead_scoring_schemas = [{ stageId: GRATUITA, surveyId: SURVEY, tallyFormId: null, schemaJson: schemaComColuna }];
  banco.funnel_surveys = [{ id: SURVEY, spreadsheetId: "pesq", sheetName: "R", columnMapping: { email: "E-mail", phone: "WhatsApp" } }];
  banco.kiwify_stage_configs = [];
  banco.kiwify_sales = [];
  banco.public_metrics_cache = [];

  planilhas.clear();
  planilhas.set("leads-g", {
    headers: CAB_LEAD,
    rows: [
      ["05/11/2025", "ana@exemplo.test", "", X, "meta"],
      ["06/11/2025", "bia@exemplo.test", "", "", "meta"], // pago sem anúncio → não identificado
      ["07/11/2025", "org@exemplo.test", "", X, "ig"], // orgânico: não é lead pago
      ["20/10/2025", "velho@exemplo.test", "", X, "meta"], // fora da janela
      ["08/11/2025", "", "11 97777-6666", "Vídeo 3 - Cópia", "meta"], // pelo nome do anúncio
    ],
  });
  planilhas.set("vendas-paga", {
    headers: CAB_VENDA,
    rows: [
      ["ana@exemplo.test", "47,00", "t1", "Ingresso", "09/11/2025", Y],
      ["caio@exemplo.test", "47,00", "t2", "Ingresso", "10/11/2025", X_COPIA],
      ["dora@exemplo.test", "47,00", "t3", "Ingresso", "12/11/2025", "bio"],
    ],
  });
  planilhas.set("vendas-carr", {
    headers: CAB_VENDA,
    rows: [
      ["ana@exemplo.test", "997,00", "t9", "Curso", "25/11/2025", R],
      ["caio@exemplo.test", "997,00", "t10", "Curso", "26/11/2025", R],
      ["", "997,00", "t11", "Curso", "26/11/2025", R],
      ["zeca@exemplo.test", "997,00", "t12", "Curso", "15/10/2025", R], // fora da janela
    ],
  });
  planilhas.set("vendas-sales", { headers: CAB_VENDA, rows: [["ana@exemplo.test", "5000,00", "s1", "Mentoria", "20/11/2025", X]] });
  planilhas.set("vendas-tmb", { headers: CAB_VENDA, rows: [["ana@exemplo.test", "3000,00", "b1", "Curso", "20/11/2025", X]] });
  planilhas.set("pesq", {
    headers: ["E-mail", "WhatsApp", "faixa"],
    rows: [
      ["ana@exemplo.test", "", "A"],
      ["", "11977776666", "B"],
      ["caio@exemplo.test", "", "D"],
    ],
  });
}

describe("Story 18.113 — rota GET …/funnels/:funnelId/criativos", () => {
  let app: Awaited<ReturnType<typeof montarRotaDosCriativos>>;
  beforeAll(async () => {
    app = await montarRotaDosCriativos({ banco, consultas, papel: () => papel });
  });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2025-11-30T15:00:00Z"));
    papel = "admin";
    contas = [{ id: "conta-1" }];
    contasPedidas.mockClear();
    falhar.clear();
    atrasar.clear();
    lidas.length = 0;
    consultas.length = 0;
    fontesChamadas.length = 0;
    prepararFunil();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  afterAll(async () => {
    await app?.close();
  });

  const pedir = (q = "days=30", funil = F, projeto = P) =>
    app.inject({ method: "GET", url: `/api/projects/${projeto}/funnels/${funil}/criativos?${q}` });
  const corpo = async (q?: string) => (await pedir(q)).json();

  // Mutações: ler só `stage.campaigns` (Imagem 7 some); contar por etapa; atribuir a
  // venda pelo `co=`; ler a planilha `sales`/`tmb`; tirar o casamento por telefone.
  it("o lançamento de 3 etapas, do pedido até a resposta", async () => {
    const r = await corpo();
    expect(r).toEqual({
      janela: { preset: "dias", days: 30, inicio: "2025-11-01", fim: "2025-11-30" },
      primeiroDiaComGasto: "2025-09-01",
      motivo: null,
      linhas: [
        {
          chave: "Vídeo 3",
          nome: "Vídeo 3",
          adIdRepresentante: X,
          anuncios: 2,
          campanhas: 2,
          investimento: 150,
          // Ana (Gratuita, X), o lead só com telefone (pelo nome) e o Caio (ingresso pela cópia).
          leads: 3,
          leadsComFaixa: 3,
          leadsAB: 2,
          // Ana e Caio: ingresso + curso do carrinho, que veio com o `co=` do remarketing.
          vendas: 2,
          faturamento: 2088,
        },
        { chave: "Imagem 7", nome: "Imagem 7", adIdRepresentante: Y, anuncios: 1, campanhas: 1, investimento: 40, leads: 0, leadsComFaixa: 0, leadsAB: 0, vendas: 0, faturamento: 0 },
        { chave: "Remarketing", nome: "Remarketing", adIdRepresentante: R, anuncios: 1, campanhas: 1, investimento: 30, leads: 0, leadsComFaixa: 0, leadsAB: 0, vendas: 0, faturamento: 0 },
      ],
      // Bia (lead pago sem anúncio) e Dora (ingresso pela bio, sem cadastro).
      naoIdentificado: { leads: 1, leadsComFaixa: 0, leadsAB: 0, vendas: 1, faturamento: 47 },
      total: { investimento: 220, leads: 4, leadsComFaixa: 3, leadsAB: 2, vendas: 3, faturamento: 2135 },
      conciliacao: { gastoDasCampanhas: 220, gastoDosAnuncios: 220, diferenca: 0, fecha: true },
      fontes: { temLeadScoring: true, temVendas: true },
      avisos: {
        etapasSemPlanilhaDeLeads: [],
        etapasComFalhaNaPesquisa: [],
        planilhasSemColunaDeData: [],
        vendasSemEmail: 1,
        linhasSemData: 0,
        leadsDeOutrasOrigensPagas: 0,
        planilhasSemUtmSource: [],
      },
      metaAtualizadoEm: "2025-11-30T10:00:00.000Z",
      _cache: { hit: false, computedAt: "2025-11-30T15:00:00.000Z" },
    });
    // (q) `sales` e `tmb` nunca são lidas.
    expect(lidas).not.toContain("vendas-sales");
    expect(lidas).not.toContain("vendas-tmb");
    expect(lidas.sort()).toEqual(["leads-g", "pesq", "vendas-carr", "vendas-paga"]);
  });

  // Mutação: pôr e-mail, telefone ou nome de pessoa na resposta ou no cache.
  it("(j) nenhum dado pessoal na resposta nem no cache", async () => {
    const texto = (await pedir()).body;
    const cache = JSON.stringify(banco.public_metrics_cache);
    for (const p of PESSOAIS) {
      expect(texto).not.toContain(p);
      expect(cache).not.toContain(p);
    }
  });

  // Mutação: buscar o 403 depois do banco, ou não barrar o convidado.
  it("(k) convidado recebe 403 antes de qualquer leitura", async () => {
    papel = "guest";
    const r = await pedir();
    expect(r.statusCode).toBe(403);
    expect(consultas).toEqual([]);
    expect(lidas).toEqual([]);
  });

  it("(k) funil de outro projeto → 404; perpétuo → 400; days e periodo juntos → 400; days fora de 1–365 → 400", async () => {
    expect((await pedir("days=30", F, OUTRO_P)).statusCode).toBe(404);
    expect((await pedir("days=30", F_PERPETUO)).statusCode).toBe(400);
    expect((await pedir("days=30&periodo=lancamento")).statusCode).toBe(400);
    expect((await pedir("days=0")).statusCode).toBe(400);
    expect((await pedir("days=366")).statusCode).toBe(400);
  });

  // Mutação: pedir a conta da Meta antes de olhar as campanhas, ou somar o projeto sem filtro.
  it("(k) ordem dos motivos: sem campanhas vem antes da conta da Meta", async () => {
    contas = [];
    banco.funnels[0].campaigns = [];
    for (const e of banco.funnel_stages) e.campaigns = [];
    const r = await corpo();
    expect(r.motivo).toBe("sem_campanhas");
    expect(r.linhas).toEqual([]);
    expect(r.janela).toEqual({ preset: "dias", days: 30, inicio: "2025-11-01", fim: "2025-11-30" });
    expect(contasPedidas).not.toHaveBeenCalled();
    expect(consultas).not.toContain("meta_campaign_insights_daily");
  });

  it("(k) com campanhas e sem conta da Meta → sem_conta_meta, sem ler planilha", async () => {
    contas = [];
    const r = await corpo();
    expect(r.motivo).toBe("sem_conta_meta");
    expect(lidas).toEqual([]);
  });

  // Mutação: travar o investimento junto com os leads.
  it("(k) nenhuma planilha de leads nem ingresso → sem_leads, com o investimento", async () => {
    banco.funnel_spreadsheets = [];
    banco.stage_sales_spreadsheets = banco.stage_sales_spreadsheets.filter((s) => s.stageId !== PAGA);
    const r = await corpo();
    expect(r.motivo).toBe("sem_leads");
    expect(r.total.investimento).toBe(220);
    expect(r.avisos.etapasSemPlanilhaDeLeads).toEqual([{ id: GRATUITA, nome: "Gratuita" }]);
  });

  // Mutação: usar o fallback da web (a planilha `sales` da etapa) quando falta a `leads`.
  it("(r) Gratuita sem planilha `leads`: não conta leads dela e entra no aviso; a planilha `sales` não é lida", async () => {
    banco.funnel_spreadsheets = [
      { id: "fs-sales", label: "Vendas", type: "sales", funnelId: F, stageId: GRATUITA, spreadsheetId: "fs-sales", sheetName: "A", columnMapping: {}, createdAt: "2025-10-01" },
    ];
    const r = await corpo();
    expect(r.motivo).toBeNull();
    expect(r.avisos.etapasSemPlanilhaDeLeads).toEqual([{ id: GRATUITA, nome: "Gratuita" }]);
    expect(lidas).not.toContain("fs-sales");
    // Só os ingressos da Paga viram cadastro: Ana pelo Y, Caio pela cópia do X.
    expect(r.total.leads).toBe(2);
    expect(r.linhas.find((l: { chave: string }) => l.chave === "Imagem 7").leads).toBe(1);
  });

  // Mutação: começar o lançamento no primeiro dia com linha (mesmo gasto 0), ou ignorar o preset.
  it("(t) 'Lançamento inteiro' começa no primeiro dia com gasto > 0 e volta no eco", async () => {
    const r = await corpo("periodo=lancamento");
    expect(r.janela).toEqual({ preset: "lancamento", days: null, inicio: "2025-09-01", fim: "2025-11-30" });
    expect(r.primeiroDiaComGasto).toBe("2025-09-01");
    expect(r.linhas[0]).toMatchObject({ chave: "Vídeo 3", investimento: 160 });
    expect(r.conciliacao).toMatchObject({ gastoDasCampanhas: 230, gastoDosAnuncios: 230, fecha: true });
  });

  it("(t) funil sem gasto: 'Lançamento inteiro' sem início e com o motivo; os dias seguem", async () => {
    banco.meta_campaign_insights_daily = [];
    const r = await corpo("periodo=lancamento");
    expect(r).toMatchObject({
      janela: { preset: "lancamento", days: null, inicio: null, fim: "2025-11-30" },
      primeiroDiaComGasto: null,
      motivo: "sem_gasto",
      linhas: [],
    });
    const dias = await corpo("days=7");
    expect(dias.janela).toEqual({ preset: "dias", days: 7, inicio: "2025-11-24", fim: "2025-11-30" });
    expect(dias.primeiroDiaComGasto).toBeNull();
  });

  // Mutação: não subtrair o gasto que falta (aviso some), ou comparar períodos diferentes.
  it("(h) o gasto por anúncio que não fecha com o das campanhas aparece na conciliação", async () => {
    banco.meta_campaign_insights_daily.push(diaDaCampanha("c-carr", "2025-11-21", 25));
    const r = await corpo();
    expect(r.conciliacao).toEqual({ gastoDasCampanhas: 245, gastoDosAnuncios: 220, diferenca: 25, fecha: false });
  });

  // Mutação: chamar a fonte de vendas uma vez por `subtype`, ou com o papel do subtype da planilha.
  it("(u) Kiwify: uma chamada por etapa, ingresso na Paga, produto principal no carrinho, a mesma venda uma vez", async () => {
    banco.kiwify_stage_configs = [
      { stageId: PAGA, fonteDeVendas: "kiwify", productIds: ["prod-ing"], offerIds: [], startDate: null, endDate: null },
      // O carrinho também enxerga o produto do ingresso: a mesma venda lida em duas etapas.
      { stageId: CARRINHO, fonteDeVendas: "kiwify", productIds: ["prod-ing", "prod-curso"], offerIds: [], startDate: null, endDate: null },
    ];
    banco.kiwify_sales = [
      kw("kw-1", "prod-ing", "caio@exemplo.test", 4700, "2025-11-03", Y),
      kw("kw-2", "prod-curso", "caio@exemplo.test", 99700, "2025-11-25", R),
    ];
    banco.funnel_spreadsheets = [];
    const r = await corpo();
    expect(fontesChamadas).toEqual([
      { stageId: GRATUITA, papel: "main_product" },
      { stageId: PAGA, papel: "capture" },
      { stageId: CARRINHO, papel: "main_product" },
    ]);
    // A planilha da etapa com Kiwify fica desligada.
    expect(lidas).not.toContain("vendas-paga");
    expect(lidas).not.toContain("vendas-carr");
    expect(r.linhas.find((l: { chave: string }) => l.chave === "Imagem 7")).toMatchObject({ leads: 1, vendas: 1, faturamento: 1044 });
    expect(r.total).toMatchObject({ leads: 1, vendas: 1, faturamento: 1044 });
  });

  // Q3 e Q4 do @po. Mutações: deixar o reembolso da Kiwify contar como venda;
  // não somar o `semEmail` da fonte Kiwify em `vendasSemEmail`.
  it("Kiwify (Q3, Q4): o reembolso sai da venda; a venda sem e-mail entra no aviso", async () => {
    banco.kiwify_stage_configs = [
      { stageId: CARRINHO, fonteDeVendas: "kiwify", productIds: ["prod-curso"], offerIds: [], startDate: null, endDate: null },
    ];
    banco.kiwify_sales = [
      kw("kw-2", "prod-curso", "ana@exemplo.test", 99700, "2025-11-25", R),
      kw("kw-3", "prod-curso", "caio@exemplo.test", 99700, "2025-11-26", R, "refunded"),
      kw("kw-4", "prod-curso", "", 99700, "2025-11-26", R),
      kw("kw-5", "prod-curso", "", 99700, "2025-11-27", R),
    ];
    const r = await corpo();
    expect(lidas).not.toContain("vendas-carr");
    // Ana: ingresso (47) + curso (997). Caio: só o ingresso — o curso foi reembolsado.
    expect(r.linhas.find((l: { chave: string }) => l.chave === "Vídeo 3")).toMatchObject({ vendas: 2, faturamento: 1091 });
    expect(r.total).toMatchObject({ vendas: 3, faturamento: 1138 });
    // As 2 da Kiwify sem e-mail; a planilha não tem nenhuma sem e-mail aqui.
    expect(r.avisos.vendasSemEmail).toBe(2);
  });

  // Q1 do @po. Mutação: contar o lead do Google como cadastro (ele vira o primeiro
  // cadastro do Caio e o leva para a Imagem 7), ou não contar quem ficou fora.
  it("lead pago do Google (Q1): sai da seção, não disputa o primeiro cadastro, e as pessoas de fora entram no aviso", async () => {
    planilhas.get("leads-g")!.rows.push(
      ["02/11/2025", "caio@exemplo.test", "", Y, "google-ads"], // tem cadastro Meta (ingresso de 10/11)
      ["03/11/2025", "gus@exemplo.test", "", X, "google-ads"], // só Google
      ["04/11/2025", "GUS@exemplo.test ", "", X, "Google-Ads"], // a mesma pessoa
      ["04/11/2025", "", "11 95555-4444", "", "google-ads"], // só Google, só telefone
    );
    const r = await corpo();
    expect(r.avisos.leadsDeOutrasOrigensPagas).toBe(2);
    expect(r.linhas.find((l: { chave: string }) => l.chave === "Vídeo 3")).toMatchObject({ leads: 3, vendas: 2 });
    expect(r.linhas.find((l: { chave: string }) => l.chave === "Imagem 7")).toMatchObject({ leads: 0 });
    expect(r.total.leads).toBe(4);
    expect((await pedir()).body).not.toMatch(/gus@|95555|55554444/);
  });

  // Q5 do @po. Mutação: tirar o aviso (a planilha volta a contar 0 lead calada).
  it("planilha de leads sem `utm_source` mapeado (Q5): conta 0 lead e entra no aviso pelo rótulo", async () => {
    banco.funnel_spreadsheets[0].columnMapping = { date: "data", email: "e-mail", phone: "fone", utm_content: "content" };
    const r = await corpo();
    expect(r.avisos.planilhasSemUtmSource).toEqual(["Leads LP"]);
    expect(r.avisos.etapasSemPlanilhaDeLeads).toEqual([]);
    // Só os ingressos da Paga viram cadastro (Ana pelo Y, Caio pela cópia do X).
    expect(r.total.leads).toBe(2);
  });

  // REL-001 do gate. `days=91` começa em 01/09, o mesmo primeiro dia com gasto do
  // "Lançamento inteiro". Mutação: tirar o preset (ou o `days`) da chave do cache.
  it("REL-001: 'Lançamento inteiro' e 91 dias com o mesmo início não dividem o cache — cada um ecoa o seu preset", async () => {
    const dias = await corpo("days=91");
    expect(dias.janela).toEqual({ preset: "dias", days: 91, inicio: "2025-09-01", fim: "2025-11-30" });
    const lanc = await corpo("periodo=lancamento");
    expect(lanc.janela).toEqual({ preset: "lancamento", days: null, inicio: "2025-09-01", fim: "2025-11-30" });
    expect(lanc._cache.hit).toBe(false);
    // Os mesmos números: a janela é a mesma.
    expect(lanc.total).toEqual(dias.total);
    // E de novo, agora do cache: cada um com o seu.
    expect((await corpo("days=91")).janela.preset).toBe("dias");
    expect((await corpo("periodo=lancamento")).janela.preset).toBe("lancamento");
    expect(banco.public_metrics_cache.map((c) => c.key).sort()).toEqual([
      `${F}:dias:91:2025-09-01:2025-11-30:v3`,
      `${F}:lancamento:-:2025-09-01:2025-11-30:v3`,
    ]);
  });

  it("REL-001: na ordem inversa, e com os dois pedidos ao mesmo tempo (a conta em andamento também é por preset)", async () => {
    expect((await corpo("periodo=lancamento")).janela.preset).toBe("lancamento");
    expect((await corpo("days=91")).janela).toMatchObject({ preset: "dias", days: 91 });
    // Barreira: a leitura dos leads demora, e o segundo pedido chega com a primeira conta
    // ainda em andamento. Mutação: a conta em andamento por uma chave sem o preset.
    banco.public_metrics_cache = [];
    atrasar.set("leads-g", 150);
    lidas.length = 0;
    const [a, b] = await Promise.all([pedir("days=91"), pedir("periodo=lancamento")]);
    atrasar.clear();
    expect(a.json().janela.preset).toBe("dias");
    expect(b.json().janela.preset).toBe("lancamento");
    // As duas contas rodaram (cada uma leu os leads).
    expect(lidas.filter((id) => id === "leads-g")).toHaveLength(2);
  });

  // TEST-002 do gate. Mutação: tirar o prefixo da fonte da chave de retry da linha sem
  // transação — `row|0` das duas planilhas colide e a segunda venda some calada.
  it("duas planilhas de vendas sem coluna de transação: a linha 0 de cada uma conta", async () => {
    const semTx = { email: "Email", valorBruto: "Bruto", productName: "Produto", dataVenda: "Data", utm_content: "co" };
    banco.stage_sales_spreadsheets[2].columnMapping = semTx;
    banco.stage_sales_spreadsheets.push({ ...planilhaDeVenda("vendas-carr-2", CARRINHO, "main_product"), columnMapping: semTx });
    planilhas.set("vendas-carr-2", { headers: CAB_VENDA, rows: [["bia@exemplo.test", "300,00", "", "Mentoria", "27/11/2025", R]] });
    const r = await corpo();
    // Dora (ingresso pela bio) e Bia (lead pago sem anúncio, comprou na 2ª planilha).
    expect(r.naoIdentificado).toMatchObject({ vendas: 2, faturamento: 347 });
    expect(r.total.vendas).toBe(4);
  });

  // TEST-004 do gate (Q5). Mutação: ordenar as etapas por `createdAt` (a Paga, criada
  // antes da Gratuita, passaria na frente no mesmo dia e levaria a Ana para a Imagem 7).
  it("mesmo dia em duas etapas: vale a ordem da grade (sortOrder), e não a de criação", async () => {
    planilhas.get("leads-g")!.rows[0][0] = "09/11/2025"; // o lead da Ana no dia do ingresso dela
    const r = await corpo();
    expect(r.linhas.find((l: { chave: string }) => l.chave === "Vídeo 3")).toMatchObject({ leads: 3, vendas: 2 });
    expect(r.linhas.find((l: { chave: string }) => l.chave === "Imagem 7")).toMatchObject({ leads: 0, vendas: 0 });
  });

  // TEST-004 do gate (Q1). Mutação: tratar qualquer linha de venda da Paga como ingresso
  // (sem olhar o `subtype`) — a Eva viraria cadastro do Vídeo 3.
  it("venda de produto principal ligada à Paga não é ingresso: não vira cadastro", async () => {
    banco.stage_sales_spreadsheets.push(planilhaDeVenda("vendas-paga-mp", PAGA, "main_product"));
    planilhas.set("vendas-paga-mp", { headers: CAB_VENDA, rows: [["eva@exemplo.test", "500,00", "m1", "Curso", "15/11/2025", X]] });
    const r = await corpo();
    expect(r.linhas.find((l: { chave: string }) => l.chave === "Vídeo 3")).toMatchObject({ leads: 3 });
    expect(r.total.leads).toBe(4);
    expect(r.naoIdentificado).toMatchObject({ leads: 1, vendas: 2, faturamento: 547 });
  });

  // Mutação (A-3): seguir com leads parciais quando uma planilha falha.
  it("planilha de vendas que falha sem cache → 503 falha_leitura com a etapa", async () => {
    falhar.add("vendas-carr");
    const r = await pedir();
    expect(r.statusCode).toBe(503);
    expect(r.json()).toEqual({ error: expect.any(String), motivo: "falha_leitura", fonte: "Carrinho" });
  });

  it("planilha de leads que falha com cache vencido → serve o vencido", async () => {
    await corpo();
    const [guardado] = banco.public_metrics_cache;
    guardado.computedAt = new Date("2025-11-30T12:00:00Z"); // 3 h atrás
    falhar.add("leads-g");
    const r = await pedir();
    expect(r.statusCode).toBe(200);
    expect(r.json()._cache).toEqual({ hit: true, stale: true, computedAt: "2025-11-30T12:00:00.000Z" });
    expect(r.json().total.leads).toBe(4);
  });

  // Mutação: derrubar a resposta inteira (ou manter faixas parciais) quando a pesquisa falha.
  it("pesquisa que falha: as faixas caem e a etapa entra no aviso; o resto segue", async () => {
    falhar.add("pesq");
    const r = await corpo();
    expect(r.avisos.etapasComFalhaNaPesquisa).toEqual([{ id: GRATUITA, nome: "Gratuita" }]);
    expect(r.total).toMatchObject({ leads: 4, leadsComFaixa: 0, leadsAB: 0, vendas: 3 });
    expect(r.fontes.temLeadScoring).toBe(true);
  });

  it("planilha sem coluna de data não é recortada e entra no aviso; data ilegível sai e é contada", async () => {
    banco.stage_sales_spreadsheets[2].columnMapping = { email: "Email", valorBruto: "Bruto", transactionId: "Tx", utm_content: "co" };
    planilhas.get("vendas-paga")!.rows.push(["eva@exemplo.test", "47,00", "t4", "Ingresso", "ontem", X]);
    const r = await corpo();
    expect(r.avisos.planilhasSemColunaDeData).toEqual(["Vendas vendas-carr › Aba"]);
    expect(r.avisos.linhasSemData).toBe(1);
    // Sem recorte, a venda de outubro do Zeca entra (não identificada).
    expect(r.naoIdentificado.vendas).toBe(2);
  });

  // Mutação: chave com `days` (e não a janela resolvida), ou sem a versão.
  it("cache: a chave leva a janela resolvida; o segundo pedido é hit; refresh=1 recalcula", async () => {
    await corpo();
    expect(banco.public_metrics_cache).toHaveLength(1);
    const [guardado] = banco.public_metrics_cache;
    expect(guardado).toMatchObject({ projectId: P, scope: CRIATIVOS_DO_FUNIL_SCOPE, key: `${F}:dias:30:2025-11-01:2025-11-30:v3` });
    expect(guardado.payload).not.toHaveProperty("_cache");
    lidas.length = 0;
    const hit = await corpo();
    expect(hit._cache).toEqual({ hit: true, computedAt: "2025-11-30T15:00:00.000Z" });
    expect(lidas).toEqual([]);
    const fresco = await corpo("days=30&refresh=1");
    expect(fresco._cache.hit).toBe(false);
    expect(lidas.length).toBeGreaterThan(0);
  });
});

describe("Story 18.113 — orçamento de tempo (30 s, aqui 50 ms)", () => {
  let app: Awaited<ReturnType<typeof montarRotaDosCriativos>>;
  beforeAll(async () => {
    app = await montarRotaDosCriativos({ banco, consultas, papel: () => "admin", orcamentoMs: 50 });
  });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2025-11-30T15:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  afterAll(async () => {
    await app?.close();
  });

  // Mutação: abandonar a conta quando o orçamento estoura (o cache nunca é gravado).
  it("passou do orçamento sem cache: 503 calculando, a conta termina em segundo plano e grava o cache", async () => {
    contas = [{ id: "conta-1" }];
    falhar.clear();
    prepararFunil();
    atrasar.set("leads-g", 200);
    const url = `/api/projects/${P}/funnels/${F}/criativos?days=30`;
    const r = await app.inject({ method: "GET", url });
    expect(r.statusCode).toBe(503);
    expect(r.json()).toEqual({ error: expect.any(String), motivo: "calculando" });
    await new Promise((ok) => setTimeout(ok, 400));
    expect(banco.public_metrics_cache).toHaveLength(1);
    const depois = await app.inject({ method: "GET", url });
    expect(depois.statusCode).toBe(200);
    expect(depois.json()._cache.hit).toBe(true);
    expect(depois.json().total.leads).toBe(4);
    atrasar.clear();
  });
});

describe("Story 18.113 — fio (registro, invalidação, A-1)", () => {
  const aqui = dirname(fileURLToPath(import.meta.url));
  const ler = (rel: string) => readFileSync(resolve(aqui, "..", rel), "utf8");

  it("a rota está registrada no app", () => {
    const app = ler("app.ts");
    expect(app).toMatch(/import criativosDoFunilRoutes from "\.\/routes\/criativos-do-funil\.js";/);
    expect(app).toMatch(/await app\.register\(criativosDoFunilRoutes\);/);
  });

  // Mutação: apagar a chamada num dos quatro pontos, ou chamá-la antes do write.
  it("as quatro escritas da planilha de vendas esquecem o cache do funil, depois do write", () => {
    const fonte = ler("routes/stage-sales-spreadsheets.ts");
    const chamadas = [
      ...fonte.matchAll(/await esquecerCriativosDoFunil\(fastify\.db, params\.data\.projectId, params\.data\.funnelId,/g),
    ];
    expect(chamadas).toHaveLength(4);
    for (const c of chamadas) {
      const antes = fonte.slice(Math.max(0, c.index! - 600), c.index!);
      expect(antes).toMatch(/await esquecerCreativePerformanceDaEtapa\(/);
    }
  });

  it("apaga só o escopo dos criativos do funil, do projeto e do funil", () => {
    const db = drizzle.mock({ schema }) as unknown as Database;
    const { sql, params } = db.delete(schema.publicMetricsCache).where(condicaoDoCacheDoFunil(P, F)).toSQL();
    expect(sql).toMatch(/"project_id" = \$1 and "public_metrics_cache"\."scope" = \$2 and "public_metrics_cache"\."key" like \$3/);
    expect(params).toEqual([P, CRIATIVOS_DO_FUNIL_SCOPE, `${F}:%`]);
    expect(chaveDoCacheCriativosDoFunil(F, { preset: "dias", days: 30, inicio: "2025-11-01", fim: "2025-11-30" }).startsWith(`${F}:`)).toBe(true);
  });

  // A-1/A-2: só banco, nunca a Meta ao vivo.
  it("a rota não chama a Meta ao vivo", () => {
    const rota = ler("routes/criativos-do-funil.ts");
    expect(rota).not.toMatch(/fetchAllAdInsights|fetchCampaignInsights|fetchCampaignDailyInsightsForIdsWithCache|services\/meta-ads\.js/);
  });

  it("o contrato subiu para 73", () => {
    expect(ler("../../shared/src/contract.ts")).toMatch(/\/\/ v73 \(Story 18\.113[\s\S]*API_CONTRACT_VERSION = (7[3-9]|[89]\d)/);
  });
});
