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

type Aba = { headers: string[]; rows: string[][]; columnMapping: Record<string, string | undefined> | null };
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

const AD = "120250000000000001";
const CONTEUDOS = [
  AD, `_${AD}`, `ag:${AD}`, `ag:_${AD}`, "120250000000000002", "", "   ", "{{ad.id}}", `{"co":"${AD}","v":1}`, '{"url":"x"}',
  '{"org","org"}', "BIO-Hot", "lpc_cold", "ad_lpredirect", "5511900000001",
];
const TERMOS = ["hot_lpa", "COLD_lpb", "lpa", "", "hot cold", "vencedores_lpredirect", "LPREDIRECT hot", "broad", " Hot "];
const ORIGENS = ["meta", "Meta ", "meta-ads", "google-ads", "google", "ig", ""];
const DATAS = [
  "30/11/2026", "01/11/2026", "31/10/2026", "2026-11-15", "2026-11-30T23:30:00-03:00", "2026-12-01T02:00:00Z", "01/12/2026",
  "", "sem data", "15/11/2026 10:20",
];
const NOMES = ["adv01", " adv01 ", "ADV01", "", "ad02"];
/** Cabeçalhos por papel: o reconhecido, o que só o mapeamento acha, e sem o papel. */
const CABECALHOS = {
  date: ["data", "Created_Time", null],
  utm_content: ["content", " UTM_Content ", "co=", "ad_id", null],
  utm_term: ["utm_term", "Term", "t=", "adset", null],
  utm_source: ["source", "UTM_SOURCE", "platform", null],
  "ad name": ["Ad Name", "nome do anúncio", "adname", null],
} as const;

function sorteador(semente: number) {
  let x = semente;
  const numero = () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
  return { numero, um: <T>(lista: readonly T[]): T => lista[Math.floor(numero() * lista.length)]! };
}

function abaSorteada(s: ReturnType<typeof sorteador>): Aba {
  const papeis = Object.keys(CABECALHOS) as (keyof typeof CABECALHOS)[];
  const colunas: { papel: string; nome: string }[] = [];
  const columnMapping: Record<string, string | undefined> = {};
  for (const papel of papeis) {
    const nome = s.um<string | null>(CABECALHOS[papel]);
    if (nome) colunas.push({ papel, nome });
    if (papel !== "ad name" && s.numero() < 0.6) columnMapping[papel] = s.numero() < 0.15 ? "coluna que sumiu" : (nome ?? "");
  }
  // As posições 5 e 7 (a reserva) caem em colunas diferentes a cada aba.
  for (let i = 0; i < 4; i++) colunas.push({ papel: "outra", nome: `x${i}` });
  colunas.sort(() => s.numero() - 0.5);
  const valores: Record<string, readonly string[]> = {
    date: DATAS, utm_content: CONTEUDOS, utm_term: TERMOS, utm_source: ORIGENS, "ad name": NOMES, outra: [...CONTEUDOS, ...TERMOS],
  };
  const rows = Array.from({ length: 40 }, () => {
    const row = colunas.map((c) => s.um(valores[c.papel]!));
    return s.numero() < 0.1 ? row.slice(0, 3) : row; // linha curta, como o Sheets devolve
  });
  return { headers: colunas.map((c) => c.nome), rows, columnMapping: s.numero() < 0.1 ? null : columnMapping };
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
