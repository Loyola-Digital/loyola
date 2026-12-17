import { afterEach, describe, expect, it, vi } from "vitest";
import { analiticoDeModelos, listarModelos } from "../services/whatsapp-templates.js";

afterEach(() => vi.unstubAllGlobals());

function responder(cargas: unknown[]) {
  const chamadas: string[] = [];
  let i = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      chamadas.push(url);
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => cargas[i++],
      };
    }),
  );
  return chamadas;
}

const ponto = (id: string, sent: number) => ({
  template_id: id,
  start: 1793664000,
  end: 1793750400,
  sent,
  delivered: sent,
  read: 0,
});

describe("analiticoDeModelos", () => {
  // 10 ids por chamada foi o que a Meta aceitou na medição de 03/12/2026.
  it("quebra em lotes de 10 e mescla os lotes", async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `T${i}`);
    const chamadas = responder([
      { data: [{ data_points: ids.slice(0, 10).map((id) => ponto(id, 1)) }] },
      { data: [{ data_points: ids.slice(10).map((id) => ponto(id, 2)) }] },
    ]);
    const m = await analiticoDeModelos("W1", "tok", {
      templateIds: ids,
      de: new Date("2026-10-01"),
      ate: new Date("2026-10-31"),
    });
    expect(chamadas).toHaveLength(2);
    expect(m.size).toBe(12);
    expect(m.get("T11")!.enviadas).toBe(2);
  });

  // O bug de 17/12/2026: a Meta devolve 25 `data_points` por página, os dias
  // MAIS ANTIGOS primeiro. Sem seguir o `paging.next`, o disparo de ontem some e
  // a aba diz "nenhum envio no período" com 1.012 envios na conta.
  it("segue a paginação dos data_points e SOMA o mesmo modelo entre páginas", async () => {
    const chamadas = responder([
      {
        data: [{ data_points: [ponto("T1", 3)] }],
        paging: { next: "https://graph.facebook.com/v21.0/W1/template_analytics?after=p2" },
      },
      { data: [{ data_points: [ponto("T1", 1012)] }] },
    ]);
    const m = await analiticoDeModelos("W1", "tok", {
      templateIds: ["T1"],
      de: new Date("2026-11-17"),
      ate: new Date("2026-12-17"),
    });
    expect(chamadas).toHaveLength(2);
    // Sobrescrever a página 1 pela 2 daria 1012; somar as duas dá 1015.
    expect(m.get("T1")!.enviadas).toBe(1015);
    expect(chamadas[0]).toContain("limit=500");
  });

  it("página sem ponto encerra o lote mesmo com paging.next", async () => {
    const chamadas = responder([
      {
        data: [{ data_points: [ponto("T1", 5)] }],
        paging: { next: "https://graph.facebook.com/v21.0/W1/template_analytics?after=p2" },
      },
      {
        data: [{ data_points: [] }],
        paging: { next: "https://graph.facebook.com/v21.0/W1/template_analytics?after=p3" },
      },
    ]);
    const m = await analiticoDeModelos("W1", "tok", {
      templateIds: ["T1"],
      de: new Date("2026-11-17"),
      ate: new Date("2026-12-17"),
    });
    expect(chamadas).toHaveLength(2);
    expect(m.get("T1")!.enviadas).toBe(5);
  });

  it("lista vazia não chama a Meta", async () => {
    const chamadas = responder([]);
    const m = await analiticoDeModelos("W1", "tok", {
      templateIds: [],
      de: new Date(),
      ate: new Date(),
    });
    expect(chamadas).toHaveLength(0);
    expect(m.size).toBe(0);
  });
});

describe("listarModelos", () => {
  it("segue a paginação e extrai o botão de URL", async () => {
    responder([
      {
        data: [
          {
            id: "T1",
            name: "a",
            status: "APPROVED",
            components: [
              {
                type: "BUTTONS",
                buttons: [
                  { type: "URL", text: "IR", url: "https://links.danilogato.com.br/11olL" },
                ],
              },
            ],
          },
        ],
        paging: { next: "https://graph.facebook.com/v21.0/W1/message_templates?after=x" },
      },
      { data: [{ id: "T2", name: "b", status: "APPROVED", components: [] }] },
    ]);
    const modelos = await listarModelos("W1", "tok");
    expect(modelos.map((m) => m.id)).toEqual(["T1", "T2"]);
    expect(modelos[0].botao).toEqual({
      texto: "IR",
      url: "https://links.danilogato.com.br/11olL",
    });
    expect(modelos[1].botao).toBeNull();
  });
});
