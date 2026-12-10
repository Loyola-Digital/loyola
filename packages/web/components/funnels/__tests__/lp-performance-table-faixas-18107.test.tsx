// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { LpPerformanceTable } from "@/lib/components/funnels/lp-performance-table";
import { MOTIVO_SEM_ATRIBUICAO, type FaixasPorLpDaEtapa } from "@/lib/utils/faixas-por-lp";
import type { LpRow } from "@/lib/utils/lps-do-lancamento";
import { MOTIVO_SEM_VENDAS_POR_LP, type VendasPorLpDaEtapa } from "@/lib/utils/vendas-por-lp";

/**
 * Story 18.107 — QA fix (gate CONCERNS, TEST-002): as props que a tabela REAL
 * passa às células e ao cabeçalho das faixas. A conta dos tooltips é provada em
 * `lib/utils/__tests__/faixas-por-lp-18107.test.ts`; aqui, que a tabela entrega
 * a cada um a entrada certa. Cada caso diz a mutação que o derruba.
 */
afterEach(cleanup);

const LP_A = "lps.exemplo.com/captura-a";
const LP_B = "lps.exemplo.com/captura-b";

function linha(lpKey: string, extra: Partial<LpRow>): LpRow {
  return {
    lpName: lpKey,
    lpKey,
    url: `https://${lpKey}`,
    investimento: 100,
    cliques: 50,
    impressoes: 1000,
    conversoes: 0,
    lpViews: 40,
    leads: 10,
    ...extra,
  };
}

// Ing. Únicos ≠ Ing. Totais nas duas linhas: a base do % tem de ser o Únicos.
const LINHAS: LpRow[] = [
  linha(LP_A, { ingressosUnicos: 4, ingressosTotais: 8, faixas: { ab: 1, c: 2, d: 1 } }),
  linha(LP_B, { ingressosUnicos: 4, ingressosTotais: 6, faixas: { ab: 1, c: 1, d: 0 } }),
];
const FAIXAS_OK: FaixasPorLpDaEtapa = { colunas: ["ab", "c", "d"], estado: "ok", respostas: 10, casadas: 7, semLinha: 3 };
const VENDAS_OK: VendasPorLpDaEtapa = { estado: "ok", semValor: 0, semAnuncio: 0 };

const titulos = (raiz: Element) =>
  [...raiz.querySelectorAll("span[title]")].map((s) => s.getAttribute("title") ?? "");
const tituloDoCabecalho = (rotulo: string) => screen.getByText(rotulo).closest("th")?.getAttribute("title") ?? "";

describe("Story 18.107 — QA fix (TEST-002): as props das faixas na tabela", () => {
  // Mutação W1: `ingressosUnicos={row.values.ingressosTotais …}` → "1 de 8" no lugar de "1 de 4".
  it("a base do % da célula é o Ing. Únicos da linha, não o Ing. Totais", () => {
    const { container } = render(
      <LpPerformanceTable rows={LINHAS} stageType="paid" vendasPorLp={VENDAS_OK} faixasPorLp={FAIXAS_OK} />,
    );
    const corpo = titulos(container.querySelector("tbody")!);
    expect(corpo).toContain("1 de 4 ingressos únicos da LP (25%)");
    expect(corpo).toContain("2 de 4 ingressos únicos da LP (50%)");
    expect(corpo.filter((t) => / de 8 | de 6 /.test(t))).toEqual([]);
  });

  // Mutação W7: o Total sem `ehTotal` diria "da LP"; com a base trocada, "de 14".
  it("o Total passa `ehTotal` e a soma do Ing. Únicos como base", () => {
    const { container } = render(
      <LpPerformanceTable rows={LINHAS} stageType="paid" vendasPorLp={VENDAS_OK} faixasPorLp={FAIXAS_OK} />,
    );
    const total = titulos(container.querySelector("tfoot")!).filter((t) => /ingressos únicos/.test(t));
    expect(total).toHaveLength(3);
    expect(total).toContain("2 de 8 ingressos únicos do Total (25%)");
    for (const t of total) {
      expect(t).toMatch(/ de 8 ingressos únicos do Total/);
      expect(t).not.toMatch(/da LP/);
    }
  });

  // Mutação W5: o cabeçalho sem `faixasPorLp` perde a contagem das respostas sem linha (AC6).
  it("o cabeçalho recebe `faixasPorLp`: as respostas sem linha aparecem no tooltip", () => {
    render(<LpPerformanceTable rows={LINHAS} stageType="paid" vendasPorLp={VENDAS_OK} faixasPorLp={FAIXAS_OK} />);
    for (const rotulo of ["Faixa A+B", "Faixa C", "Faixa D"]) {
      expect(tituloDoCabecalho(rotulo)).toMatch(/3 respostas da pesquisa ficaram sem linha/);
    }
  });

  // Mutação W2: `motivoDasFaixasPorLp(faixasPorLp)` sem `vendasPorLp` cai no motivo genérico,
  // e a pessoa não sabe que é a coluna UTM Content da planilha de vendas.
  it("sem atribuição, o motivo é o da 18.104 (recebe `vendasPorLp`), na célula, no Total e no cabeçalho", () => {
    const motivo = MOTIVO_SEM_VENDAS_POR_LP.sem_coluna_utm_content;
    const { container } = render(
      <LpPerformanceTable
        rows={LINHAS}
        stageType="paid"
        vendasPorLp={{ estado: "sem_coluna_utm_content", semValor: 0, semAnuncio: 0 }}
        faixasPorLp={{ ...FAIXAS_OK, estado: "sem_atribuicao", casadas: 0, semLinha: 0 }}
      />,
    );
    const celulas = [...titulos(container.querySelector("tbody")!), ...titulos(container.querySelector("tfoot")!)].filter(
      (t) => t === motivo || t === MOTIVO_SEM_ATRIBUICAO,
    );
    expect(celulas).toHaveLength(9); // 2 linhas + Total, 3 colunas cada
    expect(new Set(celulas)).toEqual(new Set([motivo]));
    expect(tituloDoCabecalho("Faixa A+B").endsWith(motivo)).toBe(true);
  });
});

// Story 18.111 (AC5): a seção manda `undefined` na etapa de evento (o fio está em
// `lib/utils/__tests__/faixas-por-lp-18107.test.ts`); aqui, o que a tabela faz com isso.
describe("Story 18.111 — etapa de evento sem as colunas de faixa", () => {
  const ROTULOS = ["Faixa A+B", "Faixa C", "Faixa D"];
  const cabecalhos = (raiz: Element) => [...raiz.querySelectorAll("thead th")].map((th) => th.textContent?.trim());
  const colunas = (raiz: Element, parte: string) => raiz.querySelector(`${parte} tr`)!.querySelectorAll("td").length;

  // Mutação: `mostrarFaixas = isPaid` (a tabela ignorar o campo ausente).
  it("sem o campo: nenhuma das três, e o corpo e o Total com as mesmas colunas do cabeçalho", () => {
    const { container } = render(
      <LpPerformanceTable rows={LINHAS} stageType="paid" vendasPorLp={VENDAS_OK} faixasPorLp={undefined} />,
    );
    const ths = cabecalhos(container);
    expect(ths.filter((t) => t?.startsWith("Faixa"))).toEqual([]);
    expect(ths).toContain("Ing. Únicos");
    expect([colunas(container, "tbody"), colunas(container, "tfoot")]).toEqual([ths.length, ths.length]);
  });

  // Mutações: as colunas sumirem da Paga; os memos sem `mostrarFaixas` (a célula fica em "—").
  it("com o campo (Paga): as três, com os números, também quando ele chega depois", () => {
    const tabela = (faixas: FaixasPorLpDaEtapa | undefined) => (
      <LpPerformanceTable rows={LINHAS} stageType="paid" vendasPorLp={VENDAS_OK} faixasPorLp={faixas} />
    );
    const { container, rerender } = render(tabela(undefined));
    rerender(tabela(FAIXAS_OK));
    const ths = cabecalhos(container);
    expect(ths.filter((t) => t?.startsWith("Faixa"))).toEqual(ROTULOS);
    const i = ths.indexOf("Faixa A+B");
    const valores = (parte: string) =>
      [...container.querySelectorAll(`${parte} tr`)].map((tr) => tr.querySelectorAll("td")[i]!.textContent);
    expect(valores("tbody")).toEqual(["1", "1"]);
    expect(valores("tfoot")).toEqual(["2"]);
  });
});
