/**
 * Story 18.112 — Faixa A+B, Faixa C e Faixa D por LP na Captação Gratuita: a
 * rota `GET …/lead-scoring/faixas-por-lp` com banco e planilhas falsos, do
 * pedido até a resposta (AC1–AC3, AC7, AC9, AC10).
 *
 * A igualdade com o "Leads" da tela (AC10 a) é provada no web, onde as duas
 * contas se encontram: `faixas-dos-leads-por-lp-18112.test.ts`.
 *
 * Contatos fictícios. Cada teste diz a mutação que o derruba.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { LeadScoringSchema } from "../routes/lead-scoring.js";
import { montarRotaDeFaixas, type BancoFalso, type LinhaDoBanco as Linha } from "./fixtures/rota-faixas-por-lp-18112.js";

type Aba = { headers: string[]; rows: string[][] };
const planilhas = new Map<string, Aba>();
const falhar = new Set<string>();
const lidas: string[] = [];
vi.mock("../services/google-sheets.js", () => ({
  readSheetData: vi.fn(async (id: string) => {
    lidas.push(id);
    if (falhar.has(id)) throw new Error("planilha fora do ar");
    const p = planilhas.get(id);
    if (!p) throw new Error(`planilha ${id} não preparada`);
    return p;
  }),
}));

const P = "11111111-1111-4111-8111-111111111111";
const F = "22222222-2222-4222-8222-222222222222";
const S = "33333333-3333-4333-8333-333333333333";
const OUTRA_ETAPA = "55555555-5555-4555-8555-555555555555";
const SURVEY = "44444444-4444-4444-8444-444444444444";
const AD1 = "120250000000000001";
const AD2 = "120250000000000002";
const AD3 = "120250000000000003";

const banco: BancoFalso = {};
const consultas: string[] = [];
let papel = "admin";
const montar = () => montarRotaDeFaixas({ banco, consultas, papel: () => papel });

// ── As fixtures ──────────────────────────────────────────────
const schemaComColuna: LeadScoringSchema = {
  bands: ["A", "B", "C", "D"].map((id) => ({ id, range: { min: 0, max: 0 }, recommended_action: "" })),
  precomputed_band_column: "faixa",
};
const MAPA = { date: "data", email: "e-mail", phone: "fone", utm_content: "content", utm_term: "term", utm_source: "source" };
const CABECALHO = ["data", "nome", "e-mail", "fone", "content", "term", "source"];
type L = { dia?: string; email?: string; fone?: string; ad?: string; term?: string; source?: string };
const lead = (l: L): string[] => [
  l.dia ?? "10/11/2026", "Pessoa", l.email ?? "", l.fone ?? "", l.ad ?? AD1, l.term ?? "hot_lpa", l.source ?? "meta",
];
const planilha = (id: string, type: string, extra: Linha = {}): Linha => ({
  id, label: id, type, funnelId: F, stageId: S, spreadsheetId: id, sheetName: "A", columnMapping: MAPA, createdAt: "2026-11-01", ...extra,
});
const respostas = (...linhas: [email: string, fone: string, faixa: string][]) =>
  planilhas.set("pesq", { headers: ["E-mail", "WhatsApp", "faixa"], rows: linhas.map((l) => [...l]) });

const faixa = (ab = 0, c = 0, d = 0) => ({ ab, c, d });
const ZERO = faixa();

describe("Story 18.112 — rota lead-scoring/faixas-por-lp", () => {
  let app: Awaited<ReturnType<typeof montar>>;
  beforeEach(async () => {
    papel = "admin";
    planilhas.clear();
    falhar.clear();
    lidas.length = 0;
    consultas.length = 0;
    banco.projects = [{ id: P }];
    banco.project_members = [{ projectId: P }];
    banco.funnel_stages = [{ id: S, stageType: "free" }];
    banco.stage_lead_scoring_schemas = [{ stageId: S, surveyId: SURVEY, tallyFormId: null, schemaJson: schemaComColuna }];
    banco.funnel_surveys = [
      { id: SURVEY, spreadsheetId: "pesq", sheetName: "R", columnMapping: { email: "E-mail", phone: "WhatsApp" } },
    ];
    // Uma planilha de leads de OUTRA etapa: só aparece se a consulta esquecer o `where`.
    banco.funnel_spreadsheets = [
      planilha("de-outra-etapa", "leads", { stageId: OUTRA_ETAPA, createdAt: "2026-01-01" }),
      planilha("leads1", "leads"),
    ];
    app ??= await montar();
  });
  afterAll(async () => {
    await app?.close();
  });

  const url = (q = "days=30&ate=2026-11-30") =>
    `/api/projects/${P}/funnels/${F}/stages/${S}/lead-scoring/faixas-por-lp?${q}`;
  const pedir = (q?: string) => app.inject({ method: "GET", url: url(q) });
  const corpo = async (q?: string) => (await pedir(q)).json();
  const item = (r: { porAnuncio: { itens: { adId: string }[] } }, adId: string) =>
    r.porAnuncio.itens.find((i) => i.adId === adId);

  // ── AC2, AC10 (b) ──
  // Mutação: casar só por e-mail → a Bia some. Casar o telefone antes do e-mail → a Caio vai ao AD3.
  it("(b) casa por e-mail e, sem ele, por telefone; o e-mail vem primeiro", async () => {
    planilhas.set("leads1", {
      headers: CABECALHO,
      rows: [
        lead({ email: "ana@exemplo.test", ad: AD1 }),
        lead({ fone: "+55 (11) 90000-0002", ad: AD2, term: "cold_lpb" }),
        lead({ dia: "01/11/2026", email: "outra@exemplo.test", fone: "11900000003", ad: AD3 }),
        lead({ email: "caio@exemplo.test", ad: AD2, term: "lpb" }),
      ],
    });
    respostas([" ANA@exemplo.test", "", "B"], ["bia@outro.test", "11 90000-0002", "D"], ["caio@exemplo.test", "11900000003", "C"]);
    const r = await corpo();
    expect(r).toEqual({
      colunas: ["ab", "c", "d"],
      desde: "2026-11-01",
      ate: "2026-11-30",
      estado: "ok",
      porAnuncio: {
        itens: [
          { adId: AD1, todos: faixa(1), hot: faixa(1), cold: ZERO },
          // Caio: o texto não diz hot nem cold, então só `todos`.
          { adId: AD2, todos: faixa(0, 1, 1), hot: ZERO, cold: faixa(0, 0, 1) },
        ],
        respostas: 3,
        casadas: 3,
        semLinha: 0,
      },
    });
  });

  // ── AC3, AC10 (c) ──
  it("(c) a primeira resposta vence, e a faixa fora de A–D não conta", async () => {
    planilhas.set("leads1", { headers: CABECALHO, rows: [lead({ email: "ana@exemplo.test" }), lead({ email: "eva@exemplo.test" })] });
    respostas(["ana@exemplo.test", "", "A"], ["ana@exemplo.test", "", "D"], ["eva@exemplo.test", "", "Z"]);
    const r = await corpo();
    expect(r.porAnuncio.itens).toEqual([{ adId: AD1, todos: faixa(1), hot: faixa(1), cold: ZERO }]);
    expect(r.porAnuncio).toMatchObject({ respostas: 3, casadas: 3, semLinha: 0 });
  });

  // Mutação: usar a ordem da união (a primeira linha) → a pessoa fica no AD1.
  it("(c) dois leads em anúncios diferentes: uma vez, no do dia mais antigo, mesmo que ele esteja na segunda planilha", async () => {
    banco.funnel_spreadsheets.push(planilha("leads2", "leads", { createdAt: "2026-11-02" }));
    planilhas.set("leads1", { headers: CABECALHO, rows: [lead({ dia: "20/11/2026", email: "ana@exemplo.test", ad: AD1 })] });
    planilhas.set("leads2", { headers: CABECALHO, rows: [lead({ dia: "2026-11-05", email: "ana@exemplo.test", ad: AD2, term: "cold" })] });
    respostas(["ana@exemplo.test", "", "A"]);
    expect((await corpo()).porAnuncio.itens).toEqual([{ adId: AD2, todos: faixa(1), hot: ZERO, cold: faixa(1) }]);
    expect(lidas.sort()).toEqual(["leads1", "leads2", "pesq"]); // cada aba uma vez
  });

  // Mutação: ordenar por anúncio no empate, ou inverter a ordem no mesmo dia.
  // QA Q12. Mutação: por telefone, o último lead vence.
  it("(c) só telefone, dois leads da mesma pessoa: também no do dia mais antigo", async () => {
    planilhas.set("leads1", {
      headers: CABECALHO,
      rows: [
        lead({ dia: "20/11/2026", fone: "11900000002", ad: AD3 }),
        lead({ dia: "05/11/2026", fone: "+55 (11) 90000-0002", ad: AD1 }),
        lead({ dia: "12/11/2026", fone: "5511900000002", ad: AD2 }),
      ],
    });
    respostas(["", "11 90000-0002", "C"]);
    expect((await corpo()).porAnuncio).toEqual({
      itens: [{ adId: AD1, todos: faixa(0, 1), hot: faixa(0, 1), cold: ZERO }],
      respostas: 1, casadas: 1, semLinha: 0,
    });
  });

  it("(c) mesmo dia: a ordem da planilha", async () => {
    planilhas.set("leads1", {
      headers: CABECALHO,
      rows: [lead({ email: "ana@exemplo.test", ad: AD3 }), lead({ email: "ana@exemplo.test", ad: AD1 })],
    });
    respostas(["ana@exemplo.test", "", "A"]);
    expect((await corpo()).porAnuncio.itens.map((i: { adId: string }) => i.adId)).toEqual([AD3]);
  });

  // Mutação: escolher o primeiro lead antes de descartar o id inválido, o orgânico ou o Lead Form.
  it("(c) o primeiro é entre os leads do modo URL: id válido, pago, sem Lead Form, na janela", async () => {
    planilhas.set("leads1", {
      headers: CABECALHO,
      rows: [
        lead({ dia: "31/10/2026", email: "ana@exemplo.test", ad: AD1 }), // fora da janela
        lead({ dia: "01/11/2026", email: "ana@exemplo.test", ad: "bio" }),
        lead({ dia: "02/11/2026", email: "ana@exemplo.test", ad: AD1, source: "ig" }),
        lead({ dia: "03/11/2026", email: "ana@exemplo.test", ad: AD1, term: "hot_lpredirect" }),
        lead({ dia: "04/11/2026", email: "ana@exemplo.test", ad: AD2 }),
        lead({ dia: "01/12/2026", email: "eva@exemplo.test", ad: AD3 }), // depois do `ate`
      ],
    });
    respostas(["ana@exemplo.test", "", "A"], ["eva@exemplo.test", "", "A"]);
    const r = await corpo();
    expect(r.porAnuncio.itens.map((i: { adId: string }) => i.adId)).toEqual([AD2]);
    // Eva só tem lead fora da janela: sem linha no período (AC8).
    expect(r.porAnuncio).toMatchObject({ respostas: 2, casadas: 1, semLinha: 1 });
  });

  // ── A janela ──
  // Mutação: `days` fixo, `ate` ignorado (hoje do servidor), ou a conta com outra janela que o eco.
  it("a janela é a do pedido, e volta no eco", async () => {
    planilhas.set("leads1", {
      headers: CABECALHO,
      rows: [lead({ dia: "14/11/2026", email: "ana@exemplo.test", ad: AD1 }), lead({ dia: "16/11/2026", email: "eva@exemplo.test", ad: AD2 })],
    });
    respostas(["ana@exemplo.test", "", "A"], ["eva@exemplo.test", "", "D"]);
    const sete = await corpo("days=7&ate=2026-11-16"); // 10 a 16
    expect(sete).toMatchObject({ desde: "2026-11-10", ate: "2026-11-16" });
    expect(sete.porAnuncio.itens).toHaveLength(2);
    const dois = await corpo("days=2&ate=2026-11-16"); // 15 e 16
    expect(dois).toMatchObject({ desde: "2026-11-15", ate: "2026-11-16" });
    expect(dois.porAnuncio.itens.map((i: { adId: string }) => i.adId)).toEqual([AD2]);
    const antes = await corpo("days=7&ate=2026-11-15");
    expect(antes.porAnuncio.itens.map((i: { adId: string }) => i.adId)).toEqual([AD1]);
    expect((await pedir("days=0")).statusCode).toBe(400);
  });

  // PO-04 da 18.85. Mutação: coluna ausente filtrar tudo (estado ok com zero falso).
  it("coluna de data mapeada e ausente do cabeçalho não filtra; vale a ordem da planilha", async () => {
    banco.funnel_spreadsheets = [planilha("leads1", "leads", { columnMapping: { ...MAPA, date: "sumiu" } })];
    planilhas.set("leads1", {
      headers: CABECALHO,
      rows: [lead({ dia: "01/01/2020", email: "ana@exemplo.test", ad: AD2 }), lead({ dia: "01/01/2019", email: "ana@exemplo.test", ad: AD1 })],
    });
    respostas(["ana@exemplo.test", "", "A"]);
    expect((await corpo()).porAnuncio.itens.map((i: { adId: string }) => i.adId)).toEqual([AD2]);
  });

  // ── AC10 (d) ──
  // Mutações: a primeira vinculada no lugar da `sales`; o recorte de campanha da Dados diários.
  it("(d) sem planilha `leads`: a `sales` crua, sem recorte de campanha", async () => {
    banco.funnel_stages = [{ id: S, stageType: "free", campaigns: [{ id: "999", name: "outra" }] }];
    banco.funnel_spreadsheets = [
      planilha("de-outra-etapa", "sales", { stageId: OUTRA_ETAPA }),
      planilha("custom", "custom"),
      planilha("vendas", "sales", { columnMapping: { date: "data", email: "e-mail", phone: "fone", utm_campaign: "campanha" } }),
    ];
    planilhas.set("vendas", {
      headers: [...CABECALHO, "campanha"],
      rows: [[...lead({ email: "ana@exemplo.test", ad: AD1 }), "111"], [...lead({ fone: "11900000002", ad: AD2 }), "222"]],
    });
    respostas(["ana@exemplo.test", "", "A"], ["", "5511900000002", "C"]);
    const r = await corpo();
    expect(r.estado).toBe("ok");
    expect(item(r, AD1)).toMatchObject({ todos: faixa(1) });
    expect(item(r, AD2)).toMatchObject({ todos: faixa(0, 1) });
    expect(lidas.sort()).toEqual(["pesq", "vendas"]);
  });

  // QA Q10. Mutação: a última `sales` no lugar da primeira, que é a do "Leads" na web.
  it("(d) duas `sales`: a primeira da listagem, e só ela", async () => {
    banco.funnel_spreadsheets = [planilha("vendas1", "sales"), planilha("vendas2", "sales")];
    planilhas.set("vendas1", { headers: CABECALHO, rows: [lead({ email: "ana@exemplo.test", ad: AD1 })] });
    planilhas.set("vendas2", { headers: CABECALHO, rows: [lead({ email: "ana@exemplo.test", ad: AD2 })] });
    respostas(["ana@exemplo.test", "", "A"]);
    const r = await corpo();
    expect(r.porAnuncio.itens).toEqual([{ adId: AD1, todos: faixa(1), hot: faixa(1), cold: ZERO }]);
    expect(lidas.sort()).toEqual(["pesq", "vendas1"]);
  });

  // ── AC7, AC10 (g) ──
  const VAZIO = { itens: [], respostas: 0, casadas: 0, semLinha: 0 };
  const estado = async () => {
    const r = await corpo();
    expect(r).toMatchObject({ colunas: ["ab", "c", "d"], desde: "2026-11-01", ate: "2026-11-30" });
    if (r.estado !== "ok") expect(r.porAnuncio).toEqual(VAZIO);
    return r.estado;
  };

  it("(g) cada estado, com as `colunas` e o eco no topo e nenhuma contagem", async () => {
    planilhas.set("leads1", { headers: CABECALHO, rows: [lead({ email: "ana@exemplo.test" })] });
    respostas(["ana@exemplo.test", "", "A"]);
    expect(await estado()).toBe("ok");

    falhar.add("leads1");
    expect(await estado()).toBe("falha_planilha");
    // A pesquisa é decidida antes da planilha (ordem do AC7).
    falhar.add("pesq");
    expect(await estado()).toBe("falha_pesquisa");
    banco.stage_lead_scoring_schemas = [];
    expect(await estado()).toBe("sem_lead_scoring");
  });

  it("(g) sem planilha, planilha vazia e sem identificador", async () => {
    respostas(["ana@exemplo.test", "", "A"]);
    planilhas.set("leads1", { headers: CABECALHO, rows: [] });
    expect(await estado()).toBe("planilha_vazia");

    planilhas.set("leads1", { headers: CABECALHO, rows: [lead({ email: "ana@exemplo.test" })] });
    const semPessoa = { date: "data", utm_content: "content", utm_term: "term", utm_source: "source" };
    banco.funnel_spreadsheets = [planilha("leads1", "leads", { columnMapping: semPessoa })];
    expect(await estado()).toBe("sem_identificador");
    // QA Q9: vazia E sem identificador, vale o motivo 5 do AC7, que vem antes do 6.
    const comLead = planilhas.get("leads1")!;
    planilhas.set("leads1", { headers: CABECALHO, rows: [] });
    expect(await estado()).toBe("planilha_vazia");
    planilhas.set("leads1", comLead);
    // Um dos dois basta; mapeado para um cabeçalho que sumiu não conta.
    banco.funnel_spreadsheets = [planilha("leads1", "leads", { columnMapping: { ...semPessoa, phone: "fone" } })];
    expect(await estado()).toBe("ok");
    banco.funnel_spreadsheets = [planilha("leads1", "leads", { columnMapping: { ...semPessoa, email: "sumiu" } })];
    expect(await estado()).toBe("sem_identificador");

    banco.funnel_spreadsheets = [planilha("custom", "custom")];
    expect(await estado()).toBe("sem_planilha");
  });

  // ── AC4, AC10 (j, k) ──
  // Mutação: tirar o `stageType !== "free"` da rota, ou aceitar a etapa de evento.
  it.each(["paid", "event_capture", "application", "sales", null])("(k) etapa %s: nao_se_aplica, sem ler nada", async (tipo) => {
    banco.funnel_stages = [{ id: S, stageType: tipo }];
    planilhas.set("leads1", { headers: CABECALHO, rows: [lead({ email: "ana@exemplo.test" })] });
    respostas(["ana@exemplo.test", "", "A"]);
    expect(await estado()).toBe("nao_se_aplica");
    expect(lidas).toEqual([]);
    expect(consultas).not.toContain("stage_lead_scoring_schemas");
  });

  // ── AC9 ──
  // Mutação: tirar o 403 (ele é membro do projeto, então as outras travas não o barram).
  it("(g) convidado, mesmo membro do projeto: 403, sem banco nem planilha", async () => {
    papel = "guest";
    const r = await pedir();
    expect(r.statusCode).toBe(403);
    expect(r.json()).toEqual({ error: "Acesso negado" });
    expect([lidas, consultas]).toEqual([[], []]);
  });

  // AC7.1: 404 com mensagem própria, que a web não confunde com API antiga.
  it("etapa ou projeto que não existe: 404 com mensagem própria", async () => {
    banco.funnel_stages = [];
    const semEtapa = await pedir();
    expect([semEtapa.statusCode, semEtapa.json().error]).toEqual([404, "Etapa não encontrada"]);
    banco.projects = [];
    const semProjeto = await pedir();
    expect([semProjeto.statusCode, semProjeto.json().error]).toEqual([404, "Projeto não encontrado"]);
  });

  // ── AC9, AC10 (i) ──
  describe("(i) nenhum dado pessoal na resposta", () => {
    const PESSOAS = [
      { email: "ana.souza@exemplo.test", fone: "5511900007771" },
      { email: "bia.lima@exemplo.test", fone: "+55 (21) 90000-7772" },
      { email: "caio.reis@exemplo.test", fone: "0055031900007773" }, // 16 dígitos com os zeros de discagem
    ];
    const semPessoas = (texto: string, pessoas = PESSOAS) => {
      const digitos = texto.replace(/\D/g, "");
      for (const p of pessoas) {
        const tel = p.fone.replace(/\D/g, "");
        expect(texto.toLowerCase()).not.toContain(p.email.split("@")[0]);
        expect(texto).not.toContain(tel);
        expect(digitos).not.toContain(tel.slice(-8));
      }
      expect(texto).not.toContain("@");
      expect(texto).not.toContain("Pessoa");
    };

    it("no caso normal", async () => {
      planilhas.set("leads1", { headers: CABECALHO, rows: PESSOAS.map((p) => lead(p)) });
      respostas(...PESSOAS.map((p): [string, string, string] => [p.email, p.fone, "A"]));
      const r = await pedir();
      expect(r.json().porAnuncio.casadas).toBe(3);
      semPessoas(r.body);
    });

    // O caso do @architect: `utm_content` mapeado para um cabeçalho que sumiu sai do
    // layout, e a regra cai na posição 5. Mutação: juntar `email` e `phone` ao layout
    // da regra → a posição 5 vira o telefone (aqui com 18 dígitos, que o filtro do id deixa passar).
    it("`utm_content` mapeado para um cabeçalho ausente: o telefone não vira anúncio", async () => {
      const longo = { email: "duda.melo@exemplo.test", fone: "551190000777412345" };
      banco.funnel_spreadsheets = [planilha("leads1", "leads", { columnMapping: { ...MAPA, utm_content: "sumiu" } })];
      planilhas.set("leads1", { headers: CABECALHO, rows: [...PESSOAS, longo].map((p) => lead(p)) });
      respostas(...[...PESSOAS, longo].map((p): [string, string, string] => [p.email, p.fone, "A"]));
      const r = await pedir();
      expect(r.json()).toMatchObject({ estado: "ok", porAnuncio: { itens: [], casadas: 0, semLinha: 4 } });
      semPessoas(r.body, [...PESSOAS, longo]);
    });

    // Sem mapeamento nem cabeçalho de conteúdo, a reserva lê a posição 5 da aba
    // crua, e nela está o telefone. Mutação: tirar o filtro de 16 a 20 dígitos (ou baixar o mínimo).
    it.each([
      ["leads", "com DDI", "5511900007771"],
      ["leads", "com 15 dígitos", "005511900007771"],
      ["leads", "com máscara", "+55 (11) 90000-7771"],
      ["leads", "com o `_` do Sheets", "_5511900007771"],
      // 16 dígitos: só o zero à esquerda o separa de um id de anúncio.
      ["leads", "com os zeros de discagem", "0005511900007771"],
      ["sales", "com DDI", "5511900007771"],
      ["sales", "com 15 dígitos", "005511900007771"],
    ])("planilha `%s` com o telefone %s na posição 5: não vira anúncio", async (tipo, _caso, fone) => {
      const mapa = { date: "data", email: "e-mail", phone: "fone" };
      banco.funnel_spreadsheets = [planilha("crua", tipo, { columnMapping: mapa })];
      planilhas.set("crua", {
        headers: ["data", "nome", "e-mail", "cidade", "uf", "fone", "obs", "x"],
        rows: [["10/11/2026", "Pessoa", "ana.souza@exemplo.test", "", "", fone, "", "hot"]],
      });
      respostas(["ana.souza@exemplo.test", "5511900007771", "A"]);
      const r = await pedir();
      expect(r.json()).toMatchObject({ estado: "ok", porAnuncio: { itens: [], casadas: 0, semLinha: 1 } });
      semPessoas(r.body, [{ email: "ana.souza@exemplo.test", fone: "5511900007771" }]);
    });

    it("o e-mail e o nome na posição 5 também não", async () => {
      banco.funnel_spreadsheets = [planilha("crua", "leads", { columnMapping: { email: "e-mail" } })];
      planilhas.set("crua", {
        headers: ["a", "b", "c", "d", "e", "e-mail"],
        rows: [["", "", "", "", "", "ana.souza@exemplo.test"]],
      });
      respostas(["ana.souza@exemplo.test", "", "A"]);
      const r = await pedir();
      expect(r.json().porAnuncio.itens).toEqual([]);
      semPessoas(r.body);
    });

    // Os limites: 16 e 20 dígitos são id de anúncio; 15 e 21, não.
    it("ids de 16 e 20 dígitos entram; de 15 e 21, não", async () => {
      const id = (n: number) => "1".repeat(n);
      planilhas.set("leads1", {
        headers: CABECALHO,
        rows: [15, 16, 20, 21].map((n) => lead({ email: `p${n}@exemplo.test`, ad: id(n) })),
      });
      respostas(...[15, 16, 20, 21].map((n): [string, string, string] => [`p${n}@exemplo.test`, "", "A"]));
      expect((await corpo()).porAnuncio.itens.map((i: { adId: string }) => i.adId.length)).toEqual([16, 20]);
    });
  });
});
