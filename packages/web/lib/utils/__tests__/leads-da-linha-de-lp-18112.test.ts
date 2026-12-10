/**
 * Story 18.112 (T3) — a regra da coluna "Leads" saiu da web para o shared sem
 * mudar NENHUM número que a tela mostra.
 *
 * Lado a lado: a contagem de hoje contra a cópia congelada da de antes
 * (`fixtures/contagem-de-leads-antes-da-18112.ts`), sobre os casos que a regra
 * trata e sobre planilhas geradas com semente fixa. `toEqual` no resultado
 * inteiro: por anúncio, Ad Name, LP, termos, total e diagnóstico da janela.
 *
 * Contatos fictícios.
 */
import { describe, expect, it } from "vitest";
import { ID_DE_ANUNCIO, colunasDoLead, leadDaLinha, recortarPelaJanela } from "@loyola-x/shared";
import { contarLeadsDaPlanilha } from "../contagem-de-leads";
import { CAMPOS_DO_PONTO_4, unirAbasCruasDeLeads } from "../planilhas-de-leads";
import { ehTextoDoLeadForm } from "../leads-da-lp";
import * as antes from "./fixtures/contagem-de-leads-antes-da-18112";
import { AD, CONTEUDOS, TERMOS, abaSorteada, sorteador, type Aba } from "./fixtures/abas-sorteadas-18112";

const HOJE = "2026-11-30";

function ladoALado(abas: Aba[], days: number) {
  const nova = unirAbasCruasDeLeads(abas as never, CAMPOS_DO_PONTO_4);
  const velha = antes.unirAbasCruasDeLeads(abas, antes.CAMPOS_DO_PONTO_4);
  expect(nova).toEqual(velha);
  const contagem = contarLeadsDaPlanilha(nova, { days, colunaDeData: nova.colunaDeData, hoje: HOJE });
  expect(contagem).toEqual(antes.contarLeadsDaPlanilha(velha, { days, colunaDeData: velha.colunaDeData, hoje: HOJE }));
  // A aba crua, sem união: o caminho da `sales` (etapa sem planilha `leads`).
  for (const aba of abas) {
    const janela = { days, colunaDeData: aba.columnMapping?.date, hoje: HOJE };
    expect(contarLeadsDaPlanilha(aba, janela)).toEqual(antes.contarLeadsDaPlanilha(aba, janela));
    expect(contarLeadsDaPlanilha(aba)).toEqual(antes.contarLeadsDaPlanilha(aba));
  }
  return contagem;
}

describe("Story 18.112 — a contagem da tela é a mesma de antes da extração", () => {
  it("em 400 combinações de planilhas geradas (uma e duas abas, 7/30/90 dias)", () => {
    const s = sorteador(18112);
    const visto = { pagos: 0, recortadas: 0, ausente: 0, porLp: 0, porNome: 0 };
    for (let i = 0; i < 400; i++) {
      const abas = Array.from({ length: 1 + (i % 2) }, () => abaSorteada(s));
      const c = ladoALado(abas, s.um([7, 30, 90]));
      visto.pagos += Object.keys(c.leadsPagosPorAnuncio).length;
      visto.recortadas += c.janela.foraDaJanela;
      visto.ausente += Number(c.janela.colunaAusente);
      visto.porLp += Object.keys(c.leadsByLp).length;
      visto.porNome += Object.keys(c.leadsByAdName).length;
    }
    // O sorteio passa por cada ramo: a igualdade não é entre contagens vazias.
    for (const [ramo, n] of Object.entries(visto)) expect(n, ramo).toBeGreaterThan(5);
  });

  it("planilha vazia, nula e sem cabeçalho", () => {
    for (const p of [null, undefined, {}, { headers: [], rows: [] }, { rows: [["a"]] }]) {
      expect(contarLeadsDaPlanilha(p)).toEqual(antes.contarLeadsDaPlanilha(p));
    }
  });

  it("a marca do Lead Form", () => {
    for (const t of [...TERMOS, ...CONTEUDOS]) expect(ehTextoDoLeadForm(t)).toBe(antes.ehTextoDoLeadForm(t));
  });
});

describe("Story 18.112 — a regra da linha", () => {
  const colunas = colunasDoLead(["content", "term", "source"]);
  const ler = (...row: string[]) => leadDaLinha(row, colunas);

  it("conta na URL: paga, com anúncio, sem Lead Form", () => {
    expect(ler(AD, "hot_lpa", "meta")).toMatchObject({ adId: AD, temperatura: "hot", pago: true, contaNaUrl: true });
    expect(ler(AD, "hot_lpa", "ig").contaNaUrl).toBe(false);
    expect(ler(AD, "hot_lpredirect", "meta").contaNaUrl).toBe(false);
    expect(ler("{{ad.id}}", "hot", "meta")).toMatchObject({ temConteudo: true, adId: "", contaNaUrl: false });
    expect(ler("", "hot", "meta")).toMatchObject({ temConteudo: false, contaNaUrl: false });
  });

  it("temperatura do texto: hot antes de cold, e nenhuma quando o texto não diz", () => {
    expect(ler(AD, "cold hot", "meta").temperatura).toBe("hot");
    expect(ler(AD, "COLD", "meta").temperatura).toBe("cold");
    expect(ler(AD, "lpa", "meta").temperatura).toBeNull();
  });

  it("a janela devolve a posição original e o dia de cada linha que ficou", () => {
    const rows = [["31/10/2026"], ["2026-11-05"], ["x"], ["30/11/2026"]];
    const r = recortarPelaJanela(["date"], rows, { days: 30, colunaDeData: "date", hoje: HOJE });
    expect([r.indices, r.dias, r.linhas]).toEqual([[1, 3], ["2026-11-05", "2026-11-30"], [rows[1], rows[3]]]);
    const semColuna = recortarPelaJanela(["outra"], rows, { days: 30, colunaDeData: "date", hoje: HOJE });
    expect([semColuna.indices, semColuna.dias]).toEqual([[0, 1, 2, 3], [null, null, null, null]]);
  });

  it("id de anúncio: 16 a 20 dígitos, sem zero à esquerda", () => {
    const ok = (v: string) => ID_DE_ANUNCIO.test(v);
    expect([AD, "1".repeat(16), "1".repeat(20)].every(ok)).toBe(true);
    expect(["1".repeat(15), "1".repeat(21), "0005511900000001", "5511900000001", "+5511900000001", `${AD}\n`, "bio", ""].some(ok)).toBe(false);
  });
});
