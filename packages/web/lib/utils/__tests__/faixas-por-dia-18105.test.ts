/**
 * Story 18.105 — Leads A+B e Leads D na Captação Paga pelo comprador do
 * ingresso, e "—" (não 0) quando não há lista para casar.
 *
 * AC9 (d) a lista vazia vira "—", (h) rótulos e tooltips, (k) a API antiga, e o
 * fio no `LaunchDashboard` e na tabela. Cada teste diz a reversão que o derruba.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  MOTIVO_API_ATRAS_PAGA,
  TOOLTIP_AB,
  TOOLTIP_AB_PAGA,
  TOOLTIP_D,
  TOOLTIP_D_PAGA,
  celulaDeFaixa,
  deveMostrarColunasDeFaixa,
  estadoDasFaixas,
  estadoNaEtapa,
  tooltipDaColuna,
  totalDeFaixa,
  type RespostaFaixasPorDia,
} from "@/lib/utils/faixas-por-dia";

const PEDIDA = { desde: "2026-12-01", ate: "2026-12-03" };
const resposta = (extra: Partial<RespostaFaixasPorDia> = {}): RespostaFaixasPorDia => ({
  desde: PEDIDA.desde,
  ate: PEDIDA.ate,
  configurado: true,
  porDia: [{ dia: "2026-12-02", ab: 4, d: 1 }],
  respostas: 11,
  casadas: 10,
  semLead: 1,
  ...extra,
});
const estado = (dados: RespostaFaixasPorDia, stageType: string) =>
  estadoNaEtapa(estadoDasFaixas({ carregando: false, dados, pedida: PEDIDA }), stageType);

describe("Story 18.105 — (d) Paga sem lista de compradores: '—' com o motivo, nunca 0", () => {
  const motivos = [
    "Etapa sem vendas de ingresso (planilha de vendas ou Kiwify) para casar as respostas da pesquisa.",
    "A fonte de vendas da etapa não tem ingressos com e-mail no período.",
    "Não foi possível ler as vendas da etapa.",
  ];
  for (const motivo of motivos) {
    it(motivo, () => {
      const e = estado(resposta({ fonte: "compradores", motivo, porDia: [], casadas: 0, semLead: 0 }), "paid");
      expect(e).toMatchObject({ tipo: "indisponivel", motivo });
      expect(celulaDeFaixa(e, "2026-12-02", "ab")).toBeNull();
      expect(totalDeFaixa(e, ["2026-12-01", "2026-12-02"], "d")).toBeNull();
      expect(tooltipDaColuna(e, "ab", true)).toContain(motivo);
    });
  }

  it("Gratuita com lista de leads vazia (AC1): '—' com o motivo", () => {
    const motivo = "Etapa sem planilha de leads para casar as respostas da pesquisa. Vincule a planilha de leads na aba Planilhas.";
    const e = estado(resposta({ fonte: "leads", motivo, porDia: [] }), "free");
    expect(celulaDeFaixa(e, "2026-12-02", "ab")).toBeNull();
    expect(tooltipDaColuna(e, "d")).toContain(motivo);
  });

  it("Paga com a conta feita: o número, e 0 no dia sem casada", () => {
    const e = estado(resposta({ fonte: "compradores" }), "paid");
    expect(celulaDeFaixa(e, "2026-12-02", "ab")).toBe(4);
    expect(celulaDeFaixa(e, "2026-12-02", "d")).toBe(1);
    expect(celulaDeFaixa(e, "2026-12-03", "ab")).toBe(0);
  });
});

describe("Story 18.105 — (k) API antiga: 200 sem `fonte` (AC8)", () => {
  it("Gratuita: a ausência é `leads` e o número aparece, como na 18.103", () => {
    const e = estado(resposta(), "free");
    expect(e.tipo).toBe("ok");
    expect(celulaDeFaixa(e, "2026-12-02", "ab")).toBe(4);
  });

  it("Paga: '—' com o aviso de API atrás (o número antigo é pela planilha de leads)", () => {
    // Reversão: `estadoNaEtapa` devolver o estado como veio → a célula mostra 4.
    const e = estado(resposta(), "paid");
    expect(e).toMatchObject({ tipo: "indisponivel", motivo: MOTIVO_API_ATRAS_PAGA });
    expect(celulaDeFaixa(e, "2026-12-02", "ab")).toBeNull();
    expect(tooltipDaColuna(e, "ab", true)).toContain("atrás do painel");
  });

  it("Paga: o motivo da API antiga (que é da planilha de leads) também vira o aviso de API atrás", () => {
    const e = estado(resposta({ motivo: "Não foi possível ler a planilha de leads da etapa.", porDia: [] }), "paid");
    expect(e).toMatchObject({ tipo: "indisponivel", motivo: MOTIVO_API_ATRAS_PAGA });
  });

  it("Paga: o que não veio de uma resposta passa como está (carregando, erro, sem conexão)", () => {
    expect(estadoNaEtapa(estadoDasFaixas({ carregando: true, pedida: PEDIDA }), "paid").tipo).toBe("carregando");
    const erro = estadoNaEtapa(
      estadoDasFaixas({ carregando: false, erro: { status: 500, mensagem: "falhou" }, pedida: PEDIDA }),
      "paid",
    );
    expect(erro).toMatchObject({ tipo: "indisponivel", motivo: "Não foi possível carregar a contagem por faixa: falhou" });
    expect(estado(resposta({ configurado: false, porDia: [] }), "paid").tipo).toBe("sem-conexao");
  });

  it("Paga com a API nova e a janela errada: segue o motivo da janela", () => {
    const e = estado(resposta({ fonte: "compradores", desde: "2026-11-01" }), "paid");
    expect(e.tipo === "indisponivel" && e.motivo).toMatch(/A contagem veio para 2026-11-01/);
  });
});

describe("Story 18.105 — (h) rótulos e tooltips (AC5, AC6, P-4)", () => {
  const ok = (stageType: string) => estado(resposta({ fonte: stageType === "paid" ? "compradores" : "leads" }), stageType);

  it("os textos da Paga são os do AC5", () => {
    // Story 18.106 (AC5): o texto abre pelo nome da coluna; o resto é o da 18.105.
    expect(TOOLTIP_AB_PAGA).toBe(
      "Faixa A+B: leads do dia cuja resposta na pesquisa do Lead Scoring caiu na faixa A ou B. Na Captação Paga, o lead é o comprador do ingresso, contado no dia do ingresso único (o mesmo da coluna Ingressos únicos).",
    );
    expect(TOOLTIP_D_PAGA).toBe(
      "Faixa D: leads do dia cuja resposta na pesquisa do Lead Scoring caiu na faixa D. Na Captação Paga, o lead é o comprador do ingresso, contado no dia do ingresso único (o mesmo da coluna Ingressos únicos).",
    );
  });

  it("Paga: tooltip do comprador e `semLead` como 'sem ingresso na etapa' (AC6)", () => {
    // Reversão: ignorar `ehPaga` → o tooltip da Paga diz "planilha de leads".
    const e = ok("paid");
    expect(tooltipDaColuna(e, "ab", true)).toBe(
      `${TOOLTIP_AB_PAGA}\n\n1 respostas da pesquisa sem ingresso na etapa (não entram em nenhum dia).`,
    );
    expect(tooltipDaColuna(e, "d", true).startsWith(TOOLTIP_D_PAGA)).toBe(true);
    expect(tooltipDaColuna(e, "d", true)).not.toMatch(/planilha de leads/);
  });

  it("Gratuita: os textos de hoje, sem mudança", () => {
    const e = ok("free");
    expect(tooltipDaColuna(e, "ab")).toBe(
      `${TOOLTIP_AB}\n\n1 respostas da pesquisa sem lead na planilha (não entram em nenhum dia).`,
    );
    expect(tooltipDaColuna(e, "d").startsWith(TOOLTIP_D)).toBe(true);
  });

  it("Captação de Evento e a montagem sem etapa seguem sem as colunas (AC1 da 18.103)", () => {
    expect(deveMostrarColunasDeFaixa("event_capture", true)).toBe(false);
    expect(deveMostrarColunasDeFaixa("paid", false)).toBe(false);
  });
});

describe("Story 18.105 — o fio", () => {
  const ler = (rel: string) => readFileSync(resolve(__dirname, "../../..", rel), "utf8");

  it("o LaunchDashboard aplica a regra da Paga ao estado antes de passar à tabela", () => {
    // Reversão: chamar o hook sem `estadoNaEtapa` → a Paga com API antiga mostra o número.
    const fonte = ler("components/funnels/launch-dashboard.tsx");
    expect(fonte).toMatch(
      /const faixas = estadoNaEtapa\(useFaixasPorDia\(projectId, funnel\.id, stageId, days, mostraFaixas\), stageType\);/,
    );
  });

  it("a tabela usa os rótulos de faixa e passa ao tooltip se a etapa é a Paga (P-1 da 18.106 revê a P-4)", () => {
    const fonte = ler("components/funnels/crossed-funnel-daily-table.tsx");
    expect(fonte).toMatch(/\{ROTULO_DA_FAIXA\[coluna\]\}/);
    expect(fonte).not.toMatch(/>\s*Leads (A\+B|D)\s*</);
    expect(fonte).not.toMatch(/Ingressos A\+B|Ingressos D\b/);
    expect(fonte).toMatch(/const faixasDaPaga = stageType === "paid";/);
    expect(fonte).toMatch(/tooltipDaColuna\(faixas, coluna, faixasDaPaga\)/);
  });
});
