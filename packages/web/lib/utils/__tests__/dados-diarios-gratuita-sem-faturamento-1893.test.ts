import { readFileSync } from "node:fs";
import { COLUNAS_DE_FAIXA } from "@/lib/utils/faixas-por-dia";
import { describe, it, expect } from "vitest";

// Story 18.93 — na variante não-Paga (toda etapa fora de `ehCaptacaoPaga`) a
// tabela "Dados diários" não tem coluna de faturamento: era sempre R$ 0,00 (a
// planilha de leads não traz `value`). A Paga segue com Faturamento único e
// Faturamento Total. Teste de fio: lê o fonte do componente, porque o vitest do
// web não coleta `.test.tsx` ao lado dele.
//
// Prova pela reversão (T3): devolver o ramo `) : ( <TableHead title={TT.faturamento}>
// Faturamento</TableHead> )` derruba o 1º, o 2º e o 4º `it`.

const fonte = readFileSync(
  new URL("../../../components/funnels/crossed-funnel-daily-table.tsx", import.meta.url),
  "utf8",
);

function secao(abre: string, fecha: string): string {
  const inicio = fonte.indexOf(abre);
  const fim = fonte.indexOf(fecha, inicio);
  expect(inicio).toBeGreaterThan(-1);
  expect(fim).toBeGreaterThan(inicio);
  return fonte.slice(inicio, fim);
}

/** Trechos `{isPaidCapture && …}` da seção, do `{` até o `}` que o fecha. */
function blocosSoDaPaga(trecho: string, abertura: RegExp = /\{isPaidCapture\s*&&/g): string[] {
  const blocos: string[] = [];
  const re = new RegExp(abertura.source, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(trecho)) !== null) {
    let profundidade = 0;
    let i = m.index;
    for (; i < trecho.length; i++) {
      if (trecho[i] === "{") profundidade++;
      else if (trecho[i] === "}" && --profundidade === 0) break;
    }
    blocos.push(trecho.slice(m.index, i + 1));
    re.lastIndex = i + 1;
  }
  return blocos;
}

/** Colunas por variante: a Paga vê tudo; a Gratuita, tudo menos os blocos só da Paga. */
function colunas(trecho: string, celula: RegExp): { paga: number; gratuita: number } {
  const conta = (s: string) => (s.match(celula) ?? []).length;
  const paga = conta(trecho);
  const soDaPaga = blocosSoDaPaga(trecho).reduce((n, b) => n + conta(b), 0);
  return { paga, gratuita: paga - soDaPaga };
}

describe("Story 18.93 — Dados diários da Gratuita sem Faturamento (AC1, AC5)", () => {
  it("o cabeçalho não tem a coluna 'Faturamento' solta, nem o tooltip dela", () => {
    expect(fonte).not.toContain("title={TT.faturamento}");
    expect(fonte).not.toMatch(/>\s*Faturamento\s*<\/TableHead>/);
  });

  it("nenhuma célula lê o faturamento da planilha de leads (dia ou total)", () => {
    expect(fonte).not.toMatch(/\br\.faturamento\b/);
    expect(fonte).not.toMatch(/\btotals\.faturamento\b/);
  });

  it("a Paga mantém Faturamento único e Faturamento Total, só sob `isPaidCapture && (` (AC2)", () => {
    // Cabeçalho, célula por dia e total: as duas colunas, nessa ordem.
    expect(fonte).toMatch(
      /\{isPaidCapture && \(\s*<>\s*<TableHead[^>]*title=\{TT\.fatUnico\}[^>]*>\s*Faturamento único\s*<\/TableHead>\s*<TableHead[^>]*title=\{TT\.fatTotal\}[^>]*>\s*Faturamento Total\s*<\/TableHead>/,
    );
    expect(fonte).toMatch(
      /\{isPaidCapture && \(\s*<>\s*<TableCell[^>]*>\s*\{hasSalesData\s*\?\s*fmtCurrency\(fatUnicoDia\(r\.date\)\)[\s\S]*?fmtCurrency\(fatTotalDia\(r\.date\)\)/,
    );
    expect(fonte).toMatch(
      /\{isPaidCapture && \(\s*<>\s*<TableCell[^>]*>\s*\{hasSalesData \? fmtCurrency\(totFatUnico\)[\s\S]*?fmtCurrency\(totFatTotal\)/,
    );
  });

  it("cabeçalho, linha do dia e total têm o mesmo número de células: 17 na Gratuita, 22 na Paga (AC1, AC3)", () => {
    // Story 18.103: as colunas Leads A+B e Leads D vivem num bloco `{faixas && …}`
    // (opcional). Sem elas, as contagens da 18.93 seguem; com elas, +2 nas duas.
    const semFaixas = (s: string) =>
      blocosSoDaPaga(s, /\{faixas\s*&&/g).reduce((resto, bloco) => resto.replace(bloco, ""), s);
    // Story 18.106: as faixas saem de `COLUNAS_DE_FAIXA.map` — UMA célula escrita
    // vira uma por coluna (A+B, C, D). Para contar como na tela, o bloco é
    // repetido `COLUNAS_DE_FAIXA.length` vezes; antes eram duas células à mão (+2).
    const comFaixasNaTela = (s: string) =>
      blocosSoDaPaga(s, /\{faixas\s*&&/g).reduce((resto, bloco) => {
        expect(bloco).toMatch(/COLUNAS_DE_FAIXA\.map\(/);
        return resto.replace(bloco, bloco.repeat(COLUNAS_DE_FAIXA.length));
      }, s);
    const CAB = /<TableHead[\s>]/g;
    const CEL = /<TableCell[\s>]|<CelulaConsolidada\b/g;
    for (const [variante, filtro, esperado] of [
      ["sem as colunas de faixa", semFaixas, { paga: 22, gratuita: 17 }],
      ["com as colunas de faixa (18.103 + Faixa C da 18.106)", comFaixasNaTela, { paga: 25, gratuita: 20 }],
    ] as const) {
      const cabecalho = colunas(filtro(secao("<TableHeader>", "</TableHeader>")), CAB);
      const dia = colunas(filtro(secao("<TableBody>", "</TableBody>")), CEL);
      const total = colunas(filtro(secao("<TableFooter>", "</TableFooter>")), CEL);

      // Alinhamento: o rodapé e as linhas espelham o cabeçalho nas duas variantes.
      expect(dia, variante).toEqual(cabecalho);
      expect(total, variante).toEqual(cabecalho);
      // Contagens fixadas pelos AC1 (Gratuita 18 → 17) e AC3 (Paga segue com 22).
      expect(cabecalho, variante).toEqual(esperado);
    }
  });
});
