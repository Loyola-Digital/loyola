/**
 * Story 18.108 — visitantes da LP (Plausible) para a Tx Conv. Consolidada.
 *
 *  (a) `decidirFonteDasVisitas`: Plausible manda; só GA4 → `ga4_pendente`;
 *      nada → `sem_fonte`; sem instância → `erro`; sem filtro → `sem_filtro`.
 *  (b) parsers da série (v2 `time:day`, v1 `timeseries`) e o recorte na janela.
 *  (c) `visitantesDaLp`: o período vem de consulta PRÓPRIA (nunca a soma dos
 *      dias), com o filtro de página; v2 → v1; erro vira exceção, nunca 0.
 *  (d) a rota, com banco falso por tabela e o `fetch` do Plausible simulado:
 *      janela ecoada, precedência, cache só no sucesso, chave com o filtro.
 *  (e) o contrato.
 *
 * O payload simulado segue a documentação do Plausible (v2 `/api/v2/query`,
 * v1 `/api/v1/stats/timeseries`); o real da T0 entra quando a leitura em
 * produção for feita (Dev Agent Record).
 */
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Fastify from "fastify";
import { getTableName } from "drizzle-orm";
import {
  decidirFonteDasVisitas,
  porDiaNaJanela,
  type RespostaVisitasDaLp,
} from "../utils/visitas-da-lp.js";
import {
  PlausibleErro,
  serieDeVisitantesV1,
  serieDeVisitantesV2,
  visitantesDaLp,
} from "../services/plausible.js";
import { encryptGa4Secret } from "../services/ga4.js";
import { invalidarAnalyticsDoProjeto } from "../services/analytics-cache.js";

const ler = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

// A chave do Plausible é guardada cifrada (AES-256-GCM, `ENCRYPTION_KEY`). Chave
// de teste fixa, restaurada no fim (sem gravar a string "undefined").
const CHAVE_ORIGINAL = process.env.ENCRYPTION_KEY;
process.env.ENCRYPTION_KEY = "ab".repeat(32);
afterAll(() => {
  if (CHAVE_ORIGINAL === undefined) delete process.env.ENCRYPTION_KEY;
  else process.env.ENCRYPTION_KEY = CHAVE_ORIGINAL;
});

const CREDS = { baseUrl: "https://plausible.exemplo", apiKey: "chave-de-teste" };

type Chamada = { url: string; body: Record<string, unknown> | null };

/** `fetch` simulado: responde pela forma do pedido e guarda o que foi pedido. */
function plausibleFalso(responder: (c: Chamada) => { status: number; body: unknown }) {
  const chamadas: Chamada[] = [];
  const fn = vi.fn(async (url: string, init?: { body?: string }) => {
    const c: Chamada = { url: String(url), body: init?.body ? JSON.parse(init.body) : null };
    chamadas.push(c);
    const r = responder(c);
    return new Response(typeof r.body === "string" ? r.body : JSON.stringify(r.body), { status: r.status });
  });
  vi.stubGlobal("fetch", fn);
  return chamadas;
}

/** v2: série por dia com `time:day`; período sem dimensão. */
const v2Ok = (serie: Record<string, number>, periodo: number) => (c: Chamada) => {
  const dims = (c.body?.dimensions as string[] | undefined) ?? [];
  if (dims.includes("time:day")) {
    return { status: 200, body: { results: Object.entries(serie).map(([dia, v]) => ({ dimensions: [dia], metrics: [v] })) } };
  }
  return { status: 200, body: { results: [{ dimensions: [], metrics: [periodo] }] } };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("(a) decidirFonteDasVisitas — qual fonte, ou por que nenhuma", () => {
  const base = { temSitePlausible: true, temInstanciaPlausible: true, temGa4: false, filtro: "dg-pg06" };

  it("site do Plausible + instância + filtro → Plausible com o filtro aparado", () => {
    expect(decidirFonteDasVisitas({ ...base, filtro: "  dg-pg06 " })).toEqual({ tipo: "plausible", filtro: "dg-pg06" });
  });
  it("o Plausible manda mesmo com GA4 no projeto (precedência da aba Analytics)", () => {
    expect(decidirFonteDasVisitas({ ...base, temGa4: true })).toEqual({ tipo: "plausible", filtro: "dg-pg06" });
  });
  it("sem site do Plausible e com GA4 → ga4_pendente (o projeto TEM fonte; não é sem_fonte)", () => {
    expect(decidirFonteDasVisitas({ ...base, temSitePlausible: false, temGa4: true })).toEqual({ tipo: "motivo", motivo: "ga4_pendente" });
  });
  it("sem site do Plausible e sem GA4 → sem_fonte", () => {
    expect(decidirFonteDasVisitas({ ...base, temSitePlausible: false })).toEqual({ tipo: "motivo", motivo: "sem_fonte" });
  });
  it("site escolhido mas sem a instância global → erro com o que arrumar", () => {
    const r = decidirFonteDasVisitas({ ...base, temInstanciaPlausible: false });
    expect(r).toMatchObject({ tipo: "motivo", motivo: "erro" });
    expect(r.tipo === "motivo" && r.erro).toMatch(/não está configurado/);
  });
  it("sem filtro de página (vazio ou só espaço) → sem_filtro: nunca o site inteiro", () => {
    expect(decidirFonteDasVisitas({ ...base, filtro: null })).toEqual({ tipo: "motivo", motivo: "sem_filtro" });
    expect(decidirFonteDasVisitas({ ...base, filtro: "   " })).toEqual({ tipo: "motivo", motivo: "sem_filtro" });
  });
});

describe("(b) a série por dia e o recorte na janela", () => {
  it("v2: `time:day` → dia → visitantes; dia zerado e data inválida ficam fora", () => {
    const m = serieDeVisitantesV2([
      { dimensions: ["2026-12-01"], metrics: [53] },
      { dimensions: ["2026-12-02"], metrics: [0] },
      { dimensions: ["lixo"], metrics: [9] },
      { dimensions: ["2026-12-03 00:00:00"], metrics: [367] },
    ]);
    expect([...m]).toEqual([["2026-12-01", 53], ["2026-12-03", 367]]);
  });
  it("v1: `{ date, visitors }` → o mesmo mapa", () => {
    const m = serieDeVisitantesV1([{ date: "2026-12-01", visitors: 53 }, { date: "2026-12-02", visitors: 0 }, { date: "2026-12-04", visitors: "189" }]);
    expect([...m]).toEqual([["2026-12-01", 53], ["2026-12-04", 189]]);
  });
  it("porDiaNaJanela: só a janela, em ordem crescente", () => {
    const m = new Map([["2026-12-04", 4], ["2026-11-30", 1], ["2026-12-01", 2], ["2026-12-05", 9]]);
    expect(porDiaNaJanela(m, { desde: "2026-12-01", ate: "2026-12-04" })).toEqual([
      { dia: "2026-12-01", visitantes: 2 },
      { dia: "2026-12-04", visitantes: 4 },
    ]);
  });
});

describe("(c) visitantesDaLp — dias e período, do Plausible", () => {
  it("v2: o período é a consulta sem dimensão, NÃO a soma dos dias (mesmo visitante em dois dias)", async () => {
    const chamadas = plausibleFalso(v2Ok({ "2026-12-01": 10, "2026-12-02": 10 }, 15));
    const r = await visitantesDaLp(CREDS, "lps.exemplo.com", "2026-12-01", "2026-12-04", "dg-pg06");
    expect(r.apiVersion).toBe("v2");
    expect([...r.porDia]).toEqual([["2026-12-01", 10], ["2026-12-02", 10]]);
    expect(r.periodo).toBe(15); // a soma daria 20
    // As duas consultas levam o filtro de página e a janela pedida.
    expect(chamadas).toHaveLength(2);
    for (const c of chamadas) {
      expect(c.url).toBe("https://plausible.exemplo/api/v2/query");
      expect(c.body).toMatchObject({
        site_id: "lps.exemplo.com",
        metrics: ["visitors"],
        date_range: ["2026-12-01", "2026-12-04"],
        filters: [["contains", "event:page", ["dg-pg06"]]],
      });
    }
  });

  it("payload REAL da T0 (dg-pg06, 01–04/12/2026, v2, fuso -03:00): dias somam 4343, o período é 4318", async () => {
    // Gravado da instância do time em 04/12/2026 (só agregados; a etapa ainda
    // sem filtro, então é o site inteiro). A soma dos dias passa o período em
    // 25 visitantes — quem voltou em outro dia —, o caso do AC9(a) com dado real.
    const SERIE = {"results":[{"metrics":[915],"dimensions":["2026-12-01"]},{"metrics":[1326],"dimensions":["2026-12-02"]},{"metrics":[709],"dimensions":["2026-12-03"]},{"metrics":[1393],"dimensions":["2026-12-04"]}],"meta":{},"query":{"site_id":"lps.danilogato.com.br","metrics":["visitors"],"date_range":["2026-12-01T00:00:00-03:00","2026-12-04T23:59:59-03:00"],"filters":[],"dimensions":["time:day"],"order_by":[["time:day","asc"],["visitors","desc"]],"include":{},"pagination":{"offset":0,"limit":10000}}};
    const PERIODO = {"results":[{"metrics":[4318],"dimensions":[]}],"meta":{},"query":{"site_id":"lps.danilogato.com.br","metrics":["visitors"],"date_range":["2026-12-01T00:00:00-03:00","2026-12-04T23:59:59-03:00"],"filters":[],"dimensions":[],"order_by":[["visitors","desc"]],"include":{},"pagination":{"offset":0,"limit":10000}}};
    plausibleFalso((c) => ({ status: 200, body: ((c.body?.dimensions as string[]) ?? []).length ? SERIE : PERIODO }));
    const r = await visitantesDaLp(CREDS, "lps.danilogato.com.br", "2026-12-01", "2026-12-04", "dg-pg06-captura");
    expect([...r.porDia]).toEqual([["2026-12-01", 915], ["2026-12-02", 1326], ["2026-12-03", 709], ["2026-12-04", 1393]]);
    expect(r.periodo).toBe(4318);
    expect([...r.porDia.values()].reduce((a, b) => a + b, 0)).toBe(4343);
  });

  it("v2 sem linha de período (sem tráfego) → período 0, sem inventar", async () => {
    plausibleFalso((c) =>
      ((c.body?.dimensions as string[]) ?? []).length ? { status: 200, body: { results: [] } } : { status: 200, body: { results: [] } },
    );
    const r = await visitantesDaLp(CREDS, "s", "2026-12-01", "2026-12-04", "f");
    expect(r.periodo).toBe(0);
    expect(r.porDia.size).toBe(0);
  });

  it("instância antiga (v2 404) → v1: timeseries por dia + aggregate do período, com o filtro glob", async () => {
    const chamadas = plausibleFalso((c) => {
      if (c.url.includes("/api/v2/")) return { status: 404, body: "not found" };
      if (c.url.includes("/stats/timeseries")) {
        return { status: 200, body: { results: [{ date: "2026-12-01", visitors: 7 }, { date: "2026-12-02", visitors: 5 }] } };
      }
      return { status: 200, body: { results: { visitors: { value: 11 } } } };
    });
    const r = await visitantesDaLp(CREDS, "s", "2026-12-01", "2026-12-04", "dg-pg06");
    expect(r.apiVersion).toBe("v1");
    expect([...r.porDia]).toEqual([["2026-12-01", 7], ["2026-12-02", 5]]);
    expect(r.periodo).toBe(11);
    const serie = chamadas.find((c) => c.url.includes("/stats/timeseries"))!;
    expect(serie.url).toContain("interval=date");
    expect(serie.url).toContain("date=2026-12-01,2026-12-04");
    expect(decodeURIComponent(serie.url)).toContain("event:page==*dg-pg06*");
  });

  it("chave recusada (401) → PlausibleErro com a mensagem do Plausible, nunca 0 visitante", async () => {
    plausibleFalso(() => ({ status: 401, body: { error: "Invalid API key or site ID" } }));
    await expect(visitantesDaLp(CREDS, "s", "2026-12-01", "2026-12-04", "f")).rejects.toThrow(PlausibleErro);
    await expect(visitantesDaLp(CREDS, "s", "2026-12-01", "2026-12-04", "f")).rejects.toThrow(/Invalid API key/);
  });
});

// ---------------------------------------------------------------------------
// (d) A rota, com banco falso por tabela.
// ---------------------------------------------------------------------------

const PROJETO = "738cda16-c5be-4268-9c98-92e46c359569";
const FUNIL = "7683cf48-58dc-4123-8720-124c70ea73c1";
const ETAPA = "a4b121bf-17f0-44aa-b3cf-f82b466bf045";
const URL_ROTA = `/api/projects/${PROJETO}/funnels/${FUNIL}/stages/${ETAPA}/visitas-da-lp`;

type Tabelas = Partial<Record<string, Record<string, unknown>[]>>;

/** `select().from(t)…limit()` resolve com as linhas da tabela `t` (o where é simples e fixo na rota). */
function bancoFalso(tabelas: Tabelas) {
  const consultadas: string[] = [];
  const db = {
    select: () => {
      let nome = "";
      const q = {
        from: (t: Parameters<typeof getTableName>[0]) => {
          nome = getTableName(t);
          consultadas.push(nome);
          return q;
        },
        innerJoin: () => q,
        where: () => q,
        limit: async () => tabelas[nome] ?? [],
      };
      return q;
    },
  };
  return { db, consultadas };
}

async function appCom(tabelas: Tabelas) {
  const { default: plausibleRoutes } = await import("../routes/plausible.js");
  const app = Fastify();
  const { db, consultadas } = bancoFalso(tabelas);
  app.decorate("db", db as never);
  app.addHook("onRequest", async (req) => {
    (req as unknown as { userId: string; userRole: string }).userId = "u1";
    (req as unknown as { userId: string; userRole: string }).userRole = "admin";
  });
  await app.register(plausibleRoutes);
  return { app, consultadas };
}

function instancia() {
  const { encrypted, iv } = encryptGa4Secret("chave-de-teste");
  return { baseUrl: "https://plausible.exemplo", apiKeyEncrypted: encrypted, apiKeyIv: iv };
}

const TABELAS_OK: Tabelas = {
  projects: [{ id: PROJETO }],
  funnel_stages: [{ filtro: "dg-pg06", funnelProject: PROJETO }],
  plausible_project_sites: [{ siteId: "lps.exemplo.com" }],
  plausible_config: [instancia()],
};

describe("(d) GET …/visitas-da-lp", () => {
  beforeEach(() => {
    invalidarAnalyticsDoProjeto(PROJETO);
  });

  it("Plausible: ecoa a janela da tabela (days até o `ate` do navegador), dias e período", async () => {
    plausibleFalso(v2Ok({ "2026-12-01": 53, "2026-12-03": 367, "2026-11-20": 99 }, 800));
    const { app } = await appCom(TABELAS_OK);
    const r = await app.inject({ method: "GET", url: `${URL_ROTA}?days=4&ate=2026-12-04` });
    expect(r.statusCode).toBe(200);
    const corpo = r.json() as RespostaVisitasDaLp;
    expect(corpo).toEqual({
      desde: "2026-12-01",
      ate: "2026-12-04",
      fonte: "plausible",
      // O dia fora da janela que o Plausible devolvesse não entra.
      porDia: [
        { dia: "2026-12-01", visitantes: 53 },
        { dia: "2026-12-03", visitantes: 367 },
      ],
      periodo: 800,
    });
    await app.close();
  });

  it("projeto só com GA4 → ga4_pendente, sem chamar o Plausible", async () => {
    const chamadas = plausibleFalso(v2Ok({}, 0));
    const { app } = await appCom({ ...TABELAS_OK, plausible_project_sites: [], ga4_connections: [{ id: "g1" }] });
    const corpo = (await app.inject({ method: "GET", url: `${URL_ROTA}?days=4&ate=2026-12-04` })).json();
    expect(corpo).toMatchObject({ motivo: "ga4_pendente", fonte: null, porDia: [], periodo: null, desde: "2026-12-01" });
    expect(chamadas).toHaveLength(0);
    await app.close();
  });

  it("sem Plausible e sem GA4 → sem_fonte", async () => {
    plausibleFalso(v2Ok({}, 0));
    const { app } = await appCom({ ...TABELAS_OK, plausible_project_sites: [] });
    const corpo = (await app.inject({ method: "GET", url: `${URL_ROTA}?days=4&ate=2026-12-04` })).json();
    expect(corpo.motivo).toBe("sem_fonte");
    await app.close();
  });

  it("etapa sem filtro de página → sem_filtro, sem chamar o Plausible", async () => {
    const chamadas = plausibleFalso(v2Ok({}, 0));
    const { app } = await appCom({ ...TABELAS_OK, funnel_stages: [{ filtro: null, funnelProject: PROJETO }] });
    const corpo = (await app.inject({ method: "GET", url: `${URL_ROTA}?days=4&ate=2026-12-04` })).json();
    expect(corpo.motivo).toBe("sem_filtro");
    expect(chamadas).toHaveLength(0);
    await app.close();
  });

  it("etapa de outro projeto → 404", async () => {
    plausibleFalso(v2Ok({}, 0));
    const { app } = await appCom({ ...TABELAS_OK, funnel_stages: [{ filtro: "x", funnelProject: "outro" }] });
    expect((await app.inject({ method: "GET", url: `${URL_ROTA}?days=4&ate=2026-12-04` })).statusCode).toBe(404);
    await app.close();
  });

  it("erro do Plausible → motivo erro com o texto, e NÃO entra no cache (a próxima tenta de novo)", async () => {
    let falha = true;
    const chamadas = plausibleFalso((c) => (falha ? { status: 401, body: { error: "Invalid API key or site ID" } } : v2Ok({ "2026-12-02": 5 }, 5)(c)));
    const { app } = await appCom(TABELAS_OK);
    const r1 = (await app.inject({ method: "GET", url: `${URL_ROTA}?days=4&ate=2026-12-04` })).json();
    expect(r1).toMatchObject({ motivo: "erro", fonte: "plausible", porDia: [], periodo: null });
    expect(r1.erro).toMatch(/Invalid API key/);
    falha = false;
    const antes = chamadas.length;
    const r2 = (await app.inject({ method: "GET", url: `${URL_ROTA}?days=4&ate=2026-12-04` })).json();
    expect(chamadas.length).toBeGreaterThan(antes);
    expect(r2).toMatchObject({ periodo: 5, porDia: [{ dia: "2026-12-02", visitantes: 5 }] });
    await app.close();
  });

  it("sucesso entra no cache; outro filtro de página não reaproveita o número", async () => {
    const chamadas = plausibleFalso(v2Ok({ "2026-12-02": 5 }, 5));
    const tabelas = { ...TABELAS_OK };
    const { app } = await appCom(tabelas);
    await app.inject({ method: "GET", url: `${URL_ROTA}?days=4&ate=2026-12-04` });
    const depoisDaPrimeira = chamadas.length;
    await app.inject({ method: "GET", url: `${URL_ROTA}?days=4&ate=2026-12-04` });
    expect(chamadas.length).toBe(depoisDaPrimeira); // veio do cache
    tabelas.funnel_stages = [{ filtro: "dg-pg07", funnelProject: PROJETO }];
    await app.inject({ method: "GET", url: `${URL_ROTA}?days=4&ate=2026-12-04` });
    expect(chamadas.length).toBeGreaterThan(depoisDaPrimeira);
    expect(chamadas.at(-1)!.body).toMatchObject({ filters: [["contains", "event:page", ["dg-pg07"]]] });
    await app.close();
  });
});

describe("(e) contrato", () => {
  it("o contrato subiu para 68 com a entrada da 18.108", () => {
    expect(ler("../../../shared/src/contract.ts")).toMatch(/\/\/ v68 \(Story 18\.108[\s\S]*API_CONTRACT_VERSION = (6[8-9]|[7-9]\d)/);
  });
});
