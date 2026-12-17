/**
 * Story 50.3 — `GET /api/funnels/:funnelId/stages/:stageId/x1`.
 *
 * As três fontes do disparo de X1 num lugar: o analítico da conta de WhatsApp, o
 * utm que o Switchy resolve a partir do botão, e a planilha de vendas da etapa.
 * A matemática inteira mora em `utils/disparos-de-x1.ts` (pura, com teste); aqui
 * é só I/O, cache e as duas recusas baratas (sem código, sem credencial), que
 * respondem sem chamar ninguém.
 *
 * Convidado não precisa de allowlist: `/api/funnels/` já passa pelo escopo do
 * convidado em `middleware/guest-guard.ts`.
 */

import { and, eq } from "drizzle-orm";
import fp from "fastify-plugin";
import { z } from "zod";
import { funnelStages, funnels, publicMetricsCache } from "../db/schema.js";
import {
  codigoDaEtapa,
  type ChaveDaEtapa,
} from "../services/funnel-match-code.js";
import { resolveStagePhaseSuffix } from "../services/stage-phase.js";
import { fetchSwitchyLinksPorIds } from "../services/switchy.js";
import { lerVendasDaEtapa } from "../services/vendas-novas.js";
import {
  analiticoDeModelos,
  contaDeWhatsappDoProjeto,
  listarModelos,
} from "../services/whatsapp-templates.js";
import {
  aplicarOcultos,
  montarDisparos,
  semCamposInternos,
  type DisparosDaEtapa,
  type VendaComTermo,
} from "../utils/disparos-de-x1.js";
import { idDoShortlink, utmDoDestino, type UtmDoDisparo } from "../utils/utm-do-disparo.js";
import { businessToday, inicioDaJanela } from "../utils/sale-date.js";

export const X1_SCOPE = "x1";

/**
 * Subir isto invalida todo cache de X1 sem apagar linha nenhuma.
 *
 * v2: o analítico passou a seguir a paginação dos `data_points` (ver
 * `PONTOS_POR_PAGINA`). Sem subir a versão, as 2h de cache serviriam o
 * "sem-disparo" errado depois do deploy.
 *
 * v3: o casamento por nome de modelo parou de exigir o sufixo de fase (ver
 * `modeloCasaComAEtapa`) — a etapa de Vendas tinha um "sem-disparo" em cache.
 *
 * v4: o payload ganhou `ocultos` e `termoPeloNome`. Toda vez que o FORMATO muda,
 * a versão tem que subir junto: o payload v3 não tem o campo, e a tela quebrou
 * com "Cannot read properties of undefined (reading 'length')" ao ler o cache
 * velho. Trocar de formato sem subir isto é um erro em produção, não um estilo.
 *
 * v5: o cache passou a guardar a tabela INTEIRA (com `chavesDeVenda` e
 * `valoresDeVenda`), e o corte dos ocultos saiu da chave e virou `aplicarOcultos`
 * na resposta — esconder um disparo não gasta mais uma rodada na Meta.
 */
export const VERSAO_DO_CACHE_X1 = "v5";

/**
 * A chave NÃO inclui os disparos ocultos da etapa, de propósito.
 *
 * O que vai para o cache é a tabela inteira; o corte da etapa é aplicado na
 * resposta (`aplicarOcultos`). Na primeira versão os ocultos entravam aqui, e
 * cada clique no "esconder" virava uma chave nova — ou seja, outra rodada das
 * ~11 chamadas à Meta para um clique que não muda dado nenhum.
 */
export function chaveDoCacheDeX1(stageId: string, days: number): string {
  return `${stageId}:${days}:${VERSAO_DO_CACHE_X1}`;
}

const X1_TTL_MS = 2 * 60 * 60 * 1000; // 2h, igual creative-performance

const paramsSchema = z.object({
  funnelId: z.string().uuid(),
  stageId: z.string().uuid(),
});

/** Teto de 60 dias: é a janela que o `template_analytics` respondeu na medição. */
const querySchema = z.object({
  days: z.coerce.number().int().min(1).max(60).default(30),
  refresh: z.coerce.boolean().default(false),
});

interface RespostaDeX1 extends DisparosDaEtapa {
  stageId: string;
  days: number;
  /** Moeda da conta de WhatsApp — a do Danilo é USD. Sem câmbio configurado. */
  moeda: string;
}

function respostaVazia(
  stageId: string,
  days: number,
  moeda: string,
  vazio: DisparosDaEtapa["vazio"],
): RespostaDeX1 {
  return {
    stageId,
    days,
    moeda,
    linhas: [],
    totais: { enviadas: 0, custo: 0, vendas: null, faturamento: null },
    ocultos: [],
    vazio,
  };
}

/**
 * O payload do cache vira a resposta: corta o que a etapa escondeu e tira os
 * campos internos do recálculo (`chavesDeVenda`, `valoresDeVenda`), que são de
 * dentro de casa e não têm por que trafegar.
 */
function paraATela(payload: unknown, ocultos: string[]): Record<string, unknown> {
  const d = payload as RespostaDeX1;
  // Payload de uma versão anterior do cache não tem `linhas` no formato novo —
  // devolve como veio em vez de estourar (o caminho stale serve payload antigo).
  if (!Array.isArray(d?.linhas)) return payload as Record<string, unknown>;
  return semCamposInternos(aplicarOcultos(d, ocultos)) as unknown as Record<string, unknown>;
}

export default fp(async function stageX1Routes(fastify) {
  fastify.get<{
    Params: z.infer<typeof paramsSchema>;
    Querystring: z.infer<typeof querySchema>;
  }>("/api/funnels/:funnelId/stages/:stageId/x1", async (request, reply) => {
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

    const cacheKey = chaveDoCacheDeX1(stageId, days);
    // Fora do try pro catch enxergar (serve-stale-on-error) — o cache vencido
    // também precisa sair cortado pelos ocultos da etapa.
    let cacheVelho: { payload: unknown; computedAt: Date } | null = null;
    let ocultos: string[] = [];

    try {
      const [stage] = await fastify.db
        .select({
          id: funnelStages.id,
          name: funnelStages.name,
          stageType: funnelStages.stageType,
          matchCode: funnelStages.matchCode,
          x1Ocultos: funnelStages.x1Ocultos,
        })
        .from(funnelStages)
        .where(and(eq(funnelStages.id, stageId), eq(funnelStages.funnelId, funnelId)))
        .limit(1);
      if (!stage) return reply.code(404).send({ error: "Stage nao encontrado" });
      ocultos = stage.x1Ocultos ?? [];

      const [funnel] = await fastify.db
        .select({
          id: funnels.id,
          name: funnels.name,
          type: funnels.type,
          projectId: funnels.projectId,
          matchCode: funnels.matchCode,
        })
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
              eq(publicMetricsCache.scope, X1_SCOPE),
              eq(publicMetricsCache.key, cacheKey),
            ),
          )
          .limit(1);
        if (cached) {
          cacheVelho = { payload: cached.payload, computedAt: cached.computedAt };
          if (!refresh && Date.now() - new Date(cached.computedAt).getTime() < X1_TTL_MS) {
            return reply.code(200).send({
              ...paraATela(cached.payload, ocultos),
              _cache: { hit: true, computedAt: cached.computedAt },
            });
          }
        }
      }

      // A chave da etapa (migration 0169): a mesma que recorta campanha da Meta.
      const chave: ChaveDaEtapa = codigoDaEtapa(
        funnel,
        { matchCode: stage.matchCode },
        resolveStagePhaseSuffix(
          funnel.type as "launch" | "perpetual" | "mobile",
          (stage.stageType ?? "free") as "paid" | "free" | "sales" | "cpl" | "event",
          stage.name,
        ),
      );
      // Sem chave, a aba fica vazia AVISANDO — e sem gastar chamada: listar os 98
      // modelos da conta aqui seria mostrar o acervo de todas as campanhas.
      if (!chave.codigo) {
        return reply.code(200).send(respostaVazia(stageId, days, "USD", "sem-codigo"));
      }

      const conta = await contaDeWhatsappDoProjeto(fastify.db, funnel.projectId);
      if (!conta) {
        return reply.code(200).send(respostaVazia(stageId, days, "USD", "sem-credencial"));
      }

      const modelos = await listarModelos(conta.wabaId, conta.token);
      const analitico = await analiticoDeModelos(conta.wabaId, conta.token, {
        templateIds: modelos.map((m) => m.id),
        de: new Date(`${inicioDaJanela(days, businessToday())}T00:00:00Z`),
        ate: new Date(),
      });

      // Botão → id do shortlink → destino → utm. Uma consulta ao Switchy para
      // todos os ids (o destino é o que carrega utm_campaign/utm_term).
      const utmPorModelo = new Map<string, UtmDoDisparo>();
      const idPorModelo = new Map<string, string>();
      for (const m of modelos) {
        if (!m.botao) {
          utmPorModelo.set(m.id, { estado: "sem-botao" });
          continue;
        }
        const id = idDoShortlink(m.botao.url);
        if (!id) {
          utmPorModelo.set(m.id, { estado: "fora-do-switchy" });
          continue;
        }
        idPorModelo.set(m.id, id);
      }

      const tokenSwitchy = process.env.SWITCHY_API_TOKEN;
      const destinoPorId = new Map<string, string>();
      if (tokenSwitchy && idPorModelo.size > 0) {
        try {
          const links = await fetchSwitchyLinksPorIds(
            tokenSwitchy,
            Array.from(new Set(idPorModelo.values())),
          );
          for (const l of links) destinoPorId.set(l.id, l.url);
        } catch (err) {
          // Switchy fora do ar não derruba a tabela: ela perde a coluna de venda
          // e diz por quê.
          fastify.log.warn({ err }, "x1: falha resolvendo links no Switchy");
        }
      }

      for (const [templateId, shortId] of idPorModelo) {
        const destino = destinoPorId.get(shortId);
        if (!destino) {
          utmPorModelo.set(templateId, { estado: "fora-do-switchy" });
          continue;
        }
        const utm = utmDoDestino(destino);
        utmPorModelo.set(
          templateId,
          utm.term
            ? { estado: "ok", campaign: utm.campaign, term: utm.term }
            : { estado: "destino-sem-term" },
        );
      }

      // A venda da etapa, nas MESMAS fontes do painel (`lerVendasDaEtapa`), com o
      // `utm_term` da linha. Janela igual à do custo ao lado.
      let vendas: VendaComTermo[] | null = null;
      let faltaColunaDeTermo = false;
      try {
        const todas = await lerVendasDaEtapa(fastify.db, stageId);
        const inicio = inicioDaJanela(days, businessToday());
        const naJanela = todas.filter((v) => !v.dataVenda || v.dataVenda >= inicio);
        vendas = naJanela.map((v) => ({
          chave: v.chave,
          termo: v.utmTerm,
          bruto: v.valorBruto,
        }));
        // Nenhuma linha com termo = a planilha não tem a coluna (ou está vazia).
        // Diferente de "não há venda": a tabela precisa dizer qual dos dois.
        faltaColunaDeTermo = vendas.length > 0 && vendas.every((v) => !v.termo);
      } catch (err) {
        fastify.log.warn({ err }, "x1: falha lendo as vendas da etapa");
      }

      const disparos = montarDisparos({
        modelos,
        analitico,
        utmPorModelo,
        vendas,
        faltaColunaDeTermo,
        chave,
      });

      const payload: RespostaDeX1 = { stageId, days, moeda: conta.moeda, ...disparos };

      const agora = new Date();
      await fastify.db
        .insert(publicMetricsCache)
        .values({
          projectId: funnel.projectId,
          scope: X1_SCOPE,
          key: cacheKey,
          payload,
          computedAt: agora,
        })
        .onConflictDoUpdate({
          target: [publicMetricsCache.projectId, publicMetricsCache.scope, publicMetricsCache.key],
          set: { payload, computedAt: agora },
        });

      return reply.code(200).send({
        ...paraATela(payload, ocultos),
        _cache: { hit: false, computedAt: agora },
      });
    } catch (err) {
      // A Meta travou ou deu rate limit: o velho vale mais que um erro na tela.
      if (cacheVelho) {
        fastify.log.warn({ err }, "x1: servindo cache vencido");
        return reply.code(200).send({
          ...paraATela(cacheVelho.payload, ocultos),
          _cache: { hit: true, stale: true, computedAt: cacheVelho.computedAt },
        });
      }
      fastify.log.error({ err }, "x1: falha sem cache para servir");
      return reply.code(502).send({
        error: "Nao foi possivel ler os disparos de X1",
        details: err instanceof Error ? err.message : String(err),
      });
    }
  });
});
