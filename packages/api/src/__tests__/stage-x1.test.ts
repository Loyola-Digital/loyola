import { describe, expect, it } from "vitest";
import { VERSAO_DO_CACHE_X1, chaveDoCacheDeX1 } from "../routes/stage-x1.js";

describe("chaveDoCacheDeX1", () => {
  // Mesma forma da chave de creative-performance: a etapa inteira sai por prefixo.
  it("carrega etapa, janela e versão", () => {
    expect(chaveDoCacheDeX1("abc", 30)).toBe(`abc:30:${VERSAO_DO_CACHE_X1}`);
  });
  it("janelas diferentes não se sobrescrevem", () => {
    expect(chaveDoCacheDeX1("abc", 7)).not.toBe(chaveDoCacheDeX1("abc", 30));
  });
});
