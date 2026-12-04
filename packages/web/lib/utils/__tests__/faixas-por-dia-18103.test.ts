/**
 * Story 18.103 — colunas Leads A+B e Leads D na "Dados diários".
 * AC10 (f) função de data no shared, (g) células e "—", (k) onde aparecem,
 * e o fio: o `LaunchDashboard` liga a contagem e a tabela desenha as colunas.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
// Pela raiz, a mesma entrada que a API e o `spreadsheet-filters` usam (o subpath
// quebra o build: ver `subpath-do-shared-18103.test.ts`).
import { normaliseDate as daPlanilhaNoShared } from "@loyola-x/shared";
import { normaliseDate } from "@/lib/utils/spreadsheet-filters";
import {
  AVISO_SEM_CONEXAO,
  celulaDeFaixa,
  deveMostrarColunasDeFaixa,
  estadoDasFaixas,
  hojeDoNavegador,
  janelaPedida,
  tooltipDaColuna,
  totalDeFaixa,
  type RespostaFaixasPorDia,
} from "@/lib/utils/faixas-por-dia";

const PEDIDA = { desde: "2026-11-01", ate: "2026-11-30" };
const resposta = (extra: Partial<RespostaFaixasPorDia> = {}): RespostaFaixasPorDia => ({
  desde: PEDIDA.desde,
  ate: PEDIDA.ate,
  configurado: true,
  porDia: [
    { dia: "2026-11-10", ab: 3, d: 1 },
    { dia: "2026-11-12", ab: 0, d: 2 },
  ],
  respostas: 10,
  casadas: 8,
  semLead: 2,
  ...extra,
});

describe("Story 18.103 — (f) a função de data é a do shared", () => {
  it("a web reexporta a MESMA função (AC6)", () => {
    expect(normaliseDate).toBe(daPlanilhaNoShared);
  });
  it("os formatos de sempre", () => {
    expect(daPlanilhaNoShared("29/10/2026 23:59:00")).toBe("2026-10-29");
    expect(daPlanilhaNoShared("2026-10-29")).toBe("2026-10-29");
    expect(daPlanilhaNoShared("2026-10-29T22:30:00-05:00")).toBe("2026-10-30");
    expect(daPlanilhaNoShared("")).toBeNull();
    expect(daPlanilhaNoShared("lixo")).toBeNull();
  });
});

describe("Story 18.103 — (k) onde as colunas aparecem (AC1, P-3)", () => {
  it("Paga e Gratuita, com etapa", () => {
    expect(deveMostrarColunasDeFaixa("paid", true)).toBe(true);
    expect(deveMostrarColunasDeFaixa("free", true)).toBe(true);
  });
  it("Captação de Evento não, embora seja `ehCaptacaoPaga`", () => {
    expect(deveMostrarColunasDeFaixa("event_capture", true)).toBe(false);
  });
  it("outras etapas e a montagem sem etapa não", () => {
    expect(deveMostrarColunasDeFaixa("sales", true)).toBe(false);
    expect(deveMostrarColunasDeFaixa(undefined, true)).toBe(false);
    expect(deveMostrarColunasDeFaixa("free", false)).toBe(false);
  });
});

describe("Story 18.103 — (g) o estado e as células", () => {
  it("dia com contagem mostra o número; dia sem entrada mostra 0 (a conta foi feita)", () => {
    const e = estadoDasFaixas({ carregando: false, dados: resposta(), pedida: PEDIDA });
    expect(celulaDeFaixa(e, "2026-11-10", "ab")).toBe(3);
    expect(celulaDeFaixa(e, "2026-11-12", "d")).toBe(2);
    expect(celulaDeFaixa(e, "2026-11-15", "ab")).toBe(0);
  });

  it("o total soma só os dias exibidos (AC8)", () => {
    const e = estadoDasFaixas({ carregando: false, dados: resposta(), pedida: PEDIDA });
    expect(totalDeFaixa(e, ["2026-11-10", "2026-11-12"], "ab")).toBe(3);
    expect(totalDeFaixa(e, ["2026-11-10", "2026-11-12"], "d")).toBe(3);
    expect(totalDeFaixa(e, ["2026-11-12"], "d")).toBe(2);
  });

  it("sem Lead Scoring conectado: '—' e o aviso no tooltip (P-2)", () => {
    const e = estadoDasFaixas({ carregando: false, dados: resposta({ configurado: false, porDia: [] }), pedida: PEDIDA });
    expect(e.tipo).toBe("sem-conexao");
    expect(celulaDeFaixa(e, "2026-11-10", "ab")).toBeNull();
    expect(totalDeFaixa(e, ["2026-11-10"], "d")).toBeNull();
    expect(tooltipDaColuna(e, "ab")).toContain(AVISO_SEM_CONEXAO);
  });

  it("leitura que falhou: '—' com o motivo (AC5)", () => {
    const e = estadoDasFaixas({
      carregando: false,
      dados: resposta({ motivo: "Não foi possível ler as respostas da pesquisa.", porDia: [] }),
      pedida: PEDIDA,
    });
    expect(celulaDeFaixa(e, "2026-11-10", "ab")).toBeNull();
    expect(tooltipDaColuna(e, "d")).toContain("Não foi possível ler");
  });

  it("API antiga (404 Not Found): '—' com o aviso de versão", () => {
    const e = estadoDasFaixas({ carregando: false, erro: { status: 404, mensagem: "Not Found" }, pedida: PEDIDA });
    expect(e.tipo).toBe("indisponivel");
    expect(tooltipDaColuna(e, "ab")).toMatch(/atrás do painel/);
  });

  it("janela devolvida diferente da pedida: '—', não o número de outro período (AC8)", () => {
    const e = estadoDasFaixas({
      carregando: false,
      dados: resposta({ desde: "2026-08-03", ate: "2026-11-30" }),
      pedida: PEDIDA,
    });
    expect(celulaDeFaixa(e, "2026-11-10", "ab")).toBeNull();
  });

  it("carregando: '—'", () => {
    expect(celulaDeFaixa(estadoDasFaixas({ carregando: true, pedida: PEDIDA }), "2026-11-10", "ab")).toBeNull();
  });

  it("respostas sem lead aparecem só no tooltip (P-1)", () => {
    const e = estadoDasFaixas({ carregando: false, dados: resposta(), pedida: PEDIDA });
    expect(tooltipDaColuna(e, "ab")).toContain("2 respostas da pesquisa sem lead");
  });

  it("a janela pedida é a da tabela: `days` dias terminando no hoje do navegador", () => {
    expect(janelaPedida(30, "2026-11-30")).toEqual(PEDIDA);
    expect(hojeDoNavegador(new Date(2026, 10, 5, 23, 59))).toBe("2026-11-05");
  });
});

describe("Story 18.103 — o fio", () => {
  const ler = (rel: string) => readFileSync(resolve(__dirname, "../../..", rel), "utf8");

  it("o LaunchDashboard só liga a contagem pela regra do AC1 e passa à tabela", () => {
    const fonte = ler("components/funnels/launch-dashboard.tsx");
    expect(fonte).toMatch(/deveMostrarColunasDeFaixa\(stageType, !!stageId\)/);
    expect(fonte).toMatch(/useFaixasPorDia\(projectId, funnel\.id, stageId, days, mostraFaixas\)/);
    expect(fonte).toMatch(/faixas=\{mostraFaixas \? faixas : undefined\}/);
  });

  it("a tabela desenha cabeçalho, células do dia e total pelas funções deste módulo", () => {
    const fonte = ler("components/funnels/crossed-funnel-daily-table.tsx");
    // Story 18.106: as três colunas saem de COLUNAS_DE_FAIXA (ab, c, d), com o
    // rótulo "Faixa …" (P-1) — antes eram duas escritas à mão, "Leads A+B"/"Leads D".
    expect(fonte).toMatch(/\{ROTULO_DA_FAIXA\[coluna\]\}/);
    expect(fonte).toMatch(/celulaDeFaixa\(faixas, r\.date, coluna\)/);
    expect(fonte).toMatch(/totalDeFaixa\(faixas, rows\.map\(\(r\) => r\.date\), coluna\)/);
    expect(fonte.match(/COLUNAS_DE_FAIXA\.map\(\(coluna\) =>/g)).toHaveLength(3); // cabeçalho, linha, Total
    expect(fonte).not.toMatch(/Leads A\+B\s*</);
  });
});
