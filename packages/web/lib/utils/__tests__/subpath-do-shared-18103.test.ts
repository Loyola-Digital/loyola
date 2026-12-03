/**
 * Story 18.103 — o build da web (#1108) quebrou com
 * `Module not found: Can't resolve './dia-do-negocio.js'`.
 *
 * A web importa parte do shared pelo FONTE (`@loyola-x/shared/src/<módulo>`), que
 * o Turbopack compila na hora. Ali, um import RELATIVO de valor com `.js`
 * (`import { x } from "./outro.js"`) não resolve para o `.ts`. O vitest e o tsc
 * resolvem, então só o build pegava. `import type` some na compilação e passa.
 *
 * Este teste lê cada módulo do shared que a web importa por subpath e exige que
 * ele não tenha import relativo de valor.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const WEB = join(__dirname, "../../..");
const SHARED_SRC = join(WEB, "../shared/src");
const PASTAS = ["app", "components", "lib"];

function arquivos(dir: string): string[] {
  return readdirSync(dir).flatMap((nome) => {
    if (nome === "node_modules" || nome === "__tests__" || nome.startsWith(".")) return [];
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) return arquivos(caminho);
    return /\.(ts|tsx)$/.test(nome) ? [caminho] : [];
  });
}

/** Os módulos do shared que o código da web (sem testes) importa por subpath. */
function modulosPorSubpath(): string[] {
  const nomes = new Set<string>();
  for (const pasta of PASTAS) {
    for (const arquivo of arquivos(join(WEB, pasta))) {
      for (const m of readFileSync(arquivo, "utf-8").matchAll(/["']@loyola-x\/shared\/src\/([\w-]+)["']/g)) {
        nomes.add(m[1]);
      }
    }
  }
  return [...nomes].sort();
}

/** Imports relativos de VALOR (não `import type`) de um módulo do shared. */
export function importsRelativosDeValor(fonte: string): string[] {
  return [...fonte.matchAll(/^\s*(import|export)\s+(?!type\b)[^;]*?from\s+["'](\.{1,2}\/[^"']+)["']/gm)].map(
    (m) => m[2],
  );
}

describe("módulos do shared importados por subpath pela web", () => {
  it("a regra pega o caso do build quebrado e deixa passar `import type`", () => {
    expect(importsRelativosDeValor('import { diaDoInstante } from "./dia-do-negocio.js";')).toEqual([
      "./dia-do-negocio.js",
    ]);
    expect(importsRelativosDeValor('import type { X } from "./planejamento-cenarios.js";')).toEqual([]);
    expect(importsRelativosDeValor('export { y } from "./z.js";')).toEqual(["./z.js"]);
  });

  it("acha os módulos (o teste não roda vazio)", () => {
    expect(modulosPorSubpath().length).toBeGreaterThan(5);
  });

  it.each(modulosPorSubpath())("%s não tem import relativo de valor", (modulo) => {
    const fonte = readFileSync(join(SHARED_SRC, `${modulo}.ts`), "utf-8");
    expect(importsRelativosDeValor(fonte)).toEqual([]);
  });
});
