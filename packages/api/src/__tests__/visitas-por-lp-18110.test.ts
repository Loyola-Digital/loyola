/**
 * Story 18.110 — visitantes de cada LP da tabela "Desempenho de Testes de LPs"
 * (Tx Conv. Consolidada por LP), pelo Plausible.
 *
 *  (c) `caminhoDaLpKey`: host fora, barra final/query/fragmento fora, host de
 *      outro site → `fora_do_site`.
 *  (a) caminho EXATO: `/dg-pg06-captura-a` não leva as visitas de `…-ab`.
 *  (b) o conjunto (Total) é consulta própria, nunca a soma das LPs.
 *  (g) parsers v2/v1 do breakdown `event:page`, com o payload REAL da T0.
 *  (d) a rota: os argumentos que chegam ao Plausible, o bloco `paginas` só
 *      quando pedido, precedência da fonte (sem `sem_filtro`), cache e erro.
 *  (e) o contrato 71.
 *
 * Cada caso diz a mutação que o derruba (Dev Agent Record da story).
 */
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Fastify from "fastify";
import { getTableName } from "drizzle-orm";
import {
  caminhoDaLpKey,
  decidirFonteDasPaginas,
  type RespostaVisitasDaLp,
} from "../utils/visitas-da-lp.js";
import {
  PlausibleErro,
  paginasDoBreakdownV1,
  paginasDoBreakdownV2,
  visitantesDosCaminhos,
  visitantesPorPagina,
} from "../services/plausible.js";
import { encryptGa4Secret } from "../services/ga4.js";
import { invalidarAnalyticsDoProjeto } from "../services/analytics-cache.js";

const ler = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

const CHAVE_ORIGINAL = process.env.ENCRYPTION_KEY;
process.env.ENCRYPTION_KEY = "ab".repeat(32);
afterAll(() => {
  if (CHAVE_ORIGINAL === undefined) delete process.env.ENCRYPTION_KEY;
  else process.env.ENCRYPTION_KEY = CHAVE_ORIGINAL;
});

const CREDS = { baseUrl: "https://plausible.exemplo", apiKey: "chave-de-teste" };
const SITE = "lps.danilogato.com.br";

type Chamada = { url: string; body: Record<string, unknown> | null };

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

const dims = (c: Chamada) => (c.body?.dimensions as string[] | undefined) ?? [];
const ehSerieOuPeriodoDaEtapa = (c: Chamada) =>
  JSON.stringify(c.body?.filters ?? []).includes('"contains"');

/**
 * Payload REAL gravado na T0 (09/12/2026, dg-pg06, 11/09–09/12/2026, v2, fuso
 * -03:00), com o código desta story contra a instância do time — só agregados.
 * O site grava os caminhos COM barra final. A soma das LPs (7402) passa o
 * conjunto (6999) em 403 visitantes: quem viu mais de uma LP.
 */
const T0_BREAKDOWN = {"results":[{"metrics":[4130],"dimensions":["/dg-pg06-captura-a/"]},{"metrics":[2141],"dimensions":["/dg-pg06-captura-b/"]},{"metrics":[1131],"dimensions":["/dg-pg06-captura-c/"]}],"meta":{},"query":{"site_id":"lps.danilogato.com.br","metrics":["visitors"],"date_range":["2026-09-11T00:00:00-03:00","2026-12-09T23:59:59-03:00"],"filters":[["is","event:page",["/dg-pg06-captura-a","/dg-pg06-captura-a/","/dg-pg06-captura-b","/dg-pg06-captura-b/","/dg-pg06-captura-c","/dg-pg06-captura-c/"]]],"dimensions":["event:page"],"order_by":[["visitors","desc"]],"include":{},"pagination":{"offset":0,"limit":10000}}};
const T0_CONJUNTO = {"results":[{"metrics":[6999],"dimensions":[]}],"meta":{},"query":{"site_id":"lps.danilogato.com.br","metrics":["visitors"],"date_range":["2026-09-11T00:00:00-03:00","2026-12-09T23:59:59-03:00"],"filters":[["is","event:page",["/dg-pg06-captura-a","/dg-pg06-captura-a/","/dg-pg06-captura-b","/dg-pg06-captura-b/","/dg-pg06-captura-c","/dg-pg06-captura-c/"]]],"dimensions":[],"order_by":[["visitors","desc"]],"include":{},"pagination":{"offset":0,"limit":10000}}};
/** O mesmo filtro pela v1 (`event:page==/a/|/b/|/c/`), gravado na T0 com a janela 11/09–09/12 de antes. */
const T0_V1_BREAKDOWN = {"results":[{"page":"/dg-pg06-captura-a/","visitors":4128,"visits":4286},{"page":"/dg-pg06-captura-b/","visitors":2139,"visits":2201},{"page":"/dg-pg06-captura-c/","visitors":1131,"visits":1168}]};
const T0_V1_CONJUNTO = {"results":{"visitors":{"value":6995}}};

/** v2 com breakdown (`event:page`) e conjunto (sem dimensão). */
const v2Paginas = (porPagina: Record<string, number>, conjunto: number) => (c: Chamada) => {
  if (dims(c).includes("event:page")) {
    return { status: 200, body: { results: Object.entries(porPagina).map(([p, v]) => ({ dimensions: [p], metrics: [v] })) } };
  }
  return { status: 200, body: { results: [{ dimensions: [], metrics: [conjunto] }] } };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("(c) caminhoDaLpKey — do lpKey ao caminho do Plausible (AC2)", () => {
  it("host descartado; o caminho com `/` na frente", () => {
    expect(caminhoDaLpKey(`${SITE}/dg-pg06-captura-a`, SITE)).toEqual({ tipo: "ok", caminho: "/dg-pg06-captura-a" });
  });
  it("barra final, query string e fragmento saem", () => {
    expect(caminhoDaLpKey(`${SITE}/dg-pg06-captura-a/`, SITE)).toEqual({ tipo: "ok", caminho: "/dg-pg06-captura-a" });
    expect(caminhoDaLpKey(`${SITE}/dg-pg06-captura-a?utm_source=meta`, SITE)).toEqual({ tipo: "ok", caminho: "/dg-pg06-captura-a" });
    expect(caminhoDaLpKey(`${SITE}/dg-pg06-captura-a/#ingresso`, SITE)).toEqual({ tipo: "ok", caminho: "/dg-pg06-captura-a" });
  });
  it("só o host → a raiz", () => {
    expect(caminhoDaLpKey(SITE, SITE)).toEqual({ tipo: "ok", caminho: "/" });
  });
  it("host igual a menos de `www.`, maiúsculas e esquema → o mesmo site", () => {
    expect(caminhoDaLpKey(`https://WWW.${SITE}/x`, SITE)).toEqual({ tipo: "ok", caminho: "/x" });
  });
  it("host de outro domínio → fora_do_site com o host", () => {
    expect(caminhoDaLpKey("outra.com.br/dg-pg06-captura-a", SITE)).toEqual({ tipo: "fora_do_site", host: "outra.com.br" });
    // Subdomínio é outro site no Plausible.
    expect(caminhoDaLpKey("danilogato.com.br/dg-pg06-captura-a", SITE)).toMatchObject({ tipo: "fora_do_site" });
  });
});

describe("decidirFonteDasPaginas — a precedência da 18.108, sem o sem_filtro (AC7)", () => {
  const base = { temSitePlausible: true, temInstanciaPlausible: true, temGa4: false };
  it("Plausible manda; só GA4 → ga4_pendente; nada → sem_fonte; sem instância → erro", () => {
    expect(decidirFonteDasPaginas(base)).toEqual({ tipo: "plausible" });
    expect(decidirFonteDasPaginas({ ...base, temGa4: true })).toEqual({ tipo: "plausible" });
    expect(decidirFonteDasPaginas({ ...base, temSitePlausible: false, temGa4: true })).toEqual({ tipo: "motivo", motivo: "ga4_pendente" });
    expect(decidirFonteDasPaginas({ ...base, temSitePlausible: false })).toEqual({ tipo: "motivo", motivo: "sem_fonte" });
    expect(decidirFonteDasPaginas({ ...base, temInstanciaPlausible: false })).toMatchObject({ tipo: "motivo", motivo: "erro" });
  });
});

describe("(a) caminho exato — nunca contains", () => {
  // Mutação M1: casar por `pagina.includes(caminho)` → A leva as 7 da AB (12).
  it("/dg-pg06-captura-a não soma as visitas de /dg-pg06-captura-ab", () => {
    const m = visitantesDosCaminhos(
      ["/dg-pg06-captura-a", "/dg-pg06-captura-ab"],
      new Map([
        ["/dg-pg06-captura-a/", 5],
        ["/dg-pg06-captura-ab/", 7],
        ["/dg-pg06-captura-a/#ingresso", 3],
      ]),
    );
    expect(m.get("/dg-pg06-captura-a")).toBe(5);
    expect(m.get("/dg-pg06-captura-ab")).toBe(7);
  });
  it("as duas grafias do caminho (com e sem barra) contam; caminho sem visita → 0", () => {
    const m = visitantesDosCaminhos(["/a", "/b"], new Map([["/a", 2], ["/a/", 3]]));
    expect(m.get("/a")).toBe(5);
    expect(m.get("/b")).toBe(0);
  });
  it("o filtro mandado ao Plausible é `is` com as grafias exatas, nunca `contains`", async () => {
    const chamadas = plausibleFalso(v2Paginas({ "/dg-pg06-captura-a/": 5 }, 5));
    await visitantesPorPagina(CREDS, SITE, "2026-12-01", "2026-12-04", ["/dg-pg06-captura-a", "/dg-pg06-captura-ab"]);
    expect(chamadas).toHaveLength(2);
    for (const c of chamadas) {
      expect(c.body?.filters).toEqual([
        ["is", "event:page", ["/dg-pg06-captura-a", "/dg-pg06-captura-a/", "/dg-pg06-captura-ab", "/dg-pg06-captura-ab/"]],
      ]);
      expect(c.body).toMatchObject({ site_id: SITE, metrics: ["visitors"], date_range: ["2026-12-01", "2026-12-04"] });
    }
  });
});

describe("(b) o conjunto (Total) é consulta própria", () => {
  // Mutação M2: `conjunto` = soma de `porCaminho` → 20 em vez de 15.
  it("visitante repetido entre A e B: o conjunto é 15, a soma das LPs daria 20", async () => {
    const chamadas = plausibleFalso(v2Paginas({ "/a/": 10, "/b/": 10 }, 15));
    const r = await visitantesPorPagina(CREDS, SITE, "2026-12-01", "2026-12-04", ["/a", "/b"]);
    expect([...r.porCaminho]).toEqual([["/a", 10], ["/b", 10]]);
    expect(r.conjunto).toBe(15);
    expect(chamadas.find((c) => dims(c).length === 0)).toBeDefined();
  });
  it("o conjunto falhou → `{ erro }`, e as linhas ficam com o número", async () => {
    plausibleFalso((c) =>
      dims(c).length === 0 ? { status: 500, body: { error: "timeout no ClickHouse" } } : v2Paginas({ "/a/": 4 }, 0)(c),
    );
    const r = await visitantesPorPagina(CREDS, SITE, "2026-12-01", "2026-12-04", ["/a"]);
    expect(r.porCaminho.get("/a")).toBe(4);
    expect(r.conjunto).toEqual({ erro: "timeout no ClickHouse" });
  });
  it("breakdown recusado → PlausibleErro, nunca 0 visitante", async () => {
    plausibleFalso(() => ({ status: 401, body: { error: "Invalid API key or site ID" } }));
    await expect(visitantesPorPagina(CREDS, SITE, "2026-12-01", "2026-12-04", ["/a"])).rejects.toThrow(PlausibleErro);
  });
});

describe("(g) parsers do breakdown `event:page` com o payload real da T0", () => {
  it("v2 real: as três LPs do dg-pg06 e o conjunto abaixo da soma", async () => {
    plausibleFalso((c) => ({ status: 200, body: dims(c).includes("event:page") ? T0_BREAKDOWN : T0_CONJUNTO }));
    const r = await visitantesPorPagina(CREDS, SITE, "2026-09-11", "2026-12-09", [
      "/dg-pg06-captura-a",
      "/dg-pg06-captura-b",
      "/dg-pg06-captura-c",
    ]);
    expect(r.apiVersion).toBe("v2");
    expect([...r.porCaminho]).toEqual([
      ["/dg-pg06-captura-a", 4130],
      ["/dg-pg06-captura-b", 2141],
      ["/dg-pg06-captura-c", 1131],
    ]);
    expect(r.conjunto).toBe(6999);
    expect(4130 + 2141 + 1131).toBe(7402);
  });
  it("v2: `{ dimensions: [página], metrics: [visitantes] }` → mapa", () => {
    expect([...paginasDoBreakdownV2(T0_BREAKDOWN.results)]).toEqual([
      ["/dg-pg06-captura-a/", 4130],
      ["/dg-pg06-captura-b/", 2141],
      ["/dg-pg06-captura-c/", 1131],
    ]);
  });
  it("v1: `{ page, visitors }` → mapa", () => {
    expect([...paginasDoBreakdownV1(T0_V1_BREAKDOWN.results)]).toEqual([
      ["/dg-pg06-captura-a/", 4128],
      ["/dg-pg06-captura-b/", 2139],
      ["/dg-pg06-captura-c/", 1131],
    ]);
  });
  it("instância antiga (v2 404) → v1 com o filtro `==` em lista (`|`), breakdown e aggregate", async () => {
    const chamadas = plausibleFalso((c) => {
      if (c.url.includes("/api/v2/")) return { status: 404, body: "not found" };
      if (c.url.includes("/stats/breakdown")) return { status: 200, body: T0_V1_BREAKDOWN };
      return { status: 200, body: T0_V1_CONJUNTO };
    });
    const r = await visitantesPorPagina(CREDS, SITE, "2026-09-11", "2026-12-09", ["/dg-pg06-captura-a", "/dg-pg06-captura-b"]);
    expect(r.apiVersion).toBe("v1");
    expect([...r.porCaminho]).toEqual([["/dg-pg06-captura-a", 4128], ["/dg-pg06-captura-b", 2139]]);
    expect(r.conjunto).toBe(6995);
    const filtro = "event:page==/dg-pg06-captura-a|/dg-pg06-captura-a/|/dg-pg06-captura-b|/dg-pg06-captura-b/";
    const v1 = chamadas.filter((c) => c.url.includes("/api/v1/"));
    expect(v1).toHaveLength(2);
    for (const c of v1) {
      expect(decodeURIComponent(c.url)).toContain(`filters=${filtro}`);
      expect(c.url).toContain("date=2026-09-11,2026-12-09");
    }
    expect(v1.find((c) => c.url.includes("/stats/breakdown"))!.url).toContain("property=event:page");
  });
});

// ---------------------------------------------------------------------------
// (d) A rota, com banco falso por tabela (o mesmo da 18.108).
// ---------------------------------------------------------------------------

const PROJETO = "738cda16-c5be-4268-9c98-92e46c359569";
const FUNIL = "7683cf48-58dc-4123-8720-124c70ea73c1";
const ETAPA = "a4b121bf-17f0-44aa-b3cf-f82b466bf045";
const URL_ROTA = `/api/projects/${PROJETO}/funnels/${FUNIL}/stages/${ETAPA}/visitas-da-lp`;
const LP_A = `${SITE}/dg-pg06-captura-a`;
const LP_B = `${SITE}/dg-pg06-captura-b`;
const pedido = (...lpKeys: string[]) =>
  `${URL_ROTA}?days=4&ate=2026-12-04${lpKeys.map((k) => `&paginas=${encodeURIComponent(k)}`).join("")}`;

type Tabelas = Partial<Record<string, Record<string, unknown>[]>>;

function bancoFalso(tabelas: Tabelas) {
  const db = {
    select: () => {
      let nome = "";
      const q = {
        from: (t: Parameters<typeof getTableName>[0]) => {
          nome = getTableName(t);
          return q;
        },
        innerJoin: () => q,
        where: () => q,
        limit: async () => tabelas[nome] ?? [],
      };
      return q;
    },
  };
  return db;
}

async function appCom(tabelas: Tabelas) {
  const { default: plausibleRoutes } = await import("../routes/plausible.js");
  const app = Fastify();
  app.decorate("db", bancoFalso(tabelas) as never);
  app.addHook("onRequest", async (req) => {
    (req as unknown as { userId: string; userRole: string }).userId = "u1";
    (req as unknown as { userId: string; userRole: string }).userRole = "admin";
  });
  await app.register(plausibleRoutes);
  return app;
}

function instancia() {
  const { encrypted, iv } = encryptGa4Secret("chave-de-teste");
  return { baseUrl: "https://plausible.exemplo", apiKeyEncrypted: encrypted, apiKeyIv: iv };
}

const TABELAS_OK: Tabelas = {
  projects: [{ id: PROJETO }],
  funnel_stages: [{ filtro: "dg-pg06-captura", funnelProject: PROJETO }],
  plausible_project_sites: [{ siteId: SITE }],
  plausible_config: [instancia()],
};

/** Responde a série/período da etapa (18.108) e o breakdown/conjunto das LPs (18.110). */
const respostaCompleta = (porPagina: Record<string, number>, conjunto: number) => (c: Chamada) => {
  if (ehSerieOuPeriodoDaEtapa(c)) {
    return dims(c).includes("time:day")
      ? { status: 200, body: { results: [{ dimensions: ["2026-12-02"], metrics: [9] }] } }
      : { status: 200, body: { results: [{ dimensions: [], metrics: [9] }] } };
  }
  return v2Paginas(porPagina, conjunto)(c);
};
const chamadasDasLps = (cs: Chamada[]) => cs.filter((c) => !ehSerieOuPeriodoDaEtapa(c));

describe("(d) GET …/visitas-da-lp com `paginas`", () => {
  beforeEach(() => {
    invalidarAnalyticsDoProjeto(PROJETO);
  });

  // Mutações M3 (filtro da etapa no lugar dos caminhos), M4 (janela errada),
  // M5 (lpKey sem eco) e M6 (`conjunto` = soma) caem aqui.
  it("os caminhos das linhas chegam ao Plausible, na janela da tabela, e cada LP volta com o seu lpKey", async () => {
    const chamadas = plausibleFalso(respostaCompleta({ "/dg-pg06-captura-a/": 10, "/dg-pg06-captura-b/": 10 }, 15));
    const app = await appCom(TABELAS_OK);
    const r = await app.inject({ method: "GET", url: pedido(LP_B, LP_A) });
    expect(r.statusCode).toBe(200);
    const corpo = r.json() as RespostaVisitasDaLp;
    // A parte da Dados diários segue igual (18.108).
    expect(corpo).toMatchObject({ desde: "2026-12-01", ate: "2026-12-04", fonte: "plausible", periodo: 9 });
    expect(corpo.paginas).toEqual({
      site: SITE,
      porPagina: [
        { lpKey: LP_B, caminho: "/dg-pg06-captura-b", visitantes: 10 },
        { lpKey: LP_A, caminho: "/dg-pg06-captura-a", visitantes: 10 },
      ],
      conjunto: 15,
    });
    const lps = chamadasDasLps(chamadas);
    expect(lps).toHaveLength(2);
    for (const c of lps) {
      expect(c.body).toMatchObject({
        site_id: SITE,
        date_range: ["2026-12-01", "2026-12-04"],
        filters: [["is", "event:page", ["/dg-pg06-captura-a", "/dg-pg06-captura-a/", "/dg-pg06-captura-b", "/dg-pg06-captura-b/"]]],
      });
    }
    await app.close();
  });

  // Mutação M7: sempre mandar o bloco → o `toEqual` da 18.108 (e este) cai.
  it("sem `paginas` no pedido a resposta é a da 18.108 (sem o bloco)", async () => {
    plausibleFalso(respostaCompleta({}, 0));
    const app = await appCom(TABELAS_OK);
    const corpo = (await app.inject({ method: "GET", url: `${URL_ROTA}?days=4&ate=2026-12-04` })).json();
    expect(corpo).not.toHaveProperty("paginas");
    await app.close();
  });

  it("`paginas` vazio no pedido → bloco presente com a lista vazia (a web não confunde com API antiga)", async () => {
    const chamadas = plausibleFalso(respostaCompleta({}, 0));
    const app = await appCom(TABELAS_OK);
    const corpo = (await app.inject({ method: "GET", url: `${URL_ROTA}?days=4&ate=2026-12-04&paginas=` })).json();
    expect(corpo.paginas).toEqual({ site: SITE, porPagina: [], conjunto: null });
    expect(chamadasDasLps(chamadas)).toHaveLength(0);
    await app.close();
  });

  it("LP de outro domínio → fora_do_site com o host, e fica fora das consultas", async () => {
    const chamadas = plausibleFalso(respostaCompleta({ "/dg-pg06-captura-a/": 7 }, 7));
    const app = await appCom(TABELAS_OK);
    const corpo = (await app.inject({ method: "GET", url: pedido(LP_A, "outra.com.br/dg-pg06-captura-b") })).json();
    expect(corpo.paginas.porPagina).toEqual([
      { lpKey: LP_A, caminho: "/dg-pg06-captura-a", visitantes: 7 },
      { lpKey: "outra.com.br/dg-pg06-captura-b", motivo: "fora_do_site", host: "outra.com.br" },
    ]);
    for (const c of chamadasDasLps(chamadas)) {
      expect(c.body?.filters).toEqual([["is", "event:page", ["/dg-pg06-captura-a", "/dg-pg06-captura-a/"]]]);
    }
    await app.close();
  });

  // Mutação M8: as LPs herdarem o motivo da etapa → `sem_filtro` aqui.
  it("etapa SEM filtro de página: a Dados diários diz sem_filtro, as LPs têm número (AC7)", async () => {
    plausibleFalso(respostaCompleta({ "/dg-pg06-captura-a/": 3 }, 3));
    const app = await appCom({ ...TABELAS_OK, funnel_stages: [{ filtro: null, funnelProject: PROJETO }] });
    const corpo = (await app.inject({ method: "GET", url: pedido(LP_A) })).json();
    expect(corpo.motivo).toBe("sem_filtro");
    expect(corpo.paginas).toMatchObject({ porPagina: [{ lpKey: LP_A, visitantes: 3 }], conjunto: 3 });
    expect(corpo.paginas).not.toHaveProperty("motivo");
    await app.close();
  });

  it("projeto só com GA4 → paginas.motivo ga4_pendente, sem chamar o Plausible", async () => {
    const chamadas = plausibleFalso(respostaCompleta({}, 0));
    const app = await appCom({ ...TABELAS_OK, plausible_project_sites: [], ga4_connections: [{ id: "g1" }] });
    const corpo = (await app.inject({ method: "GET", url: pedido(LP_A) })).json();
    expect(corpo.paginas).toEqual({ site: null, motivo: "ga4_pendente", porPagina: [], conjunto: null });
    expect(chamadas).toHaveLength(0);
    await app.close();
  });

  it("sem Plausible e sem GA4 → sem_fonte", async () => {
    plausibleFalso(respostaCompleta({}, 0));
    const app = await appCom({ ...TABELAS_OK, plausible_project_sites: [] });
    const corpo = (await app.inject({ method: "GET", url: pedido(LP_A) })).json();
    expect(corpo.paginas.motivo).toBe("sem_fonte");
    await app.close();
  });

  it("breakdown recusado → paginas.motivo erro com o texto do Plausible", async () => {
    plausibleFalso((c) => (ehSerieOuPeriodoDaEtapa(c) ? respostaCompleta({}, 0)(c) : { status: 401, body: { error: "Invalid API key or site ID" } }));
    const app = await appCom(TABELAS_OK);
    const corpo = (await app.inject({ method: "GET", url: pedido(LP_A) })).json();
    expect(corpo.paginas).toMatchObject({ motivo: "erro", porPagina: [], conjunto: null });
    expect(corpo.paginas.erro).toMatch(/Invalid API key/);
    await app.close();
  });

  // Mutação M9: gravar no cache com o conjunto falho → a 2ª chamada não consulta.
  it("conjunto falhou: linhas com número, `erroConjunto`, e nada no cache", async () => {
    let falha = true;
    const chamadas = plausibleFalso((c) => {
      if (ehSerieOuPeriodoDaEtapa(c)) return respostaCompleta({}, 0)(c);
      if (falha && dims(c).length === 0) return { status: 500, body: { error: "timeout" } };
      return v2Paginas({ "/dg-pg06-captura-a/": 4 }, 4)(c);
    });
    const app = await appCom(TABELAS_OK);
    const r1 = (await app.inject({ method: "GET", url: pedido(LP_A) })).json();
    expect(r1.paginas).toMatchObject({ porPagina: [{ lpKey: LP_A, visitantes: 4 }], conjunto: null });
    expect(r1.paginas.erroConjunto).toMatch(/conjunto das LPs: timeout/);
    falha = false;
    const antes = chamadasDasLps(chamadas).length;
    const r2 = (await app.inject({ method: "GET", url: pedido(LP_A) })).json();
    expect(chamadasDasLps(chamadas).length).toBeGreaterThan(antes);
    expect(r2.paginas.conjunto).toBe(4);
    await app.close();
  });

  // Mutação M10: chave sem o conjunto de caminhos → outro conjunto serve o número velho.
  it("cache: a mesma lista (em outra ordem) não consulta de novo; outra lista consulta", async () => {
    const chamadas = plausibleFalso(respostaCompleta({ "/dg-pg06-captura-a/": 10, "/dg-pg06-captura-b/": 10 }, 15));
    const app = await appCom(TABELAS_OK);
    await app.inject({ method: "GET", url: pedido(LP_A, LP_B) });
    const depois = chamadasDasLps(chamadas).length;
    const r2 = (await app.inject({ method: "GET", url: pedido(LP_B, LP_A) })).json();
    expect(chamadasDasLps(chamadas).length).toBe(depois);
    // O eco segue a ordem do pedido, mesmo vindo do cache.
    expect(r2.paginas.porPagina.map((p: { lpKey: string }) => p.lpKey)).toEqual([LP_B, LP_A]);
    expect(r2.paginas.conjunto).toBe(15);
    await app.inject({ method: "GET", url: pedido(LP_A) });
    expect(chamadasDasLps(chamadas).length).toBeGreaterThan(depois);
    await app.close();
  });
});

describe("(e) contrato", () => {
  it("o contrato subiu para 71 com a entrada da 18.110", () => {
    expect(ler("../../../shared/src/contract.ts")).toMatch(/\/\/ v71 \(Story 18\.110[\s\S]*API_CONTRACT_VERSION = (7[1-9]|[89]\d)/);
  });
});
