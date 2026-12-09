/**
 * O `account_status` da conta de anúncio, e quando ele merece um aviso.
 *
 * A Meta **não tem webhook de falha de pagamento**: a única forma de saber é
 * olhar o `account_status` da conta. O Loyola X já olha as 7 contas a cada 15
 * minutos (`meta-perf:intraday`), então o aviso pega carona ali — nada de n8n,
 * nada de token novo.
 *
 * ⚠️ O gatilho é a **transição**, não a consulta. "Avisar sempre que
 * consultarmos" seriam 7 contas × 96 ciclos = 672 mensagens por dia dizendo a
 * mesma coisa; e no dia em que uma conta trava, 96 mensagens iguais. Guardamos o
 * último status por conta (`meta_ads_accounts.last_account_status`) e só falamos
 * quando ele muda.
 *
 * Medido em 09/12/2026: as 7 contas conectadas estavam todas em `1`, com
 * `disable_reason: 0` e fonte de pagamento ativa.
 *
 * Módulo puro, sem I/O — é aqui que o teste alcança a regra.
 */

export const STATUS_SAUDAVEL = 1;

/**
 * O que cada `account_status` significa. Não é exaustivo do lado da Meta, e por
 * isso `descricaoDoStatus` tem recuo: status fora desta tabela é tratado como
 * problema, nunca ignorado — o pior erro aqui é ficar calado.
 */
const DESCRICAO: Record<number, string> = {
  1: "ativa",
  2: "desativada",
  3: "pagamento falhou, com saldo devedor",
  7: "em análise de risco",
  8: "pagamento pendente",
  9: "cobrança falhou — ainda rodando, mas vai parar",
  100: "em processo de encerramento",
  101: "encerrada",
};

export function descricaoDoStatus(status: number): string {
  return DESCRICAO[status] ?? `status ${status} (não documentado)`;
}

/** O status em que a conta ainda entrega anúncio, mas o pagamento já falhou. */
const VAI_TRAVAR = new Set([8, 9]);

export type TipoDeAlerta = "travou" | "vai-travar" | "voltou";

export interface Avaliacao {
  alertar: boolean;
  /** Só faz sentido quando `alertar` é true. */
  tipo: TipoDeAlerta | null;
}

/**
 * Compara o status de agora com o último conhecido.
 *
 * `anterior === null` é a primeira leitura da conta: conta sã não gera alerta de
 * estreia (seria ruído no deploy), conta já travada gera — porque ninguém sabe.
 */
export function avaliarStatus(anterior: number | null, atual: number): Avaliacao {
  const mudou = anterior !== atual;

  if (atual === STATUS_SAUDAVEL) {
    // Voltou ao normal: só avisa se havia um problema conhecido antes.
    const havia = anterior !== null && anterior !== STATUS_SAUDAVEL;
    return { alertar: havia, tipo: havia ? "voltou" : null };
  }

  // Status ruim. Repetir o mesmo a cada ciclo é o que esta função existe para
  // evitar; piorar dentro do ruim (grace period → desativada) é notícia nova.
  if (!mudou) return { alertar: false, tipo: null };

  return { alertar: true, tipo: VAI_TRAVAR.has(atual) ? "vai-travar" : "travou" };
}

export interface ContaParaAlerta {
  nome: string;
  metaAccountId: string;
}

/**
 * O texto que vai para o DM.
 *
 * Sem `@`: a API de chat do ClickUp não faz menção inline (anotado desde a
 * Story 38.3), e um `@` solto no texto não notifica ninguém — só suja a frase.
 */
export function textoDoAlerta(
  conta: ContaParaAlerta,
  avaliacao: Avaliacao,
  status: number,
): string {
  const onde = `**${conta.nome}** (act_${conta.metaAccountId})`;
  const oQue = descricaoDoStatus(status);

  if (avaliacao.tipo === "voltou") {
    return `${onde} voltou ao normal — a conta está ${oQue} de novo.`;
  }

  if (avaliacao.tipo === "vai-travar") {
    return [
      `⚠ ${onde}: ${oQue}.`,
      "",
      "A conta está **ainda rodando**, então dá tempo de resolver antes de parar a entrega.",
      "Arrumar a forma de pagamento em Gerenciador de Anúncios → Cobrança.",
    ].join("\n");
  }

  return [
    `⚠ ${onde}: ${oQue}.`,
    "",
    "A entrega **está parada**. Resolver em Gerenciador de Anúncios → Cobrança.",
  ].join("\n");
}
