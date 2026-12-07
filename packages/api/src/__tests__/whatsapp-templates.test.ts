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
