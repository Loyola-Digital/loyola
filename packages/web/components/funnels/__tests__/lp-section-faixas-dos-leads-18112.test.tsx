// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, focusManager, onlineManager } from "@tanstack/react-query";
import { LpPerformanceSection } from "@/components/funnels/launch-dashboard";
import { RefreshDataButton } from "@/components/funnels/refresh-data-button";
import { LpPerformanceTable } from "@/lib/components/funnels/lp-performance-table";
import { useSaveLeadScoring } from "@/lib/hooks/use-lead-scoring";
import { useLpPerformanceData } from "@/lib/hooks/useLpPerformanceData";
import type { AnuncioDaLp, LpRow } from "@/lib/utils/lps-do-lancamento";
import {
  montarRotaDeFaixas,
  type BancoFalso,
} from "../../../../api/src/__tests__/fixtures/rota-faixas-por-lp-18112";

/**
 * Story 18.112 (AC10) — o fio inteiro da Captação Gratuita: a seção REAL, os
 * hooks reais e a rota REAL da API (`inject`), sobre as mesmas planilhas. O
 * "Leads" é contado pela web na aba crua; a faixa, pela API na mesma aba.
 *
 * Contatos fictícios. Cada caso diz a mutação que o derruba.
 */
const { apiClient, abas, lidasPelaApi } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  abas: new Map<string, { headers: string[]; rows: string[][] }>(),
  lidasPelaApi: [] as string[],
}));
vi.mock("@/lib/hooks/use-api-client", () => ({ useApiClient: () => apiClient }));
vi.mock("../../../../api/src/services/google-sheets", () => ({
  readSheetData: async (id: string) => {
    lidasPelaApi.push(id);
    const aba = abas.get(id);
    if (!aba) throw new Error(`aba ${id} fora do ar`);
    return aba;
  },
}));

const P = "11111111-1111-4111-8111-111111111111";
const F = "22222222-2222-4222-8222-222222222222";
const S = "33333333-3333-4333-8333-333333333333";
const OUTRA_ETAPA = "55555555-5555-4555-8555-555555555555";
const SURVEY = "44444444-4444-4444-8444-444444444444";
const LP_A = "lps.exemplo.test/captura-a";
const LP_B = "lps.exemplo.test/captura-b";
const LP_C = "lps.exemplo.test/grupo";
const SEM_LINK = "Sem link resolvido";
const [A1, A2, B1, SL, PX, FORA] = [1, 2, 3, 4, 5, 99].map((n) => `1202500000000000${String(n).padStart(2, "0")}`);

const MOTIVO_PIXEL =
  "Nenhum lead desta LP na planilha no período: os leads vêm do pixel da Meta, sem e-mail para casar com a pesquisa.";
const MOTIVO_PLANILHA = "Não foi possível ler a planilha de leads da etapa.";
const MOTIVO_MOMENTOS = "Os leads e as faixas foram lidos em momentos diferentes. Clique em Atualizar.";
const MOTIVO_API = /^A API ainda não conta as faixas por LP/;

// ── A tabela: 5 anúncios, 3 LPs e a linha sem link ───────────
const anuncio = (adId: string, lpKey: string | null, temperature: "hot" | "cold", spend: number, extra: Partial<AnuncioDaLp> = {}): AnuncioDaLp => ({
  adId, campaignId: `c-${adId}`, campaignName: `${temperature}-captacao`, temperature,
  url: lpKey ? `https://${lpKey}` : null, lpKey, causa: lpKey ? null : "sem_link_na_meta",
  spend, impressions: 1000, clicks: 100, landingPageViews: 80, pixelLeads: 0, vendas: 0, faturamento: 0, ...extra,
});
const ANUNCIOS = [
  anuncio(A1, LP_A, "hot", 400),
  anuncio(A2, LP_A, "cold", 100),
  anuncio(B1, LP_B, "hot", 300),
  anuncio(PX, LP_C, "hot", 200, { pixelLeads: 7 }),
  anuncio(SL, null, "cold", 50, { campaignId: "c9" }),
];
const CRIATIVOS = [
  [A1, "v01-adv-hook"], [A2, "e01-ad-prova"], [B1, "v02-adv-oferta"], [PX, "v03-adv-grupo"], [SL, "e02-ad-solto"],
].map(([adId, adName]) => ({ adId, adIds: [adId], adName }));

// ── As planilhas: duas `leads`, cada uma com as suas colunas ─
const CAB_1 = ["data", "nome", "e-mail", "fone", "content", "term", "source"];
const MAPA_1 = { date: "data", email: "e-mail", phone: "fone", utm_content: "content", utm_term: "term", utm_source: "source" };
const CAB_2 = ["created_time", "ad_id", "contato", "utm_term", "platform", "celular"];
const MAPA_2 = { date: "created_time", email: "contato", phone: "celular", utm_content: "ad_id", utm_term: "utm_term", utm_source: "platform" };
const l1 = (dia: string, email: string, fone: string, ad: string, term: string, source = "meta") => [dia, "Pessoa", email, fone, ad, term, source];
const LEADS_1 = [
  l1("10/11/2026", "p1@exemplo.test", "", A1, "hot_lpa"),
  l1("10/11/2026", "p2@exemplo.test", "", A1, "hot_lpa"),
  l1("11/11/2026", "p3@exemplo.test", "", A1, "hot_lpa"), // não respondeu
  l1("11/11/2026", "p4@exemplo.test", "", A2, "cold_lpa"),
  l1("12/11/2026", "p5@exemplo.test", "", A2, "lpa"), // o texto não diz hot nem cold
  l1("12/11/2026", "", "+55 (11) 90000-0006", B1, "hot_lpb"), // só telefone
  l1("20/11/2026", "p7@exemplo.test", "", B1, "hot_lpb"), // o primeiro cadastro está na outra planilha
  l1("13/11/2026", "p8@exemplo.test", "", SL, "cold"),
  l1("01/11/2026", "p9@exemplo.test", "", FORA, "hot"), // o primeiro é de anúncio que não está na tabela
  l1("10/11/2026", "p9@exemplo.test", "", B1, "hot_lpb"),
  l1("10/11/2026", "p11@exemplo.test", "", A1, "hot", "ig"), // orgânico
];
const LEADS_2 = [
  ["2026-11-05T22:54:52-03:00", `ag:${A1}`, "p7@exemplo.test", "hot_lpa", "meta", ""],
  ["2026-11-06T10:00:00-03:00", `ag:${A1}`, "p10@exemplo.test", "hot_lpredirect", "meta", ""], // Lead Form
];
const RESPOSTAS = [
  ["p1@exemplo.test", "", "A"], ["p2@exemplo.test", "", "D"], ["p4@exemplo.test", "", "C"], ["p5@exemplo.test", "", "B"],
  ["", "11900000006", "A"], ["p7@exemplo.test", "", "C"], ["p8@exemplo.test", "", "D"], ["p9@exemplo.test", "", "A"],
  ["p10@exemplo.test", "", "A"], ["p11@exemplo.test", "", "A"],
];

// ── A API ────────────────────────────────────────────────────
const banco: BancoFalso = {};
let papel = "admin";
let correcoes: Record<string, string> = {};
let anuncios = ANUNCIOS;
let semLpPorAnuncio = false;
/** A ordem das leituras que interessam: `aba:x`, `faixas:days:ate`. */
let pedidos: string[] = [];
let faixas: (caminho: string) => Promise<unknown>;
let lerAba: (id: string) => Promise<unknown>;
let listar: () => Promise<unknown>;
/** O PUT do Lead Scoring. */
let salvar: () => unknown;
/** Seguram a resposta de `/api/me` e a dos criativos, quando o teste quer a ordem. */
let antesDoPapel: Promise<void>;
let antesDosCriativos: Promise<void>;
let app: Awaited<ReturnType<typeof montarRotaDeFaixas>>;

const erro = (status: number, mensagem: string) => Object.assign(new Error(mensagem), { status });
const pelaRotaReal = async (caminho: string) => {
  const r = await app.inject({ method: "GET", url: caminho });
  if (r.statusCode >= 400) throw erro(r.statusCode, r.json().error);
  return r.json();
};
const pedidosDeFaixas = () => pedidos.filter((p) => p.startsWith("faixas"));

async function responder(caminho: string): Promise<unknown> {
  const u = new URL(caminho, "https://api.exemplo.test");
  const aba = u.pathname.match(/google-sheets\/spreadsheets\/([^/]+)\/sheets/);
  if (aba) {
    pedidos.push(`aba:${aba[1]}`);
    const dados = await lerAba(aba[1]!);
    pedidos.push(`fim:${aba[1]}`);
    return dados;
  }
  if (u.pathname.endsWith("/lead-scoring/faixas-por-lp")) {
    pedidos.push(`faixas:${u.searchParams.get("days")}:${u.searchParams.get("ate")}`);
    return faixas(caminho);
  }
  if (u.pathname === "/api/me") {
    await antesDoPapel;
    return { id: "u1", role: papel };
  }
  if (u.pathname.endsWith("/surveys")) return { surveys: [] };
  if (u.pathname.endsWith("/spreadsheets")) return listar();
  if (u.pathname.endsWith("/creative-performance")) {
    await antesDosCriativos;
    const lpBreakdown = [{ lpName: "LPA", temperature: "hot", spend: 10, clicks: 1, impressions: 10, landingPageViews: 1 }];
    return {
      creatives: CRIATIVOS,
      lpBreakdown,
      ...(semLpPorAnuncio ? {} : { lpPorAnuncio: { anuncios, campanhasSemDadoPorAnuncio: [] } }),
      faixasPorLp: { colunas: ["ab", "c", "d"], estado: "nao_se_aplica", respostas: 0, casadas: 0, semLinha: 0 },
    };
  }
  if (/\/stages\/[^/]+$/.test(u.pathname)) return { id: S, lpLinks: {}, lpCampaignUrls: correcoes };
  if (u.pathname.endsWith("/resolve")) return { names: {} };
  if (u.pathname.endsWith("/invalidate-cache")) return {};
  if (u.pathname.endsWith("/lead-scoring")) return salvar();
  throw erro(404, "Not Found");
}

const planilha = (id: string, type: string, columnMapping: object, createdAt: string) => ({
  id, label: id, type, funnelId: F, stageId: S, spreadsheetId: id, sheetName: "Aba", columnMapping, createdAt,
});

beforeAll(async () => {
  app = await montarRotaDeFaixas({ banco, papel: () => papel });
}, 60_000);
afterAll(() => app.close());

let client: QueryClient;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-30T12:00:00-03:00"));
  papel = "admin";
  correcoes = {};
  anuncios = ANUNCIOS;
  semLpPorAnuncio = false;
  pedidos = [];
  lidasPelaApi.length = 0;
  faixas = pelaRotaReal;
  antesDoPapel = antesDosCriativos = Promise.resolve();
  listar = async () => ({ spreadsheets: banco.funnel_spreadsheets });
  salvar = () => ({});
  lerAba = async (id) => {
    if (papel === "guest") throw erro(403, "Acesso negado");
    const aba = abas.get(id);
    if (!aba) throw erro(502, "Erro ao ler dados");
    return { ...aba, totalRows: aba.rows.length };
  };
  abas.clear();
  abas.set("leads1", { headers: CAB_1, rows: LEADS_1 });
  abas.set("leads2", { headers: CAB_2, rows: LEADS_2 });
  abas.set("pesq", { headers: ["E-mail", "WhatsApp", "faixa"], rows: RESPOSTAS });
  Object.assign(banco, {
    projects: [{ id: P }],
    project_members: [{ projectId: P }],
    funnel_stages: [{ id: S, stageType: "free" }],
    stage_lead_scoring_schemas: [
      {
        stageId: S, surveyId: SURVEY, tallyFormId: null,
        schemaJson: {
          bands: ["A", "B", "C", "D"].map((id) => ({ id, range: { min: 0, max: 0 }, recommended_action: "" })),
          precomputed_band_column: "faixa",
        },
      },
    ],
    funnel_surveys: [{ id: SURVEY, spreadsheetId: "pesq", sheetName: "R", columnMapping: { email: "E-mail", phone: "WhatsApp" } }],
    funnel_spreadsheets: [planilha("leads1", "leads", MAPA_1, "2026-11-01"), planilha("leads2", "leads", MAPA_2, "2026-11-02")],
  });
  apiClient.mockImplementation(responder);
  // A validade padrão de `lib/providers.tsx`: a listagem de planilhas vale 5 minutos, e as abas, 30 s.
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5 * 60 * 1000 } } });
});
afterEach(() => {
  cleanup();
  client.clear();
  apiClient.mockReset();
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
  vi.useRealTimers();
});

// ── A tela ───────────────────────────────────────────────────
type Secao = Parameters<typeof LpPerformanceSection>[0];
const tela = (extra: Partial<Secao> = {}) => (
  <QueryClientProvider client={client}>
    <RefreshDataButton />
    <LpPerformanceSection projectId={P} funnelId={F} stageId={S} days={30} stageType="free" {...extra} />
  </QueryClientProvider>
);
const COLUNAS = ["Faixa A+B", "Faixa C", "Faixa D"];
const cabecalhos = () => [...document.querySelectorAll("thead th")].map((th) => th.textContent?.trim() ?? "");
const celulasDe = (tr: Element, colunas: string[]) =>
  colunas.map((c) => tr.querySelectorAll("td")[cabecalhos().indexOf(c)] as HTMLElement);
const linhaDe = (nome: string) =>
  [...document.querySelectorAll("tbody tr")].find((tr) => tr.textContent?.includes(nome)) as HTMLElement;
const total = () => document.querySelector("tfoot tr") as HTMLElement;
/** "Leads", A+B, C, D como a tela escreve (o "Leads" da linha pixel vem com a marca). */
const valores = (tr: HTMLElement) => celulasDe(tr, ["Leads", ...COLUNAS]).map((td) => td.textContent);
const titulos = (tr: HTMLElement) => celulasDe(tr, COLUNAS).map((td) => td.querySelector("span")?.getAttribute("title") ?? null);
const tituloDoCabecalho = (c: string) =>
  [...document.querySelectorAll("thead th")].find((th) => th.textContent?.trim() === c)?.getAttribute("title") ?? "";
const pronta = () => waitFor(() => expect(valores(linhaDe(LP_A))[1]).not.toBe("—"), { timeout: 10_000 });
const comMotivo = (motivo: string | RegExp) =>
  waitFor(() => {
    const t = titulos(total())[0];
    if (typeof motivo === "string") expect(t).toBe(motivo);
    else expect(t).toMatch(motivo);
  }, { timeout: 10_000 });
/** Toda linha e o Total com "—" e o mesmo motivo; o cabeçalho termina com ele. */
const tudoCom = (motivo: string | RegExp) => {
  const igual = (t: string | null) => (typeof motivo === "string" ? expect(t).toBe(motivo) : expect(t).toMatch(motivo));
  for (const tr of [...document.querySelectorAll<HTMLElement>("tbody tr"), total()]) {
    expect(valores(tr).slice(1)).toEqual(["—", "—", "—"]);
    titulos(tr).forEach(igual);
  }
  for (const c of COLUNAS) igual(tituloDoCabecalho(c).split("\n\n").at(-1)!);
};

describe("Story 18.112 — da rota até a célula", () => {
  it("as três colunas depois de Leads, com as pessoas de cada linha, a linha pixel e o Total", async () => {
    render(tela());
    await pronta();
    const ths = cabecalhos();
    expect(ths.slice(ths.indexOf("Leads"), ths.indexOf("Leads") + 5)).toEqual(["Leads", ...COLUNAS, "CPL"]);

    expect(valores(linhaDe(LP_A))).toEqual(["6", "2", "2", "1"]);
    expect(valores(linhaDe(LP_B))).toEqual(["3", "1", "0", "0"]);
    expect(valores(linhaDe(SEM_LINK))).toEqual(["1", "0", "0", "1"]);
    expect(valores(linhaDe(LP_C))).toEqual(["pixel7", "—", "—", "—"]);
    expect(valores(total())).toEqual(["17", "3", "2", "2"]);

    expect(titulos(linhaDe(LP_A))).toEqual([
      "2 de 6 leads da LP (33,3%)", "2 de 6 leads da LP (33,3%)", "1 de 6 leads da LP (16,7%)",
    ]);
    expect(titulos(linhaDe(SEM_LINK))[2]).toBe("1 de 1 lead da LP (100%)");
    expect(titulos(linhaDe(LP_C))).toEqual([MOTIVO_PIXEL, MOTIVO_PIXEL, MOTIVO_PIXEL]);
    expect(titulos(total())[0]).toBe(
      "3 de 10 leads das LPs com lead na planilha (30%). Os 7 leads do pixel ficam fora desta conta.",
    );
    // AC8: p10 (Lead Form) e p11 (orgânico) sem linha; p9 em anúncio fora da tabela.
    for (const c of COLUNAS) {
      expect(tituloDoCabecalho(c)).toMatch(/2 respostas da pesquisa ficaram sem linha no período/);
      expect(tituloDoCabecalho(c)).toMatch(/1 pessoa com faixa tem o primeiro cadastro num anúncio que não está na tabela/);
    }
    // Um pedido, com a janela da tabela, e as mesmas abas.
    expect(pedidosDeFaixas()).toEqual(["faixas:30:2026-11-30"]);
    expect([...lidasPelaApi].sort()).toEqual(["leads1", "leads2", "pesq"]);
  });

  // AC5 + AC10 (f, h). Mutações: as faixas sem o filtro de mídia ou sem a temperatura.
  it("Hot/Cold e Vídeo/Estático valem para as faixas, e A+B + C + D ≤ Leads em todo recorte", async () => {
    render(tela());
    await pronta();
    const clicar = (rotulo: RegExp) => fireEvent.click(screen.getByRole("button", { name: rotulo }));
    const invariante = () => {
      for (const tr of [...document.querySelectorAll<HTMLElement>("tbody tr"), total()]) {
        const [leads, ...f] = valores(tr);
        if (f[0] === "—") continue;
        const soma = f.reduce((s, v) => s + Number(v), 0);
        expect(soma).toBeLessThanOrEqual(Number(leads));
      }
      const base = titulos(total())[0]?.match(/de (\d+) lead/);
      if (base) expect(valores(total()).slice(1).reduce((s, v) => s + Number(v), 0)).toBeLessThanOrEqual(Number(base[1]));
    };

    clicar(/Hot/);
    // LP A no Hot: p1 (A), p2 (D), p3 e p7 (C); p5, sem temperatura no texto, sai.
    expect(valores(linhaDe(LP_A))).toEqual(["4", "1", "1", "1"]);
    expect(valores(total())).toEqual(["14", "2", "1", "1"]);
    invariante();
    clicar(/Cold/);
    expect(valores(linhaDe(LP_A))).toEqual(["1", "0", "1", "0"]);
    expect(valores(linhaDe(SEM_LINK))).toEqual(["1", "0", "0", "1"]);
    expect(titulos(total())[1]).toBe("1 de 2 leads do Total (50%)");
    invariante();
    clicar(/Estático/);
    expect(valores(linhaDe(LP_A))).toEqual(["1", "0", "1", "0"]);
    invariante();
    clicar(/Hot/);
    clicar(/Vídeo/);
    expect(valores(linhaDe(LP_A))).toEqual(["4", "1", "1", "1"]);
    invariante();
    fireEvent.click(screen.getAllByRole("button", { name: "Todos" })[1]!); // público
    clicar(/Estático/);
    expect(valores(linhaDe(LP_A))).toEqual(["2", "1", "1", "0"]);
    invariante();
    // Os filtros são da web: nenhum pedido novo, e a frase do cabeçalho não muda.
    expect(pedidosDeFaixas()).toHaveLength(1);
    expect(tituloDoCabecalho("Faixa C")).toMatch(/1 pessoa com faixa tem o primeiro cadastro num anúncio/);
  });

  // Mutação: somar as faixas pela `lpKey` do anúncio, sem a correção.
  it("correção manual: as faixas seguem os leads para a linha corrigida", async () => {
    correcoes = { c9: `https://${LP_B}` };
    render(tela());
    await pronta();
    expect(linhaDe(SEM_LINK)).toBeUndefined();
    expect(valores(linhaDe(LP_B))).toEqual(["4", "1", "0", "1"]);
    expect(valores(total())).toEqual(["17", "3", "2", "2"]);
  });

  // AC10 (d).
  it("sem planilha `leads`: as pessoas da `sales`, as mesmas do Leads", async () => {
    banco.funnel_spreadsheets = [planilha("leads1", "sales", MAPA_1, "2026-11-01")];
    render(tela());
    await pronta();
    // Sem a segunda planilha: p7 só tem o lead da LP B.
    expect(valores(linhaDe(LP_A))).toEqual(["5", "2", "1", "1"]);
    expect(valores(linhaDe(LP_B))).toEqual(["3", "1", "1", "0"]);
  });

  // AC4: nunca 0 quando ninguém tem pessoa.
  it("todas as linhas pelo pixel: o Total também é '—', com o motivo", async () => {
    anuncios = [ANUNCIOS[3]!];
    render(tela());
    await comMotivo(MOTIVO_PIXEL);
    expect(valores(linhaDe(LP_C))).toEqual(["pixel7", "—", "—", "—"]);
    expect(valores(total())).toEqual(["7", "—", "—", "—"]);
  });

  // AC4, AC10 (k). Mutação: ligar em toda etapa que não é Paga (a `application` usa a mesma tabela).
  // QA da 18.111, Q22. Mutação: a seção converter o `stageType` antes da regra das faixas → a
  // etapa de evento vira "paid" e as três colunas voltam.
  it.each(["event_capture", "application", "paid", undefined] as const)("etapa %s: sem as colunas da Gratuita e sem pedido", async (stageType) => {
    render(tela({ stageType }));
    await waitFor(() => expect(linhaDe(LP_A)).toBeTruthy(), { timeout: 10_000 });
    await new Promise((r) => setTimeout(r, 50));
    expect(pedidosDeFaixas()).toEqual([]);
    const ths = cabecalhos().filter((t) => t.startsWith("Faixa"));
    // A Paga segue com as dela (18.107), pelo campo de `creative-performance`.
    expect(ths).toEqual(stageType === "paid" ? COLUNAS : []);
  });
});

describe("Story 18.112 — '—' com motivo, nunca 0 sem conta (AC7)", () => {
  const VAZIO = { itens: [], respostas: 0, casadas: 0, semLinha: 0 };
  const resposta = (extra: object = {}) => ({
    colunas: ["ab", "c", "d"], desde: "2026-11-01", ate: "2026-11-30", estado: "ok", porAnuncio: VAZIO, ...extra,
  });

  it("enquanto carrega: '—' sem motivo", async () => {
    faixas = () => new Promise(() => {});
    render(tela());
    await waitFor(() => expect(pedidosDeFaixas()).toHaveLength(1), { timeout: 10_000 });
    for (const tr of [linhaDe(LP_A), linhaDe(LP_C), total()]) {
      expect(valores(tr).slice(1)).toEqual(["—", "—", "—"]);
      expect(titulos(tr)).toEqual([null, null, null]);
    }
  });

  it("1. API antiga: 404 da rota, ou 200 sem as três `colunas`, ou sem o campo", async () => {
    faixas = async () => { throw erro(404, "Not Found"); };
    const { unmount } = render(tela());
    await comMotivo(MOTIVO_API);
    tudoCom(MOTIVO_API);
    unmount();
    client.clear();
    faixas = async () => resposta({ colunas: ["ab", "d"] });
    const segunda = render(tela());
    await comMotivo(MOTIVO_API);
    tudoCom(MOTIVO_API);
    segunda.unmount();
    client.clear();
    faixas = async () => resposta({ colunas: undefined });
    render(tela());
    await comMotivo(MOTIVO_API);
    tudoCom(MOTIVO_API);
  });

  it("1. modo rótulo (API anterior ao contrato 25): o aviso de API atrás", async () => {
    semLpPorAnuncio = true;
    render(tela());
    await comMotivo(MOTIVO_API);
    tudoCom(MOTIVO_API);
  });

  // Mutação: tratar todo 404 como API antiga.
  it("404 com mensagem própria, ou outro erro: a mensagem dele", async () => {
    banco.funnel_stages = [];
    const { unmount } = render(tela());
    await comMotivo(/Etapa não encontrada/);
    tudoCom(/Etapa não encontrada/);
    unmount();
    client.clear();
    faixas = async () => { throw erro(500, "banco fora do ar"); };
    render(tela());
    await comMotivo(/banco fora do ar/);
  });

  // Mutação: o motivo do pixel antes do da planilha (sem a planilha toda linha vira pixel).
  it("2. a web não leu a planilha: o motivo dela em todas as linhas, e nenhum pedido", async () => {
    abas.delete("leads2");
    render(tela());
    await comMotivo(MOTIVO_PLANILHA);
    expect(valores(linhaDe(LP_A))[0]).toBe("pixel0");
    tudoCom(MOTIVO_PLANILHA);
    expect(pedidosDeFaixas()).toEqual([]);
  });

  // Mutação: pedir pelo convidado, quando a etapa não tem planilha a recusar.
  it("2. convidado: o mesmo motivo e nenhum pedido, com ou sem planilha", async () => {
    papel = "guest";
    const { unmount } = render(tela());
    await comMotivo(MOTIVO_PLANILHA);
    tudoCom(MOTIVO_PLANILHA);
    unmount();
    client.clear();
    banco.funnel_spreadsheets = [];
    render(tela());
    await comMotivo(MOTIVO_PLANILHA);
    tudoCom(MOTIVO_PLANILHA);
    expect(pedidosDeFaixas()).toEqual([]);
  });

  it.each([
    ["3", "sem Lead Scoring", () => { banco.stage_lead_scoring_schemas = []; }, "Conecte a pesquisa na aba Lead Scoring para ver as faixas por LP."],
    ["4", "pesquisa falhando", () => { abas.delete("pesq"); }, "Não foi possível ler a pesquisa do Lead Scoring."],
    ["5", "sem planilha", () => { banco.funnel_spreadsheets = []; }, "Etapa sem planilha de leads para casar as respostas da pesquisa. Vincule a planilha de leads na aba Planilhas."],
    ["5", "planilha vazia", () => {
      abas.set("leads1", { headers: CAB_1, rows: [] });
      abas.set("leads2", { headers: CAB_2, rows: [] });
    }, "A planilha de leads da etapa não tem leads no recorte da etapa."],
    ["6", "sem e-mail nem telefone mapeados", () => {
      banco.funnel_spreadsheets = [planilha("leads1", "leads", { ...MAPA_1, email: "", phone: "" }, "2026-11-01")];
    }, "Mapeie o e-mail ou o telefone na planilha de leads da etapa para ver as faixas por LP."],
  ])("%s. %s", async (_n, _caso, preparar, motivo) => {
    preparar();
    render(tela());
    await comMotivo(motivo);
    tudoCom(motivo);
  });

  it("5. a planilha falhou só na API: o mesmo texto do motivo 2", async () => {
    faixas = async () => resposta({ estado: "falha_planilha" });
    render(tela());
    await comMotivo(MOTIVO_PLANILHA);
    tudoCom(MOTIVO_PLANILHA);
    expect(pedidosDeFaixas()).toHaveLength(1);
  });

  // Mutação: não conferir o eco.
  it("7. a janela que voltou é outra: '—' com as duas", async () => {
    faixas = async () => resposta({ desde: "2026-11-24" });
    render(tela());
    await comMotivo(/2026-11-24 a 2026-11-30.*2026-11-01 a 2026-11-30/);
    tudoCom(/2026-11-24 a 2026-11-30.*2026-11-01 a 2026-11-30/);
  });

  // Mutação: mostrar a faixa maior que o Leads, ou o Total somar a linha sem número.
  it("9. leituras em momentos diferentes: '—' na linha e no Total; as outras seguem", async () => {
    const f = (ab: number) => ({ ab, c: 0, d: 0 });
    const itemDe = (adId: string, ab: number) => ({ adId, todos: f(ab), hot: f(ab), cold: f(0) });
    faixas = async () => resposta({ porAnuncio: { itens: [itemDe(B1, 4), itemDe(A1, 2), itemDe(PX, 1)], respostas: 7, casadas: 7, semLinha: 0 } });
    render(tela());
    await comMotivo(MOTIVO_MOMENTOS);
    expect(valores(linhaDe(LP_B))).toEqual(["3", "—", "—", "—"]);
    expect(titulos(linhaDe(LP_B))).toEqual([MOTIVO_MOMENTOS, MOTIVO_MOMENTOS, MOTIVO_MOMENTOS]);
    expect(valores(linhaDe(LP_A))).toEqual(["6", "2", "0", "0"]);
    expect(titulos(linhaDe(LP_C))[0]).toBe(MOTIVO_PIXEL); // 8 antes do 9
    expect(valores(total())).toEqual(["17", "—", "—", "—"]);
  });
});

describe("Story 18.112 — a ordem das leituras, a janela e o Atualizar", () => {
  const portao = () => {
    let abrir!: () => void;
    const espera = new Promise<void>((r) => (abrir = r));
    return { abrir, espera };
  };
  const umPouco = () => new Promise((r) => setTimeout(r, 50));

  // AC9. Mutação: `enabled` sem esperar o papel. Sem planilha vinculada, a leitura dos
  // leads já está ok, e só o papel segura o pedido do convidado.
  it("enquanto não se sabe se é convidado, nenhum pedido", async () => {
    papel = "guest";
    banco.funnel_spreadsheets = [];
    const p = portao();
    antesDoPapel = p.espera;
    render(tela());
    await waitFor(() => expect(linhaDe(LP_A)).toBeTruthy(), { timeout: 10_000 });
    await umPouco();
    expect(pedidosDeFaixas()).toEqual([]);
    expect(titulos(linhaDe(LP_A))).toEqual([null, null, null]);
    p.abrir();
    await comMotivo(MOTIVO_PLANILHA);
    expect(pedidosDeFaixas()).toEqual([]);
  });

  // Os criativos vêm da Meta e demoram mais que as faixas. Mutação: o estado do
  // cabeçalho sem `lpPorAnuncio` nas dependências → todo mundo "fora da tabela".
  it("faixas antes dos anúncios: o cabeçalho conta as pessoas fora da tabela que chegou depois", async () => {
    const p = portao();
    antesDosCriativos = p.espera;
    render(tela());
    await waitFor(() => expect(pedidosDeFaixas()).toHaveLength(1), { timeout: 10_000 });
    await umPouco();
    p.abrir();
    await pronta();
    expect(tituloDoCabecalho("Faixa C")).toMatch(/(^|\D)1 pessoa com faixa tem o primeiro cadastro num anúncio/);
  });

  // Mutação: a etapa fora da queryKey → a outra etapa mostra as faixas desta.
  it("outra etapa com as mesmas planilhas: pedido próprio", async () => {
    const { rerender } = render(tela());
    await pronta();
    faixas = async () => { throw erro(500, "desta etapa"); };
    rerender(tela({ stageId: OUTRA_ETAPA }));
    await comMotivo(/desta etapa/);
    expect(pedidosDeFaixas()).toHaveLength(2);
  });

  // Mutação: `enabled` sem esperar as abas.
  it("as faixas só são pedidas depois de todas as abas", async () => {
    const p = portao();
    const normal = lerAba;
    lerAba = async (id) => { if (id === "leads2") await p.espera; return normal(id); };
    render(tela());
    await waitFor(() => expect(pedidos).toContain("fim:leads1"), { timeout: 10_000 });
    await umPouco();
    expect(pedidosDeFaixas()).toEqual([]);
    p.abrir();
    await pronta();
    expect(pedidos.indexOf("faixas:30:2026-11-30")).toBeGreaterThan(pedidos.indexOf("fim:leads2"));
  });

  // Mutações: a `versao` das abas fora da queryKey (o Atualizar não traz a faixa
  // nova); o `enabled` sem o `isFetching` (o pedido sai com uma aba ainda lendo).
  it("no Atualizar: relê as abas e só então pede as faixas, uma vez, com o lead novo nas duas colunas", async () => {
    render(tela());
    await pronta();
    pedidos = [];
    abas.set("leads1", { headers: CAB_1, rows: [...LEADS_1, l1("29/11/2026", "p12@exemplo.test", "", B1, "hot")] });
    abas.set("pesq", { headers: abas.get("pesq")!.headers, rows: [...RESPOSTAS, ["p12@exemplo.test", "", "D"]] });
    const p = portao();
    const normal = lerAba;
    lerAba = async (id) => { if (id === "leads2") await p.espera; return normal(id); };
    // Dentro dos 30 s de `staleTime`: só a versão das abas na chave pede de novo.
    vi.setSystemTime(new Date("2026-11-30T12:00:10-03:00"));
    fireEvent.click(screen.getByRole("button", { name: /Atualizar/ }));
    await waitFor(() => expect(pedidos).toContain("fim:leads1"), { timeout: 10_000 });
    await umPouco();
    expect(pedidosDeFaixas()).toEqual([]);
    p.abrir();
    await waitFor(() => expect(valores(linhaDe(LP_B))).toEqual(["4", "1", "0", "1"]), { timeout: 10_000 });
    expect(pedidosDeFaixas()).toEqual(["faixas:30:2026-11-30"]);
    expect(pedidos.indexOf("faixas:30:2026-11-30")).toBeGreaterThan(pedidos.indexOf("fim:leads2"));
  });

  // Mutação: `days` fora da queryKey ou do caminho.
  it("outro período: pedido novo, e as duas colunas na janela nova", async () => {
    const { rerender } = render(tela());
    await pronta();
    rerender(tela({ days: 19 })); // 12 a 30/11
    await waitFor(() => expect(pedidosDeFaixas()).toEqual(["faixas:30:2026-11-30", "faixas:19:2026-11-30"]), { timeout: 10_000 });
    await pronta();
    expect(valores(linhaDe(LP_A))).toEqual(["1", "1", "0", "0"]); // p5
    expect(valores(linhaDe(LP_B))).toEqual(["2", "1", "1", "0"]); // p6 e p7, agora no cadastro do dia 20
  });

  // ── QA REL-001: a tela aberta há mais de 30 s ────────────────
  const chegaUmLead = () => {
    abas.set("leads1", { headers: CAB_1, rows: [...LEADS_1, l1("29/11/2026", "p12@exemplo.test", "", B1, "hot")] });
    abas.set("pesq", { headers: abas.get("pesq")!.headers, rows: [...RESPOSTAS, ["p12@exemplo.test", "", "D"]] });
  };
  /** Tudo o que a linha chegou a mostrar com número nas faixas, sem repetir. */
  const observar = (nome: string) => {
    const vistos = new Set<string>();
    const olhar = () => {
      const tr = linhaDe(nome);
      if (tr && valores(tr)[1] !== "—") vistos.add(valores(tr).join("/"));
    };
    const obs = new MutationObserver(olhar);
    obs.observe(document.body, { childList: true, subtree: true, characterData: true });
    return { vistos, parar: () => obs.disconnect() };
  };

  // O caso do QA. Mutações: pedir as faixas sem reler as abas; reler sem segurar o pedido.
  it("outro período 10 minutos depois: relê as abas, e só então pede as faixas, uma vez", async () => {
    const { rerender } = render(tela());
    await pronta();
    chegaUmLead();
    pedidos = [];
    vi.setSystemTime(new Date("2026-11-30T12:10:00-03:00"));
    const p = portao();
    const normal = lerAba;
    lerAba = async (id) => { if (id === "leads2") await p.espera; return normal(id); };
    rerender(tela({ days: 19 }));
    const { vistos, parar } = observar(LP_B);
    await waitFor(() => expect(pedidos).toContain("fim:leads1"), { timeout: 10_000 });
    await umPouco();
    expect(pedidosDeFaixas()).toEqual([]);
    expect(valores(linhaDe(LP_B)).slice(1)).toEqual(["—", "—", "—"]);
    expect(titulos(linhaDe(LP_B))).toEqual([null, null, null]); // carregando, e não um erro
    p.abrir();
    await waitFor(() => expect(valores(linhaDe(LP_B))).toEqual(["3", "1", "1", "1"]), { timeout: 10_000 });
    await umPouco();
    parar();
    expect([...vistos]).toEqual(["3/1/1/1"]);
    expect(pedidos).toEqual(["aba:leads1", "aba:leads2", "fim:leads1", "fim:leads2", "faixas:19:2026-11-30"]);
  });

  // Mutação: reler em toda troca, mesmo com as abas recém-lidas.
  it("outro período logo em seguida: não relê as abas; de volta ao primeiro, nem pede de novo", async () => {
    const { rerender } = render(tela());
    await pronta();
    pedidos = [];
    vi.setSystemTime(new Date("2026-11-30T12:00:29-03:00"));
    rerender(tela({ days: 19 }));
    await waitFor(() => expect(valores(linhaDe(LP_A))).toEqual(["1", "1", "0", "0"]), { timeout: 10_000 });
    rerender(tela());
    await waitFor(() => expect(valores(linhaDe(LP_A))).toEqual(["6", "2", "2", "1"]), { timeout: 10_000 });
    await umPouco();
    expect(pedidos).toEqual(["faixas:19:2026-11-30"]);
  });

  // Mutações: o pedido das faixas com validade própria; reler por idade, sem pedido a fazer.
  it("a tela parada, ou só com um filtro, 10 minutos depois: nada é relido, e o par na tela é o mesmo", async () => {
    const { rerender } = render(tela());
    await pronta();
    chegaUmLead();
    pedidos = [];
    vi.setSystemTime(new Date("2026-11-30T12:10:00-03:00"));
    rerender(tela());
    fireEvent.click(screen.getByRole("button", { name: /Hot/ }));
    await umPouco();
    expect(valores(linhaDe(LP_B))).toEqual(["3", "1", "0", "0"]);
    expect(pedidos).toEqual([]);
  });

  // Mutação: a idade pela aba mais nova.
  it("outra parte da tela releu UMA das abas: as outras são relidas antes do pedido", async () => {
    render(tela());
    await pronta();
    chegaUmLead();
    pedidos = [];
    vi.setSystemTime(new Date("2026-11-30T12:10:00-03:00"));
    await client.refetchQueries({ queryKey: ["google-sheets-data", "leads2"] });
    await waitFor(() => expect(valores(linhaDe(LP_B))).toEqual(["4", "1", "0", "1"]), { timeout: 10_000 });
    await umPouco();
    expect(pedidosDeFaixas()).toHaveLength(1);
    expect(pedidos.at(-1)).toBe("faixas:30:2026-11-30");
    expect(pedidos.filter((x) => x === "aba:leads1")).toHaveLength(1);
  });

  // Mutação: contar a idade só pela hora de cada aba → com uma aba lenta, relê para sempre.
  it("uma aba que leva mais de 30 s: uma releitura, um pedido, sem laço", async () => {
    const { rerender } = render(tela());
    await pronta();
    pedidos = [];
    vi.setSystemTime(new Date("2026-11-30T12:10:00-03:00"));
    const normal = lerAba;
    lerAba = async (id) => {
      const dados = await normal(id);
      if (id === "leads2") {
        await umPouco();
        vi.setSystemTime(Date.now() + 40_000);
      }
      return dados;
    };
    rerender(tela({ days: 19 }));
    await waitFor(() => expect(pedidosDeFaixas()).toHaveLength(1), { timeout: 10_000 });
    await pronta();
    await new Promise((r) => setTimeout(r, 300));
    expect(pedidos).toEqual(["aba:leads1", "aba:leads2", "fim:leads1", "fim:leads2", "faixas:19:2026-11-30"]);
  });

  it("a releitura falhou: '—' com o motivo da planilha, sem pedido e sem tentar em laço; o Atualizar traz de volta", async () => {
    const { rerender } = render(tela());
    await pronta();
    const boa = abas.get("leads2")!;
    abas.delete("leads2");
    pedidos = [];
    vi.setSystemTime(new Date("2026-11-30T12:10:00-03:00"));
    rerender(tela({ days: 19 }));
    await comMotivo(MOTIVO_PLANILHA);
    tudoCom(MOTIVO_PLANILHA);
    await new Promise((r) => setTimeout(r, 300));
    expect(pedidos).toEqual(["aba:leads1", "aba:leads2", "fim:leads1"]);
    abas.set("leads2", boa);
    fireEvent.click(screen.getByRole("button", { name: /Atualizar/ }));
    await waitFor(() => expect(valores(linhaDe(LP_A))).toEqual(["1", "1", "0", "0"]), { timeout: 10_000 });
    expect(pedidosDeFaixas()).toHaveLength(1);
  });

  // QA Q20 e Q21. Mutações: a `sales` fora da espera, da versão, da idade ou da releitura.
  it("sem planilha `leads`: a `sales` também é relida antes do pedido, no período e no Atualizar", async () => {
    banco.funnel_spreadsheets = [planilha("leads1", "sales", MAPA_1, "2026-11-01")];
    const { rerender } = render(tela());
    await pronta();
    chegaUmLead();
    pedidos = [];
    vi.setSystemTime(new Date("2026-11-30T12:10:00-03:00"));
    rerender(tela({ days: 19 }));
    await waitFor(() => expect(valores(linhaDe(LP_B))).toEqual(["3", "1", "1", "1"]), { timeout: 10_000 });
    await umPouco();
    expect(pedidos).toEqual(["aba:leads1", "fim:leads1", "faixas:19:2026-11-30"]);

    // No Atualizar a listagem chega antes: só a espera pela `sales` segura o pedido.
    abas.set("leads1", { headers: CAB_1, rows: LEADS_1 });
    pedidos = [];
    const p = portao();
    const normal = lerAba;
    lerAba = async (id) => { await p.espera; return normal(id); };
    vi.setSystemTime(new Date("2026-11-30T12:10:10-03:00"));
    fireEvent.click(screen.getByRole("button", { name: /Atualizar/ }));
    await waitFor(() => expect(pedidos).toEqual(["aba:leads1"]), { timeout: 10_000 });
    await umPouco();
    expect(pedidos).toEqual(["aba:leads1"]);
    p.abrir();
    await waitFor(() => expect(valores(linhaDe(LP_B))).toEqual(["2", "1", "1", "0"]), { timeout: 10_000 });
    expect(pedidos).toEqual(["aba:leads1", "fim:leads1", "faixas:19:2026-11-30"]);

    // De volta ao foco 2 minutos depois, a listagem ainda vale: só a versão da `sales` muda.
    chegaUmLead();
    pedidos = [];
    vi.setSystemTime(new Date("2026-11-30T12:12:10-03:00"));
    act(() => { focusManager.setFocused(false); focusManager.setFocused(true); });
    await waitFor(() => expect(valores(linhaDe(LP_B))).toEqual(["3", "1", "1", "1"]), { timeout: 10_000 });
    expect(pedidos).toEqual(["aba:leads1", "fim:leads1", "faixas:19:2026-11-30"]);
  });

  // Mutação: reler só as abas. A API lê a lista de planilhas a cada pedido.
  it("outra pessoa vinculou uma planilha: a troca de período relê a listagem, e as duas colunas a contam", async () => {
    const { rerender } = render(tela());
    await pronta();
    abas.set("leads3", { headers: CAB_1, rows: [l1("29/11/2026", "p12@exemplo.test", "", B1, "hot")] });
    abas.set("pesq", { headers: abas.get("pesq")!.headers, rows: [...RESPOSTAS, ["p12@exemplo.test", "", "D"]] });
    banco.funnel_spreadsheets = [...banco.funnel_spreadsheets!, planilha("leads3", "leads", MAPA_1, "2026-11-03")];
    pedidos = [];
    vi.setSystemTime(new Date("2026-11-30T12:02:00-03:00"));
    rerender(tela({ days: 19 }));
    const { vistos, parar } = observar(LP_B);
    await waitFor(() => expect(valores(linhaDe(LP_B))).toEqual(["3", "1", "1", "1"]), { timeout: 10_000 });
    await umPouco();
    parar();
    expect([...vistos]).toEqual(["3/1/1/1"]);
    expect(pedidosDeFaixas()).toHaveLength(1);
  });

  // Mutação: guardar pelo prazo padrão (5 min) → o erro antigo fica na tela, sem pedido novo.
  it("um período fora da tela só fica guardado por 30 s", async () => {
    const { rerender } = render(tela());
    await pronta();
    rerender(tela({ days: 19 }));
    await waitFor(() => expect(pedidosDeFaixas()).toHaveLength(2), { timeout: 10_000 });
    await pronta();
    const guardadas = client.getQueryCache().findAll({ queryKey: ["lead-scoring-faixas-por-lp"], predicate: (q) => !!q.state.data });
    expect(guardadas.map((q) => q.gcTime)).toEqual([30_000, 30_000]);
  });

  // QA Q17. Mutação: a listagem fora da versão.
  it("só a listagem mudou (outra coluna mapeada, as mesmas abas): as faixas são pedidas de novo", async () => {
    render(tela());
    await pronta();
    pedidos = [];
    // Sem o telefone, p6 deixa de casar. As abas e os ids são os mesmos.
    banco.funnel_spreadsheets = [planilha("leads1", "leads", { ...MAPA_1, phone: "" }, "2026-11-01"), planilha("leads2", "leads", MAPA_2, "2026-11-02")];
    vi.setSystemTime(new Date("2026-11-30T12:00:10-03:00"));
    await client.invalidateQueries({ queryKey: ["funnel-spreadsheets"] });
    await waitFor(() => expect(valores(linhaDe(LP_B))).toEqual(["3", "0", "0", "0"]), { timeout: 10_000 });
    expect(pedidos).toEqual(["faixas:30:2026-11-30"]);
  });

  // QA Q18 e Q19. Mutações: a listagem fora da espera; fora da falha.
  it("no Atualizar, a listagem por último: o pedido espera; se ela falha, '—' com o motivo e nenhum pedido", async () => {
    render(tela());
    await pronta();
    pedidos = [];
    const p = portao();
    const normal = listar;
    listar = async () => { await p.espera; return normal(); };
    vi.setSystemTime(new Date("2026-11-30T12:00:10-03:00"));
    const atualizar = () => fireEvent.click(screen.getByRole("button", { name: /Atualizar|Atualizando/ }));
    atualizar();
    await waitFor(() => expect(pedidos).toEqual(expect.arrayContaining(["fim:leads1", "fim:leads2"])), { timeout: 10_000 });
    await umPouco();
    expect(pedidosDeFaixas()).toEqual([]);
    p.abrir();
    await waitFor(() => expect(pedidosDeFaixas()).toHaveLength(1), { timeout: 10_000 });
    await pronta();
    await waitFor(() => expect(screen.getByRole("button", { name: "Atualizar" })).toBeTruthy());

    listar = async () => { throw erro(500, "banco fora do ar"); };
    atualizar();
    await comMotivo(MOTIVO_PLANILHA);
    tudoCom(MOTIVO_PLANILHA);
    await umPouco();
    expect(pedidosDeFaixas()).toHaveLength(1);
  });

  // QA Q22 e Q36. Mutação: `refetchOnWindowFocus` ou `refetchOnReconnect` no padrão → um
  // pedido em paralelo com as abas, e outro depois delas.
  it.each([
    ["a janela volta ao foco", () => { focusManager.setFocused(false); focusManager.setFocused(true); }],
    ["a conexão volta", () => { onlineManager.setOnline(false); onlineManager.setOnline(true); }],
  ])("%s 10 minutos depois: as abas, e só então um pedido", async (_caso, voltar) => {
    render(tela());
    await pronta();
    chegaUmLead();
    pedidos = [];
    vi.setSystemTime(new Date("2026-11-30T12:10:00-03:00"));
    act(voltar);
    await waitFor(() => expect(valores(linhaDe(LP_B))).toEqual(["4", "1", "0", "1"]), { timeout: 10_000 });
    await umPouco();
    expect(pedidos).toEqual(["aba:leads1", "aba:leads2", "fim:leads1", "fim:leads2", "faixas:30:2026-11-30"]);
  });

  // QA Q25: a aba Meta Ads TESTE chama o hook sem a opção. Mutação: ligada por padrão.
  it("quem não pede as faixas não faz o pedido nem relê as abas", async () => {
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result, rerender } = renderHook(({ days }) => useLpPerformanceData({ projectId: P, funnelId: F, stageId: S, days }), {
      wrapper, initialProps: { days: 30 },
    });
    await waitFor(() => expect(result.current.lps.find((l) => l.lpKey === LP_A)?.leads).toBe(6), { timeout: 10_000 });
    vi.setSystemTime(new Date("2026-11-30T12:10:00-03:00"));
    pedidos = [];
    rerender({ days: 19 });
    await waitFor(() => expect(result.current.lps.find((l) => l.lpKey === LP_A)?.leads).toBe(1), { timeout: 10_000 });
    await umPouco();
    expect(pedidos).toEqual([]);
    expect(result.current.faixasDosLeads).toBeUndefined();
  });

  // QA REL-002. Mutação: salvar sem invalidar as faixas.
  it("salvar o Lead Scoring e voltar em menos de 30 s: as faixas da configuração nova", async () => {
    const schema = banco.stage_lead_scoring_schemas;
    banco.stage_lead_scoring_schemas = [];
    const { unmount } = render(tela());
    await comMotivo(/^Conecte a pesquisa/);
    unmount(); // a aba Lead Scoring é outra: a tabela sai da tela
    const porDia = (etapa: string) => ["lead-scoring-faixas-por-dia", P, F, etapa, 30, "2026-11-30"];
    client.setQueryData(porDia(S), {});
    client.setQueryData(porDia(OUTRA_ETAPA), {});
    salvar = () => { banco.stage_lead_scoring_schemas = schema; return {}; };
    vi.setSystemTime(new Date("2026-11-30T12:00:10-03:00"));
    const { result, unmount: sair } = renderHook(() => useSaveLeadScoring(P, F, S), {
      wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
    await act(() => result.current.mutateAsync({ surveyId: SURVEY, schemaJson: {} }));
    sair();
    expect(client.getQueryState(porDia(S))?.isInvalidated).toBe(true);
    expect(client.getQueryState(porDia(OUTRA_ETAPA))?.isInvalidated).toBe(false);
    pedidos = [];
    render(tela());
    await pronta();
    expect(valores(linhaDe(LP_A))).toEqual(["6", "2", "2", "1"]);
    expect(pedidos).toEqual(["faixas:30:2026-11-30"]);
  });

  // Mutações: `hoje` fora das dependências da contagem (o Leads fica em ontem);
  // o `ate` do pedido por outro relógio; o `ate` fora da queryKey.
  // Com as abas lidas há menos de 30 s nada é relido, e só o `hoje` refaz a contagem.
  it.each([
    ["aberta desde o meio-dia", "2026-11-30T12:00:00-03:00"],
    ["aberta 15 s antes", "2026-11-30T23:59:50-03:00"],
  ])("virada do dia com a tela %s: os leads e as faixas com o mesmo hoje", async (_caso, abertura) => {
    vi.setSystemTime(new Date(abertura));
    abas.set("leads1", { headers: CAB_1, rows: [...LEADS_1, l1("01/12/2026", "p12@exemplo.test", "", B1, "hot")] });
    abas.set("pesq", { headers: abas.get("pesq")!.headers, rows: [...RESPOSTAS, ["p12@exemplo.test", "", "D"]] });
    const { rerender } = render(tela());
    await pronta();
    expect(valores(linhaDe(LP_B))).toEqual(["3", "1", "0", "0"]);
    expect(tituloDoCabecalho("Faixa C")).toMatch(/1 pessoa com faixa tem o primeiro cadastro/);
    vi.setSystemTime(new Date("2026-12-01T00:00:05-03:00"));
    rerender(tela());
    await waitFor(() => expect(pedidosDeFaixas()).toEqual(["faixas:30:2026-11-30", "faixas:30:2026-12-01"]), { timeout: 10_000 });
    await pronta();
    // Entra o lead de 01/12 (p12, D). O de 01/11 saiu da janela, então o primeiro cadastro de p9 é o da LP B.
    expect(valores(linhaDe(LP_B))).toEqual(["4", "2", "0", "1"]);
    expect(tituloDoCabecalho("Faixa C")).not.toMatch(/primeiro cadastro num anúncio que não está/);
  });
});

describe("Story 18.112 — a tabela recalcula quando só o estado muda", () => {
  // Mutações: tirar o estado (ou o Total das faixas) das dependências dos `useMemo`.
  it("com as MESMAS linhas: carregando → número → motivo, na linha e no Total", () => {
    const linhas = [
      {
        lpName: LP_A, lpKey: LP_A, url: `https://${LP_A}`, investimento: 1, cliques: 1, impressoes: 1, conversoes: 1, lpViews: 1,
        leads: 4, leadsFonte: "planilha", faixasDosLeads: { ab: 2, c: 1, d: 0 },
      } satisfies LpRow,
    ];
    type Estado = Parameters<typeof LpPerformanceTable>[0]["faixasDosLeads"];
    const tabela = (estado: Estado, stageType: "free" | "paid" = "free") => (
      <LpPerformanceTable rows={linhas} stageType={stageType} faixasDosLeads={estado} />
    );
    const { rerender } = render(tabela({ tipo: "carregando" }));
    expect([valores(linhaDe(LP_A)), valores(total())]).toEqual([["4", "—", "—", "—"], ["4", "—", "—", "—"]]);
    rerender(tabela({ tipo: "ok", semLinha: 0, foraDaTabela: 0 }));
    expect([valores(linhaDe(LP_A)), valores(total())]).toEqual([["4", "2", "1", "0"], ["4", "2", "1", "0"]]);
    expect(titulos(total())[0]).toBe("2 de 4 leads do Total (50%)");
    rerender(tabela({ tipo: "sem", motivo: "motivo" }));
    expect([valores(linhaDe(LP_A)), valores(total())]).toEqual([["4", "—", "—", "—"], ["4", "—", "—", "—"]]);
    // Sem a prop (Meta Ads TESTE) ou na Paga, as colunas não existem.
    rerender(tabela(undefined));
    expect(cabecalhos().filter((c) => c.startsWith("Faixa"))).toEqual([]);
    rerender(tabela({ tipo: "ok", semLinha: 0, foraDaTabela: 0 }, "paid"));
    expect(cabecalhos().filter((c) => c.startsWith("Faixa"))).toEqual([]);
  });
});
