/**
 * Story 18.106 — a faixa C na conta de `faixas-por-dia` (API).
 *
 * AC7 (a) a resposta C conta em `c`, no dia certo, e um dia só com C entra em
 * `porDia`; (b) o invariante do AC6; e o contrato 69 (AC3). O campo `colunas`
 * na resposta da rota é travado nos testes da rota da 18.103/18.105
 * (`faixas-por-dia-18103`, `faixas-compradores-18105`), em todo `toEqual`.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { API_CONTRACT_VERSION } from "@loyola-x/shared/src/contract";
import {
  COLUNAS_DAS_FAIXAS,
  colunaDaFaixa,
  contarFaixasPorDia,
  type LeadDaEtapa,
  type RespostaComFaixa,
} from "../utils/faixas-por-dia.js";

const JANELA = { desde: "2026-12-01", ate: "2026-12-04" };
const lead = (email: string, dia: string | null, telefone = ""): LeadDaEtapa => ({ email, telefone, dia });
const resposta = (email: string, faixa: string | null, telefone = ""): RespostaComFaixa => ({ email, telefone, faixa });

describe("Story 18.106 — (a) a faixa C conta em `c`", () => {
  it("C casada conta em `c`, no dia do lead; o dia só com C entra em `porDia`", () => {
    // Reversão: `colunaDaFaixa` voltar `C → null` → 03/12 some e `c` fica 0.
    const r = contarFaixasPorDia(
      [resposta("ana@x.com", "A"), resposta("caio@x.com", "c"), resposta("cris@x.com", " C "), resposta("davi@x.com", "D")],
      [lead("ana@x.com", "2026-12-01"), lead("caio@x.com", "2026-12-01"), lead("cris@x.com", "2026-12-03"), lead("davi@x.com", "2026-12-02")],
      JANELA,
    );
    expect(r.porDia).toEqual([
      { dia: "2026-12-01", ab: 1, c: 1, d: 0 },
      { dia: "2026-12-02", ab: 0, c: 0, d: 1 },
      { dia: "2026-12-03", ab: 0, c: 1, d: 0 }, // só C
    ]);
    expect(r).toMatchObject({ respostas: 4, casadas: 4, semLead: 0 });
  });

  it("a primeira resposta vence também para C (C e depois A conta como C)", () => {
    const r = contarFaixasPorDia(
      [resposta("ana@x.com", "C"), resposta("ana@x.com", "A")],
      [lead("ana@x.com", "2026-12-02")],
      JANELA,
    );
    expect(r.porDia).toEqual([{ dia: "2026-12-02", ab: 0, c: 1, d: 0 }]);
  });

  it("a primeira resposta vence também ANTES da C (A→C conta como A; D→C como D) — TEST-002 do QA", () => {
    // Reversão: deixar uma resposta C posterior sobrescrever a primeira → `c` vira 2.
    const r = contarFaixasPorDia(
      [resposta("ana@x.com", "A"), resposta("ana@x.com", "C"), resposta("davi@x.com", "D"), resposta("davi@x.com", "C")],
      [lead("ana@x.com", "2026-12-02"), lead("davi@x.com", "2026-12-02")],
      JANELA,
    );
    expect(r.porDia).toEqual([{ dia: "2026-12-02", ab: 1, c: 0, d: 1 }]);
  });

  it("P-2: faixa fora de A–D (E, vazia, nula) não entra em nenhuma coluna", () => {
    expect(colunaDaFaixa("E")).toBeNull();
    expect(colunaDaFaixa("")).toBeNull();
    expect(colunaDaFaixa(null)).toBeNull();
    expect(colunaDaFaixa("CC")).toBeNull();
    expect(colunaDaFaixa("c")).toBe("c");
    const r = contarFaixasPorDia([resposta("eva@x.com", "E")], [lead("eva@x.com", "2026-12-02")], JANELA);
    expect(r.porDia).toEqual([]);
    expect(r).toMatchObject({ casadas: 1, semLead: 0 });
  });

  it("C fora da janela não entra", () => {
    const r = contarFaixasPorDia([resposta("ana@x.com", "C")], [lead("ana@x.com", "2026-11-30")], JANELA);
    expect(r.porDia).toEqual([]);
  });
});

describe("Story 18.106 — (b) invariante do AC6: A+B + C + D ≤ leads do dia", () => {
  it("em todo dia, a soma das três colunas não passa dos leads (ingressos únicos, na Paga) do dia", () => {
    const faixas = ["A", "B", "C", "D", "E", null];
    const leads: LeadDaEtapa[] = [];
    const respostas: RespostaComFaixa[] = [];
    for (let i = 0; i < 60; i++) {
      const dia = `2026-12-0${(i % 4) + 1}`;
      leads.push(lead(`p${i}@x.com`, dia, i % 5 === 0 ? `1199999${String(i).padStart(4, "0")}` : ""));
      // Algumas pessoas respondem duas vezes, algumas não respondem, algumas só pelo telefone.
      if (i % 7 !== 0) respostas.push(resposta(i % 5 === 0 ? "" : `p${i}@x.com`, faixas[i % 6], i % 5 === 0 ? `+55 1199999${String(i).padStart(4, "0")}` : ""));
      if (i % 3 === 0) respostas.push(resposta(`p${i}@x.com`, faixas[(i + 2) % 6]));
    }
    respostas.push(resposta("ninguem@x.com", "C")); // sem lead → semLead
    const r = contarFaixasPorDia(respostas, leads, JANELA);
    const leadsDoDia = new Map<string, number>();
    for (const l of leads) leadsDoDia.set(l.dia!, (leadsDoDia.get(l.dia!) ?? 0) + 1);
    expect(r.porDia.length).toBeGreaterThan(0);
    for (const { dia, ab, c, d } of r.porDia) {
      expect(ab + c + d).toBeLessThanOrEqual(leadsDoDia.get(dia)!);
    }
    expect(r.porDia.reduce((s, x) => s + x.c, 0)).toBeGreaterThan(0);
    expect(r.semLead).toBe(1);
  });
});

describe("Story 18.106 — (AC3) `colunas` e o contrato 69", () => {
  it("a API declara as três colunas, nesta ordem", () => {
    expect([...COLUNAS_DAS_FAIXAS]).toEqual(["ab", "c", "d"]);
  });

  it("a rota põe `colunas` na base (toda resposta, inclusive `configurado: false`) e na resposta da conta", () => {
    // Reversão: tirar `colunas` da base → a resposta sem Lead Scoring não discrimina a API.
    const fonte = readFileSync(resolve(__dirname, "../routes/lead-scoring.ts"), "utf8");
    expect(fonte).toMatch(/const base = \{ desde, ate, colunas, porDia:/);
    expect(fonte).toMatch(/return \{ desde, ate, colunas, configurado: true, fonte, \.\.\.contarFaixasPorDia\(/);
  });

  it("o contrato sobe para 69 com a entrada de histórico da 18.106", () => {
    expect(API_CONTRACT_VERSION).toBeGreaterThanOrEqual(69);
    const contrato = readFileSync(resolve(__dirname, "../../../shared/src/contract.ts"), "utf8");
    expect(contrato).toMatch(/\/\/ v69 \(Story 18\.106[\s\S]*API_CONTRACT_VERSION = (69|[7-9]\d)/);
  });
});
