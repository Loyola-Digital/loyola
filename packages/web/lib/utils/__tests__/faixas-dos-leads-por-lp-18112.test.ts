/**
 * Story 18.112 — as faixas por LP da Captação Gratuita.
 *
 * 1. AC10 (a): a conta da API e a do "Leads" da tela sobre as MESMAS planilhas,
 *    com a função real de cada lado, inclusive quando a regra cai na reserva por
 *    posição (5/7) e quando `utm_content` está mapeado para um cabeçalho ausente.
 * 2. Os textos e os números das células, do Total e do cabeçalho (AC4, AC7, AC8).
 *
 * O fio inteiro (rota → hook → célula) está em
 * `components/funnels/__tests__/lp-section-faixas-dos-leads-18112.test.tsx`.
 *
 * Contatos fictícios. Cada teste diz a mutação que o derruba.
 */
import { describe, expect, it, vi } from "vitest";
import { ID_DE_ANUNCIO, type FaixasPorTemperatura } from "@loyola-x/shared";
import {
  contarFaixasDosLeadsPorAnuncio,
  leadsDaPlanilhaDeVendas,
  leadsDasPlanilhasDeLeads,
} from "../../../../api/src/utils/faixas-dos-leads-por-lp";
import { contarLeadsDaPlanilha } from "../contagem-de-leads";
import { CAMPOS_DO_PONTO_4, unirAbasCruasDeLeads } from "../planilhas-de-leads";
import {
  MOTIVO_LINHA_DO_PIXEL,
  MOTIVO_MOMENTOS_DIFERENTES,
  decidirFaixasDosLeads,
  faixasDosLeadsNaLinha,
  faixasDosLeadsNoTotal,
  pessoasForaDaTabela,
  tooltipDoCabecalhoDaFaixaDosLeads,
} from "../faixas-por-lp";
import { abaSorteada, sorteador, type Aba } from "./fixtures/abas-sorteadas-18112";

vi.mock("../../../../api/src/services/google-sheets", () => ({ readSheetData: vi.fn() }));

const HOJE = "2026-11-30";
type Contagem = Record<string, { todos: number; hot: number; cold: number }>;

/** O "Leads" da tela por anúncio: só os ids que a API pode devolver. */
function peloWeb(abas: Aba[], days: number, fonte: "leads" | "sales"): Contagem {
  const unida = unirAbasCruasDeLeads(abas as never, CAMPOS_DO_PONTO_4);
  const contagem =
    fonte === "leads"
      ? contarLeadsDaPlanilha(unida, { days, colunaDeData: unida.colunaDeData, hoje: HOJE })
      : contarLeadsDaPlanilha(abas[0], { days, colunaDeData: abas[0]!.columnMapping?.date, hoje: HOJE });
  return Object.fromEntries(
    Object.entries(contagem.leadsPagosPorAnuncio)
      .filter(([adId]) => ID_DE_ANUNCIO.test(adId))
      .map(([adId, n]) => [adId, { todos: n.total, hot: n.hot, cold: n.cold }]),
  );
}

/** A API com todo mundo na faixa A: cada pessoa vale 1 no anúncio dela. */
function pelaApi(abas: Aba[], days: number, fonte: "leads" | "sales", emails: string[]): Contagem {
  const lidas = abas.map((a, i) => ({
    planilha: { id: `${i}`, label: "", columnMapping: a.columnMapping as never },
    dados: { headers: a.headers, rows: a.rows },
  }));
  const leads = fonte === "leads" ? leadsDasPlanilhasDeLeads(lidas) : leadsDaPlanilhaDeVendas(lidas[0]!);
  const respostas = emails.map((email) => ({ email, telefone: "", faixa: "A" }));
  const { itens } = contarFaixasDosLeadsPorAnuncio(respostas, leads, { days, ate: HOJE });
  return Object.fromEntries(itens.map((i) => [i.adId, { todos: i.todos.ab, hot: i.hot.ab, cold: i.cold.ab }]));
}

describe("Story 18.112 — AC10 (a): a API conta os mesmos leads que a coluna Leads", () => {
  // Com um e-mail por linha e todos na faixa A, "pessoas na faixa" = "leads". Mutações:
  // a API com outra lista de campos (`CAMPOS_DE_LEADS_DA_API`), com o recorte de
  // campanha, com o Lead Form, sem a janela, ou com a pessoa de outra linha.
  it.each(["leads", "sales"] as const)("planilha `%s`: igual por anúncio × temperatura, em 300 combinações", (fonte) => {
    const s = sorteador(fonte === "leads" ? 1 : 2);
    const visto = { anuncios: 0, porPosicao: 0, conteudoAusente: 0 };
    for (let i = 0; i < 300; i++) {
      const emails: string[] = [];
      const novo = () => {
        emails.push(`p${emails.length}@exemplo.test`);
        return emails.at(-1)!;
      };
      const abas = Array.from({ length: fonte === "leads" ? 1 + (i % 2) : 1 }, () => abaSorteada(s, novo));
      const days = s.um([7, 30, 90]);
      const web = peloWeb(abas, days, fonte);
      expect(pelaApi(abas, days, fonte, emails)).toEqual(web);

      const n = Object.keys(web).length;
      visto.anuncios += n;
      const semConteudo = !abas[0]!.headers.some((h) => ["content", "utm_content", "co="].includes(h.trim().toLowerCase()));
      if (n > 0 && semConteudo && !abas[0]!.columnMapping?.utm_content) visto.porPosicao++;
      if (abas.some((a) => a.columnMapping?.utm_content === "coluna que sumiu")) visto.conteudoAusente++;
    }
    for (const [ramo, n] of Object.entries(visto)) expect(n, ramo).toBeGreaterThan(5);
  });

  // AC5. Mutação: a pessoa contar em cada anúncio em que aparece.
  it("com a pessoa repetida: nunca acima do Leads, em nenhuma temperatura, e cada pessoa uma vez", () => {
    const s = sorteador(3);
    const pool = Array.from({ length: 12 }, (_, i) => `p${i}@exemplo.test`);
    let repetidas = 0;
    for (let i = 0; i < 200; i++) {
      const abas = [abaSorteada(s, () => s.um(pool)), abaSorteada(s, () => s.um(pool))];
      const web = peloWeb(abas, 30, "leads");
      const api = pelaApi(abas, 30, "leads", pool);
      let pessoas = 0;
      for (const [adId, n] of Object.entries(api)) {
        for (const t of ["todos", "hot", "cold"] as const) expect(n[t]).toBeLessThanOrEqual(web[adId]![t]);
        pessoas += n.todos;
      }
      expect(pessoas).toBeLessThanOrEqual(pool.length);
      if (Object.values(web).reduce((t, n) => t + n.todos, 0) > pessoas) repetidas++;
    }
    expect(repetidas).toBeGreaterThan(50);
  });
});

const OK = { tipo: "ok" as const, semLinha: 0, foraDaTabela: 0 };
const f = (ab: number, c = 0, d = 0) => ({ ab, c, d });

describe("Story 18.112 — AC4: a célula e o Total", () => {
  it("célula: o número, e o % sobre o Leads da linha no título", () => {
    const r = faixasDosLeadsNaLinha({ leads: 12, leadsFonte: "planilha", faixasDosLeads: f(3, 1) }, OK);
    expect(r.valores).toEqual({ faixaAB: 3, faixaC: 1, faixaD: 0 });
    expect(r.titulos).toEqual({
      faixaAB: "3 de 12 leads da LP (25%)", faixaC: "1 de 12 leads da LP (8,3%)", faixaD: "0 de 12 leads da LP (0%)",
    });
    // Hot numa LP só com leads Cold: 0 é zero, sem dividir por zero.
    expect(faixasDosLeadsNaLinha({ leads: 0, leadsFonte: "planilha" }, OK).titulos.faixaC).toBe("0 de 0 leads da LP");
  });

  const a = { leads: 60, leadsFonte: "planilha" as const, faixasDosLeads: f(20) };
  const b = { leads: 40, leadsFonte: "planilha" as const, faixasDosLeads: f(10, 5) };
  const pixel = (leads: number) => ({ leads, leadsFonte: "pixel" as const, faixasDosLeads: f(0) });

  // Mutação: pôr os leads do pixel na base do %.
  it("Total: sem pixel, com pixel, e com linha pixel sem leads", () => {
    expect(faixasDosLeadsNoTotal([a, b], OK)).toMatchObject({
      valores: { faixaAB: 30, faixaC: 5, faixaD: 0 },
      titulos: { faixaAB: "30 de 100 leads do Total (30%)" },
    });
    expect(faixasDosLeadsNoTotal([a, pixel(200), b], OK).titulos.faixaAB).toBe(
      "30 de 100 leads das LPs com lead na planilha (30%). Os 200 leads do pixel ficam fora desta conta.",
    );
    expect(faixasDosLeadsNoTotal([a, b, pixel(1)], OK).titulos.faixaAB).toMatch(/O lead do pixel fica fora desta conta\.$/);
    expect(faixasDosLeadsNoTotal([a, b, pixel(0)], OK).titulos.faixaAB).toBe("30 de 100 leads do Total (30%)");
  });

  it("Total só com linhas do pixel: '—' com o motivo, nunca 0", () => {
    const r = faixasDosLeadsNoTotal([pixel(200), pixel(0)], OK);
    expect(r.valores).toEqual({ faixaAB: null, faixaC: null, faixaD: null });
    expect(r.titulos.faixaD).toBe(MOTIVO_LINHA_DO_PIXEL);
  });

  // Mutação: comparar só uma faixa, ou só o Total (60 + 41 ≤ 100 esconderia a linha).
  it("A+B + C + D acima do Leads da linha: '—' nela e no Total; igual ao Leads é número", () => {
    const passou = { leads: 3, leadsFonte: "planilha" as const, faixasDosLeads: f(2, 1, 1) };
    expect(faixasDosLeadsNaLinha(passou, OK).titulos.faixaAB).toBe(MOTIVO_MOMENTOS_DIFERENTES);
    expect(faixasDosLeadsNoTotal([a, passou], OK).titulos.faixaAB).toBe(MOTIVO_MOMENTOS_DIFERENTES);
    expect(faixasDosLeadsNaLinha({ ...passou, leads: 4 }, OK).valores.faixaAB).toBe(2);
  });
});

describe("Story 18.112 — AC7: a ordem dos motivos", () => {
  const porAnuncio = { itens: [], respostas: 0, casadas: 0, semLinha: 4 };
  const dados = { colunas: ["ab", "c", "d"] as const, desde: "2026-11-01", ate: HOJE, estado: "ok" as const, porAnuncio };
  const base = { modoRotulo: false, papel: "admin", leitura: "ok" as const, dados, erro: null, pedida: { desde: "2026-11-01", ate: HOJE } };
  const motivo = (extra: object) => {
    const r = decidirFaixasDosLeads({ ...base, ...extra });
    return r.tipo === "sem" ? r.motivo : r.tipo;
  };

  // Cada linha junta o motivo com os que vêm DEPOIS dele. Mutação: trocar dois `if`.
  it("cada motivo vence os seguintes", () => {
    const outraJanela = { ...dados, desde: "2026-11-24" };
    const naoAchou = { status: 404, mensagem: "Not Found" };
    expect(motivo({ modoRotulo: true, leitura: "falhou" })).toMatch(/^A API ainda não conta/);
    expect(motivo({ leitura: "falhou", erro: naoAchou, dados: undefined })).toBe("Não foi possível ler a planilha de leads da etapa.");
    expect(motivo({ papel: "guest", dados: undefined })).toBe("Não foi possível ler a planilha de leads da etapa.");
    expect(motivo({ erro: naoAchou, dados: undefined })).toMatch(/^A API ainda não conta/);
    expect(motivo({ erro: { status: 404, mensagem: "Etapa não encontrada" } })).toBe(
      "Não foi possível carregar as faixas por LP: Etapa não encontrada",
    );
    expect(motivo({ dados: { ...outraJanela, colunas: ["ab"], estado: "sem_lead_scoring" } })).toMatch(/^A API ainda não conta/);
    expect(motivo({ dados: { ...outraJanela, estado: "sem_lead_scoring" } })).toMatch(/^Conecte a pesquisa/);
    expect(motivo({ dados: outraJanela })).toBe(
      "As faixas vieram para 2026-11-24 a 2026-11-30, e a tabela mostra 2026-11-01 a 2026-11-30.",
    );
    expect(motivo({ dados: undefined })).toBe("carregando");
    expect(motivo({ papel: null, leitura: "carregando", dados: undefined })).toBe("carregando");
    expect(motivo({})).toBe("ok");
  });
});

describe("Story 18.112 — AC8: o cabeçalho", () => {
  it("diz quem entra, a regra do primeiro cadastro e o filtro", () => {
    const t = tooltipDoCabecalhoDaFaixaDosLeads("ab", OK);
    expect(t).toMatch(/^Faixa A\+B: leads pagos que a coluna Leads conta nesta LP/);
    expect(t).toContain("(a mesma faixa da Dados diários)");
    expect(t).toContain(
      'Cada pessoa conta uma vez, na LP do primeiro cadastro dela por anúncio no período. Quem se cadastrou em mais de uma LP aparece só na primeira, embora "Leads" conte cada cadastro.',
    );
    expect(t).toContain("Com Hot/Cold ou Vídeo/Estático ligado, vale o anúncio do primeiro cadastro.");
    expect(t).not.toMatch(/sem linha no período|não está na tabela/);
  });

  it("conta as respostas sem linha e as pessoas fora da tabela, no singular e no plural", () => {
    const t = (semLinha: number, foraDaTabela: number) => tooltipDoCabecalhoDaFaixaDosLeads("c", { tipo: "ok", semLinha, foraDaTabela });
    expect(t(1, 2)).toMatch(/1 resposta da pesquisa ficou sem linha no período/);
    expect(t(1, 2)).toMatch(/2 pessoas com faixa têm o primeiro cadastro num anúncio que não está na tabela e não aparecem/);
    expect(t(82, 0)).toMatch(/82 respostas da pesquisa ficaram sem linha no período/);
    expect(t(82, 0)).not.toMatch(/não está na tabela/);
  });

  it("pessoas fora da tabela: a soma de `todos` dos anúncios sem linha", () => {
    const item = (todos: ReturnType<typeof f>): FaixasPorTemperatura => ({ todos, hot: f(0), cold: f(0) });
    const porAnuncio = new Map([["1", item(f(1, 2, 3))], ["2", item(f(4))]]);
    expect(pessoasForaDaTabela(porAnuncio, [{ adId: "2" }])).toBe(6);
    expect(pessoasForaDaTabela(porAnuncio, [{ adId: "1" }, { adId: "2" }])).toBe(0);
  });
});
