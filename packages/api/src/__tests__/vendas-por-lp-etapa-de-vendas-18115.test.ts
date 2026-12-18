/**
 * Story 18.115 — a venda por LP na etapa de Vendas sai do Produto Principal.
 * AC2 e AC6 (lado da API): a escolha da planilha por tipo de etapa e o fio da
 * rota até a escolha.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  escolherPlanilhaDaVendaPorLp,
  subtiposDaVendaPorLp,
} from "../utils/vendas-por-lp.js";

const planilha = (subtype: string) => ({ subtype, id: subtype });

describe("Story 18.115 — subtiposDaVendaPorLp", () => {
  it("etapa de Vendas: só o Produto Principal", () => {
    expect(subtiposDaVendaPorLp("sales")).toEqual(["main_product"]);
  });

  it("Captação (e qualquer outra etapa): só `capture`, como antes", () => {
    for (const tipo of ["paid", "free", "application", "event_capture", null, undefined]) {
      expect(subtiposDaVendaPorLp(tipo)).toEqual(["capture"]);
    }
  });
});

describe("Story 18.115 — escolherPlanilhaDaVendaPorLp", () => {
  it("etapa de Vendas com main_product e tmb: lê main_product (TMB fica de fora)", () => {
    const todas = [planilha("tmb"), planilha("main_product")];
    expect(escolherPlanilhaDaVendaPorLp(todas, "sales")?.subtype).toBe("main_product");
  });

  it("etapa de Vendas sem main_product: nenhuma (o estado vira `sem_planilha`), mesmo com tmb, sales ou capture", () => {
    const todas = [planilha("tmb"), planilha("sales"), planilha("capture")];
    expect(escolherPlanilhaDaVendaPorLp(todas, "sales")).toBeUndefined();
  });

  it("Captação Paga ignora main_product e lê capture", () => {
    const todas = [planilha("main_product"), planilha("capture")];
    expect(escolherPlanilhaDaVendaPorLp(todas, "paid")?.subtype).toBe("capture");
  });

  it("Captação sem capture: nenhuma, mesmo com main_product", () => {
    expect(escolherPlanilhaDaVendaPorLp([planilha("main_product")], "paid")).toBeUndefined();
  });
});

describe("Story 18.115 — fio da rota creative-performance", () => {
  const rota = readFileSync(new URL("../routes/stage-creative-performance.ts", import.meta.url), "utf8");

  it("a planilha de venda sai da escolha por tipo de etapa, não de `capture` fixo", () => {
    expect(rota).toMatch(/escolherPlanilhaDaVendaPorLp\(/);
    expect(rota).toMatch(/subtiposDaVendaPorLp\(stage\.stageType\)/);
    expect(rota).not.toMatch(/eq\(stageSalesSpreadsheets\.subtype,\s*"capture"\)/);
  });

  it("a etapa sem a planilha segue no estado `sem_planilha` (temPlanilha vem do salesSheet escolhido)", () => {
    expect(rota).toMatch(/temPlanilha: !!salesSheet/);
  });

  it("o cache subiu para v11 (a etapa de Vendas não pode servir o `sem_planilha` antigo)", async () => {
    const { VERSAO_DO_CACHE_CREATIVE_PERFORMANCE } = await import("../routes/stage-creative-performance.js");
    expect(Number(VERSAO_DO_CACHE_CREATIVE_PERFORMANCE.slice(1))).toBeGreaterThanOrEqual(11);
  });

  it("o contrato subiu para 74", () => {
    const contrato = readFileSync(new URL("../../../shared/src/contract.ts", import.meta.url), "utf8");
    expect(contrato).toMatch(/\/\/ v74 \(Story 18\.115[\s\S]*API_CONTRACT_VERSION = (7[4-9]|[8-9]\d)/);
  });
});
