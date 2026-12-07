import { describe, expect, it } from "vitest";
import { normalizarAnalitico } from "../utils/analitico-de-modelos.js";

const ponto = (over: Record<string, unknown>) => ({
  template_id: "T1",
  start: 1793664000,
  end: 1793750400,
  sent: 17,
  delivered: 16,
  read: 13,
  ...over,
});
const resposta = (pontos: unknown[]) => ({
  data: [{ granularity: "DAILY", data_points: pontos }],
});

describe("normalizarAnalitico", () => {
  it("soma os dias do mesmo modelo", () => {
    const m = normalizarAnalitico(resposta([ponto({}), ponto({ sent: 3, delivered: 3, read: 1 })]));
    expect(m.get("T1")).toMatchObject({ enviadas: 20, entregues: 19, lidas: 14 });
  });

  it("separa clique de clique único e guarda o texto do botão", () => {
    const m = normalizarAnalitico(
      resposta([
        ponto({
          clicked: [
            { type: "url_button", button_content: "ENTRAR NO GRUPO", count: 6 },
            { type: "unique_url_button", button_content: "ENTRAR NO GRUPO", count: 5 },
          ],
        }),
      ]),
    );
    expect(m.get("T1")).toMatchObject({
      cliques: 6,
      cliquesUnicos: 5,
      botoes: ["ENTRAR NO GRUPO"],
    });
  });

  // A Meta OMITE `value` quando é zero. `Number(undefined)` é NaN e contamina o total.
  it("custo sem value vira 0, não NaN", () => {
    const m = normalizarAnalitico(
      resposta([
        ponto({ cost: [{ type: "amount_spent" }, { type: "cost_per_delivered" }] }),
        ponto({ cost: [{ type: "amount_spent", value: 1.19 }] }),
      ]),
    );
    expect(m.get("T1")!.custo).toBe(1.19);
  });

  // Custo por clique é derivado, não somado: a Meta manda a média de cada dia.
  it("custo por clique é custo ÷ cliques, e null sem clique", () => {
    const comClique = normalizarAnalitico(
      resposta([
        ponto({
          clicked: [{ type: "url_button", button_content: "B", count: 4 }],
          cost: [{ type: "amount_spent", value: 1 }],
        }),
      ]),
    );
    expect(comClique.get("T1")!.custoPorClique).toBe(0.25);
    expect(normalizarAnalitico(resposta([ponto({})])).get("T1")!.custoPorClique).toBeNull();
  });

  it("ponto sem clicked não quebra", () => {
    expect(normalizarAnalitico(resposta([ponto({})])).get("T1")).toMatchObject({
      cliques: 0,
      botoes: [],
    });
  });

  it("resposta vazia devolve mapa vazio", () => {
    expect(normalizarAnalitico({ data: [] }).size).toBe(0);
    expect(normalizarAnalitico(null).size).toBe(0);
  });
});
