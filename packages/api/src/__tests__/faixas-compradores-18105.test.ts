/**
 * Story 18.105 — Leads A+B e Leads D na Captação Paga pelo comprador do
 * ingresso, e "—" (não 0) quando não há lista para casar.
 *
 * Parte 1: as funções puras novas (`leadsDosCompradores`, os motivos).
 * Parte 2: a conta extraída de `sales-data` (`compradoresUnicosDaEtapa`) contra
 * a própria rota `sales-data`, com banco e planilhas falsos — AC9 (a), (c), (j).
 * Parte 3: a rota `…/lead-scoring/faixas-por-dia` — AC9 (b), (d), (e), (g).
 *
 * Fixture sintético, sem PII (`x@x.com`). Cada teste diz a reversão que o derruba.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import fp from "fastify-plugin";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import type { Database } from "../db/client.js";
import {
  funnelSpreadsheets,
  funnelStages,
  funnelSurveys,
  kiwifyStageConfigs,
  manualSales,
  projects,
  stageLeadScoringSchemas,
  stageSalesSpreadsheets,
} from "../db/schema.js";
import {
  MOTIVO_FONTE_SEM_COMPRADOR,
  MOTIVO_PLANILHA_SEM_LEADS,
  MOTIVO_SEM_FONTE_DE_VENDAS,
  MOTIVO_SEM_PLANILHA_DE_LEADS,
  MOTIVO_VENDAS_FALHARAM,
  leadsDosCompradores,
  motivoDaListaDeCompradores,
  motivoDaListaDeLeads,
  respostasComFaixa,
} from "../utils/faixas-por-dia.js";

// ─────────────────────────────────────────────────────────────
// Planilhas e banco falsos
// ─────────────────────────────────────────────────────────────

const SHEETS = new Map<string, { headers: string[]; rows: string[][] }>();
const lidas: string[] = [];
vi.mock("../services/google-sheets.js", () => ({
  readSheetData: async (spreadsheetId: string) => {
    lidas.push(spreadsheetId);
    const s = SHEETS.get(spreadsheetId);
    if (!s) throw new Error(`planilha ${spreadsheetId} fora do ar`);
    return { headers: s.headers, rows: s.rows };
  },
}));
vi.mock("../services/kiwify-event-tickets.js", () => ({ ingressosDoEvento: async () => null }));

const { default: stageSalesDataRoutes, compradoresUnicosDaEtapa } = await import("../routes/stage-sales-data.js");
const { default: leadScoringRoutes } = await import("../routes/lead-scoring.js");

const HEADERS = ["ID", "Data", "E-mail", "Produto", "Preço", "Status", "utm_source"];
const MAPPING = {
  transactionId: "ID",
  dataVenda: "Data",
  email: "E-mail",
  productName: "Produto",
  valorBruto: "Preço",
  status: "Status",
  utm_source: "utm_source",
};
const INGRESSO = "Ingresso Imersão";
const BUMP = "Gravação Bump";
const pad = (i: number) => String(i).padStart(2, "0");
const venda = (id: string, dia: number, email: string, produto: string, preco: string, status = "paid", source = "", hora = "10:00:00") => [
  id,
  `${pad(dia)}/05/2026 ${hora}`,
  email,
  produto,
  preco,
  status,
  source,
];

/**
 * A fixture da igualdade (AC9 (a), (c), (j)). O que cada linha prova:
 * - `a`: ingresso pago (meta) + order bump no mesmo pedido + retry do gateway;
 * - `b`: ingresso orgânico em 02/05 e RECOMPRA da camada 2 em 05/05 (meta):
 *   conta uma vez, no dia da recompra (a mais recente);
 * - `c`: sem utm → "s/ track"; `d`: google → pago;
 * - `g`: só comprou o order bump → não é ingresso único;
 * - `x`: ingresso reembolsado → sai;
 * - manuais: `e` (PIX com e-mail), uma sem e-mail e uma reembolsada.
 */
function fixture(): string[][] {
  return [
    venda("A1", 1, "a@x.com", INGRESSO, "99,00", "paid", "meta"),
    venda("A1", 1, "a@x.com", BUMP, "49,00", "paid", "meta"),
    venda("A1", 1, "a@x.com", INGRESSO, "99,00", "paid", "meta"), // retry
    venda("B1", 2, "b@x.com", INGRESSO, "99,00", "paid", "instagram"),
    venda("C1", 2, "c@x.com", INGRESSO, "99,00", "paid", "", "11:00:00"),
    venda("G1", 3, "g@x.com", BUMP, "49,00", "paid", "meta"),
    venda("X1", 3, "x@x.com", INGRESSO, "99,00", "paid", "meta"),
    venda("X1", 4, "x@x.com", INGRESSO, "99,00", "refunded", "meta"),
    venda("D1", 4, "d@x.com", INGRESSO, "99,00", "paid", "google"),
    venda("R1", 5, "b@x.com", INGRESSO, "42,90", "paid", "meta"), // recompra camada 2
  ];
}
const MANUAIS = [
  { id: "m1", value: "99", saleDate: new Date(2026, 4, 6, 11), email: "e@x.com", product: INGRESSO },
  { id: "m2", value: "99", saleDate: new Date(2026, 4, 6, 12), email: null, product: INGRESSO },
  { id: "m3", value: "99", saleDate: new Date(2026, 4, 3, 9), email: "ree@x.com", product: INGRESSO, refundedAt: new Date(2026, 4, 4) },
];

/** O `ingressosUnicosByDay` que a rota `sales-data` devolvia ANTES da extração. */
const UNICOS_ANTES = {
  "2026-05-01": { pago: 1, org: 0, semTrack: 0, manual: 0 },
  "2026-05-02": { pago: 0, org: 0, semTrack: 1, manual: 0 },
  "2026-05-04": { pago: 1, org: 0, semTrack: 0, manual: 0 },
  "2026-05-05": { pago: 1, org: 0, semTrack: 0, manual: 0 },
  "2026-05-06": { pago: 0, org: 0, semTrack: 0, manual: 2 },
};

const IDS = {
  projeto: "10000000-0000-4000-8000-000000000001",
  funil: "20000000-0000-4000-8000-000000000002",
  etapa: "30000000-0000-4000-8000-000000000003",
  survey: "50000000-0000-4000-8000-000000000005",
};

interface Mundo {
  stageType: string;
  vendas: { id: string; spreadsheetId: string }[];
  manuais: { id: string; value: string; saleDate: Date; email: string | null; product: string | null; refundedAt?: Date | null }[];
  kiwifyFalha?: boolean;
  scoring: boolean;
  /** Planilhas `funnel_spreadsheets` da etapa. */
  planilhasDaEtapa: { id: string; type: string; spreadsheetId: string; columnMapping: Record<string, string> }[];
  campaigns: { id: string; name: string }[];
}
let mundo: Mundo;

const dialeto = new PgDialect();
function bancoFalso(): Database {
  const linhasDe = (tabela: unknown, cond: SQL | undefined, sel?: Record<string, unknown>): unknown[] => {
    const pred = cond ? dialeto.sqlToQuery(cond) : null;
    if (tabela === projects) return [{ id: IDS.projeto }];
    if (tabela === funnelStages) {
      return [{ id: IDS.etapa, stageType: mundo.stageType, funnelId: IDS.funil, campaigns: mundo.campaigns }];
    }
    if (tabela === kiwifyStageConfigs) {
      if (mundo.kiwifyFalha) throw new Error("kiwify fora do ar");
      return [];
    }
    if (tabela === stageSalesSpreadsheets) {
      return mundo.vendas.map((s) => ({
        id: s.id,
        stageId: IDS.etapa,
        subtype: "capture",
        spreadsheetId: s.spreadsheetId,
        spreadsheetName: s.spreadsheetId,
        sheetName: s.spreadsheetId,
        columnMapping: MAPPING,
        orderBumpProducts: [BUMP],
        productTypes: {},
      }));
    }
    if (tabela === manualSales) {
      let m = mundo.manuais;
      if (pred && /"refunded_at" is null/.test(pred.sql)) m = m.filter((x) => !x.refundedAt);
      const corte = pred?.sql.match(/"sale_date" >= \$(\d+)/);
      if (pred && corte) {
        const desde = new Date(pred.params[Number(corte[1]) - 1] as string | Date);
        m = m.filter((x) => x.saleDate >= desde);
      }
      if (sel && "n" in sel) return [{ n: m.length }];
      return m.map((x) => ({ ...x, refundedAt: x.refundedAt ?? null, sellerName: "Ana" }));
    }
    if (tabela === stageLeadScoringSchemas) {
      return mundo.scoring
        ? [
            {
              stageId: IDS.etapa,
              surveyId: IDS.survey,
              tallyFormId: null,
              schemaJson: {
                bands: ["A", "B", "C", "D"].map((id) => ({ id, range: { min: 0, max: 0 }, recommended_action: "" })),
                precomputed_band_column: "faixa",
              },
            },
          ]
        : [];
    }
    if (tabela === funnelSurveys) {
      return [{ id: IDS.survey, spreadsheetId: "pesq", sheetName: "R", columnMapping: { email: "E-mail", phone: "WhatsApp" } }];
    }
    if (tabela === funnelSpreadsheets) {
      const soLeads = !!pred?.params.includes("leads");
      return mundo.planilhasDaEtapa
        .filter((p) => !soLeads || p.type === "leads")
        .map((p) => ({ ...p, label: p.id, sheetName: "A", stageId: IDS.etapa, funnelId: IDS.funil }));
    }
    return [];
  };
  const consulta = (tabela: unknown, sel?: Record<string, unknown>) => {
    let cond: SQL | undefined;
    const q = {
      innerJoin: () => q,
      where: (c: SQL | undefined) => {
        cond = c;
        return q;
      },
      limit: () => q,
      orderBy: () => q,
      then: (ok: (v: unknown[]) => unknown, erro?: (e: unknown) => unknown) => {
        let v: unknown[];
        try {
          v = linhasDe(tabela, cond, sel);
        } catch (e) {
          return Promise.reject(e).then(ok, erro);
        }
        return Promise.resolve(v).then(ok, erro);
      },
    };
    return q;
  };
  return {
    select: (sel?: Record<string, unknown>) => ({ from: (t: unknown) => consulta(t, sel) }),
  } as unknown as Database;
}

const db = bancoFalso();
let app: FastifyInstance;
beforeAll(async () => {
  app = Fastify();
  app.decorate("db", db);
  await app.register(
    fp(async (f) => {
      f.addHook("onRequest", async (request) => {
        request.userId = "u1";
        request.userRole = "admin";
      });
    }),
  );
  await app.register(stageSalesDataRoutes);
  await app.register(leadScoringRoutes);
  await app.ready();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 4, 10, 12, 0, 0));
}, 60_000);
afterAll(async () => {
  await app.close();
  vi.useRealTimers();
});

/** A pesquisa: quem é comprador, quem não é, e quem só deixou telefone. */
const PESQUISA = {
  headers: ["E-mail", "WhatsApp", "faixa"],
  rows: [
    ["a@x.com", "", "A"],
    [" B@X.com ", "", "B"],
    ["c@x.com", "", "D"],
    ["d@x.com", "", "A"],
    ["e@x.com", "", "A"], // comprador por PIX (manual): fora (AC4)
    ["g@x.com", "", "A"], // só comprou o bump: não é ingresso único
    ["x@x.com", "", "D"], // reembolsado
    ["", "11 98765-4321", "B"], // só telefone: a fonte de vendas não tem telefone
    ["zz@x.com", "", "A"], // não comprou
  ],
};

function preparar(opts: Partial<Mundo> = {}) {
  SHEETS.clear();
  lidas.length = 0;
  SHEETS.set("vendas-1", { headers: [...HEADERS], rows: fixture() });
  SHEETS.set("pesq", PESQUISA);
  mundo = {
    stageType: "paid",
    vendas: [{ id: "40000000-0000-4000-8000-000000000004", spreadsheetId: "vendas-1" }],
    manuais: MANUAIS,
    scoring: true,
    planilhasDaEtapa: [],
    campaigns: [],
    ...opts,
  };
}

const base = `/api/projects/${IDS.projeto}/funnels/${IDS.funil}/stages/${IDS.etapa}`;
async function salesData(days?: number) {
  const qs = new URLSearchParams({ subtype: "capture" });
  if (days) qs.set("days", String(days));
  const r = await app.inject({ method: "GET", url: `${base}/sales-data?${qs}` });
  expect(r.statusCode).toBe(200);
  return r.json();
}
async function faixas(days = 30, ate = "2026-05-10") {
  const r = await app.inject({ method: "GET", url: `${base}/lead-scoring/faixas-por-dia?days=${days}&ate=${ate}` });
  expect(r.statusCode).toBe(200);
  return r;
}
const args = (days?: number) => ({
  projectId: IDS.projeto,
  stageId: IDS.etapa,
  stageType: "paid",
  subtypes: ["capture"],
  days,
});

// ─────────────────────────────────────────────────────────────
// Parte 1 — funções puras
// ─────────────────────────────────────────────────────────────

describe("Story 18.105 — leadsDosCompradores e os motivos", () => {
  it("(j) a captura manual e o comprador sem e-mail ficam fora; telefone vazio; o dia é o do ingresso", () => {
    // Reversão: tirar o filtro de `manual` → `e@x.com` entra na lista.
    expect(
      leadsDosCompradores([
        { email: "a@x.com", dia: "2026-05-01", origem: "pago" },
        { email: "b@x.com", dia: null, origem: "org" },
        { email: "c@x.com", dia: "2026-05-02", origem: "semTrack" },
        { email: "e@x.com", dia: "2026-05-06", origem: "manual" },
        { email: "", dia: "2026-05-06", origem: "manual" },
      ]),
    ).toEqual([
      { email: "a@x.com", telefone: "", dia: "2026-05-01" },
      { email: "b@x.com", telefone: "", dia: null },
      { email: "c@x.com", telefone: "", dia: "2026-05-02" },
    ]);
  });

  it("(e) AC1: sem planilha × planilha sem leads × lista com leads (null: a conta é feita)", () => {
    const um = [{ email: "a@x.com", telefone: "", dia: "2026-05-01" }];
    expect(motivoDaListaDeLeads({ temPlanilha: false, leads: [] })).toBe(MOTIVO_SEM_PLANILHA_DE_LEADS);
    expect(motivoDaListaDeLeads({ temPlanilha: true, leads: [] })).toBe(MOTIVO_PLANILHA_SEM_LEADS);
    expect(motivoDaListaDeLeads({ temPlanilha: true, leads: um })).toBeNull();
  });

  it("(d) AC7: sem fonte × todas as fontes falharam × sem comprador com e-mail × lista com compradores", () => {
    const um = [{ email: "a@x.com", telefone: "", dia: "2026-05-01" }];
    expect(motivoDaListaDeCompradores({ fontes: 0, fontesComFalha: 0, leads: [] })).toBe(MOTIVO_SEM_FONTE_DE_VENDAS);
    expect(motivoDaListaDeCompradores({ fontes: 2, fontesComFalha: 2, leads: [] })).toBe(MOTIVO_VENDAS_FALHARAM);
    expect(motivoDaListaDeCompradores({ fontes: 2, fontesComFalha: 1, leads: [] })).toBe(MOTIVO_FONTE_SEM_COMPRADOR);
    expect(motivoDaListaDeCompradores({ fontes: 2, fontesComFalha: 1, leads: um })).toBeNull();
  });

  it("os textos são os do AC1 e do AC7", () => {
    expect(MOTIVO_SEM_PLANILHA_DE_LEADS).toBe(
      "Etapa sem planilha de leads para casar as respostas da pesquisa. Vincule a planilha de leads na aba Planilhas.",
    );
    expect(MOTIVO_PLANILHA_SEM_LEADS).toBe("A planilha de leads da etapa não tem leads no recorte da etapa.");
    expect(MOTIVO_SEM_FONTE_DE_VENDAS).toBe(
      "Etapa sem vendas de ingresso (planilha de vendas ou Kiwify) para casar as respostas da pesquisa.",
    );
    expect(MOTIVO_FONTE_SEM_COMPRADOR).toBe("A fonte de vendas da etapa não tem ingressos com e-mail no período.");
    expect(MOTIVO_VENDAS_FALHARAM).toBe("Não foi possível ler as vendas da etapa.");
  });
});

// ─────────────────────────────────────────────────────────────
// Parte 2 — a conta extraída × a rota `sales-data`
// ─────────────────────────────────────────────────────────────

describe("Story 18.105 — compradoresUnicosDaEtapa é a conta de Ingressos únicos (AC9 (a), (c), (j))", () => {
  beforeEach(() => preparar());

  it("(a) devolve exatamente o `ingressosUnicosByDay` que o `sales-data` devolvia antes da extração", async () => {
    // Reversão: tirar o filtro de order bump (`g@x.com` vira único em 03/05) ou
    // o de reembolso (`x@x.com` volta em 03/05) na função extraída.
    const r = await compradoresUnicosDaEtapa(db, args());
    expect(r.ingressosUnicosByDay).toEqual(UNICOS_ANTES);
    expect((await salesData()).ingressosUnicosByDay).toEqual(UNICOS_ANTES);
    expect(r).toMatchObject({ fontes: 1, fontesComFalha: 0 });
  });

  it("(a) com o recorte de `days`, as duas pontas seguem iguais", async () => {
    for (const days of [3, 5, 7, 30]) {
      const r = await compradoresUnicosDaEtapa(db, args(days));
      expect(r.ingressosUnicosByDay).toEqual((await salesData(days)).ingressosUnicosByDay);
    }
    // 7 dias antes de 10/05 12h: o que é de 01/05 e 02/05 sai.
    expect(Object.keys((await compradoresUnicosDaEtapa(db, args(7))).ingressosUnicosByDay).sort()).toEqual([
      "2026-05-04",
      "2026-05-05",
      "2026-05-06",
    ]);
  });

  it("(c) quem comprou duas vezes conta uma vez, no dia da MAIS RECENTE — mesmo sendo recompra da camada 2", async () => {
    // Reversão: trocar `lastDate > cur.lastDate` por "a primeira vence" → `b`
    // fica em 02/05 (orgânico) e não em 05/05 (pago).
    const card = await salesData();
    expect(card.dedupPessoaProduto.removidas.linhas).toBe(1); // R1 é a recompra que a camada 2 tirou
    const r = await compradoresUnicosDaEtapa(db, args());
    const b = r.compradores.filter((c) => c.email === "b@x.com");
    expect(b).toEqual([{ email: "b@x.com", dia: "2026-05-05", origem: "pago" }]);
  });

  it("(a)/(j) invariante: em todo dia, Faixa A+B + Faixa C + Faixa D ≤ pago + org + semTrack — com igualdade quando todo comprador responde", async () => {
    // Todo comprador com e-mail responde A, C ou D: o máximo possível por dia.
    // Story 18.106 (AC7 b, TEST-001 do QA): a faixa C entra na fixture e na soma;
    // reversão `C → null` → o dia do comprador C fica 1 abaixo dos únicos.
    // Reversão (j): deixar a venda manual na lista → `e@x.com` conta em 06/05,
    // dia em que "Ingressos únicos" (sem o manual) é 0.
    SHEETS.set("pesq", {
      headers: ["E-mail", "WhatsApp", "faixa"],
      rows: ["a", "b", "c", "d", "e", "g", "x"].map((n, i) => [`${n}@x.com`, "", ["A", "C", "D"][i % 3]]),
    });
    const corpo = (await faixas()).json();
    const unicos = (await salesData(30)).ingressosUnicosByDay as Record<string, { pago: number; org: number; semTrack: number }>;
    const dias = new Set([...Object.keys(unicos), ...corpo.porDia.map((p: { dia: string }) => p.dia)]);
    for (const dia of dias) {
      const linha = corpo.porDia.find((p: { dia: string }) => p.dia === dia) ?? { ab: 0, c: 0, d: 0 };
      const u = unicos[dia] ?? { pago: 0, org: 0, semTrack: 0 };
      expect(linha.ab + linha.c + linha.d, dia).toBe(u.pago + u.org + u.semTrack);
    }
  });
});

// ─────────────────────────────────────────────────────────────
// Parte 3 — a rota `faixas-por-dia`
// ─────────────────────────────────────────────────────────────

describe("Story 18.105 — rota faixas-por-dia na Captação Paga e a lista vazia", () => {
  beforeEach(() => preparar());

  it("(b)/(g) Paga: casa por e-mail com o comprador, no dia do ingresso único; só telefone e não-comprador → semLead", async () => {
    const res = await faixas();
    expect(res.json()).toEqual({
      desde: "2026-04-11",
      ate: "2026-05-10",
      colunas: ["ab", "c", "d"], // Story 18.106 (AC3)
      configurado: true,
      fonte: "compradores",
      porDia: [
        { dia: "2026-05-01", ab: 1, c: 0, d: 0 }, // a (A)
        { dia: "2026-05-02", ab: 0, c: 0, d: 1 }, // c (D)
        { dia: "2026-05-04", ab: 1, c: 0, d: 0 }, // d (A)
        { dia: "2026-05-05", ab: 1, c: 0, d: 0 }, // b (B), no dia da recompra
      ],
      respostas: 9,
      casadas: 4,
      // e (manual), g (só bump), x (reembolso), o só-telefone e zz.
      semLead: 5,
    });
    // (g) nenhum dado pessoal na resposta.
    expect(res.body).not.toMatch(/@|98765/);
  });

  it("(g) P-3: na Paga vale o comprador MESMO com planilha `leads` vinculada — e ela nem é lida", async () => {
    preparar({
      planilhasDaEtapa: [{ id: "l1", type: "leads", spreadsheetId: "leads-1", columnMapping: { email: "Email", date: "Data" } }],
    });
    SHEETS.set("leads-1", { headers: ["Email", "Data"], rows: [["zz@x.com", "05/05/2026"]] });
    const corpo = (await faixas()).json();
    expect(corpo.fonte).toBe("compradores");
    expect(corpo.casadas).toBe(4);
    expect(lidas).not.toContain("leads-1");
  });

  it("(g) Gratuita: segue pela planilha de leads (`fonte: \"leads\"`)", async () => {
    preparar({
      stageType: "free",
      planilhasDaEtapa: [{ id: "l1", type: "leads", spreadsheetId: "leads-1", columnMapping: { email: "Email", date: "Data" } }],
    });
    SHEETS.set("leads-1", { headers: ["Email", "Data"], rows: [["zz@x.com", "05/05/2026"]] });
    const res = await faixas();
    expect(res.json()).toMatchObject({
      configurado: true,
      fonte: "leads",
      porDia: [{ dia: "2026-05-05", ab: 1, c: 0, d: 0 }],
      casadas: 1,
    });
    expect(lidas).not.toContain("vendas-1");
    expect(res.body).not.toMatch(/@/);
  });

  describe("(d) AC7 — Paga sem lista de compradores: `motivo`, `porDia: []`, nunca 0", () => {
    const semConta = (corpo: Record<string, unknown>, motivo: string) => {
      expect(corpo).toMatchObject({ configurado: true, fonte: "compradores", motivo, porDia: [] });
    };

    it("sem planilha de vendas `capture` e sem Kiwify (mesmo com venda manual)", async () => {
      preparar({ vendas: [] });
      semConta((await faixas()).json(), MOTIVO_SEM_FONTE_DE_VENDAS);
    });

    it("a única planilha de vendas falha na leitura", async () => {
      preparar({ vendas: [{ id: "40000000-0000-4000-8000-000000000009", spreadsheetId: "fora-do-ar" }] });
      semConta((await faixas()).json(), MOTIVO_VENDAS_FALHARAM);
    });

    it("a fonte lança erro (Kiwify)", async () => {
      preparar({ kiwifyFalha: true });
      semConta((await faixas()).json(), MOTIVO_VENDAS_FALHARAM);
    });

    it("uma de duas planilhas falha: conta com a outra (como o `sales-data`)", async () => {
      preparar({
        vendas: [
          { id: "40000000-0000-4000-8000-000000000004", spreadsheetId: "vendas-1" },
          { id: "40000000-0000-4000-8000-000000000009", spreadsheetId: "fora-do-ar" },
        ],
      });
      const corpo = (await faixas()).json();
      expect(corpo.motivo).toBeUndefined();
      expect(corpo.casadas).toBe(4);
    });

    it("fonte lida sem nenhum ingresso com e-mail no período (só bump, e a venda manual fica fora)", async () => {
      preparar();
      SHEETS.set("vendas-1", { headers: [...HEADERS], rows: [venda("G1", 3, "g@x.com", BUMP, "49,00", "paid", "meta")] });
      semConta((await faixas()).json(), MOTIVO_FONTE_SEM_COMPRADOR);
    });

    it("fonte com planilha vazia (a saída antecipada do `sales-data`, mesmo com venda manual)", async () => {
      preparar();
      SHEETS.set("vendas-1", { headers: [...HEADERS], rows: [] });
      semConta((await faixas()).json(), MOTIVO_FONTE_SEM_COMPRADOR);
    });
  });

  describe("(e) AC1/AC2 — lista de leads vazia na Gratuita", () => {
    it("sem planilha `leads` e sem planilha vinculada → motivo \"sem planilha\"", async () => {
      // Reversão: tirar a guarda `if (motivo) return …` → a rota responde 0
      // casadas, sem motivo, e a web mostra 0 em todo dia.
      preparar({ stageType: "free" });
      expect((await faixas()).json()).toMatchObject({
        configurado: true,
        fonte: "leads",
        motivo: MOTIVO_SEM_PLANILHA_DE_LEADS,
        porDia: [],
        casadas: 0,
        semLead: 0,
      });
    });

    it("planilha vinculada com todas as linhas fora do recorte de campanha → motivo \"sem leads no recorte\"", async () => {
      preparar({
        stageType: "free",
        planilhasDaEtapa: [
          { id: "v1", type: "custom", spreadsheetId: "vinc", columnMapping: { email: "email", date: "data", utm_campaign: "campanha" } },
        ],
        campaigns: [{ id: "111", name: "camp" }],
      });
      SHEETS.set("vinc", { headers: ["email", "data", "campanha"], rows: [["a@x.com", "05/05/2026", "999"]] });
      expect((await faixas()).json()).toMatchObject({ motivo: MOTIVO_PLANILHA_SEM_LEADS, porDia: [] });
    });

    it("planilha `leads` lida e vazia → motivo \"sem leads no recorte\"", async () => {
      preparar({
        stageType: "free",
        planilhasDaEtapa: [{ id: "l1", type: "leads", spreadsheetId: "leads-1", columnMapping: { email: "Email", date: "Data" } }],
      });
      SHEETS.set("leads-1", { headers: ["Email", "Data"], rows: [] });
      expect((await faixas()).json()).toMatchObject({ motivo: MOTIVO_PLANILHA_SEM_LEADS, porDia: [] });
    });

    it("AC2: lista com leads e nenhuma resposta casada → 0 de verdade, sem motivo, semLead = respostas", async () => {
      preparar({
        stageType: "free",
        planilhasDaEtapa: [{ id: "l1", type: "leads", spreadsheetId: "leads-1", columnMapping: { email: "Email", date: "Data" } }],
      });
      SHEETS.set("leads-1", { headers: ["Email", "Data"], rows: [["ninguem@x.com", "05/05/2026"]] });
      const corpo = (await faixas()).json();
      expect(corpo.motivo).toBeUndefined();
      expect(corpo).toMatchObject({ configurado: true, fonte: "leads", porDia: [], respostas: 9, casadas: 0, semLead: 9 });
    });
  });
});

// ─────────────────────────────────────────────────────────────
// Parte 4 — correção de 03/12/2026: o identificador lido linha a linha
// ─────────────────────────────────────────────────────────────

/**
 * A pesquisa com DUAS colunas de e-mail e DUAS de telefone, como a da etapa
 * conferida em produção: a do link (mapeada) e a pergunta do formulário. Cada
 * linha preenche uma delas.
 */
const PESQUISA_DUAS_COLUNAS = {
  headers: ["E-mail", "WhatsApp", "faixa", "Agora seu e-mail de cadastro", "E o seu WhatsApp com DDD"],
  rows: [
    ["", "", "A", "a@x.com", ""], // e-mail SÓ na pergunta do formulário
    ["d@x.com", "", "D", "c@x.com", ""], // as duas preenchidas: vale a mapeada (d, não c)
    ["", "", "B", "", "(11) 98765-4321"], // telefone SÓ na pergunta do formulário
  ],
};

describe("Story 18.105 — respostasComFaixa lê o e-mail e o telefone linha a linha", () => {
  const classificados = PESQUISA_DUAS_COLUNAS.rows.map((r, linha) => ({ linha, faixa: r[2] }));

  it("coluna escolhida vazia → a próxima candidata preenchida; as duas cheias → a escolhida (ordem)", () => {
    expect(respostasComFaixa(PESQUISA_DUAS_COLUNAS.rows, classificados, [0, 3], [1, 4])).toEqual([
      { email: "a@x.com", telefone: "", faixa: "A" },
      { email: "d@x.com", telefone: "", faixa: "D" },
      { email: "", telefone: "(11) 98765-4321", faixa: "B" },
    ]);
  });

  it("a ordem da lista manda: com a pergunta do formulário primeiro, a linha com as duas lê a outra", () => {
    expect(respostasComFaixa(PESQUISA_DUAS_COLUNAS.rows, classificados, [3, 0], [4, 1])[1].email).toBe("c@x.com");
  });

  it("reversão: uma coluna só (o comportamento antigo) deixa as linhas da pergunta sem identificador", () => {
    expect(respostasComFaixa(PESQUISA_DUAS_COLUNAS.rows, classificados, 0, 1)).toEqual([
      { email: "", telefone: "", faixa: "A" },
      { email: "d@x.com", telefone: "", faixa: "D" },
      { email: "", telefone: "", faixa: "B" },
    ]);
  });

  it("índice -1 e linha inexistente não quebram", () => {
    expect(respostasComFaixa([], [{ linha: 0, faixa: "A" }], [-1, 3], [])).toEqual([{ email: "", telefone: "", faixa: "A" }]);
  });
});

describe("Story 18.105 — rota faixas-por-dia com e-mail e telefone em duas colunas (correção de 03/12/2026)", () => {
  it("Paga: a resposta com e-mail só na pergunta do formulário casa com o comprador; a com as duas usa a mapeada", async () => {
    preparar();
    SHEETS.set("pesq", PESQUISA_DUAS_COLUNAS);
    const res = await faixas();
    expect(res.json()).toEqual({
      desde: "2026-04-11",
      ate: "2026-05-10",
      colunas: ["ab", "c", "d"], // Story 18.106 (AC3)
      configurado: true,
      fonte: "compradores",
      porDia: [
        { dia: "2026-05-01", ab: 1, c: 0, d: 0 }, // a (A), pelo e-mail da pergunta do formulário
        { dia: "2026-05-04", ab: 0, c: 0, d: 1 }, // d (D), pela mapeada — c (02/05) não entra
      ],
      // A linha só com telefone tem identificador, mas a fonte de vendas não tem telefone.
      respostas: 3,
      casadas: 2,
      semLead: 1,
    });
    expect(res.body).not.toMatch(/@|98765/);
  });

  it("Gratuita: a resposta com telefone só na pergunta do formulário casa com o lead pelo telefone", async () => {
    preparar({
      stageType: "free",
      planilhasDaEtapa: [
        { id: "l1", type: "leads", spreadsheetId: "leads-1", columnMapping: { email: "Email", phone: "Telefone", date: "Data" } },
      ],
    });
    SHEETS.set("pesq", PESQUISA_DUAS_COLUNAS);
    SHEETS.set("leads-1", { headers: ["Email", "Telefone", "Data"], rows: [["", "11987654321", "05/05/2026"]] });
    const res = await faixas();
    expect(res.json()).toMatchObject({
      configurado: true,
      fonte: "leads",
      porDia: [{ dia: "2026-05-05", ab: 1, c: 0, d: 0 }],
      respostas: 3,
      casadas: 1,
      semLead: 2,
    });
    expect(res.body).not.toMatch(/@|98765/);
  });
});
