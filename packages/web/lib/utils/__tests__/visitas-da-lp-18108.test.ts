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

  it("a tabela recebe as linhas e o Total com as visitas (não `paidRows`/`paidTotals` crus)", () => {
    expect(dash).toMatch(/<CrossedFunnelDailyTable\s+rows=\{dadosDiariosComVisitas\.rows\}\s+totals=\{dadosDiariosComVisitas\.totals\}/);
    expect(dash).toMatch(
      /aplicarVisitasNaDadosDiarios\(paidRows, paidTotals, visitasDaLp, resultadoDoPeriodo\)/,
    );
  });
  it("na Paga o resultado do período são os ingressos únicos de todas as origens", () => {
    expect(dash).toContain(
      "const resultadoDoPeriodo = ehPaga && ingressosNoPeriodo ? ingressosNoPeriodo.totais : resultadoDaLinha(paidTotals);",
    );
  });
  it("o Funil usa os visitantes do período, e o 'pendente' fixo saiu do dashboard", () => {
    expect(dash).toMatch(
      /consolidada: consolidadaDoPeriodo\(\s*ehPaga \? \(ingressosNoPeriodo\?\.totais \?\? 0\) : metrics\.totalLeads,\s*visitasDaLp,\s*\)/,
    );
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
  });
});
