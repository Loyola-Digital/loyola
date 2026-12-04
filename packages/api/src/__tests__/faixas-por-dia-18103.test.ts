/**
 * Story 18.103 — Leads A+B e Leads D por dia (tabela "Dados diários").
 *
 * Parte 1: a função pura (`contarFaixasPorDia` e os montadores), AC10 (a)–(d), (i), (j).
 * Parte 2: a rota `…/lead-scoring/faixas-por-dia` com banco e planilhas falsos,
 * AC5/AC7/AC8 e AC10 (e): "nunca 0 inventado" e "nenhum dado pessoal".
 */
import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import Fastify from "fastify";
import fp from "fastify-plugin";
import type { Database } from "../db/client.js";
import {
  contarFaixasPorDia,
  leadsDasPlanilhasUnidas,
  respostasComFaixa,
  type LeadDaEtapa,
  type RespostaComFaixa,
} from "../utils/faixas-por-dia.js";
import { classificarLeads, type LeadScoringSchema } from "../routes/lead-scoring.js";

const JANELA = { desde: "2026-11-01", ate: "2026-11-30" };

const lead = (email: string, dia: string | null, telefone = ""): LeadDaEtapa => ({ email, telefone, dia });
const resposta = (email: string, faixa: string | null, telefone = ""): RespostaComFaixa => ({ email, telefone, faixa });

describe("Story 18.103 — contarFaixasPorDia", () => {
  // Story 18.106 (AC7 e): este teste travava a C como descartada; agora ela conta em `c`.
  it("(a) A por e-mail, B só por telefone, C em `c`, D em `d` — no dia do LEAD", () => {
    const leads = [
      lead("ana@x.com", "2026-11-10"),
      lead("", "2026-11-11", "(11) 98765-4321"),
      lead("caio@x.com", "2026-11-10"),
      lead("davi@x.com", "2026-11-12"),
    ];
    const respostas = [
      resposta("  ANA@x.com ", "A"),
      resposta("bia@outro.com", "B", "+55 11 98765-4321"),
      resposta("caio@x.com", "C"),
      resposta("davi@x.com", "d"),
    ];
    const r = contarFaixasPorDia(respostas, leads, JANELA);
    expect(r.porDia).toEqual([
      { dia: "2026-11-10", ab: 1, c: 1, d: 0 }, // caio@x.com (C),
      { dia: "2026-11-11", ab: 1, c: 0, d: 0 },
      { dia: "2026-11-12", ab: 0, c: 0, d: 1 },
    ]);
    expect(r).toMatchObject({ respostas: 4, casadas: 4, semLead: 0 });
  });

  it("(b) a mesma pessoa respondendo duas vezes (A e depois D) conta uma vez, como A", () => {
    const r = contarFaixasPorDia(
      [resposta("ana@x.com", "A"), resposta("ana@x.com", "D")],
      [lead("ana@x.com", "2026-11-10")],
      JANELA,
    );
    expect(r.porDia).toEqual([{ dia: "2026-11-10", ab: 1, c: 0, d: 0 }]);
  });

  it("(c) lead em dois dias conta no primeiro registro da planilha", () => {
    const r = contarFaixasPorDia(
      [resposta("ana@x.com", "B")],
      [lead("ana@x.com", "2026-11-05"), lead("ana@x.com", "2026-11-20")],
      JANELA,
    );
    expect(r.porDia).toEqual([{ dia: "2026-11-05", ab: 1, c: 0, d: 0 }]);
  });

  it("(j) resposta sem lead vai para `semLead`, não para dia nenhum (P-1)", () => {
    const r = contarFaixasPorDia(
      [resposta("ninguem@x.com", "A"), resposta("", null)],
      [lead("ana@x.com", "2026-11-10")],
      JANELA,
    );
    expect(r.porDia).toEqual([]);
    // A linha sem e-mail e sem telefone nem conta como resposta.
    expect(r).toMatchObject({ respostas: 1, casadas: 0, semLead: 1 });
  });

  it("(j) pessoa cujo primeiro dia é anterior à janela não entra (AC4)", () => {
    const r = contarFaixasPorDia(
      [resposta("ana@x.com", "A")],
      [lead("ana@x.com", "2026-10-31"), lead("ana@x.com", "2026-11-02")],
      JANELA,
    );
    expect(r.porDia).toEqual([]);
    expect(r.casadas).toBe(1);
  });

  it("telefone com menos de 8 dígitos não casa (phoneTail, diferença aceita no AC3)", () => {
    const r = contarFaixasPorDia([resposta("", "A", "98765")], [lead("", "2026-11-10", "98765")], JANELA);
    expect(r).toMatchObject({ respostas: 0, casadas: 0, porDia: [] });
  });

  it("lead sem dia legível não entra em dia nenhum", () => {
    const r = contarFaixasPorDia([resposta("ana@x.com", "A")], [lead("ana@x.com", null)], JANELA);
    expect(r.porDia).toEqual([]);
  });
});

describe("Story 18.103 — os montadores", () => {
  it("(i) fallback: com recorte, a linha de OUTRA campanha (id) sai; nome e vazio passam", () => {
    const unida = {
      headers: ["email", "date", "utm_campaign", "phone"],
      rows: [
        ["a@x.com", "10/11/2026", "111", "11987654321"],
        ["b@x.com", "11/11/2026", "999", ""],
        ["c@x.com", "2026-11-12", "nome-da-campanha", ""],
        ["d@x.com", "2026-11-13", "", ""],
      ],
    };
    const campanhas = [{ id: "111", name: "nome-da-campanha" }];
    const comRecorte = leadsDasPlanilhasUnidas(unida, campanhas);
    expect(comRecorte.map((l) => l.email)).toEqual(["a@x.com", "c@x.com", "d@x.com"]);
    expect(comRecorte[0]).toEqual({ email: "a@x.com", telefone: "11987654321", dia: "2026-11-10" });
    // Planilhas `leads`: sem recorte, como na web (18.100).
    expect(leadsDasPlanilhasUnidas(unida)).toHaveLength(4);
  });

  it("(d) faixa pré-calculada e faixa recalculada pelo scoring_model dão o mesmo resultado", () => {
    const schema: LeadScoringSchema = {
      bands: [
        { id: "A", range: { min: 8, max: 10 }, recommended_action: "" },
        { id: "B", range: { min: 5, max: 8 }, recommended_action: "" },
        { id: "C", range: { min: 2, max: 5 }, recommended_action: "" },
        { id: "D", range: { min: 0, max: 2 }, recommended_action: "" },
      ],
      scoring_model: {
        questions: [
          {
            id: "Q1",
            label: "Renda",
            answers: [
              { value: "Alta", points: 9 },
              { value: "Média", points: 6 },
              { value: "Baixa", points: 1 },
            ],
          },
        ],
      },
    };
    const headers = ["E-mail", "WhatsApp", "Renda", "faixa"];
    const rows = [
      ["ana@x.com", "", "Alta", "A"],
      ["", "11987654321", "Média", "B"],
      ["davi@x.com", "", "Baixa", "D"],
    ];
    const leads = [lead("ana@x.com", "2026-11-10"), lead("", "2026-11-10", "11987654321"), lead("davi@x.com", "2026-11-11")];

    const pela = (faixaCol: string | null) =>
      contarFaixasPorDia(respostasComFaixa(rows, classificarLeads(schema, { headers, rows }, faixaCol), 0, 1), leads, JANELA);

    const recalculada = pela(null);
    expect(recalculada.porDia).toEqual([
      { dia: "2026-11-10", ab: 2, c: 0, d: 0 },
      { dia: "2026-11-11", ab: 0, c: 0, d: 1 },
    ]);
    expect(pela("faixa")).toEqual(recalculada);
  });
});

// ─────────────────────────────────────────────────────────────
// Parte 2 — a rota
// ─────────────────────────────────────────────────────────────

const planilhas = new Map<string, { headers: string[]; rows: string[][] }>();
const falhar = new Set<string>();
vi.mock("../services/google-sheets.js", () => ({
  readSheetData: vi.fn(async (id: string) => {
    if (falhar.has(id)) throw new Error("planilha fora do ar");
    const p = planilhas.get(id);
    if (!p) throw new Error(`planilha ${id} não preparada`);
    return p;
  }),
}));

/** Resultados das consultas, na ordem em que a rota as faz. */
let fila: unknown[][] = [];
function cadeia(): unknown {
  const resultado = () => Promise.resolve(fila.shift() ?? []);
  const c: Record<string, unknown> = {};
  for (const m of ["from", "where", "innerJoin", "limit", "orderBy"]) c[m] = () => c;
  c.then = (ok: (v: unknown) => unknown, erro: (e: unknown) => unknown) => resultado().then(ok, erro);
  return c;
}
const dbFalso = fp(async (app) => {
  app.decorate("db", { select: () => cadeia() } as unknown as Database);
});

const P = "11111111-1111-4111-8111-111111111111";
const F = "22222222-2222-4222-8222-222222222222";
const S = "33333333-3333-4333-8333-333333333333";
const SURVEY = "44444444-4444-4444-8444-444444444444";
const URL = `/api/projects/${P}/funnels/${F}/stages/${S}/lead-scoring/faixas-por-dia?days=30&ate=2026-11-30`;

const schemaComColuna: LeadScoringSchema = {
  bands: ["A", "B", "C", "D"].map((id) => ({ id, range: { min: 0, max: 0 }, recommended_action: "" })),
  precomputed_band_column: "faixa",
};

async function montar() {
  const app = Fastify();
  await app.register(dbFalso);
  app.addHook("onRequest", async (req) => {
    (req as unknown as { userId: string; userRole: string }).userId = "u1";
    (req as unknown as { userId: string; userRole: string }).userRole = "admin";
  });
  const { default: leadScoringRoutes } = await import("../routes/lead-scoring.js");
  await app.register(leadScoringRoutes);
  await app.ready();
  return app;
}

describe("Story 18.103 — rota faixas-por-dia", () => {
  let app: Awaited<ReturnType<typeof montar>>;
  beforeEach(async () => {
    fila = [];
    planilhas.clear();
    falhar.clear();
    app ??= await montar();
  });
  afterAll(async () => {
    await app?.close();
  });

  const acessoEEtapa = () => [[{ id: P }], [{ id: S }]];

  it("sem Lead Scoring conectado: `configurado: false`, com a janela devolvida (AC5, AC8)", async () => {
    fila = [...acessoEEtapa(), []];
    const res = await app.inject({ method: "GET", url: URL });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      desde: "2026-11-01",
      ate: "2026-11-30",
      colunas: ["ab", "c", "d"], // Story 18.106 (AC3)
      configurado: false,
      porDia: [],
      respostas: 0,
      casadas: 0,
      semLead: 0,
    });
  });

  it("(e) leitura da pesquisa que falha devolve `motivo` e nenhum número (AC5)", async () => {
    fila = [
      ...acessoEEtapa(),
      [{ stageId: S, surveyId: SURVEY, tallyFormId: null, schemaJson: schemaComColuna }],
      [{ id: SURVEY, spreadsheetId: "pesq", sheetName: "R", columnMapping: { email: "E-mail" } }],
    ];
    falhar.add("pesq");
    const corpo = (await app.inject({ method: "GET", url: URL })).json();
    expect(corpo.configurado).toBe(true);
    expect(corpo.motivo).toMatch(/pesquisa/);
    expect(corpo.porDia).toEqual([]);
  });

  it("conta pelo dia do lead, e a resposta não traz e-mail, telefone nem nome (AC7)", async () => {
    planilhas.set("pesq", {
      headers: ["Nome", "E-mail", "WhatsApp", "faixa"],
      rows: [
        ["Ana", "ana@x.com", "", "A"],
        ["Bia", "", "11 98765-4321", "B"],
        ["Davi", "davi@x.com", "", "D"],
        ["Zé", "ze@x.com", "", "A"],
      ],
    });
    planilhas.set("leads1", {
      headers: ["Email", "Telefone", "Data"],
      rows: [
        ["ana@x.com", "", "10/11/2026"],
        ["", "5511987654321", "10/11/2026"],
        ["davi@x.com", "", "2026-11-12T10:00:00-03:00"],
      ],
    });
    fila = [
      ...acessoEEtapa(),
      [{ stageId: S, surveyId: SURVEY, tallyFormId: null, schemaJson: schemaComColuna }],
      [{ id: SURVEY, spreadsheetId: "pesq", sheetName: "R", columnMapping: { email: "E-mail", phone: "WhatsApp" } }],
      [
        {
          id: "l1",
          label: "Leads",
          type: "leads",
          spreadsheetId: "leads1",
          sheetName: "A",
          columnMapping: { email: "Email", phone: "Telefone", date: "Data" },
        },
      ],
    ];
    const res = await app.inject({ method: "GET", url: URL });
    const corpo = res.json();
    expect(corpo).toEqual({
      desde: "2026-11-01",
      ate: "2026-11-30",
      colunas: ["ab", "c", "d"], // Story 18.106 (AC3)
      configurado: true,
      // Story 18.105 (AC8): campo aditivo — de onde veio a lista. Nenhum número muda.
      fonte: "leads",
      porDia: [
        { dia: "2026-11-10", ab: 2, c: 0, d: 0 },
        { dia: "2026-11-12", ab: 0, c: 0, d: 1 },
      ],
      respostas: 4,
      casadas: 3,
      semLead: 1,
    });
    expect(res.body).not.toMatch(/@|98765|Ana|Bia|Davi/);
  });

  it("(i) etapa sem planilha `leads`: usa a primeira vinculada com o recorte de campanha (AC3)", async () => {
    planilhas.set("pesq", {
      headers: ["E-mail", "faixa"],
      rows: [
        ["ana@x.com", "A"],
        ["outra@x.com", "D"],
      ],
    });
    planilhas.set("vinc", {
      headers: ["email", "data", "campanha"],
      rows: [
        ["ana@x.com", "10/11/2026", "111"],
        ["outra@x.com", "10/11/2026", "999"],
      ],
    });
    fila = [
      ...acessoEEtapa(),
      [{ stageId: S, surveyId: SURVEY, tallyFormId: null, schemaJson: schemaComColuna }],
      [{ id: SURVEY, spreadsheetId: "pesq", sheetName: "R", columnMapping: { email: "E-mail" } }],
      [], // nenhuma planilha `leads`
      [
        {
          id: "v1",
          label: "Vinculada",
          type: "custom",
          spreadsheetId: "vinc",
          sheetName: "A",
          columnMapping: { email: "email", date: "data", utm_campaign: "campanha" },
        },
      ],
      [{ campaigns: [{ id: "111", name: "camp" }] }],
    ];
    const corpo = (await app.inject({ method: "GET", url: URL })).json();
    expect(corpo.porDia).toEqual([{ dia: "2026-11-10", ab: 1, c: 0, d: 0 }]);
    expect(corpo).toMatchObject({ casadas: 1, semLead: 1 });
  });

  it("parâmetro inválido dá 400", async () => {
    fila = acessoEEtapa();
    const res = await app.inject({
      method: "GET",
      url: `/api/projects/${P}/funnels/${F}/stages/${S}/lead-scoring/faixas-por-dia?days=0`,
    });
    expect(res.statusCode).toBe(400);
  });
});
