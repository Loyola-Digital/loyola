/**
 * O lado AUTENTICADO do tracking próprio: ligar, rotacionar e ler.
 *
 * O coletor público (script e recepção de eventos) mora em `tracking-coletor.ts`.
 *
 * ## Por que as agregações são SQL cru
 *
 * Quase toda pergunta aqui é `COUNT(DISTINCT visitor_id) FILTER (WHERE ...)` —
 * visitante único por página, por aparelho, por campanha, com conversão no
 * mesmo passe. Isso em query builder viraria uma subconsulta por coluna e
 * varreria a tabela várias vezes. Em SQL é um passe só sobre o índice
 * `(funnel_id, criado_em)`.
 *
 * Não há tabela de rollup, de propósito: num dia de pico um funil gera na casa
 * de 150 mil linhas, e Postgres agrega isso em dezenas de milissegundos com os
 * índices da migration 0187. Rollup entra quando a tela ficar lenta de verdade,
 * não antes — e aí o lugar certo é uma materialized view, sem mexer na coleta.
 */

import { and, desc, eq, sql } from "drizzle-orm";
import fp from "fastify-plugin";
import { z } from "zod";
import { funnelStages, funnels, trackingEvents, trackingLeads } from "../db/schema.js";
import {
  baseUrlPublica,
  normalizarCaminhos,
  novaChaveDeTracking,
  snippetDoGtm,
} from "../services/tracking.js";

const params = z.object({
  projectId: z.string().uuid(),
  funnelId: z.string().uuid(),
});

const consulta = z.object({
  days: z.coerce.number().int().min(1).max(180).default(7),
});

const consultaDeCliques = consulta.extend({
  path: z.string().max(500).optional(),
  aparelho: z.enum(["mobile", "tablet", "desktop"]).optional(),
});

type Row = Record<string, unknown>;
const n = (v: unknown): number => Number(v ?? 0);
const s = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

export default fp(async function trackingRoutes(fastify) {
  async function funilDoProjeto(projectId: string, funnelId: string) {
    const [funnel] = await fastify.db
      .select({
        id: funnels.id,
        nome: funnels.name,
        chave: funnels.trackingKey,
        caminhos: funnels.trackingPaths,
      })
      .from(funnels)
      .where(and(eq(funnels.id, funnelId), eq(funnels.projectId, projectId)))
      .limit(1);
    return funnel ?? null;
  }

  /** A base pública desta API — é dela que sai o `src` do script. */
  function baseUrl(request: { hostname: string }): string {
    return baseUrlPublica(request.hostname, fastify.config.API_PUBLIC_URL);
  }

  /**
   * A condição "este caminho é da campanha", para colar nas agregações.
   *
   * Devolve `null` quando não há seleção — e aí nenhuma query ganha condição
   * alguma, que é o modo descoberta: mostra tudo que o GTM do domínio manda.
   *
   * `coluna` vem sempre de literal daqui de dentro (`path` ou `e.path`, por
   * causa do join com as etapas), nunca da requisição — por isso o `sql.raw`
   * é seguro. Os caminhos em si vão parametrizados.
   */
  function condicaoDeCaminhos(caminhos: string[], coluna: "path" | "e.path") {
    if (caminhos.length === 0) return null;
    return sql`(${sql.join(
      caminhos.map((c) => sql`position(${c} in lower(${sql.raw(coluna)})) > 0`),
      sql` OR `,
    )})`;
  }

  // ============================================================
  // Configuração
  // ============================================================

  /** O estado do tracking deste funil + o que colar no GTM. */
  fastify.get(
    "/api/projects/:projectId/funnels/:funnelId/tracking",
    async (request, reply) => {
      const p = params.safeParse(request.params);
      if (!p.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const funnel = await funilDoProjeto(p.data.projectId, p.data.funnelId);
      if (!funnel) return reply.code(404).send({ error: "Funil não encontrado" });

      const [ultimo] = funnel.chave
        ? await fastify.db
            .select({ em: trackingEvents.criadoEm })
            .from(trackingEvents)
            .where(eq(trackingEvents.funnelId, funnel.id))
            .orderBy(desc(trackingEvents.criadoEm))
            .limit(1)
        : [];

      return {
        ativo: funnel.chave !== null,
        // A chave não é segredo de autenticação — quem abre a LP vê no HTML.
        // Mesmo assim fica fora da vista do convidado: ela é o que permite
        // injetar evento no funil, e lixo no número é dano real.
        chave: request.userRole === "guest" ? null : funnel.chave,
        snippet:
          funnel.chave && request.userRole !== "guest"
            ? snippetDoGtm(funnel.chave, baseUrl(request))
            : null,
        ultimoEventoEm: ultimo?.em ?? null,
        /** Vazio = modo descoberta: a tela mostra tudo que chega. */
        caminhos: funnel.caminhos ?? [],
      };
    },
  );

  /**
   * Salva quais caminhos do domínio são desta campanha.
   *
   * O GTM é do domínio inteiro, então sem isto o painel de uma campanha mostra
   * o tráfego de todas as LPs do expert. Lista vazia volta ao modo descoberta
   * em vez de esconder tudo — esconder tudo por lista vazia seria a mesma falha
   * calada de novo.
   *
   * Não mexe no coletor nem na chave: a seleção é um filtro de LEITURA. Desfazer
   * é remarcar, e o dado continua lá.
   */
  fastify.put(
    "/api/projects/:projectId/funnels/:funnelId/tracking/caminhos",
    async (request, reply) => {
      if (request.userRole === "guest") return reply.code(403).send({ error: "Acesso negado" });

      const p = params.safeParse(request.params);
      if (!p.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const corpo = z
        .object({ caminhos: z.array(z.string().max(500)).max(200) })
        .safeParse(request.body);
      if (!corpo.success) return reply.code(400).send({ error: "Caminhos inválidos" });

      const funnel = await funilDoProjeto(p.data.projectId, p.data.funnelId);
      if (!funnel) return reply.code(404).send({ error: "Funil não encontrado" });

      const caminhos = normalizarCaminhos(corpo.data.caminhos);
      await fastify.db
        .update(funnels)
        .set({ trackingPaths: caminhos, updatedAt: new Date() })
        .where(eq(funnels.id, funnel.id));

      return { caminhos };
    },
  );

  /**
   * Liga o tracking (ou rotaciona a chave).
   *
   * Ligar duas vezes NÃO troca a chave: um duplo clique não pode invalidar a tag
   * que já está no GTM do expert. Trocar é explícito, com `?rotacionar=1`.
   */
  fastify.post(
    "/api/projects/:projectId/funnels/:funnelId/tracking",
    async (request, reply) => {
      if (request.userRole === "guest") return reply.code(403).send({ error: "Acesso negado" });

      const p = params.safeParse(request.params);
      if (!p.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const funnel = await funilDoProjeto(p.data.projectId, p.data.funnelId);
      if (!funnel) return reply.code(404).send({ error: "Funil não encontrado" });

      const rotacionar = (request.query as { rotacionar?: string }).rotacionar === "1";
      if (funnel.chave && !rotacionar) {
        return {
          ativo: true,
          chave: funnel.chave,
          snippet: snippetDoGtm(funnel.chave, baseUrl(request)),
        };
      }

      const chave = novaChaveDeTracking();
      await fastify.db
        .update(funnels)
        .set({ trackingKey: chave, updatedAt: new Date() })
        .where(eq(funnels.id, funnel.id));

      // O coletor cacheia chave→funil por 60s. Sem esquecer aqui, a chave velha
      // continuaria aceita por um minuto e a nova daria 404 — o que, numa tela
      // de validação, parece bug do script.
      if (funnel.chave) fastify.esquecerChaveDeTracking(funnel.chave);
      fastify.esquecerChaveDeTracking(chave);

      return { ativo: true, chave, snippet: snippetDoGtm(chave, baseUrl(request)) };
    },
  );

  /**
   * Desliga. Os eventos já gravados FICAM — desligar é parar de coletar, não
   * apagar histórico. A chave sai, então a tag que sobrou no GTM passa a tomar
   * 404 e para de mandar.
   */
  fastify.delete(
    "/api/projects/:projectId/funnels/:funnelId/tracking",
    async (request, reply) => {
      if (request.userRole === "guest") return reply.code(403).send({ error: "Acesso negado" });

      const p = params.safeParse(request.params);
      if (!p.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const funnel = await funilDoProjeto(p.data.projectId, p.data.funnelId);
      if (!funnel) return reply.code(404).send({ error: "Funil não encontrado" });

      if (funnel.chave) {
        await fastify.db
          .update(funnels)
          .set({ trackingKey: null, updatedAt: new Date() })
          .where(eq(funnels.id, funnel.id));
        fastify.esquecerChaveDeTracking(funnel.chave);
      }

      return { ativo: false, chave: null, snippet: null };
    },
  );

  // ============================================================
  // Leitura
  // ============================================================

  fastify.get(
    "/api/projects/:projectId/funnels/:funnelId/tracking/resumo",
    async (request, reply) => {
      const p = params.safeParse(request.params);
      if (!p.success) return reply.code(400).send({ error: "Parâmetros inválidos" });
      const q = consulta.safeParse(request.query);
      if (!q.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const funnel = await funilDoProjeto(p.data.projectId, p.data.funnelId);
      if (!funnel) return reply.code(404).send({ error: "Funil não encontrado" });

      const dias = q.data.days;
      const id = funnel.id;
      // `interval` não aceita parâmetro direto; o número já passou pelo Zod
      // (int, 1..180), então a interpolação é de um inteiro validado.
      const desde = sql.raw(`now() - interval '${dias} days'`);

      // A seleção de caminhos da campanha. Sem seleção, os dois fragmentos saem
      // vazios e nada é filtrado — modo descoberta.
      const caminhos = funnel.caminhos ?? [];
      const cond = condicaoDeCaminhos(caminhos, "path");
      const condE = condicaoDeCaminhos(caminhos, "e.path");
      const soDaCampanha = cond ? sql` AND ${cond}` : sql``;
      const soDaCampanhaE = condE ? sql` AND ${condE}` : sql``;

      // ── Ao vivo: últimos 30 minutos ───────────────────────────────────────
      const aoVivo = await fastify.db.execute(sql`
        SELECT
          COUNT(DISTINCT visitor_id)                                  AS visitantes,
          COUNT(*) FILTER (WHERE tipo = 'pageview')                   AS pageviews
        FROM ${trackingEvents}
        WHERE funnel_id = ${id} AND criado_em >= now() - interval '30 minutes'${soDaCampanha}
      `);

      const aoVivoPorPagina = await fastify.db.execute(sql`
        SELECT path, COUNT(DISTINCT visitor_id) AS visitantes
        FROM ${trackingEvents}
        WHERE funnel_id = ${id} AND criado_em >= now() - interval '30 minutes'${soDaCampanha}
        GROUP BY path
        ORDER BY visitantes DESC
        LIMIT 10
      `);

      // ── Totais do período ─────────────────────────────────────────────────
      // Um passe só: visitante, sessão, pageview, lead, scroll e tempo saem
      // juntos porque varrem exatamente as mesmas linhas.
      const totais = await fastify.db.execute(sql`
        SELECT
          COUNT(DISTINCT visitor_id)                                   AS visitantes,
          COUNT(DISTINCT session_id)                                   AS sessoes,
          COUNT(*) FILTER (WHERE tipo = 'pageview')                    AS pageviews,
          COUNT(DISTINCT visitor_id) FILTER (WHERE tipo = 'lead')      AS leads,
          AVG(valor) FILTER (WHERE tipo = 'scroll')                    AS scroll_medio,
          -- Tempo por SESSÃO, não por evento: o script manda um engajamento a
          -- cada vez que a aba é escondida, então somar eventos daria a média
          -- de "trechos de atenção", não de visita.
          COALESCE(SUM(valor) FILTER (WHERE tipo = 'engajamento'), 0)  AS segundos_total,
          COUNT(DISTINCT session_id) FILTER (WHERE tipo = 'engajamento') AS sessoes_com_tempo,
          COUNT(*) FILTER (WHERE tipo = 'clique')                      AS cliques,
          COUNT(*) FILTER (WHERE tipo = 'clique' AND interativo = false) AS cliques_mortos,
          COUNT(*) FILTER (WHERE tipo = 'clique' AND raiva = true)      AS cliques_raiva
        FROM ${trackingEvents}
        WHERE funnel_id = ${id} AND criado_em >= ${desde}${soDaCampanha}
      `);

      // ── Por dia ───────────────────────────────────────────────────────────
      // Fuso de São Paulo: "ontem" tem de ser o ontem de quem olha a tela, não
      // o de UTC — senão o gráfico mostra venda da noite no dia seguinte.
      const porDia = await fastify.db.execute(sql`
        SELECT
          to_char(criado_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD')  AS dia,
          COUNT(DISTINCT visitor_id)                                         AS visitantes,
          COUNT(*) FILTER (WHERE tipo = 'pageview')                          AS pageviews,
          COUNT(DISTINCT visitor_id) FILTER (WHERE tipo = 'lead')            AS leads
        FROM ${trackingEvents}
        WHERE funnel_id = ${id} AND criado_em >= ${desde}${soDaCampanha}
        GROUP BY dia
        ORDER BY dia ASC
      `);

      // ── Por página ────────────────────────────────────────────────────────
      const porPagina = await fastify.db.execute(sql`
        SELECT
          e.path                                                        AS path,
          e.stage_id                                                    AS stage_id,
          st.name                                                       AS stage_name,
          COUNT(DISTINCT e.visitor_id)                                  AS visitantes,
          COUNT(*) FILTER (WHERE e.tipo = 'pageview')                   AS pageviews,
          COUNT(DISTINCT e.visitor_id) FILTER (WHERE e.tipo = 'lead')   AS leads,
          AVG(e.valor) FILTER (WHERE e.tipo = 'scroll')                 AS scroll_medio,
          COALESCE(SUM(e.valor) FILTER (WHERE e.tipo = 'engajamento'), 0) AS segundos_total,
          COUNT(DISTINCT e.session_id) FILTER (WHERE e.tipo = 'engajamento') AS sessoes_com_tempo
        FROM ${trackingEvents} e
        LEFT JOIN ${funnelStages} st ON st.id = e.stage_id
        WHERE e.funnel_id = ${id} AND e.criado_em >= ${desde}${soDaCampanhaE}
        GROUP BY e.path, e.stage_id, st.name
        ORDER BY visitantes DESC
        LIMIT 50
      `);

      // ── Por aparelho ──────────────────────────────────────────────────────
      const porAparelho = await fastify.db.execute(sql`
        SELECT
          aparelho                                                 AS aparelho,
          COUNT(DISTINCT visitor_id)                               AS visitantes,
          COUNT(DISTINCT visitor_id) FILTER (WHERE tipo = 'lead')  AS leads
        FROM ${trackingEvents}
        WHERE funnel_id = ${id} AND criado_em >= ${desde}${soDaCampanha}
        GROUP BY aparelho
        ORDER BY visitantes DESC
      `);

      // ── Por origem ────────────────────────────────────────────────────────
      // Sem UTM e sem referrer = "direto". Sem UTM e COM referrer = o domínio
      // de onde veio — que é a informação que o GA4 chama de "referral" e que
      // aqui aparece sem precisar de configuração.
      const porOrigem = await fastify.db.execute(sql`
        SELECT
          COALESCE(
            NULLIF(utm_source, ''),
            NULLIF(split_part(split_part(referrer, '//', 2), '/', 1), ''),
            'direto'
          )                                                        AS origem,
          NULLIF(utm_medium, '')                                   AS midia,
          COUNT(DISTINCT visitor_id)                               AS visitantes,
          COUNT(DISTINCT visitor_id) FILTER (WHERE tipo = 'lead')  AS leads
        FROM ${trackingEvents}
        WHERE funnel_id = ${id} AND criado_em >= ${desde}${soDaCampanha}
        GROUP BY origem, midia
        ORDER BY visitantes DESC
        LIMIT 25
      `);

      // ── Por campanha de UTM ───────────────────────────────────────────────
      const porCampanha = await fastify.db.execute(sql`
        SELECT
          utm_campaign                                             AS campanha,
          utm_content                                              AS conteudo,
          COUNT(DISTINCT visitor_id)                               AS visitantes,
          COUNT(DISTINCT visitor_id) FILTER (WHERE tipo = 'lead')  AS leads
        FROM ${trackingEvents}
        WHERE funnel_id = ${id} AND criado_em >= ${desde}${soDaCampanha}
          AND utm_campaign IS NOT NULL AND utm_campaign <> ''
        GROUP BY campanha, conteudo
        ORDER BY visitantes DESC
        LIMIT 25
      `);

      // ── O que a seleção está escondendo ───────────────────────────────────
      // Sem isto, um pedaço de caminho mal digitado esconde tráfego real e o
      // sintoma é painel vazio, sem pista de por quê — a falha calada de novo.
      // Com isto, a tela mostra "estas páginas estão chegando e estão de fora"
      // e dá um clique para incluir. Vazio quando não há seleção: no modo
      // descoberta nada está de fora.
      const fora = cond
        ? await fastify.db.execute(sql`
            SELECT
              path                                       AS path,
              COUNT(DISTINCT visitor_id)                 AS visitantes,
              COUNT(*) FILTER (WHERE tipo = 'pageview')  AS pageviews
            FROM ${trackingEvents}
            WHERE funnel_id = ${id} AND criado_em >= ${desde} AND NOT ${cond}
            GROUP BY path
            ORDER BY visitantes DESC
            LIMIT 20
          `)
        : { rows: [] };

      const t = (totais.rows[0] ?? {}) as Row;
      const visitantes = n(t.visitantes);
      const leads = n(t.leads);
      const sessoesComTempo = n(t.sessoes_com_tempo);
      const av = (aoVivo.rows[0] ?? {}) as Row;

      const tempoMedio = (segundos: unknown, sessoes: number): number =>
        sessoes > 0 ? Math.round(n(segundos) / sessoes) : 0;

      return {
        periodo: { dias },
        /** A seleção em vigor. Vazia = modo descoberta. */
        caminhos,
        /** Páginas que chegaram e a seleção deixou de fora. */
        foraDaCampanha: (fora.rows as unknown as Row[]).map((r) => ({
          path: String(r.path),
          visitantes: n(r.visitantes),
          pageviews: n(r.pageviews),
        })),
        aoVivo: {
          visitantes: n(av.visitantes),
          pageviews: n(av.pageviews),
          porPagina: (aoVivoPorPagina.rows as unknown as Row[]).map((r) => ({
            path: String(r.path),
            visitantes: n(r.visitantes),
          })),
        },
        totais: {
          visitantes,
          sessoes: n(t.sessoes),
          pageviews: n(t.pageviews),
          leads,
          /** 0..1. Visitante único que virou lead — não pageview que virou lead. */
          taxaLead: visitantes > 0 ? leads / visitantes : 0,
          scrollMedio: t.scroll_medio === null ? null : Math.round(n(t.scroll_medio)),
          tempoMedioSegundos: tempoMedio(t.segundos_total, sessoesComTempo),
          cliques: n(t.cliques),
          cliquesMortos: n(t.cliques_mortos),
          cliquesRaiva: n(t.cliques_raiva),
        },
        porDia: (porDia.rows as unknown as Row[]).map((r) => ({
          dia: String(r.dia),
          visitantes: n(r.visitantes),
          pageviews: n(r.pageviews),
          leads: n(r.leads),
        })),
        porPagina: (porPagina.rows as unknown as Row[]).map((r) => ({
          path: String(r.path),
          stageId: s(r.stage_id),
          stageName: s(r.stage_name),
          visitantes: n(r.visitantes),
          pageviews: n(r.pageviews),
          leads: n(r.leads),
          taxaLead: n(r.visitantes) > 0 ? n(r.leads) / n(r.visitantes) : 0,
          scrollMedio: r.scroll_medio === null ? null : Math.round(n(r.scroll_medio)),
          tempoMedioSegundos: tempoMedio(r.segundos_total, n(r.sessoes_com_tempo)),
        })),
        porAparelho: (porAparelho.rows as unknown as Row[]).map((r) => ({
          aparelho: String(r.aparelho),
          visitantes: n(r.visitantes),
          leads: n(r.leads),
          taxaLead: n(r.visitantes) > 0 ? n(r.leads) / n(r.visitantes) : 0,
        })),
        porOrigem: (porOrigem.rows as unknown as Row[]).map((r) => ({
          origem: String(r.origem),
          midia: s(r.midia),
          visitantes: n(r.visitantes),
          leads: n(r.leads),
          taxaLead: n(r.visitantes) > 0 ? n(r.leads) / n(r.visitantes) : 0,
        })),
        porCampanha: (porCampanha.rows as unknown as Row[]).map((r) => ({
          campanha: String(r.campanha),
          conteudo: s(r.conteudo),
          visitantes: n(r.visitantes),
          leads: n(r.leads),
          taxaLead: n(r.visitantes) > 0 ? n(r.leads) / n(r.visitantes) : 0,
        })),
      };
    },
  );

  /**
   * Os cliques de uma página — a matéria-prima do mapa de calor.
   *
   * Devolve o agregado por ELEMENTO (que responde "no que as pessoas clicam?")
   * e a nuvem de pontos em fração 0..1 (que é o que o mapa desenhado vai usar
   * quando existir). Separado por aparelho porque o mesmo botão está em lugares
   * diferentes em cada layout.
   */
  fastify.get(
    "/api/projects/:projectId/funnels/:funnelId/tracking/cliques",
    async (request, reply) => {
      const p = params.safeParse(request.params);
      if (!p.success) return reply.code(400).send({ error: "Parâmetros inválidos" });
      const q = consultaDeCliques.safeParse(request.query);
      if (!q.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const funnel = await funilDoProjeto(p.data.projectId, p.data.funnelId);
      if (!funnel) return reply.code(404).send({ error: "Funil não encontrado" });

      const id = funnel.id;
      const desde = sql.raw(`now() - interval '${q.data.days} days'`);
      const cond = condicaoDeCaminhos(funnel.caminhos ?? [], "path");
      const soDaCampanha = cond ? sql` AND ${cond}` : sql``;
      const filtroPath = q.data.path ? sql`AND path = ${q.data.path}` : sql``;
      const filtroAparelho = q.data.aparelho
        ? sql`AND aparelho = ${q.data.aparelho}::tracking_aparelho`
        : sql``;

      const porElemento = await fastify.db.execute(sql`
        SELECT
          seletor                                           AS seletor,
          -- O rótulo mais frequente do mesmo seletor: o texto do botão muda
          -- entre variações de página, e o seletor é o que identifica.
          mode() WITHIN GROUP (ORDER BY rotulo)              AS rotulo,
          path                                               AS path,
          aparelho                                           AS aparelho,
          COUNT(*)                                           AS cliques,
          COUNT(DISTINCT visitor_id)                         AS visitantes,
          BOOL_OR(interativo)                                AS interativo,
          COUNT(*) FILTER (WHERE raiva = true)               AS raiva,
          AVG(x)                                             AS x,
          AVG(y)                                             AS y
        FROM ${trackingEvents}
        WHERE funnel_id = ${id} AND tipo = 'clique' AND criado_em >= ${desde}${soDaCampanha}
          AND seletor IS NOT NULL
          ${filtroPath}
          ${filtroAparelho}
        GROUP BY seletor, path, aparelho
        ORDER BY cliques DESC
        LIMIT 100
      `);

      // A nuvem crua, para o mapa desenhado. Teto de 5 mil pontos: acima disso
      // o desenho satura e o payload fica grande sem mudar o que se vê.
      const pontos = await fastify.db.execute(sql`
        SELECT x, y, aparelho, path
        FROM ${trackingEvents}
        WHERE funnel_id = ${id} AND tipo = 'clique' AND criado_em >= ${desde}${soDaCampanha}
          AND x IS NOT NULL AND y IS NOT NULL
          ${filtroPath}
          ${filtroAparelho}
        ORDER BY criado_em DESC
        LIMIT 5000
      `);

      // ── O fundo e a régua do mapa de calor ────────────────────────────────
      // `x`/`y` são fração 0..1 do documento (decisão da 0187: pixel absoluto
      // só vale na largura em que foi medido). Para virar posição de novo
      // faltam duas coisas, e as duas vêm daqui:
      //   host    → a URL que o desenho carrega como fundo
      //   altura  → o denominador do `y`, por APARELHO, porque a mesma página
      //             tem altura diferente em cada largura de tela
      // Mediana e não média: uma única visita com layout quebrado (ou um
      // `scrollHeight` lido durante animação de entrada) puxaria a média e
      // desalinharia o mapa inteiro.
      const pagina = q.data.path
        ? await fastify.db.execute(sql`
            SELECT
              aparelho                                               AS aparelho,
              mode() WITHIN GROUP (ORDER BY host)                    AS host,
              percentile_disc(0.5) WITHIN GROUP (ORDER BY altura)    AS altura,
              COUNT(*) FILTER (WHERE altura IS NOT NULL)             AS com_altura
            FROM ${trackingEvents}
            WHERE funnel_id = ${id} AND path = ${q.data.path} AND criado_em >= ${desde}
              ${soDaCampanha}
            GROUP BY aparelho
          `)
        : { rows: [] };

      return {
        periodo: { dias: q.data.days },
        filtro: { path: q.data.path ?? null, aparelho: q.data.aparelho ?? null },
        /**
         * Por aparelho, porque a altura do documento depende da largura da
         * tela. Vazio quando nenhuma página está escolhida — sem página não há
         * fundo para desenhar.
         */
        pagina: (pagina.rows as unknown as Row[]).map((r) => ({
          aparelho: String(r.aparelho),
          host: s(r.host),
          altura: r.altura === null ? null : n(r.altura),
          /** Quantos eventos trouxeram altura. Zero = dado anterior à 0189. */
          comAltura: n(r.com_altura),
        })),
        porElemento: (porElemento.rows as unknown as Row[]).map((r) => ({
          seletor: String(r.seletor),
          rotulo: s(r.rotulo),
          path: String(r.path),
          aparelho: String(r.aparelho),
          cliques: n(r.cliques),
          visitantes: n(r.visitantes),
          interativo: r.interativo === true,
          raiva: n(r.raiva),
          x: r.x === null ? null : n(r.x),
          y: r.y === null ? null : n(r.y),
        })),
        pontos: (pontos.rows as unknown as Row[]).map((r) => ({
          x: n(r.x),
          y: n(r.y),
          aparelho: String(r.aparelho),
          path: String(r.path),
        })),
      };
    },
  );

  /**
   * Os leads que o coletor captou — nome, e-mail, telefone e o resto do form.
   *
   * `tracking_leads` é append-only (ver migration 0190): reenviar o formulário
   * é linha nova, de propósito. A desduplicação acontece AQUI, com
   * `DISTINCT ON` sobre e-mail → telefone → visitante, mantendo a linha mais
   * RECENTE de cada pessoa. A mais recente e não a primeira porque é ela que
   * tem o formulário completo: quem errou o telefone na primeira tentativa
   * aparece com o certo.
   *
   * O `total` vem das linhas CRUAS, para a tela poder dizer "312 envios de 287
   * pessoas" em vez de esconder que houve reenvio.
   */
  fastify.get(
    "/api/projects/:projectId/funnels/:funnelId/tracking/leads",
    async (request, reply) => {
      const p = params.safeParse(request.params);
      if (!p.success) return reply.code(400).send({ error: "Parâmetros inválidos" });
      const q = consulta.safeParse(request.query);
      if (!q.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const funnel = await funilDoProjeto(p.data.projectId, p.data.funnelId);
      if (!funnel) return reply.code(404).send({ error: "Funil não encontrado" });

      const id = funnel.id;
      const desde = sql.raw(`now() - interval '${q.data.days} days'`);
      // Mesmo filtro de campanha das outras leituras: o GTM é do domínio
      // inteiro, então sem isto apareceria o lead de outra campanha do mesmo
      // expert.
      const cond = condicaoDeCaminhos(funnel.caminhos ?? [], "path");
      const soDaCampanha = cond ? sql` AND ${cond}` : sql``;

      // O convidado vê QUANTOS, nunca QUEM. Esta é a única leitura do tracking
      // com nome, e-mail e telefone de terceiro, e barrar na tela só seria
      // fachada — o papel decide aqui, antes de a consulta rodar.
      const linhas =
        request.userRole === "guest"
          ? { rows: [] }
          : await fastify.db.execute(sql`
        SELECT * FROM (
          SELECT DISTINCT ON (COALESCE(email, telefone, visitor_id))
            id, nome, email, telefone, campos, path, aparelho,
            utm_source, utm_medium, utm_campaign, utm_content, referrer,
            criado_em
          FROM ${trackingLeads}
          WHERE funnel_id = ${id} AND criado_em >= ${desde}${soDaCampanha}
          ORDER BY COALESCE(email, telefone, visitor_id), criado_em DESC
        ) z
        ORDER BY criado_em DESC
        LIMIT 500
      `);

      const [contagem] = (
        await fastify.db.execute(sql`
          SELECT
            COUNT(*)                                             AS envios,
            COUNT(DISTINCT COALESCE(email, telefone, visitor_id)) AS pessoas
          FROM ${trackingLeads}
          WHERE funnel_id = ${id} AND criado_em >= ${desde}${soDaCampanha}
        `)
      ).rows as unknown as Row[];

      return {
        periodo: { dias: q.data.days },
        /** Linhas cruas: um reenvio do mesmo formulário conta aqui. */
        envios: n(contagem?.envios),
        /** Pessoas distintas — é o número que casa com a taxa de conversão. */
        pessoas: n(contagem?.pessoas),
        /** Teto de 500 na listagem; `pessoas` continua contando o total. */
        leads: (linhas.rows as unknown as Row[]).map((r) => ({
          id: n(r.id),
          nome: s(r.nome),
          email: s(r.email),
          telefone: s(r.telefone),
          campos: (r.campos ?? {}) as Record<string, string>,
          path: String(r.path),
          aparelho: String(r.aparelho),
          utmSource: s(r.utm_source),
          utmMedium: s(r.utm_medium),
          utmCampaign: s(r.utm_campaign),
          utmContent: s(r.utm_content),
          referrer: s(r.referrer),
          criadoEm: r.criado_em instanceof Date ? r.criado_em.toISOString() : String(r.criado_em),
        })),
      };
    },
  );
});
