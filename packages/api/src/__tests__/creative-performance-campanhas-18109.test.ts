/**
 * Story 18.109 — trocar as campanhas da etapa não pode servir a resposta das
 * antigas. A rota real, com banco falso e a Meta simulada; cada caso diz a
 * mutação que o derruba.
 */
import Fastify from "fastify";
import fp from "fastify-plugin";
import type { Table } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bancoFalso, type BancoFalso, type LinhaDoBanco } from "./fixtures/rota-criativos-do-funil-18113.js";

const naMeta = vi.fn();
const criativosNaMeta = vi.fn();
vi.mock("../services/meta-ads.js", async (original) => ({
  ...(await original<typeof import("../services/meta-ads.js")>()),
  fetchAllAdInsights: vi.fn(async (_a: string, _t: string, _d: number, ids: string[]) => naMeta(ids)),
  fetchCampaignInsights: vi.fn(async () => []),
  fetchAdCreatives: vi.fn(async (_a: string, _t: string, ids: string[]) => criativosNaMeta(ids)),
}));
vi.mock("../services/traffic-analytics.js", async (original) => ({
  ...(await original<typeof import("../services/traffic-analytics.js")>()),
  getMetaAccountForProject: vi.fn(async () => ({ metaAccountId: "111", accessToken: "tok" })),
}));

const { chaveDoCacheCreativePerformance, default: rotas } = await import("../routes/stage-creative-performance.js");
const { impressaoDasCampanhas, prefixoDoCacheDaEtapa } = await import("../utils/cache-da-creative-performance.js");
const { limparCooldownDeCura } = await import("../services/lp-cache-selfheal.js");

const P = "11111111-1111-4111-8111-111111111111";
const F = "22222222-2222-4222-8222-222222222222";
const S = "33333333-3333-4333-8333-333333333333";
const camp = (id: string, name = `camp_${id}`) => ({ id, name });
const URL_DA = { "101": "https://lp.com/vendas-a/", "102": "https://lp.com/vendas-b/" } as Record<string, string>;

let banco: BancoFalso;

async function montar() {
  const base = bancoFalso({ banco, papel: () => "admin" }) as unknown as {
    select: unknown;
    insert: (t: Table) => { values: (v: LinhaDoBanco) => object };
  };
  const db = {
    ...base,
    insert: (t: Table) => ({
      values: (v: LinhaDoBanco) => ({ ...base.insert(t).values(v), onConflictDoNothing: async () => undefined }),
    }),
  };
  const app = Fastify();
  await app.register(fp(async (i) => void i.decorate("db", db as never)));
  await app.register(rotas);
  await app.ready();
  return app;
}
type App = Awaited<ReturnType<typeof montar>>;
let app: App;

const abrir = async (query = "") => {
  const r = await app.inject({ url: `/api/funnels/${F}/stages/${S}/creative-performance?days=90${query}` });
  expect(r.statusCode).toBe(200);
  return r.json() as {
    _cache: { hit: boolean; stale?: boolean };
    lpPorAnuncio?: { anuncios: { lpKey: string | null }[] };
  };
};
const lps = (r: Awaited<ReturnType<typeof abrir>>) => (r.lpPorAnuncio?.anuncios ?? []).map((a) => a.lpKey).sort();
const daEtapa = (...cs: { id: string; name: string }[]) => void (banco.funnel_stages[0].campaigns = cs);

beforeEach(async () => {
  limparCooldownDeCura();
  criativosNaMeta.mockReset().mockReturnValue([]);
  // Um anúncio por campanha: a "1" leva à LP A e a "2" à LP B.
  naMeta.mockReset().mockImplementation((ids: string[]) =>
    ids.map((id) => ({
      ad_id: `10${id}`, ad_name: `ad${id}`, campaign_id: id, campaign_name: `camp_${id}`,
      spend: "10", impressions: "100", clicks: "5", inline_link_clicks: "5", actions: [],
    })),
  );
  banco = {
    funnel_stages: [{ id: S, funnelId: F, stageType: "sales", campaigns: [camp("1")] }],
    funnels: [{ id: F, projectId: P, campaigns: [] }],
    meta_ad_creatives_cache: Object.entries(URL_DA).map(([adId, linkUrl]) => ({
      projectId: P, adId, creative: { linkUrl, linkUrlResolver: 99 },
    })),
  };
  app = await montar();
});
afterEach(() => app.close());

describe("Story 18.109 — a chave depende das campanhas", () => {
  it("conjunto diferente muda a chave; ordem e repetição não", () => {
    expect(impressaoDasCampanhas(["1", "2"])).not.toBe(impressaoDasCampanhas(["1"]));
    expect(impressaoDasCampanhas(["2", "1", "1"])).toBe(impressaoDasCampanhas(["1", "2"]));
  });

  // Mutação: a impressão só na chave de `captacao`.
  it.each(["captacao", "produto_principal"] as const)("vale para a venda `%s`, sob o prefixo da etapa e no limite da coluna", (venda) => {
    const a = chaveDoCacheCreativePerformance(S, 90, venda, ["1"]);
    expect(a).not.toBe(chaveDoCacheCreativePerformance(S, 90, venda, ["1", "2"]));
    expect(a.startsWith(prefixoDoCacheDaEtapa(S))).toBe(true);
    expect(a.length).toBeLessThanOrEqual(200);
  });
});

describe("Story 18.109 — a rota", () => {
  // O chamado: DG-PG06 › Vendas. Mutação: tirar `campaignIdsForFetch` da chave.
  it.each(["", "&venda=produto_principal"])("incluir a campanha da LP B traz a LP B na abertura seguinte (%s)", async (q) => {
    expect(lps(await abrir(q))).toEqual(["lp.com/vendas-a"]);
    daEtapa(camp("1"), camp("2"));
    const r = await abrir(q);
    expect(r._cache.hit).toBe(false);
    expect(lps(r)).toEqual(["lp.com/vendas-a", "lp.com/vendas-b"]);
  });

  it("campanhas iguais, em outra ordem e com outro nome, seguem no cache sem chamar a Meta (AC4)", async () => {
    daEtapa(camp("1"), camp("2"));
    await abrir();
    daEtapa(camp("2", "renomeada"), camp("1"));
    expect((await abrir())._cache.hit).toBe(true);
    expect(naMeta).toHaveBeenCalledTimes(1);
  });

  // Mutação: a impressão sair de `stage.campaigns` em vez das aplicadas.
  it("etapa sem campanhas próprias acompanha as do funil", async () => {
    daEtapa();
    banco.funnels[0].campaigns = [camp("1")];
    await abrir();
    banco.funnels[0].campaigns = [camp("1"), camp("2")];
    expect(lps(await abrir())).toEqual(["lp.com/vendas-a", "lp.com/vendas-b"]);
  });

  it("a Meta falha depois da troca: a resposta das campanhas antigas não volta como vencida", async () => {
    await abrir();
    daEtapa(camp("2"));
    naMeta.mockImplementation(() => { throw new Error("rate limit"); });
    const r = await abrir();
    expect(r._cache.stale).toBeUndefined();
    expect(lps(r)).toEqual([]);
  });
});

describe("Story 18.109 — resposta com URL ainda por curar (AC2)", () => {
  const passar = (ms: number) => {
    for (const l of banco.public_metrics_cache) l.computedAt = new Date((l.computedAt as Date).getTime() - ms);
  };
  const semUrl = () => void (banco.meta_ad_creatives_cache = []);
  const comUrl = () =>
    void (banco.meta_ad_creatives_cache = Object.entries(URL_DA).map(([adId, linkUrl]) => ({
      projectId: P, adId, creative: { linkUrl, linkUrlResolver: 99 },
    })));

  // Mutação: prazo de 2 h para toda resposta → a LP seguiria em "Sem link resolvido".
  it("depois de 1 min recalcula e a LP aparece; antes disso, vem do cache", async () => {
    semUrl();
    expect(lps(await abrir())).toEqual([null]);
    comUrl(); // a cura gravou
    expect((await abrir())._cache.hit).toBe(true);
    passar(61_000);
    expect(lps(await abrir())).toEqual(["lp.com/vendas-a"]);
  });

  // Mutação (TEST-002 do gate): tirar `cache_desatualizado` das causas a curar.
  it("anúncio com cache velho também conta como URL por curar", async () => {
    banco.meta_ad_creatives_cache = [{ projectId: P, adId: "101", creative: { linkUrl: null, linkUrlResolver: 0 } }];
    await abrir();
    passar(61_000);
    expect((await abrir())._cache.hit).toBe(false);
  });

  // Mutação: apagar a linha em vez de encurtar o prazo → a tabela viria vazia.
  it("passou o minuto e a Meta falhou: a resposta guardada segue de reserva", async () => {
    semUrl();
    await abrir();
    passar(61_000);
    naMeta.mockImplementation(() => { throw new Error("rate limit"); });
    const r = await abrir();
    expect(r._cache.stale).toBe(true);
    expect(r.lpPorAnuncio?.anuncios).toHaveLength(1);
  });

  // Mutação: prazo curto para toda resposta → cada abertura pagaria a Meta.
  it.each([
    ["com todas as URLs", comUrl],
    ["com anúncio que a Meta diz não ter URL (nada a curar)", () =>
      void (banco.meta_ad_creatives_cache = [{ projectId: P, adId: "101", creative: { linkUrl: null, linkUrlResolver: 99 } }])],
  ])("resposta %s vale as 2 h", async (_nome, preparar) => {
    preparar();
    await abrir();
    passar(119 * 60_000);
    expect((await abrir())._cache.hit).toBe(true);
    passar(2 * 60_000);
    expect((await abrir())._cache.hit).toBe(false);
  });
});
