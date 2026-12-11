/**
 * Story 18.113 (AC2) — a chave do criativo no nível do funil.
 *
 * ## Por que uma função só
 *
 * A seção "Criativos do funil" agrupa o gasto da Meta pelo nome do anúncio e
 * casa o lead cujo `utm_content` é o nome do anúncio. Se as duas pontas
 * normalizassem o nome de jeitos diferentes, o mesmo lead cairia numa linha e o
 * gasto em outra (a lição da 18.102). Por isso o gasto e o casamento pelo nome
 * passam pela MESMA `chaveDoCriativo`.
 *
 * ## A regra
 *
 * - `trim` nas pontas;
 * - espaços internos repetidos viram um;
 * - sai o sufixo de duplicação no fim do nome: " — Cópia", " - Cópia",
 *   " - Cópia 2", " (Cópia)", com ou sem acento, em qualquer caixa — e o mesmo
 *   em inglês, " - Copy", " - Copy 2", " (Copy)" (o Gerenciador em inglês; Q2 do
 *   @po). Uma cópia de cópia ("X - Cópia - Cópia") perde os dois sufixos: é o
 *   mesmo criativo;
 * - **a caixa do resto do nome é mantida**, como no agrupamento da galeria
 *   (`aggregateCreativesByName`, que esta story não muda).
 *
 * Não substitui `chaveDoNomeDoCriativo` (`leads-pagos.ts`): aquela é o índice de
 * nome único em minúsculas da 18.102, que segue valendo por cima desta.
 *
 * ## Módulo folha, sem imports
 *
 * O web importa por `@loyola-x/shared/src/chave-do-criativo`; a API, pelo índice
 * (`@loyola-x/shared`). Os dois caminhos não são intercambiáveis — ver a tabela
 * em `index.ts`.
 */

/**
 * Um sufixo de cópia no FIM do nome, sempre com separador: hífen, meia-risca
 * ou travessão antes de "Cópia"/"Copy", ou a palavra entre parênteses. Sem a
 * âncora, "Cópia do roteiro" no meio do nome sumiria; sem o separador,
 * "Anúncio de cópia" perderia a última palavra. O número depois é opcional.
 */
const SUFIXO_DE_COPIA = /\s*(?:[-–—]\s*(?:c[oó]pia|copy)(?:\s+\d+)?|\(\s*(?:c[oó]pia|copy)(?:\s+\d+)?\s*\))\s*$/iu;

/**
 * A chave do criativo a partir do nome do anúncio. Vazio só quando o nome é
 * vazio; um nome que é só "Cópia" fica como está (não vira chave vazia).
 */
export function chaveDoCriativo(nomeDoAnuncio: string | null | undefined): string {
  const nome = String(nomeDoAnuncio ?? "")
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .trim();
  if (!nome) return "";
  let chave = nome;
  // Um sufixo por volta, até não sobrar nenhum: "X - Cópia - Cópia" → "X".
  for (;;) {
    const sem = chave.replace(SUFIXO_DE_COPIA, "").trim();
    if (sem === chave || sem === "") break;
    chave = sem;
  }
  return chave;
}

