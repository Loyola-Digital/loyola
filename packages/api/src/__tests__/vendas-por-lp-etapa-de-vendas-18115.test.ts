/**
 * Story 18.115 — a tabela de LPs da etapa de Vendas pede a venda do Produto
 * Principal (`?venda=produto_principal`). AC2, AC5 e AC6 (lado da API): a
 * escolha da planilha pelo pedido, a chave do cache e o fio da rota. O padrão
 * (`captacao`) é o de antes: a tabela de Criativos da etapa de Vendas, que lê
 * a mesma rota, não muda (achado C2 do @po).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  escolherPlanilhaDaVendaPorLp,
  subtiposDaVendaPorLp,
} from "../utils/vendas-por-lp.js";
import { prefixoDoCacheDaEtapa } from "../utils/cache-da-creative-performance.js";

const planilha = (subtype: string) => ({ subtype, id: subtype });
const STAGE = "a70294e5-c521-4aae-ac86-63eaf39de630";

describe("Story 18.115 — subtiposDaVendaPorLp", () => {
  it("produto_principal: só o Produto Principal", () => {
    expect(subtiposDaVendaPorLp("produto_principal")).toEqual(["main_product"]);
  });

  it("captacao (o padrão): só `capture`, como antes", () => {
    expect(subtiposDaVendaPorLp("captacao")).toEqual(["capture"]);
  });
});

describe("Story 18.115 — escolherPlanilhaDaVendaPorLp", () => {
  // As 2 etapas de Vendas de produção com `capture` (dg-pg04, dg-pg02) têm as três.
  const etapaComAsTres = [planilha("capture"), planilha("main_product"), planilha("tmb")];

  it("produto_principal numa etapa com capture, main_product e tmb: lê main_product", () => {
    expect(escolherPlanilhaDaVendaPorLp(etapaComAsTres, "produto_principal")?.subtype).toBe("main_product");
  });

  // Mutação C2: escolher pela etapa e não pelo pedido → a tabela de Criativos leria o Produto Principal.
  it("captacao na MESMA etapa: segue em capture (a tabela de Criativos não muda)", () => {
    expect(escolherPlanilhaDaVendaPorLp(etapaComAsTres, "captacao")?.subtype).toBe("capture");
  });

  it("produto_principal sem main_product: nenhuma (o estado vira `sem_planilha`), mesmo com tmb ou capture", () => {
    expect(escolherPlanilhaDaVendaPorLp([planilha("tmb"), planilha("capture")], "produto_principal")).toBeUndefined();
  });

  it("captacao sem capture: nenhuma, mesmo com main_product", () => {
    expect(escolherPlanilhaDaVendaPorLp([planilha("main_product")], "captacao")).toBeUndefined();
  });
});

describe("Story 18.115 — chave do cache", () => {
  it("captacao mantém a chave de antes (nenhum cache esfria no deploy)", async () => {
    const { chaveDoCacheCreativePerformance, VERSAO_DO_CACHE_CREATIVE_PERFORMANCE } = await import(
      "../routes/stage-creative-performance.js"
    );
    expect(chaveDoCacheCreativePerformance(STAGE, 30)).toBe(`${STAGE}:30:${VERSAO_DO_CACHE_CREATIVE_PERFORMANCE}`);
    expect(chaveDoCacheCreativePerformance(STAGE, 30, "captacao")).toBe(chaveDoCacheCreativePerformance(STAGE, 30));
  });

  // Mutação: mesma chave para os dois pedidos → um serviria o cache do outro.
  it("produto_principal tem entrada própria, e o prefixo da etapa apaga as duas", async () => {
    const { chaveDoCacheCreativePerformance } = await import("../routes/stage-creative-performance.js");
    const pp = chaveDoCacheCreativePerformance(STAGE, 30, "produto_principal");
    expect(pp).not.toBe(chaveDoCacheCreativePerformance(STAGE, 30));
    expect(pp.startsWith(prefixoDoCacheDaEtapa(STAGE))).toBe(true);
  });
});

describe("Story 18.115 — fio da rota creative-performance", () => {
  const rota = readFileSync(new URL("../routes/stage-creative-performance.ts", import.meta.url), "utf8");

  it("a querystring aceita `venda`, com `captacao` de padrão", () => {
    expect(rota).toMatch(/venda: z\.enum\(\["captacao", "produto_principal"\]\)\.optional\(\)\.default\("captacao"\)/);
  });

  it("a planilha e a chave do cache saem do pedido, não de `capture` fixo nem do tipo da etapa", () => {
    expect(rota).toMatch(/subtiposDaVendaPorLp\(venda\)/);
    expect(rota).toMatch(/escolherPlanilhaDaVendaPorLp\([\s\S]{0,400}?venda,\s*\)/);
    expect(rota).toMatch(/chaveDoCacheCreativePerformance\(stageId, days, venda, campaignIdsForFetch\)/);
    expect(rota).not.toMatch(/eq\(stageSalesSpreadsheets\.subtype,\s*"capture"\)/);
    expect(rota).not.toMatch(/subtiposDaVendaPorLp\(stage\.stageType\)/);
  });

  it("a etapa sem a planilha segue no estado `sem_planilha` (temPlanilha vem do salesSheet escolhido)", () => {
    expect(rota).toMatch(/temPlanilha: !!salesSheet/);
  });

  it("o contrato subiu para 74", () => {
    const contrato = readFileSync(new URL("../../../shared/src/contract.ts", import.meta.url), "utf8");
    expect(contrato).toMatch(/\/\/ v74 \(Story 18\.115[\s\S]*API_CONTRACT_VERSION = (7[4-9]|[8-9]\d)/);
  });
});
