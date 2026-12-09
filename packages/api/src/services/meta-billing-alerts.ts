/**
 * Story 52.1 — aviso no DM quando o pagamento de uma conta da Meta trava.
 *
 * A Meta **não tem webhook de falha de pagamento**. A única forma de saber é
 * olhar o `account_status` da conta, e é o que este serviço faz — pegando carona
 * no ciclo que já roda a cada 15 minutos (`meta-perf:intraday`), com os tokens
 * que já estão cifrados no banco. Sem n8n, sem token de System User, sem
 * `client_ad_accounts`.
 *
 * A regra de QUANDO falar é pura e testada em `utils/status-da-conta-meta.ts`:
 * fala na transição, cala no resto.
 *
 * Nada aqui pode derrubar o ciclo da performance: todo erro é logado e engolido.
 * Uma conta que não responde não impede as outras de serem checadas.
 */

import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { metaAdsAccounts } from "../db/schema.js";
import { decryptAccountToken } from "./meta-ads.js";
import {
  avaliarStatus,
  textoDoAlerta,
  type Avaliacao,
} from "../utils/status-da-conta-meta.js";

const GRAPH_API_VERSION = "v21.0";

export interface ResumoDoAlerta {
  contasChecadas: number;
  alertasEnviados: number;
  erros: string[];
}

/** Só o status: um campo, uma conta, uma chamada barata. */
async function statusDaConta(metaAccountId: string, token: string): Promise<number> {
  const url =
    `https://graph.facebook.com/${GRAPH_API_VERSION}/act_${metaAccountId}` +
    `?fields=account_status&access_token=${encodeURIComponent(token)}`;
  const res = await fetch(url);
  const corpo = (await res.json()) as { account_status?: number; error?: { message?: string } };
  if (!res.ok || corpo.error) {
    throw new Error(corpo.error?.message ?? `Graph API ${res.status}`);
  }
  const status = Number(corpo.account_status);
  if (!Number.isFinite(status)) throw new Error("account_status ausente na resposta");
  return status;
}

/**
 * Checa todas as contas ativas e avisa o que mudou.
 *
 * Sem `META_BILLING_ALERT_CLICKUP_USER` configurado, não checa nada: a feature
 * está desligada, e varrer a Meta para não avisar ninguém é só gasto.
 */
export async function runMetaBillingAlerts(
  fastify: FastifyInstance,
): Promise<ResumoDoAlerta> {
  const resumo: ResumoDoAlerta = { contasChecadas: 0, alertasEnviados: 0, erros: [] };

  const destinatario = fastify.config.META_BILLING_ALERT_CLICKUP_USER;
  if (!destinatario) return resumo;

  const contas = await fastify.db
    .select({
      id: metaAdsAccounts.id,
      nome: metaAdsAccounts.accountName,
      metaAccountId: metaAdsAccounts.metaAccountId,
      tokenEncrypted: metaAdsAccounts.accessTokenEncrypted,
      tokenIv: metaAdsAccounts.accessTokenIv,
      anterior: metaAdsAccounts.lastAccountStatus,
    })
    .from(metaAdsAccounts)
    .where(eq(metaAdsAccounts.isActive, true));

  // O canal é resolvido UMA vez por ciclo, e só se houver conta para checar.
  let canal: string | null = null;
  const canalDoDm = async (): Promise<string> => {
    if (canal === null) {
      canal = await fastify.clickupService.getDirectMessageChannel(destinatario);
    }
    return canal;
  };

  for (const conta of contas) {
    let atual: number;
    try {
      const token = decryptAccountToken(conta.tokenEncrypted, conta.tokenIv);
      atual = await statusDaConta(conta.metaAccountId, token);
      resumo.contasChecadas++;
    } catch (err) {
      // Token revogado ou conta sem permissão não é falha de pagamento — e não
      // pode calar as outras contas.
      resumo.erros.push(`${conta.nome}: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }

    const avaliacao: Avaliacao = avaliarStatus(conta.anterior, atual);

    if (avaliacao.alertar) {
      try {
        await fastify.clickupService.sendChatMessage(
          await canalDoDm(),
          textoDoAlerta({ nome: conta.nome, metaAccountId: conta.metaAccountId }, avaliacao, atual),
        );
        resumo.alertasEnviados++;
      } catch (err) {
        // Falha ao avisar NÃO grava o status novo: no próximo ciclo tenta de
        // novo. Gravar aqui engoliria o alerta para sempre.
        resumo.erros.push(
          `${conta.nome}: falha ao avisar no ClickUp — ${err instanceof Error ? err.message : String(err)}`,
        );
        continue;
      }
    }

    if (atual !== conta.anterior) {
      await fastify.db
        .update(metaAdsAccounts)
        .set({ lastAccountStatus: atual, lastStatusAt: new Date() })
        .where(eq(metaAdsAccounts.id, conta.id));
    }
  }

  return resumo;
}
