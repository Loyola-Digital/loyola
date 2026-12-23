/**
 * Story 18.104 — Testes de LPs com vendas, ingressos e faturamento zerados.
 * AC7 (a)–(g) e (i): estado da atribuição, a regra que não mudou, o que fica
 * de fora, a venda sem planilha de leads e o cache da etapa.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import { parseValorPlanilha } from "@loyola-x/shared";
import * as schema from "../db/schema.js";
import type { Database } from "../db/client.js";
import { publicMetricsCache } from "../db/schema.js";
import { utmContentEfetivo } from "../utils/utm-value.js";
import {
  atribuirVendasAosAnuncios,
  estadoDaAtribuicao,
  type IndicesDaVenda,
} from "../utils/vendas-por-lp.js";
import {
  CREATIVE_PERF_SCOPE,
  condicaoDoCacheDaEtapa,
  prefixoDoCacheDaEtapa,
} from "../utils/cache-da-creative-performance.js";

const ler = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf-8");

// Cabeçalho: utm_content | email | valor bruto | valor líquido | transação
const IDX: IndicesDaVenda = { utmContent: 0, email: 1, bruto: 2, liquido: 3, tx: 4 };
const DA_ETAPA = new Set(["111", "222", "333"]);
const daEtapa = (adId: string) => DA_ETAPA.has(adId);

/**
 * O laço da rota ANTES desta story (`stage-creative-performance.ts`, `main`
 * `8e8426b7`, linhas 612–662), copiado como estava: a referência de que a
 * extração não mudou a regra.
 */
function atribuicaoDeAntes(linhas: string[][], anuncioDaEtapa: (a: string) => boolean) {
  const vendasPorAnuncio = new Map<string, { vendas: number; faturamento: number }>();
  const attributeSaleToLp = (adId: string, value: number) => {
    if (!anuncioDaEtapa(adId)) return;
    const porAnuncio = vendasPorAnuncio.get(adId) ?? { vendas: 0, faturamento: 0 };
    porAnuncio.vendas += 1;
    porAnuncio.faturamento += value;
    vendasPorAnuncio.set(adId, porAnuncio);
  };
  const saleDedup = new Map<string, { adId: string; value: number }>();
  for (const row of linhas) {
    const adId = utmContentEfetivo(row[IDX.utmContent] ?? "");
    if (!adId) continue;
    const bruto = parseValorPlanilha(row[IDX.bruto]);
    const liquido = parseValorPlanilha(row[IDX.liquido]);
    const value = bruto > 0 ? bruto : liquido;
    if (value <= 0) continue;
    const email = (row[IDX.email] ?? "").trim().toLowerCase();
    const txId = (row[IDX.tx] ?? "").trim();
    const dedupKey = txId ? `tx|${txId}` : email ? `email|${email}` : null;
    if (!dedupKey) {
      attributeSaleToLp(adId, value);
      continue;
    }
    const existing = saleDedup.get(dedupKey);
    if (existing) {
      existing.value += value;
      existing.adId = adId;
    } else {
      saleDedup.set(dedupKey, { adId, value });
    }
  }
  for (const { adId, value } of saleDedup.values()) attributeSaleToLp(adId, value);
  return vendasPorAnuncio;
}

const VENDAS: string[][] = [
  ["111", "ana@x.com", "97,00", "", "T1"],
  ["111", "ana@x.com", "97,00", "", "T1"], // mesmo pedido: dedup por transação
  ["222", "bia@x.com", "", "88,50", "T2"], // sem bruto: vale o líquido
  ["111", "caio@x.com", "97,00", "", ""], // dedup por e-mail…
  ["333", "caio@x.com", "47,00", "", ""], // …recompra acumula e fica no último anúncio
  ["222", "", "97,00", "", ""], // sem chave de dedup: entra direto
  ["999", "duda@x.com", "97,00", "", "T5"], // co= de anúncio fora da etapa
  ["", "eva@x.com", "97,00", "", "T6"], // sem co=
  ["111", "fabi@x.com", "", "", "T7"], // sem valor (AC4)
  ["222", "gil@x.com", "0", "0", "T8"], // zero (AC4)
  ["999", "ana@x.com", "97,00", "", "T1"], // mesmo pedido da Ana, outro co=: last-write
];

describe("Story 18.104 — o estado da atribuição (AC3, AC7 a/b)", () => {
  it("sem planilha, falha de leitura, sem coluna utm_content, ok", () => {
    expect(estadoDaAtribuicao({ temPlanilha: false, leu: false, indiceUtmContent: -1 })).toBe("sem_planilha");
    expect(estadoDaAtribuicao({ temPlanilha: true, leu: false, indiceUtmContent: -1 })).toBe("falha_leitura");
    expect(estadoDaAtribuicao({ temPlanilha: true, leu: true, indiceUtmContent: -1 })).toBe("sem_coluna_utm_content");
    expect(estadoDaAtribuicao({ temPlanilha: true, leu: true, indiceUtmContent: 3 })).toBe("ok");
  });
});

describe("Story 18.104 — a regra da 18.49/18.50 não mudou (AC7 c)", () => {
  it("por anúncio, igual ao laço de antes da story", () => {
    const { porAnuncio } = atribuirVendasAosAnuncios(VENDAS, IDX, daEtapa);
    expect(porAnuncio).toEqual(atribuicaoDeAntes(VENDAS, daEtapa));
  });

  it("os números esperados, à mão", () => {
    const { porAnuncio } = atribuirVendasAosAnuncios(VENDAS, IDX, daEtapa);
    // Ana (T1) foi para o 999 no last-write: sai da etapa.
    expect(porAnuncio.get("111")).toBeUndefined();
    expect(porAnuncio.get("222")).toEqual({ vendas: 2, faturamento: 185.5 });
    expect(porAnuncio.get("333")).toEqual({ vendas: 1, faturamento: 144 });
  });

  it("igual também com a planilha em outra ordem", () => {
    const invertida = [...VENDAS].reverse();
    expect(atribuirVendasAosAnuncios(invertida, IDX, daEtapa).porAnuncio).toEqual(
      atribuicaoDeAntes(invertida, daEtapa),
    );
  });
});

describe("Story 18.104 — o que fica de fora (AC4, AC5, AC7 d/e)", () => {
  it("sem valor: fora da contagem e contada (regra da 18.49 mantida)", () => {
    const r = atribuirVendasAosAnuncios(VENDAS, IDX, daEtapa);
    expect(r.semValor).toBe(2); // T7 e T8
    expect(r.porAnuncio.get("111")).toBeUndefined();
  });

  it("sem anúncio da etapa: co= de fora, sem co= e o last-write que saiu da etapa", () => {
    const r = atribuirVendasAosAnuncios(VENDAS, IDX, daEtapa);
    expect(r.semAnuncio).toBe(3); // T5 (999), T6 (sem co=), T1 (last-write no 999)
  });

  it("quem teve venda atribuída não conta como sem anúncio", () => {
    const r = atribuirVendasAosAnuncios(
      [
        ["111", "hugo@x.com", "97,00", "", ""],
        ["", "hugo@x.com", "47,00", "", ""], // a mesma pessoa, comprando sem co=
      ],
      IDX,
      daEtapa,
    );
    expect(r.porAnuncio.get("111")).toEqual({ vendas: 1, faturamento: 97 });
    expect(r.semAnuncio).toBe(0);
  });

  it("o mesmo pedido em duas linhas conta uma vez", () => {
    const r = atribuirVendasAosAnuncios(
      [
        ["", "ivo@x.com", "97,00", "", "T9"],
        ["", "ivo@x.com", "97,00", "", "T9"],
      ],
      IDX,
      daEtapa,
    );
    expect(r.semAnuncio).toBe(1);
  });
});

describe("Story 18.104 — o fio da rota (AC8, AC7 g/i)", () => {
  const rota = ler("routes/stage-creative-performance.ts");

  it("as duas leituras são independentes (allSettled), não um Promise.all que zera as duas", () => {
    expect(rota).toMatch(/await Promise\.allSettled\(\[\s*leadsSheet \? lerPlanilhasDeLeads\(planilhasDeLeads\)/);
    expect(rota).not.toMatch(/\[leadsData, salesData\] = await Promise\.all\(/);
  });

  it("a venda é atribuída FORA do `if (leadsSheet)` (AC8)", () => {
    const atribui = rota.indexOf("atribuirVendasAosAnuncios(");
    const soComLeads = rota.indexOf("if (leadsSheet) {");
    expect(atribui).toBeGreaterThan(-1);
    expect(soComLeads).toBeGreaterThan(-1);
    expect(atribui).toBeLessThan(soComLeads);
    // e o cálculo de ingressos (18.55) também
    expect(rota.indexOf("creativeSaleMetrics = computeCreativeSalesMetrics(")).toBeLessThan(soComLeads);
  });

  it("só anúncio de campanha da etapa recebe venda (QA TEST-001)", () => {
    // Sem o predicado, a venda com `co=` de fora deixa de contar em `semAnuncio`
    // (o caso H2 do chamado) e infla a LPA do `lpBreakdown`.
    expect(rota).toMatch(
      /atribuirVendasAosAnuncios\(\s*vendasNaJanela!\.linhas,[\s\S]*?\(adId\) => campaignByAdId\.has\(adId\),\s*\);/,
    );
  });

  it("as contagens de fora vão para a resposta (QA TEST-002)", () => {
    expect(rota).toMatch(/vendasPorLp\.semValor = atribuidas\.semValor;/);
    expect(rota).toMatch(/vendasPorLp\.semAnuncio = atribuidas\.semAnuncio;/);
  });

  it("o estado sai do `estadoDaAtribuicao` e vai na resposta", () => {
    expect(rota).toMatch(/estado: estadoDaAtribuicao\(\{\s*temPlanilha: !!salesSheet,\s*leu: !!salesData,\s*indiceUtmContent: saleUtmContentIdx,/);
    expect(rota).toMatch(/\n\s+vendasPorLp,\n\s+summary: \{/);
  });

  it("a versão do cache subiu (a resposta mudou de forma)", async () => {
    const { VERSAO_DO_CACHE_CREATIVE_PERFORMANCE } = await import("../routes/stage-creative-performance.js");
    expect(Number(VERSAO_DO_CACHE_CREATIVE_PERFORMANCE.slice(1))).toBeGreaterThanOrEqual(9);
  });

  it("o contrato subiu para 65", () => {
    expect(ler("../../shared/src/contract.ts")).toMatch(/\/\/ v66 \(Story 18\.104[\s\S]*API_CONTRACT_VERSION = (6[6-9]|[7-9]\d)/);
  });
});

describe("Story 18.104 — o cache da etapa (AC6, AC7 f)", () => {
  const STAGE = "a4b121bf-17f0-44aa-b3cf-f82b466bf045";
  const PROJETO = "738cda16-c5be-4268-9c98-92e46c359569";

  it("o prefixo cobre a chave de cada `days`", async () => {
    const { chaveDoCacheCreativePerformance } = await import("../routes/stage-creative-performance.js");
    for (const days of [7, 30, 90]) {
      expect(chaveDoCacheCreativePerformance(STAGE, days).startsWith(prefixoDoCacheDaEtapa(STAGE))).toBe(true);
    }
    expect(prefixoDoCacheDaEtapa(STAGE)).toBe(`${STAGE}:`);
  });

  it("apaga só o escopo da creative-performance, do projeto e da etapa", () => {
    const db = drizzle.mock({ schema }) as unknown as Database;
    const { sql, params } = db.delete(publicMetricsCache).where(condicaoDoCacheDaEtapa(PROJETO, STAGE)).toSQL();
    expect(sql).toMatch(/delete from "public_metrics_cache" where \("public_metrics_cache"\."project_id" = \$1 and "public_metrics_cache"\."scope" = \$2 and "public_metrics_cache"\."key" like \$3\)/);
    expect(params).toEqual([PROJETO, CREATIVE_PERF_SCOPE, `${STAGE}:%`]);
  });

  it("a rota de criativos usa o mesmo escopo", () => {
    const rota = ler("routes/stage-creative-performance.ts");
    expect(rota).toMatch(/import \{[^}]*\bCREATIVE_PERF_SCOPE\b[^}]*\} from "\.\.\/utils\/cache-da-creative-performance\.js";/);
    expect(rota).not.toMatch(/const CREATIVE_PERF_SCOPE = /);
  });

  it("as quatro escritas da planilha de vendas esquecem o cache DEPOIS do write", () => {
    const fonte = ler("routes/stage-sales-spreadsheets.ts");
    const chamadas = [...fonte.matchAll(/await esquecerCreativePerformanceDaEtapa\(fastify\.db, params\.data\.projectId, params\.data\.stageId,/g)];
    expect(chamadas).toHaveLength(4);
    for (const c of chamadas) {
      const antes = fonte.slice(Math.max(0, c.index! - 400), c.index!);
      expect(antes).toMatch(/\.returning\(\);|\.delete\(stageSalesSpreadsheets\)/);
    }
  });
});
