/**
 * Story 51.2 — `GET /api/funnels/:funnelId/stages/:stageId/funil-do-app`.
 *
 * O funil do app do Lyrio, do PostHog, para a etapa `lyrio`. A matemática mora
 * em `utils/funil-do-app-lyrio.ts` (pura, com teste); aqui é I/O e cache.
 *
 * Sem credencial a resposta é vazia AVISANDO, e sem chamar ninguém — igual à
 * aba X1 (`stage-x1.ts`).
 *
 * Convidado não precisa de allowlist: `/api/funnels/` já passa pelo escopo do
 * convidado em `middleware/guest-guard.ts`.
 */

import { and, eq } from "drizzle-orm";
import fp from "fastify-plugin";
import { z } from "zod";
import { funnelStages, funnels, publicMetricsCache } from "../db/schema.js";
import { conexaoDePosthogDoProjeto, pessoasPorEvento } from "../services/posthog.js";
import {
  eventosConsultados,
  montarFunilDoApp,
  type FunilDoApp,
} from "../utils/funil-do-app-lyrio.js";
import { businessToday, inicioDaJanela } from "../utils/sale-date.js";

export const FUNIL_DO_APP_SCOPE = "funil-do-app";

/** Subir isto invalida todo cache do funil sem apagar linha nenhuma. */
export const VERSAO_DO_CACHE_FUNIL_DO_APP = "v1";

export function chaveDoCacheDoFunilDoApp(stageId: string, days: number): string {
  return `${stageId}:${days}:${VERSAO_DO_CACHE_FUNIL_DO_APP}`;
}

const FUNIL_TTL_MS = 30 * 60 * 1000; // 30min — o app manda evento todo minuto

const paramsSchema = z.object({
  funnelId: z.string().uuid(),
  stageId: z.string().uuid(),
});

const querySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
  refresh: z.coerce.boolean().default(false),
});

interface RespostaDoFunil extends FunilDoApp {
  stageId: string;
  days: number;
  /** `sem-credencial` = nenhuma conexão do PostHog nesta empresa. */
  vazio: "sem-credencial" | null;
}

export default fp(async function stageFunilDoAppRoutes(fastify) {
  fastify.get<{
    Params: z.infer<typeof paramsSchema>;
    Querystring: z.infer<typeof querySchema>;
  }>("/api/funnels/:funnelId/stages/:stageId/funil-do-app", async (request, reply) => {
    const params = paramsSchema.safeParse(request.params);
    if (!params.success) {
      return reply.code(400).send({
        error: "Parametros invalidos",
        details: params.error.flatten().fieldErrors,
      });
    }
    const { funnelId, stageId } = params.data;

    const query = querySchema.safeParse(request.query);
    if (!query.success) {
      return reply.code(400).send({
        error: "Query invalida",
        details: query.error.flatten().fieldErrors,
      });
    }
    const { days, refresh } = query.data;

    const cacheKey = chaveDoCacheDoFunilDoApp(stageId, days);
    // Fora do try pro catch enxergar (serve-stale-on-error).
    let cacheVelho: { payload: unknown; computedAt: Date } | null = null;

    try {
      const [stage] = await fastify.db
        .select({ id: funnelStages.id })
        .from(funnelStages)
        .where(and(eq(funnelStages.id, stageId), eq(funnelStages.funnelId, funnelId)))
        .limit(1);
      if (!stage) return reply.code(404).send({ error: "Stage nao encontrado" });

      const [funnel] = await fastify.db
        .select({ projectId: funnels.projectId })
        .from(funnels)
        .where(eq(funnels.id, funnelId))
        .limit(1);
      if (!funnel) return reply.code(404).send({ error: "Funil nao encontrado" });

      {
        const [cached] = await fastify.db
          .select({
            payload: publicMetricsCache.payload,
            computedAt: publicMetricsCache.computedAt,
          })
          .from(publicMetricsCache)
          .where(
            and(
              eq(publicMetricsCache.projectId, funnel.projectId),
              eq(publicMetricsCache.scope, FUNIL_DO_APP_SCOPE),
              eq(publicMetricsCache.key, cacheKey),
            ),
          )
          .limit(1);
        if (cached) {
          cacheVelho = { payload: cached.payload, computedAt: cached.computedAt };
          if (!refresh && Date.now() - new Date(cached.computedAt).getTime() < FUNIL_TTL_MS) {
            return reply.code(200).send({
              ...(cached.payload as Record<string, unknown>),
              _cache: { hit: true, computedAt: cached.computedAt },
            });
          }
        }
      }

      const conexao = await conexaoDePosthogDoProjeto(fastify.db, funnel.projectId);
      if (!conexao) {
        const vazio = montarFunilDoApp(new Map());
        return reply.code(200).send({
          stageId,
          days,
          ...vazio,
          vazio: "sem-credencial" as const,
        });
      }

      const hoje = businessToday();
      const contagem = await pessoasPorEvento(conexao, {
        eventos: eventosConsultados(),
        de: new Date(`${inicioDaJanela(days, hoje)}T00:00:00Z`),
        ate: new Date(`${hoje}T00:00:00Z`),
      });

      const payload: RespostaDoFunil = {
        stageId,
        days,
        ...montarFunilDoApp(contagem),
        vazio: null,
      };

      const agora = new Date();
      await fastify.db
        .insert(publicMetricsCache)
        .values({
          projectId: funnel.projectId,
          scope: FUNIL_DO_APP_SCOPE,
          key: cacheKey,
          payload,
          computedAt: agora,
        })
        .onConflictDoUpdate({
          target: [
            publicMetricsCache.projectId,
            publicMetricsCache.scope,
            publicMetricsCache.key,
          ],
          set: { payload, computedAt: agora },
        });

      return reply.code(200).send({ ...payload, _cache: { hit: false, computedAt: agora } });
    } catch (err) {
      // PostHog fora do ar: o velho vale mais que um erro na tela.
      if (cacheVelho) {
        fastify.log.warn({ err }, "funil-do-app: servindo cache vencido");
        return reply.code(200).send({
          ...(cacheVelho.payload as Record<string, unknown>),
          _cache: { hit: true, stale: true, computedAt: cacheVelho.computedAt },
        });
      }
      fastify.log.error({ err }, "funil-do-app: falha sem cache para servir");
      return reply.code(502).send({
        error: "Nao foi possivel ler o funil do app",
        details: err instanceof Error ? err.message : String(err),
      });
    }
  });
});
