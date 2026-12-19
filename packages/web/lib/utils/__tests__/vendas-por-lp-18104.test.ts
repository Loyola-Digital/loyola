/**
 * Story 18.104 — colunas de venda da tabela de LPs: "—" com motivo quando a
 * venda não chegou às LPs (AC3), o Total conta o que ficou de fora (AC4/AC5),
 * e a API anterior deixa tudo como era. AC7 (h) e o fio das duas montagens.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  COLUNAS_DE_VENDA,
  MOTIVO_SEM_VENDAS_POR_LP,
  comVendas,
  motivoSemVendasPorLp,
  notaDoTotal,
  tooltipDaColuna,
  type VendasPorLpDaEtapa,
} from "@/lib/utils/vendas-por-lp";

const ok = (extra: Partial<VendasPorLpDaEtapa> = {}): VendasPorLpDaEtapa => ({
  estado: "ok",
  semValor: 0,
  semAnuncio: 0,
  ...extra,
});

const LINHA = {
  investimento: 1248.69,
  ingressosUnicos: 0,
  ingressosTotais: 0,
  revenueUnico: 0,
  revenueTotal: 0,
  roas: 0,
  cplPagoUnico: null,
  txConv: 0,
  txConvMidiaPaga: 0,
  txConvConsolidada: null,
  cpm: 54.01,
  cpc: 5.01,
  ctr: 1.08,
  lpViews: 178,
  connectRate: 71.49,
  leads: 0,
  cpl: null,
  status: 2,
};

describe("Story 18.104 — o motivo (AC3)", () => {
  it("cada estado sem atribuição tem o seu texto", () => {
    expect(motivoSemVendasPorLp(ok({ estado: "sem_planilha" }))).toBe(MOTIVO_SEM_VENDAS_POR_LP.sem_planilha);
    expect(motivoSemVendasPorLp(ok({ estado: "sem_coluna_utm_content" }))).toMatch(/Mapeie a coluna UTM Content/);
    expect(motivoSemVendasPorLp(ok({ estado: "falha_leitura" }))).toMatch(/Não foi possível ler/);
  });

  it("`ok` mostra os números: o 0 é zero", () => {
    expect(motivoSemVendasPorLp(ok())).toBeNull();
  });

  it("(h) sem o campo (API anterior ao contrato 65): como era", () => {
    expect(motivoSemVendasPorLp(undefined)).toBeNull();
    expect(comVendas(LINHA, motivoSemVendasPorLp(undefined))).toBe(LINHA);
  });

  it("estado que esta web não conhece (API mais nova) também vira '—'", () => {
    const desconhecido = { estado: "outro", semValor: 0, semAnuncio: 0 } as unknown as VendasPorLpDaEtapa;
    expect(motivoSemVendasPorLp(desconhecido)).toMatch(/não puderam ser calculadas/);
  });
});

describe("Story 18.104 — as células (AC3)", () => {
  it("com motivo, só as colunas de venda viram null ('—'); o resto fica", () => {
    const r = comVendas(LINHA, "motivo");
    for (const c of COLUNAS_DE_VENDA) expect(r[c]).toBeNull();
    expect(r.investimento).toBe(1248.69);
    expect(r.cpm).toBe(54.01);
    expect(r.lpViews).toBe(178);
    expect(r.connectRate).toBe(71.49);
    expect(r.status).toBe(2);
  });

  it("sem motivo, nada muda (0 continua 0)", () => {
    expect(comVendas(LINHA, null)).toEqual(LINHA);
  });

  it("o cabeçalho ganha o motivo só nas colunas de venda", () => {
    expect(tooltipDaColuna("ingressosUnicos", "Compradores únicos", "Conecte")).toBe("Compradores únicos\n\nConecte");
    expect(tooltipDaColuna("roas", "ROAS", "Conecte")).toContain("Conecte");
    expect(tooltipDaColuna("cpm", "CPM", "Conecte")).toBe("CPM");
    expect(tooltipDaColuna("ingressosUnicos", "Compradores únicos", null)).toBe("Compradores únicos");
  });
});

describe("Story 18.104 — o Total (AC4, AC5)", () => {
  it("conta as vendas sem anúncio e as sem valor, no singular e no plural", () => {
    expect(notaDoTotal(ok({ semAnuncio: 3, semValor: 1 }))).toBe(
      "3 vendas sem anúncio da etapa (sem co=, orgânico ou recuperação): não entram em nenhuma LP.\n1 venda sem valor na planilha: fora da contagem.",
    );
    expect(notaDoTotal(ok({ semAnuncio: 1 }))).toBe(
      "1 venda sem anúncio da etapa (sem co=, orgânico ou recuperação): não entra em nenhuma LP.",
    );
  });

  it("nada de fora, sem atribuição ou API anterior: sem nota", () => {
    expect(notaDoTotal(ok())).toBeNull();
    expect(notaDoTotal(ok({ estado: "sem_planilha", semAnuncio: 3 }))).toBeNull();
    expect(notaDoTotal(undefined)).toBeNull();
  });
});

describe("Story 18.104 — o fio", () => {
  const ler = (rel: string) => readFileSync(resolve(__dirname, "../../..", rel), "utf8");

  it("o hook entrega o `vendasPorLp` da resposta", () => {
    expect(ler("lib/hooks/useLpPerformanceData.ts")).toMatch(/vendasPorLp: creativesQuery\.data\?\.vendasPorLp,/);
    expect(ler("lib/hooks/useStageCreativePerformance.ts")).toMatch(/vendasPorLp\?: VendasPorLpDaEtapa;/);
  });

  it("as DUAS montagens passam o estado à tabela", () => {
    for (const montagem of ["components/funnels/launch-dashboard.tsx", "components/funnels/meta-ads-teste-section.tsx"]) {
      const fonte = ler(montagem);
      expect(fonte, montagem).toMatch(/const \{ lps, isLoading,[^}]*vendasPorLp \} = useLpPerformanceData\(/);
      expect(fonte, montagem).toMatch(/<LpPerformanceTable[^>]*vendasPorLp=\{vendasPorLp\}/);
    }
  });

  it("a tabela aplica o motivo nas linhas, no Total e no cabeçalho, só na Paga", () => {
    const fonte = ler("lib/components/funnels/lp-performance-table.tsx");
    // Story 18.115: o modo (`produtoDaVenda`) entra como 2º argumento — só troca a mensagem do `sem_planilha`.
    expect(fonte).toMatch(/const motivoSemVendas = isPaid \? motivoSemVendasPorLp\(vendasPorLp(, produtoDaVenda)?\) : null;/);
    expect(fonte.match(/\}, motivoSemVendas\)/g)).toHaveLength(2); // linhas e Total
    expect(fonte).toMatch(/title=\{tooltipDaColuna\(col\.key, col\.tooltip, motivoSemVendas\)\}/);
    expect(fonte).toMatch(/title=\{notaDoTotalDeVendas \?\? undefined\}/);
  });
});
