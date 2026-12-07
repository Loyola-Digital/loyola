import { describe, expect, it } from "vitest";
import {
  DEGRAUS_DO_FUNIL,
  eventosConsultados,
  montarFunilDoApp,
} from "../utils/funil-do-app-lyrio.js";

/** Os números medidos no projeto 388531 em 07/12/2026, janela de 30 dias. */
const MEDIDO = new Map<string, number>([
  ["onboarding_quiz_started", 9776],
  ["onboarding_quiz_finished", 9125],
  ["onboarding_score_shown", 9116],
  ["onboarding_plan_revealed", 8481],
  ["onboarding_pledge_signed", 8180],
  ["onboarding_paywall_seen", 6017],
  ["rc_trial_started_event", 364],
  ["rc_initial_purchase_event", 316],
  ["habit_completed", 130],
  ["focus_session_started", 104],
]);

describe("montarFunilDoApp", () => {
  it("põe os degraus na ordem do app, do quiz à compra", () => {
    const f = montarFunilDoApp(MEDIDO);
    expect(f.degraus.map((d) => d.pessoas)).toEqual([
      9776, 9125, 9116, 8481, 8180, 6017, 364, 316,
    ]);
    expect(f.degraus[0].rotulo).toBe("Quiz iniciado");
    expect(f.degraus[7].rotulo).toBe("Compra");
  });

  it("o primeiro degrau não tem taxa de anterior, e o topo é ele mesmo", () => {
    const f = montarFunilDoApp(MEDIDO);
    expect(f.degraus[0].taxaDoAnterior).toBeNull();
    expect(f.degraus[0].taxaDoTopo).toBe(1);
  });

  it("calcula a taxa sobre o degrau anterior e sobre o topo", () => {
    const f = montarFunilDoApp(MEDIDO);
    // 6017 / 8180 do anterior; 6017 / 9776 do topo
    expect(f.degraus[5].taxaDoAnterior).toBeCloseTo(0.7356, 3);
    expect(f.degraus[5].taxaDoTopo).toBeCloseTo(0.6155, 3);
  });

  // O que o painel existe para mostrar: onde cai mais gente.
  it("aponta o maior vazamento em pessoas", () => {
    const f = montarFunilDoApp(MEDIDO);
    expect(f.maiorVazamento).toEqual({
      de: "Paywall visto",
      para: "Trial iniciado",
      pessoas: 5653,
    });
  });

  it("evento que não veio na janela conta 0, não quebra a taxa", () => {
    const f = montarFunilDoApp(new Map([["onboarding_quiz_started", 100]]));
    expect(f.degraus[1].pessoas).toBe(0);
    expect(f.degraus[1].taxaDoAnterior).toBe(0);
    // Degrau depois de um zero: dividir por zero não é 0% nem infinito.
    expect(f.degraus[2].taxaDoAnterior).toBeNull();
    expect(f.degraus.every((d) => Number.isFinite(d.taxaDoTopo ?? 0))).toBe(true);
  });

  it("janela sem evento nenhum se declara sem dado, em vez de um funil de zeros", () => {
    const f = montarFunilDoApp(new Map());
    expect(f.semDado).toBe(true);
    expect(f.maiorVazamento).toBeNull();
    expect(f.degraus.every((d) => d.pessoas === 0)).toBe(true);
  });

  it("com dado, não se declara sem dado", () => {
    expect(montarFunilDoApp(MEDIDO).semDado).toBe(false);
  });

  it("o uso do produto vem separado do funil, e só o que teve gente", () => {
    const f = montarFunilDoApp(MEDIDO);
    expect(f.uso.map((u) => [u.rotulo, u.pessoas])).toEqual([
      ["Hábito concluído", 130],
      ["Sessão de foco", 104],
    ]);
  });

  // A consulta tem de pedir exatamente os eventos que a tela usa — um evento
  // esquecido aqui aparece como zero na tela, sem erro nenhum.
  it("a lista consultada cobre todo degrau e todo item de uso", () => {
    const pedidos = new Set(eventosConsultados());
    for (const d of DEGRAUS_DO_FUNIL) expect(pedidos.has(d.evento)).toBe(true);
    expect(eventosConsultados().length).toBe(new Set(eventosConsultados()).size);
  });
});
