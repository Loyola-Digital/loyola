import { describe, expect, it } from "vitest";
import { botaoDeUrlDoModelo, idDoShortlink, utmDoDestino } from "../utils/utm-do-disparo.js";

const DESTINO =
  "https://lps.danilogato.com.br/dg-pg05-vendas-a/?utm_campaign=dgpg05&utm_medium=x1" +
  "&utm_source=whatsapp&utm_term=alunos-antigos&utm_content=org";

describe("botaoDeUrlDoModelo", () => {
  it("acha o botão de URL entre os componentes", () => {
    expect(
      botaoDeUrlDoModelo([
        { type: "BODY", text: "oi" },
        {
          type: "BUTTONS",
          buttons: [
            { type: "QUICK_REPLY", text: "PRECISO DE AJUDA" },
            { type: "URL", text: "GARANTIR AGORA", url: "https://links.danilogato.com.br/11olL" },
          ],
        },
      ]),
    ).toEqual({ texto: "GARANTIR AGORA", url: "https://links.danilogato.com.br/11olL" });
  });

  // 63 dos 98 modelos. Não é erro: é um estado da tabela.
  it("modelo só com quick reply devolve null", () => {
    expect(
      botaoDeUrlDoModelo([{ type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "X" }] }]),
    ).toBeNull();
    expect(botaoDeUrlDoModelo(undefined)).toBeNull();
  });
});

describe("idDoShortlink", () => {
  it("tira o id do encurtador do Danilo", () => {
    expect(idDoShortlink("https://links.danilogato.com.br/11olL")).toBe("11olL");
  });
  it("aceita hi.switchy.io e barra no fim", () => {
    expect(idDoShortlink("https://hi.switchy.io/abc1/")).toBe("abc1");
  });
  it("link que não é do encurtador devolve null", () => {
    expect(idDoShortlink("https://lps.danilogato.com.br/dg-pg05-vendas-a/")).toBeNull();
    expect(idDoShortlink("nem-url")).toBeNull();
  });
});

describe("utmDoDestino", () => {
  it("lê os quatro utm do destino real", () => {
    expect(utmDoDestino(DESTINO)).toEqual({
      campaign: "dgpg05",
      medium: "x1",
      source: "whatsapp",
      term: "alunos-antigos",
    });
  });
  it("destino sem utm devolve tudo null, sem lançar", () => {
    expect(utmDoDestino("https://lps.danilogato.com.br/x/")).toEqual({
      campaign: null,
      medium: null,
      source: null,
      term: null,
    });
    expect(utmDoDestino("")).toEqual({
      campaign: null,
      medium: null,
      source: null,
      term: null,
    });
  });
});
