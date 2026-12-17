/**
 * A conta da paginação de uma tabela servida por `limit`/`offset`.
 *
 * Existe como função pura porque é aqui que mora o off-by-one: o "1–25 de 120"
 * é 1-based para quem lê e 0-based para o `offset`, e a última página quase
 * nunca está cheia. Errar isto não quebra a tela — mostra um intervalo errado,
 * que ninguém confere.
 *
 * O `pagina` devolvido vem com teto: apagar a última linha de uma página
 * encolhe o total, e sem o teto a tela pediria um offset que não existe mais e
 * ficaria vazia sem dizer por quê.
 */

export interface Paginacao {
  /** Página efetiva, 0-based, já com teto no total atual. */
  pagina: number;
  totalPaginas: number;
  /** Índice 1-based da primeira linha da página. 0 quando não há linha. */
  primeira: number;
  /** Índice 1-based da última linha da página. 0 quando não há linha. */
  ultima: number;
}

export function calcularPaginacao(
  /** Página pedida, 0-based. */
  paginaPedida: number,
  /** Linhas por página. */
  porPagina: number,
  /** Total de linhas no servidor. */
  total: number,
  /** Quantas linhas esta página trouxe — a última costuma vir incompleta. */
  nestaPagina: number,
): Paginacao {
  const totalPaginas = Math.max(1, Math.ceil(total / porPagina));
  const pagina = Math.min(Math.max(0, paginaPedida), totalPaginas - 1);
  if (total === 0 || nestaPagina === 0) {
    return { pagina, totalPaginas, primeira: 0, ultima: 0 };
  }
  const primeira = pagina * porPagina + 1;
  return {
    pagina,
    totalPaginas,
    primeira,
    ultima: Math.min(total, primeira + nestaPagina - 1),
  };
}
