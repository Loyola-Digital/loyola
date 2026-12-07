/**
 * Story 50.1 — a resposta crua do `template_analytics` da Meta, normalizada por
 * modelo de mensagem.
 *
 * Três pegadinhas medidas em produção em 03/12/2026, e é por elas que este
 * arquivo existe separado do cliente HTTP:
 *
 * 1. `cost[].value` **não vem** quando o valor é zero — só o `type`. Somar
 *    `Number(undefined)` dá `NaN`, que contamina o total da coluna inteira.
 * 2. `clicked` **não vem** quando não houve clique no dia.
 * 3. O mesmo botão aparece em DUAS linhas de `clicked`: `url_button` (cliques) e
 *    `unique_url_button` (pessoas). Somar o array inteiro dobra o número.
 *
 * `custoPorClique` é derivado aqui (custo ÷ cliques do período) em vez de lido
 * do `cost_per_url_button_click`: aquele é a média de UM dia, e a linha da
 * tabela é o período.
 */

export interface AnaliticoDoModelo {
  enviadas: number;
  entregues: number;
  lidas: number;
  /** Cliques no botão de URL (`url_button`). */
  cliques: number;
  /** Pessoas distintas que clicaram (`unique_url_button`). */
  cliquesUnicos: number;
  /** `amount_spent` somado, na moeda da conta de WhatsApp (USD nesta). */
  custo: number;
  /** `null` sem clique — dividir por zero não é "custo zero por clique". */
  custoPorClique: number | null;
  /** Textos dos botões que receberam clique, na ordem em que apareceram. */
  botoes: string[];
}

function numero(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function lista(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function objeto(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
}

function vazio(): AnaliticoDoModelo {
  return {
    enviadas: 0,
    entregues: 0,
    lidas: 0,
    cliques: 0,
    cliquesUnicos: 0,
    custo: 0,
    custoPorClique: null,
    botoes: [],
  };
}

/**
 * `template_id` → totais do período. A entrada é `unknown` de propósito: vem da
 * rede, e qualquer campo pode faltar.
 */
export function normalizarAnalitico(raw: unknown): Map<string, AnaliticoDoModelo> {
  const porModelo = new Map<string, AnaliticoDoModelo>();

  for (const bloco of lista(objeto(raw).data)) {
    for (const p of lista(objeto(bloco).data_points)) {
      const ponto = objeto(p);
      const id = typeof ponto.template_id === "string" ? ponto.template_id : null;
      if (!id) continue;

      const acc = porModelo.get(id) ?? vazio();
      acc.enviadas += numero(ponto.sent);
      acc.entregues += numero(ponto.delivered);
      acc.lidas += numero(ponto.read);

      for (const c of lista(ponto.clicked)) {
        const clique = objeto(c);
        const quantos = numero(clique.count);
        if (clique.type === "url_button") acc.cliques += quantos;
        else if (clique.type === "unique_url_button") acc.cliquesUnicos += quantos;
        const botao = clique.button_content;
        if (typeof botao === "string" && botao.length > 0 && !acc.botoes.includes(botao)) {
          acc.botoes.push(botao);
        }
      }

      for (const c of lista(ponto.cost)) {
        const custo = objeto(c);
        // `value` ausente = zero (ver nota 1 no topo).
        if (custo.type === "amount_spent") acc.custo += numero(custo.value);
      }

      porModelo.set(id, acc);
    }
  }

  for (const a of porModelo.values()) {
    a.custoPorClique = a.cliques > 0 ? a.custo / a.cliques : null;
  }

  return porModelo;
}
