/**
 * Story 18.108 — a Tx Conv. Consolidada com os visitantes da LP (Plausible).
 *
 *  (a) `estadoDasVisitas`: API atrás, erro, motivo da API com o texto, janela
 *      diferente, resposta sem período — tudo "—" com motivo, nunca 0%.
 *  (b) a conta: dia ÷ visitantes do dia; Total e Funil ÷ visitantes DO
 *      PERÍODO (nunca a soma dos dias); dia sem visitante → "—" sem motivo.
 *  (c) o tooltip (`mensagemDaConsolidada`) mostra o `detalhe` quando há.
 *  (d) o fio da tela: a tabela e o Funil do lançamento recebem a Consolidada
 *      pelas visitas, e o hook pede a janela da tabela sem tempo real.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  MENSAGEM_SEM_CONSOLIDADA,
  mensagemDaConsolidada,
  txConvConsolidada,
} from "@loyola-x/shared/src/taxa-conversao-lp";
import {
  aplicarVisitasNaDadosDiarios,
  consolidadaComVendas,
  consolidadaDoDia,
  consolidadaDoPeriodo,
  estadoDasVisitas,
  type EstadoDasVisitas,
  type RespostaVisitasDaLp,
} from "../visitas-da-lp";
import type { DailyRow } from "../funnel-metrics";

const PEDIDA = { desde: "2026-12-01", ate: "2026-12-04" };
const resposta = (extra: Partial<RespostaVisitasDaLp> = {}): RespostaVisitasDaLp => ({
  desde: "2026-12-01",
  ate: "2026-12-04",
  fonte: "plausible",
  porDia: [
    { dia: "2026-12-01", visitantes: 10 },
    { dia: "2026-12-02", visitantes: 10 },
  ],
  periodo: 15,
  ...extra,
});
const ok = (r = resposta()) => estadoDasVisitas({ carregando: false, dados: r, pedida: PEDIDA });

describe("(a) estadoDasVisitas — nunca 0% sem conta", () => {
  it("rota inexistente (404 Not Found) → api_atras, não 'pendente'", () => {
    expect(estadoDasVisitas({ carregando: false, erro: { status: 404, mensagem: "Not Found" }, pedida: PEDIDA })).toEqual({
      tipo: "sem",
      motivo: "api_atras",
    });
  });
  it("outro erro → erro, com a mensagem", () => {
    const e = estadoDasVisitas({ carregando: false, erro: { status: 500, mensagem: "boom" }, pedida: PEDIDA });
    expect(e).toMatchObject({ tipo: "sem", motivo: "erro" });
    expect(e.tipo === "sem" && e.detalhe).toContain("boom");
  });
  it("carregando → carregando", () => {
    expect(estadoDasVisitas({ carregando: true, pedida: PEDIDA })).toEqual({ tipo: "carregando" });
  });
  it("motivo da API passa adiante; o texto do Plausible vira o detalhe", () => {
    expect(ok(resposta({ motivo: "ga4_pendente", fonte: null, porDia: [], periodo: null }))).toEqual({ tipo: "sem", motivo: "ga4_pendente" });
    expect(ok(resposta({ motivo: "erro", erro: "Invalid API key", porDia: [], periodo: null }))).toEqual({
      tipo: "sem",
      motivo: "erro",
      detalhe: "Invalid API key",
    });
  });
  it("janela diferente da tabela (API que ignorou o `ate`) → erro com as datas, nunca o número", () => {
    const e = ok(resposta({ desde: "2026-11-30", ate: "2026-12-03" }));
    expect(e).toMatchObject({ tipo: "sem", motivo: "erro" });
    expect(e.tipo === "sem" && e.detalhe).toBe("As visitas vieram para 2026-11-30 a 2026-12-03, e a tabela mostra 2026-12-01 a 2026-12-04.");
  });
  it("resposta sem o período → erro (não divide pela soma dos dias)", () => {
    expect(ok(resposta({ periodo: null }))).toMatchObject({ tipo: "sem", motivo: "erro" });
  });
  it("ok → dias e período", () => {
    const e = ok();
    expect(e.tipo).toBe("ok");
    if (e.tipo === "ok") {
      expect([...e.porDia]).toEqual([["2026-12-01", 10], ["2026-12-02", 10]]);
      expect(e.periodo).toBe(15);
    }
  });
});

describe("(b) a conta", () => {
  it("dia: resultado do dia ÷ visitantes do dia", () => {
    expect(consolidadaDoDia(3, "2026-12-01", ok())).toEqual({ valor: 30 });
  });
  it("dia sem visitante → '—' sem motivo (não 0%, não infinito)", () => {
    expect(consolidadaDoDia(3, "2026-12-03", ok())).toEqual({ valor: null });
  });
  it("período: ÷ visitantes do PERÍODO, nunca a soma dos dias (10 + 10 ≠ 15)", () => {
    // 6 ÷ 15 = 40%; pela soma dos dias seria 6 ÷ 20 = 30%.
    expect(consolidadaDoPeriodo(6, ok())).toEqual({ valor: 40 });
  });
  it("carregando → '—' sem motivo (não mostra 'pendente' enquanto busca)", () => {
    expect(consolidadaDoDia(3, "2026-12-01", { tipo: "carregando" })).toEqual({ valor: null });
  });
  it("sem visitas → o motivo (e o detalhe) em todas as células", () => {
    const e: EstadoDasVisitas = { tipo: "sem", motivo: "erro", detalhe: "x" };
    expect(consolidadaDoDia(3, "2026-12-01", e)).toEqual({ valor: null, motivo: "erro", detalhe: "x" });
    expect(consolidadaDoPeriodo(3, { tipo: "sem", motivo: "sem_filtro" })).toEqual({ valor: null, motivo: "sem_filtro" });
  });

  const linha = (date: string, pagos: number, org: number, semTrack: number): DailyRow =>
    ({
      date,
      leadsPagos: pagos,
      leadsOrg: org,
      leadsSemTrack: semTrack,
      txConvConsolidada: txConvConsolidada(pagos + org + semTrack, { motivo: "pendente" }),
    }) as DailyRow;

  it("Dados diários: cada linha pelo resultado que ELA conta (pago + org + sem track); o Total pelo resultado do período e os visitantes do período", () => {
    const rows = [linha("2026-12-01", 2, 1, 0), linha("2026-12-02", 1, 0, 1)];
    // Na Paga o Total da tabela mantém os leads; o resultado do período (ingressos) vem de fora.
    const totals = linha("Total", 99, 99, 99);
    const r = aplicarVisitasNaDadosDiarios(rows, totals, ok(), 6);
    expect(r.rows.map((x) => x.txConvConsolidada)).toEqual([{ valor: 30 }, { valor: 20 }]);
    expect(r.totals.txConvConsolidada).toEqual({ valor: 40 });
    // As linhas de entrada não mudam (os gráficos seguem com elas).
    expect(rows[0].txConvConsolidada.motivo).toBe("pendente");
  });
});

describe("(c) o tooltip", () => {
  it("motivo sem detalhe → a mensagem fixa; com detalhe → o detalhe; com número → nada", () => {
    expect(mensagemDaConsolidada({ valor: null, motivo: "ga4_pendente" })).toBe(MENSAGEM_SEM_CONSOLIDADA.ga4_pendente);
    expect(mensagemDaConsolidada({ valor: null, motivo: "erro", detalhe: "Invalid API key" })).toBe("Invalid API key");
    expect(mensagemDaConsolidada({ valor: 12 })).toBeUndefined();
  });
  it("as mensagens novas existem e falam do Plausible/GA4 e da versão", () => {
    expect(MENSAGEM_SEM_CONSOLIDADA.ga4_pendente).toMatch(/GA4[\s\S]*Plausible/);
    expect(MENSAGEM_SEM_CONSOLIDADA.api_atras).toMatch(/aviso de versão/);
  });
});

describe("(d) o fio da tela (gate @qa: a biblioteca travada não prova que a tela a chama)", () => {
  const ler = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
  const dash = ler("../../../components/funnels/launch-dashboard.tsx");
  const hook = ler("../../hooks/use-visitas-da-lp.ts");
  const funil = ler("../../../components/funnels/conversion-funnel.tsx");
  const etapas = ler("../../hooks/use-funnel-stages.ts");

  it("a tabela recebe as linhas e o Total com as visitas (não `paidRows`/`paidTotals` crus)", () => {
    expect(dash).toMatch(/<CrossedFunnelDailyTable\s+rows=\{dadosDiariosComVisitas\.rows\}\s+totals=\{dadosDiariosComVisitas\.totals\}/);
    expect(dash).toMatch(
      /aplicarVisitasNaDadosDiarios\(paidRows, paidTotals, estadoDaConsolidada, resultadoDoPeriodo\)/,
    );
  });
  it("o resultado do período: ingressos únicos de todas as origens na Paga, leads na Gratuita", () => {
    expect(dash).toContain(
      "const resultadoDoPeriodo = ehPaga ? (ingressosNoPeriodo?.totais ?? 0) : metrics.totalLeads;",
    );
  });
  it("gate REQ-001: o estado passa pelas vendas (ingressos, erro, semDados) antes da tabela e do Funil", () => {
    expect(dash).toMatch(
      /consolidadaComVendas\(visitasDaLp, \{\s*ehPaga,\s*temIngressos: !!ingressosNoPeriodo,\s*erro: salesError,\s*semDados: !!salesData\?\.semDados,\s*\}\)/,
    );
    expect(dash).toContain("const { data: salesData, isError: salesError } = useStageSalesData(");
  });
  it("o Funil usa o MESMO resultado e estado do Total; nenhum `?? 0` nem 'pendente' na chamada", () => {
    expect(dash).toContain("consolidada: consolidadaDoPeriodo(resultadoDoPeriodo, estadoDaConsolidada),");
    expect(dash).not.toContain('motivo: "pendente"');
    expect(dash).toContain("const visitasDaLp = useVisitasDaLp(projectId, funnel.id, stageId, days);");
  });
  it("o Funil mostra o detalhe no tooltip", () => {
    expect(funil).toContain("<title>{mensagemDaConsolidada(passoDaLp.consolidada)}</title>");
  });
  it("o hook pede a janela da tabela e não é tempo real", () => {
    expect(hook).toContain("/visitas-da-lp?days=${days}&ate=${ate}");
    expect(hook).toContain("janelaPedida(days, ate)");
    // A opção, não a palavra (o comentário do hook explica por que ela não está lá).
    expect(hook).not.toMatch(/refetchInterval\s*:/);
    expect(hook).toContain("staleTime: 10 * 60 * 1000");
    expect(hook).toContain('queryKey: ["visitas-da-lp", projectId, funnelId, stageId, days, ate]');
  });
  it("gate REL-001: salvar a etapa (página da aba Analytics) invalida as visitas da etapa", () => {
    const update = etapas.slice(etapas.indexOf("export function useUpdateStage"), etapas.indexOf("export function useDeleteStage"));
    expect(update).toContain('queryClient.invalidateQueries({ queryKey: ["visitas-da-lp", projectId, funnelId, stageId] });');
  });
});

describe("(e) gate REQ-001 — Paga sem ingressos não tem Consolidada", () => {
  const visitas = ok();
  const paga = { ehPaga: true, temIngressos: false, erro: false, semDados: false };

  it("Paga com ingressos → as visitas decidem (número)", () => {
    expect(consolidadaComVendas(visitas, { ...paga, temIngressos: true })).toBe(visitas);
  });
  it("vendas carregando → '—' sem motivo; nunca 0% nem leads", () => {
    const e = consolidadaComVendas(visitas, paga);
    expect(e).toEqual({ tipo: "carregando" });
    expect(consolidadaDoPeriodo(0, e)).toEqual({ valor: null });
  });
  it("etapa sem vendas lidas → sem_vendas, com a mensagem", () => {
    const e = consolidadaComVendas(visitas, { ...paga, semDados: true });
    expect(e).toEqual({ tipo: "sem", motivo: "sem_vendas" });
    expect(mensagemDaConsolidada(consolidadaDoPeriodo(0, e))).toBe(MENSAGEM_SEM_CONSOLIDADA.sem_vendas);
  });
  it("erro nas vendas → erro com o detalhe (ganha do semDados)", () => {
    const e = consolidadaComVendas(visitas, { ...paga, erro: true, semDados: true });
    expect(e).toMatchObject({ tipo: "sem", motivo: "erro" });
    expect(e.tipo === "sem" && e.detalhe).toMatch(/vendas da etapa/);
  });
  it("motivo das visitas ganha (ex.: sem_filtro, que se arruma na aba Analytics)", () => {
    const semFiltro: EstadoDasVisitas = { tipo: "sem", motivo: "sem_filtro" };
    expect(consolidadaComVendas(semFiltro, { ...paga, semDados: true })).toBe(semFiltro);
  });
  it("Gratuita ignora as vendas", () => {
    expect(consolidadaComVendas(visitas, { ...paga, ehPaga: false, semDados: true })).toBe(visitas);
  });
  it("na tabela: Paga sem ingressos → nenhuma linha nem o Total com número", () => {
    const linhas = [
      { date: "2026-12-01", leadsPagos: 5, leadsOrg: 1, leadsSemTrack: 0 },
      { date: "2026-12-02", leadsPagos: 3, leadsOrg: 0, leadsSemTrack: 0 },
    ] as DailyRow[];
    const r = aplicarVisitasNaDadosDiarios(linhas, { date: "Total", leadsPagos: 8, leadsOrg: 1, leadsSemTrack: 0 } as DailyRow, consolidadaComVendas(visitas, paga), 0);
    expect([...r.rows.map((x) => x.txConvConsolidada.valor), r.totals.txConvConsolidada.valor]).toEqual([null, null, null]);
  });
});
