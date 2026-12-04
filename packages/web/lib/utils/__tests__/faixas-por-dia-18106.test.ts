/**
 * Story 18.106 — a coluna Faixa C na "Dados diários" e os rótulos "Faixa …".
 *
 * AC7 (c) a API antiga (sem `colunas`) deixa a Faixa C em "—" com o motivo,
 * inclusive com `porDia: []`; (d) rótulos e colunas na tabela; AC4/AC5 célula,
 * Total e tooltips. Cada teste diz a reversão que o derruba.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  COLUNAS_DE_FAIXA,
  MOTIVO_API_SEM_C,
  ROTULO_DA_FAIXA,
  TOOLTIP_C,
  TOOLTIP_C_PAGA,
  celulaDeFaixa,
  deveMostrarColunasDeFaixa,
  estadoDasFaixas,
  estadoNaEtapa,
  tooltipDaColuna,
  totalDeFaixa,
  type RespostaFaixasPorDia,
} from "@/lib/utils/faixas-por-dia";

const PEDIDA = { desde: "2026-12-01", ate: "2026-12-03" };
const DIAS = ["2026-12-01", "2026-12-02", "2026-12-03"];
const resposta = (extra: Partial<RespostaFaixasPorDia> = {}): RespostaFaixasPorDia => ({
  desde: PEDIDA.desde,
  ate: PEDIDA.ate,
  configurado: true,
  colunas: ["ab", "c", "d"],
  fonte: "compradores",
  porDia: [
    { dia: "2026-12-02", ab: 2, c: 4, d: 3 },
    { dia: "2026-12-03", ab: 0, c: 1, d: 0 },
  ],
  respostas: 11,
  casadas: 10,
  semLead: 0,
  ...extra,
});
const estado = (dados: RespostaFaixasPorDia, stageType = "paid") =>
  estadoNaEtapa(estadoDasFaixas({ carregando: false, dados, pedida: PEDIDA }), stageType);
const ler = (p: string) => readFileSync(resolve(__dirname, "../../..", p), "utf8");

describe("Story 18.106 — AC4: a Faixa C com número quando a API conta", () => {
  it("célula do dia, 0 no dia sem resposta e Total dos dias exibidos", () => {
    const e = estado(resposta());
    expect(celulaDeFaixa(e, "2026-12-02", "c")).toBe(4);
    expect(celulaDeFaixa(e, "2026-12-03", "c")).toBe(1); // dia só com C
    expect(celulaDeFaixa(e, "2026-12-01", "c")).toBe(0); // conta feita, nenhum C
    expect(totalDeFaixa(e, DIAS, "c")).toBe(5);
    expect(totalDeFaixa(e, DIAS, "ab")).toBe(2);
    expect(totalDeFaixa(e, DIAS, "d")).toBe(3);
  });

  it("API nova sem nenhum C e `porDia: []`: Faixa C é 0, não '—'", () => {
    const e = estado(resposta({ porDia: [] }));
    expect(celulaDeFaixa(e, "2026-12-02", "c")).toBe(0);
    expect(totalDeFaixa(e, DIAS, "c")).toBe(0);
  });

  it("sem conexão, carregando ou indisponível: a Faixa C também é '—'", () => {
    expect(celulaDeFaixa(estado(resposta({ configurado: false })), "2026-12-02", "c")).toBeNull();
    expect(celulaDeFaixa(estadoDasFaixas({ carregando: true, pedida: PEDIDA }), "2026-12-02", "c")).toBeNull();
    const semLista = estado(resposta({ motivo: "Sem lista." }));
    expect(celulaDeFaixa(semLista, "2026-12-02", "c")).toBeNull();
    expect(totalDeFaixa(semLista, DIAS, "c")).toBeNull();
  });
});

describe("Story 18.106 — (c) API antiga (sem `colunas`): Faixa C '—' com o motivo; A+B e D seguem", () => {
  // Reversão: decidir pela presença de `c` nos itens (ou tratar ausência como 0) derruba estes testes.
  const antiga = (porDia: RespostaFaixasPorDia["porDia"]) =>
    resposta({ colunas: undefined, porDia });

  it("com itens sem `c`", () => {
    const e = estado(antiga([{ dia: "2026-12-02", ab: 2, d: 3 }]));
    expect(celulaDeFaixa(e, "2026-12-02", "c")).toBeNull();
    expect(totalDeFaixa(e, DIAS, "c")).toBeNull();
    expect(celulaDeFaixa(e, "2026-12-02", "ab")).toBe(2);
    expect(celulaDeFaixa(e, "2026-12-02", "d")).toBe(3);
    expect(totalDeFaixa(e, DIAS, "ab")).toBe(2);
    expect(tooltipDaColuna(e, "c", true)).toBe(`${TOOLTIP_C_PAGA}\n\n${MOTIVO_API_SEM_C}`);
    expect(tooltipDaColuna(e, "ab", true)).not.toContain(MOTIVO_API_SEM_C);
  });

  it("com `porDia: []` — o caso que o campo do topo existe para discriminar", () => {
    const e = estado(antiga([]));
    expect(celulaDeFaixa(e, "2026-12-02", "c")).toBeNull();
    expect(totalDeFaixa(e, DIAS, "c")).toBeNull();
    expect(celulaDeFaixa(e, "2026-12-02", "ab")).toBe(0);
    expect(celulaDeFaixa(e, "2026-12-02", "d")).toBe(0);
  });

  it("`colunas` sem \"c\" também é API sem C; na Gratuita idem", () => {
    const e = estado(resposta({ colunas: ["ab", "d"], fonte: "leads" }), "free");
    expect(celulaDeFaixa(e, "2026-12-02", "c")).toBeNull();
    expect(celulaDeFaixa(e, "2026-12-02", "ab")).toBe(2);
    expect(tooltipDaColuna(e, "c")).toBe(`${TOOLTIP_C}\n\n${MOTIVO_API_SEM_C}`);
  });

  it("o motivo é o do AC3", () => {
    expect(MOTIVO_API_SEM_C).toBe(
      "A API ainda não conta a faixa C — provavelmente está atrás do painel. Veja o aviso de versão no topo.",
    );
  });
});

describe("Story 18.106 — AC5: tooltips pelo nome da faixa", () => {
  it("a versão C na Gratuita e na Paga; a Paga segue explicando o comprador", () => {
    expect(TOOLTIP_C).toBe(
      "Faixa C: leads do dia cuja resposta na pesquisa do Lead Scoring caiu na faixa C. O dia é o do lead na planilha de leads.",
    );
    expect(TOOLTIP_C_PAGA).toContain("Na Captação Paga, o lead é o comprador do ingresso, contado no dia do ingresso único");
    const e = estado(resposta());
    expect(tooltipDaColuna(e, "c", true)).toBe(TOOLTIP_C_PAGA);
    expect(tooltipDaColuna(estado(resposta({ fonte: "leads" }), "free"), "c")).toBe(TOOLTIP_C);
  });

  it("`semLead` aparece também no tooltip da Faixa C", () => {
    const e = estado(resposta({ semLead: 2 }));
    expect(tooltipDaColuna(e, "c", true)).toBe(
      `${TOOLTIP_C_PAGA}\n\n2 respostas da pesquisa sem ingresso na etapa (não entram em nenhum dia).`,
    );
  });
});

describe("Story 18.106 — (d) rótulos e colunas na tabela", () => {
  it("três colunas na ordem A+B, C, D, com os rótulos da P-1", () => {
    expect(COLUNAS_DE_FAIXA).toEqual(["ab", "c", "d"]);
    expect(COLUNAS_DE_FAIXA.map((c) => ROTULO_DA_FAIXA[c])).toEqual(["Faixa A+B", "Faixa C", "Faixa D"]);
  });

  it("a tabela desenha cabeçalho, linha e Total pelas três colunas", () => {
    // Reversão: voltar às duas colunas escritas à mão → este teste cai.
    const fonte = ler("components/funnels/crossed-funnel-daily-table.tsx");
    expect(fonte.match(/COLUNAS_DE_FAIXA\.map\(\(coluna\) =>/g)).toHaveLength(3);
    expect(fonte).toMatch(/\{ROTULO_DA_FAIXA\[coluna\]\}/);
    expect(fonte).toMatch(/tooltipDaColuna\(faixas, coluna, faixasDaPaga\)/);
    expect(fonte).toMatch(/celulaDeFaixa\(faixas, r\.date, coluna\)/);
    expect(fonte).toMatch(/totalDeFaixa\(faixas, rows\.map\(\(r\) => r\.date\), coluna\)/);
    expect(fonte).not.toMatch(/>\s*Leads (A\+B|D)\s*</);
  });

  it("Paga e Gratuita mostram; Evento (`event_capture`) e montagem sem etapa não", () => {
    expect(deveMostrarColunasDeFaixa("paid", true)).toBe(true);
    expect(deveMostrarColunasDeFaixa("free", true)).toBe(true);
    expect(deveMostrarColunasDeFaixa("event_capture", true)).toBe(false);
    expect(deveMostrarColunasDeFaixa("paid", false)).toBe(false);
  });
});
