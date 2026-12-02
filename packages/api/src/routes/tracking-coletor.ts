/**
 * O lado PÚBLICO do tracking próprio: serve o script e recebe os eventos.
 *
 * Duas rotas, as duas sem autenticação (ver a dispensa em `middleware/auth.ts`):
 *
 * - `GET  /t.js`   — o coletor. Fora de `/api` de propósito: é um asset, e é o
 *                    que se cola numa tag de HTML personalizado do GTM.
 * - `POST /api/t`  — os eventos.
 *
 * ## Por que não precisa de CORS
 *
 * O script manda `text/plain` com `mode:'no-cors'`. Isso faz da requisição uma
 * *simple request*: o navegador não pede preflight e não exige
 * `Access-Control-Allow-Origin` na resposta, de qualquer domínio. É o que
 * permite a mesma API atender LP de expert em domínio que não controlamos sem
 * afrouxar o `CORS_ORIGIN` do resto do sistema — que é o que protege as rotas
 * autenticadas. Não lemos a resposta no navegador: é envio, não conversa.
 *
 * ## Responde 204 a praticamente tudo
 *
 * Evento ruim é descartado em silêncio. O navegador de um visitante não tem como
 * corrigir nada, e erro aqui só faria o script reenviar em laço. A exceção é
 * chave inexistente, que recebe 404 — serve para a tela de validação distinguir
 * "não chegou nada" de "está chegando com a chave errada".
 *
 * ## SEGURANÇA: nunca logar o corpo
 *
 * O corpo TEM dado pessoal desde que o coletor passou a ler o formulário
 * enviado: nome, e-mail e telefone de quem se inscreveu vêm no evento `lead`.
 * Log de corpo aqui — mesmo em caso de erro, mesmo em `debug` — seria PII de
 * terceiro no nosso log para sempre. O que se loga é a mensagem do erro e a
 * quantidade de linhas, nunca o conteúdo.
 */

import { eq } from "drizzle-orm";
import fp from "fastify-plugin";
import { funnelStages, funnels, trackingEvents, trackingLeads } from "../db/schema.js";
import {
  type EtapaRastreada,
  chaveValida,
  normalizarEnvio,
  resolverEtapa,
  scriptDoColetor,
} from "../services/tracking.js";

/**
 * Chave → funil + etapas, por 60 segundos.
 *
 * O coletor roda uma vez por lote de eventos de cada visitante: sem cache, uma
 * LP com tráfego faria duas consultas por visita só para descobrir de quem é a
 * chave. 60s é curto o bastante para ligar/rotacionar o tracking e ver o efeito
 * na mesma visita de teste.
 *
 * Chave DESCONHECIDA também é cacheada (`funnelId: null`): sem isso, uma tag
 * velha num domínio esquecido bate no banco a cada visita, para sempre.
 */
const CACHE = new Map<string, { funnelId: string | null; etapas: EtapaRastreada[]; exp: number }>();
const TTL_MS = 60_000;

/** Teto de entradas — o cache é por processo e chave forjada é ilimitada. */
const MAX_CACHE = 500;

export default fp(async function trackingColetorRoutes(fastify) {
  async function resolverChave(chave: string) {
    const agora = Date.now();
    const cacheado = CACHE.get(chave);
    if (cacheado && cacheado.exp > agora) return cacheado;

    const [funnel] = await fastify.db
      .select({ id: funnels.id })
      .from(funnels)
      .where(eq(funnels.trackingKey, chave))
      .limit(1);

    let etapas: EtapaRastreada[] = [];
    if (funnel) {
      const linhas = await fastify.db
        .select({
          id: funnelStages.id,
          filtro: funnelStages.ga4PageFilter,
          links: funnelStages.lpLinks,
        })
        .from(funnelStages)
        .where(eq(funnelStages.funnelId, funnel.id));

      etapas = linhas.map((l) => ({
        id: l.id,
        filtro: l.filtro,
        links: Object.values(l.links ?? {}).filter((v): v is string => typeof v === "string"),
      }));
    }

    const entrada = { funnelId: funnel?.id ?? null, etapas, exp: agora + TTL_MS };
    if (CACHE.size >= MAX_CACHE) CACHE.clear();
    CACHE.set(chave, entrada);
    return entrada;
  }

  /** Esquece a chave agora — chamado por quem liga, desliga ou rotaciona. */
  fastify.decorate("esquecerChaveDeTracking", (chave: string) => {
    CACHE.delete(chave);
  });

  // ============================================================
  // GET /t.js — o coletor
  // ============================================================
  fastify.get("/t.js", async (_request, reply) => {
    return reply
      .header("Content-Type", "application/javascript; charset=utf-8")
      // Uma hora. O script é o mesmo para todos os funis (a chave vem na query),
      // então cache longo não arrisca servir a chave de um para outro. Curto o
      // bastante para uma correção chegar às LPs no mesmo dia.
      .header("Cache-Control", "public, max-age=3600")
      // Pode ser buscado de qualquer domínio: é um asset público.
      .header("Access-Control-Allow-Origin", "*")
      .send(scriptDoColetor());
  });

  // ============================================================
  // POST /api/t — os eventos
  // ============================================================
  fastify.post(
    "/api/t",
    {
      config: {
        // Mais apertado que o limite global (1000/min), e por IP: um visitante
        // honesto manda um punhado de lotes por visita. O que sobra desse teto
        // é alguém apontando um laço para cá.
        rateLimit: { max: 120, timeWindow: "1 minute" },
      },
    },
    async (request, reply) => {
      // O corpo chega como `text/plain` (requisição simple, sem preflight). O
      // Fastify entrega string; JSON.parse é nosso.
      let cru: unknown = request.body;
      if (typeof cru === "string") {
        try {
          cru = JSON.parse(cru);
        } catch {
          return reply.code(204).send();
        }
      }

      const envio = normalizarEnvio(cru);
      if (!envio) return reply.code(204).send();
      if (!chaveValida(envio.chave)) return reply.code(204).send();

      const { funnelId, etapas } = await resolverChave(envio.chave);
      // 404 só aqui: é o único erro que a tela de validação precisa distinguir.
      if (!funnelId) return reply.code(404).send();
      if (envio.eventos.length === 0) return reply.code(204).send();

      // A etapa sai do caminho, e o mesmo caminho serve ao evento e ao lead:
      // resolve uma vez por evento em vez de duas.
      const comEtapa = envio.eventos.map((e) => ({ e, stageId: resolverEtapa(e.path, etapas) }));

      try {
        await fastify.db.insert(trackingEvents).values(
          comEtapa.map(({ e, stageId }) => ({
            funnelId,
            stageId,
            tipo: e.tipo,
            visitorId: e.visitorId,
            sessionId: e.sessionId,
            path: e.path,
            aparelho: e.aparelho,
            largura: e.largura,
            altura: e.altura,
            host: e.host,
            x: e.x,
            y: e.y,
            seletor: e.seletor,
            rotulo: e.rotulo,
            interativo: e.interativo,
            raiva: e.raiva,
            valor: e.valor,
            referrer: e.referrer,
            utmSource: e.utmSource,
            utmMedium: e.utmMedium,
            utmCampaign: e.utmCampaign,
            utmContent: e.utmContent,
            utmTerm: e.utmTerm,
          })),
        );
      } catch (erro) {
        // Perder evento é melhor que devolver 5xx e virar laço de reenvio. Loga
        // a falha e a quantidade — nunca o corpo.
        fastify.log.error(
          { erro: erro instanceof Error ? erro.message : "desconhecido", n: envio.eventos.length },
          "[tracking] falha ao gravar lote",
        );
      }

      // ── Os leads, em transação própria ─────────────────────────────────
      // Depois e em `try` separado de propósito: se a tabela grande falhar
      // (índice em reconstrução, disco cheio), perder um `scroll` é barato —
      // perder o lead que a pessoa acabou de digitar não é. O inverso também
      // vale: lead recusado por CHECK não pode levar o lote de eventos embora.
      const leads = comEtapa.filter((l) => l.e.lead !== null);
      if (leads.length > 0) {
        try {
          await fastify.db.insert(trackingLeads).values(
            leads.map(({ e, stageId }) => ({
              funnelId,
              stageId,
              visitorId: e.visitorId,
              sessionId: e.sessionId,
              path: e.path,
              host: e.host,
              aparelho: e.aparelho,
              nome: e.lead?.nome ?? null,
              email: e.lead?.email ?? null,
              telefone: e.lead?.telefone ?? null,
              campos: e.lead?.campos ?? {},
              referrer: e.referrer,
              utmSource: e.utmSource,
              utmMedium: e.utmMedium,
              utmCampaign: e.utmCampaign,
              utmContent: e.utmContent,
              utmTerm: e.utmTerm,
            })),
          );
        } catch (erro) {
          // Mesma regra do lote: a mensagem e a quantidade, nunca o conteúdo.
          // Aqui o conteúdo é nome e e-mail de terceiro.
          fastify.log.error(
            { erro: erro instanceof Error ? erro.message : "desconhecido", n: leads.length },
            "[tracking] falha ao gravar lead",
          );
        }
      }

      return reply.code(204).send();
    },
  );
});

declare module "fastify" {
  interface FastifyInstance {
    esquecerChaveDeTracking(chave: string): void;
  }
}
