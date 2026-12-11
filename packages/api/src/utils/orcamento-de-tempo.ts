/**
 * Story 18.113 (@architect, §2) — um orçamento de tempo para uma promessa.
 *
 * Cópia de `withBudget`/`MetaBudgetExceeded` de `routes/stage-creative-performance.ts`
 * (privados lá, e a story não mexe naquele arquivo), com o mesmo comportamento:
 * passou de `ms`, rejeita com `OrcamentoEstourado` — a promessa original NÃO é
 * cancelada e segue rodando. Quem chama decide o que fazer com ela (a seção
 * Criativos do funil deixa a conta terminar em segundo plano e gravar o cache).
 * A migração da rota antiga para cá fica para depois.
 */
export class OrcamentoEstourado extends Error {
  constructor(ms: number) {
    super(`a conta passou do orçamento de ${ms} ms`);
    this.name = "OrcamentoEstourado";
  }
}

export function comOrcamento<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new OrcamentoEstourado(ms)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}
