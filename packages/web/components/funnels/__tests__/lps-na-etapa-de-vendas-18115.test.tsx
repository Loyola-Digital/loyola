// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { LpPerformanceTable } from "@/lib/components/funnels/lp-performance-table";
import type { LpRow } from "@/lib/utils/lps-do-lancamento";
import {
  MOTIVO_SEM_VENDAS_POR_LP,
  SEM_PLANILHA_DO_PRODUTO_PRINCIPAL,
  motivoSemVendasPorLp,
  type VendasPorLpDaEtapa,
} from "@/lib/utils/vendas-por-lp";
import { abaInicialDaEtapaDeVendas } from "../abas-da-etapa-de-vendas";
import { CHAVE_CREATIVE_PERFORMANCE, montarUrlCreativePerformance } from "@/lib/utils/recomputo-creative-performance";
import { opcoesDaQueryCreativePerformance } from "@/lib/hooks/useStageCreativePerformance";

/**
 * Story 18.115 — a tabela de LPs e a aba Analytics na etapa de Vendas.
 * AC3 (rótulos), AC2 (mensagem sem planilha), AC4 (`?tab=ga4`) e o fio da
 * tela de Vendas até a tabela. Cada caso diz a mutação que o derruba.
 */
afterEach(cleanup);

const LP = "lps.exemplo.com/oferta";
const LINHAS: LpRow[] = [
  {
    lpName: LP,
    lpKey: LP,
    url: `https://${LP}`,
    investimento: 1000,
    cliques: 200,
    impressoes: 10000,
    conversoes: 0,
    lpViews: 150,
    leads: 0,
    ingressosUnicos: 5,
    ingressosTotais: 7,
    revenueUnico: 2500,
    revenueTotal: 3100,
  },
];
const VENDAS_OK: VendasPorLpDaEtapa = { estado: "ok", semValor: 0, semAnuncio: 0 };
const SEM_PLANILHA: VendasPorLpDaEtapa = { estado: "sem_planilha", semValor: 0, semAnuncio: 0 };

const cabecalhos = (raiz: Element) => [...raiz.querySelectorAll("thead th")].map((th) => th.textContent ?? "");
const tituloDoCabecalho = (rotulo: string) => screen.getByText(rotulo).closest("th")?.getAttribute("title") ?? "";

describe("Story 18.115 — rótulos da venda na tabela (AC3)", () => {
  // Mutação: `rotularColunasDaVenda` ignorando o modo → a etapa de Vendas diria "Ing.".
  it("etapa de Vendas: Vendas Únicas/Totais e CPA Único, sem Ing.", () => {
    const { container } = render(
      <LpPerformanceTable rows={LINHAS} stageType="paid" produtoDaVenda="produto_principal" vendasPorLp={VENDAS_OK} />,
    );
    const th = cabecalhos(container).join(" | ");
    expect(th).toMatch(/Vendas Únicas/);
    expect(th).toMatch(/Vendas Totais/);
    expect(th).toMatch(/CPA Único/);
    expect(th).not.toMatch(/Ing\. /);
    expect(th).not.toMatch(/CPL Pago Único/);
  });

  // Mutação: tooltips do Produto Principal mesclados antes dos do modo URL.
  it("etapa de Vendas: os tooltips falam do Produto Principal e dizem que o TMB não entra", () => {
    render(
      <LpPerformanceTable rows={LINHAS} stageType="paid" produtoDaVenda="produto_principal" vendasPorLp={VENDAS_OK} />,
    );
    expect(tituloDoCabecalho("Vendas Únicas")).toMatch(/Produto Principal/);
    expect(tituloDoCabecalho("Vendas Únicas")).toMatch(/TMB não entram/);
    expect(tituloDoCabecalho("Fat. Total (R$)")).toMatch(/Produto Principal/);
    expect(tituloDoCabecalho("CPA Único")).toBe("Investimento ÷ Vendas Únicas da LP");
  });

  // Mutação: default do `produtoDaVenda` trocado → a Captação Paga mudaria de rótulo.
  it("Captação Paga (sem a prop): continua Ing. Únicos/Totais e CPL Pago Único", () => {
    const { container } = render(<LpPerformanceTable rows={LINHAS} stageType="paid" vendasPorLp={VENDAS_OK} />);
    const th = cabecalhos(container).join(" | ");
    expect(th).toMatch(/Ing\. Únicos/);
    expect(th).toMatch(/Ing\. Totais/);
    expect(th).toMatch(/CPL Pago Único/);
    expect(th).not.toMatch(/Vendas Únicas/);
  });

  it("os números da venda aparecem nas colunas renomeadas", () => {
    const { container } = render(
      <LpPerformanceTable rows={LINHAS} stageType="paid" produtoDaVenda="produto_principal" vendasPorLp={VENDAS_OK} />,
    );
    const celulas = [...container.querySelectorAll("tbody tr:first-child td")].map((td) => td.textContent ?? "");
    expect(celulas).toContain("5");
    expect(celulas).toContain("7");
  });
});

describe("Story 18.115 — sem planilha do Produto Principal (AC2)", () => {
  // Mutação: ignorar o `produto` em `motivoSemVendasPorLp` → "planilha da Captação" na etapa de Vendas.
  it("a mensagem pede a planilha do Produto Principal na etapa de Vendas", () => {
    expect(motivoSemVendasPorLp(SEM_PLANILHA, "produto_principal")).toBe(SEM_PLANILHA_DO_PRODUTO_PRINCIPAL);
    expect(motivoSemVendasPorLp(SEM_PLANILHA)).toBe(MOTIVO_SEM_VENDAS_POR_LP.sem_planilha);
  });

  it("os outros estados seguem com a mesma mensagem nos dois modos", () => {
    const semColuna: VendasPorLpDaEtapa = { estado: "sem_coluna_utm_content", semValor: 0, semAnuncio: 0 };
    expect(motivoSemVendasPorLp(semColuna, "produto_principal")).toBe(MOTIVO_SEM_VENDAS_POR_LP.sem_coluna_utm_content);
    expect(motivoSemVendasPorLp(VENDAS_OK, "produto_principal")).toBeNull();
  });

  it("na tabela, a coluna de venda leva o motivo no tooltip e mostra —", () => {
    const { container } = render(
      <LpPerformanceTable rows={LINHAS} stageType="paid" produtoDaVenda="produto_principal" vendasPorLp={SEM_PLANILHA} />,
    );
    expect(tituloDoCabecalho("Vendas Únicas")).toContain(SEM_PLANILHA_DO_PRODUTO_PRINCIPAL);
    const celulas = [...container.querySelectorAll("tbody tr:first-child td")].map((td) => td.textContent ?? "");
    expect(celulas).not.toContain("5");
  });
});

describe("Story 18.115 — `?tab=` da tela de Vendas (AC4)", () => {
  it("`ga4` abre a Analytics; as abas da tela valem; o resto cai no Dashboard", () => {
    expect(abaInicialDaEtapaDeVendas("ga4")).toBe("ga4");
    expect(abaInicialDaEtapaDeVendas("x1")).toBe("x1");
    expect(abaInicialDaEtapaDeVendas("cadeia-cac")).toBe("dashboard");
    expect(abaInicialDaEtapaDeVendas(null)).toBe("dashboard");
  });
});

describe("Story 18.115 — o pedido do Produto Principal (achado C2 do @po)", () => {
  const api = async <T,>() => ({}) as T;

  it("a URL leva `venda=produto_principal` só quando pedido; sem ele, é a de sempre", () => {
    const base = { funnelId: "f", stageId: "s", days: 30, recomputar: false };
    expect(montarUrlCreativePerformance(base)).toBe("/api/funnels/f/stages/s/creative-performance?days=30");
    expect(montarUrlCreativePerformance({ ...base, venda: "produto_principal" })).toBe(
      "/api/funnels/f/stages/s/creative-performance?days=30&venda=produto_principal",
    );
    expect(montarUrlCreativePerformance({ ...base, recomputar: true, venda: "produto_principal" })).toBe(
      "/api/funnels/f/stages/s/creative-performance?days=30&venda=produto_principal&refresh=1",
    );
  });

  // Mutação: mesma queryKey → a tabela de Criativos ("Produto de Captação") e a de LPs dividiriam o cache.
  it("a chave do react-query separa o Produto Principal; a de Criativos fica igual", () => {
    const criativos = opcoesDaQueryCreativePerformance(api, "f", "s", 30).queryKey;
    const lps = opcoesDaQueryCreativePerformance(api, "f", "s", 30, "produto_principal").queryKey;
    expect(criativos).toEqual([CHAVE_CREATIVE_PERFORMANCE, "f", "s", 30]);
    expect(lps).toEqual([CHAVE_CREATIVE_PERFORMANCE, "f", "s", 30, "produto_principal"]);
  });
});

describe("Story 18.115 — fio da tela de Vendas até a tabela", () => {
  const ler = (caminho: string) => readFileSync(new URL(caminho, import.meta.url), "utf8");
  const vendas = ler("../sales-stage-view.tsx");
  const painel = ler("../launch-dashboard.tsx");

  // Mutação: tirar a seção do Dashboard da etapa de Vendas.
  it("a tela de Vendas monta a seção de LPs com o tipo da própria etapa", () => {
    expect(vendas).toMatch(/<LpPerformanceSection[\s\S]*?stageId=\{stage\.id\}[\s\S]*?stageType=\{stage\.stageType\}[\s\S]*?\/>/);
  });

  // Mutação: tirar a aba Analytics ou montar sem a etapa.
  it("a tela de Vendas tem a aba Analytics (`ga4`) com o Ga4StageTab da etapa", () => {
    expect(vendas).toMatch(/<TabsTrigger value="ga4"/);
    expect(vendas).toMatch(/<TabsContent value="ga4"[\s\S]*?<Ga4StageTab projectId=\{projectId\} funnelId=\{funnelId\} stageId=\{stage\.id\} \/>/);
  });

  // Mutação S1/Q2: montar a seção sem campanhas próprias → LPs das campanhas da Captação.
  it("a seção só monta com campanhas da etapa; sem elas, o aviso", () => {
    expect(vendas).toMatch(/\{campaignIds\.length > 0 \? \(\s*<LpPerformanceSection/);
    expect(vendas).toMatch(/vincule as campanhas Meta desta etapa/);
  });

  // Mutação C2: a seção não pedir o Produto Principal → a tabela de LPs leria o ingresso.
  it("a seção pede o Produto Principal na etapa de Vendas, e só nela", () => {
    expect(painel).toMatch(/venda: stageType === "sales" \? "produto_principal" : undefined,/);
  });

  // Mutação C2: a tabela de Criativos ("Produto de Captação") passar a pedir o Produto Principal.
  it("a tabela de Criativos segue sem pedido de venda", () => {
    const criativos = ler("../../../lib/hooks/useStageCreativePerformance.ts");
    expect(criativos).toMatch(/\.\.\.opcoesDaQueryCreativePerformance\(apiClient, funnelId, stageId, days\),/);
  });

  // Mutação: `isPaid` só por `ehCaptacaoPaga` → a etapa de Vendas cairia nas colunas da Gratuita.
  it("a seção trata `sales` como Paga e passa o Produto Principal à tabela", () => {
    expect(painel).toMatch(/const ehEtapaDeVendas = stageType === "sales";/);
    expect(painel).toMatch(/const isPaid = ehCaptacaoPaga\(stageType\) \|\| ehEtapaDeVendas;/);
    expect(painel).toMatch(/produtoDaVenda=\{ehEtapaDeVendas \? "produto_principal" : "ingresso"\}/);
  });
});
