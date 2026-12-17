import { describe, expect, it } from "vitest";
import { calcularPaginacao } from "../paginacao";

// O caso que motivou tudo: o `dg-pg06-dez-26` tinha 120 links gerados e a rota
// devolvia 50, sem paginação. 25 por página, 5 páginas.
describe("calcularPaginacao", () => {
  it("primeira página de 120 em 25", () => {
    expect(calcularPaginacao(0, 25, 120, 25)).toEqual({
      pagina: 0,
      totalPaginas: 5,
      primeira: 1,
      ultima: 25,
    });
  });

  it("última página vem incompleta e o intervalo acompanha", () => {
    expect(calcularPaginacao(4, 25, 120, 20)).toEqual({
      pagina: 4,
      totalPaginas: 5,
      primeira: 101,
      ultima: 120,
    });
  });

  it("total encolheu: a página pedida ganha teto em vez de ficar vazia", () => {
    // Estava na página 4 (de 120) e o total caiu para 30 — duas páginas.
    expect(calcularPaginacao(4, 25, 30, 5).pagina).toBe(1);
  });

  it("sem linha nenhuma, o intervalo é zero e não 1–0", () => {
    expect(calcularPaginacao(0, 25, 0, 0)).toEqual({
      pagina: 0,
      totalPaginas: 1,
      primeira: 0,
      ultima: 0,
    });
  });

  it("total exatamente múltiplo não cria página vazia a mais", () => {
    expect(calcularPaginacao(0, 25, 50, 25).totalPaginas).toBe(2);
  });

  it("página negativa não produz offset negativo", () => {
    expect(calcularPaginacao(-3, 25, 120, 25).pagina).toBe(0);
  });
});
