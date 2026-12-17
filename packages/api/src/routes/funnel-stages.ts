import { z } from "zod";
import { eq, and } from "drizzle-orm";
import type { StageType } from "@loyola-x/shared";
import fp from "fastify-plugin";
import {
  funnelStages,
  funnels,
  projects,
  projectMembers,
  users,
} from "../db/schema.js";
import { getAllMetaAccountsForProject } from "../services/traffic-analytics.js";
import { lerDeCadaConta, rotuloDaConta } from "../services/meta-contas-do-projeto.js";
import { sincronizarHistoricoDasCampanhasNovas } from "../services/meta-sync-campanhas-novas.js";
import {
  resolveStagePhaseSuffix,
  findMatchingCampaignsForStage,
} from "../services/stage-phase.js";
import { etapaDoConvidado } from "../services/escopo-do-convidado.js";
import { codigoDaEtapa } from "../services/funnel-match-code.js";
import {
  correcoesPorCampanhaSchema,
  normalizarCorrecoesPorCampanha,
} from "../utils/lp-correcao-campanha.js";

// ============================================================
// SCHEMAS
// ============================================================

const campaignSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
});

const switchyFolderSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().min(1),
});

const switchyLinkRefSchema = z.object({
  uniq: z.number().int().positive(),
  id: z.string().min(1),
  domain: z.string().min(1),
});

/**
 * O código de match da etapa (migration 0169).
 *
 * String vazia = limpar o campo, e o handler grava `null` — senão `""` ficaria
 * gravado e casaria com TODA campanha (substring de vazio é sempre verdadeira).
 */
const matchCodeDaEtapaSchema = z.union([z.literal(""), z.string().trim().max(120)]);

const createStageSchema = z.object({
  name: z.string().min(1).max(255),
  stageType: z.enum(["paid", "free", "application", "sales", "cpl", "event", "event_capture", "debriefing", "comercial", "lyrio", "mapa", "redirect"]).default("free"),
  matchCode: matchCodeDaEtapaSchema.nullable().optional(),
  metaAccountId: z.string().uuid().nullable().optional(),
  campaigns: z.array(campaignSchema).default([]),
  googleAdsAccountId: z.string().uuid().nullable().optional(),
  googleAdsCampaigns: z.array(campaignSchema).default([]),
  switchyFolderIds: z.array(switchyFolderSchema).default([]),
  switchyLinkedLinks: z.array(switchyLinkRefSchema).default([]),
  // Campanhas do SendFlow da etapa `redirect` (os grupos de WhatsApp).
  sendflowReleases: z.array(campaignSchema).default([]),
});

const updateStageSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  stageType: z.enum(["paid", "free", "application", "sales", "cpl", "event", "event_capture", "debriefing", "comercial", "lyrio", "mapa", "redirect"]).optional(),
  matchCode: matchCodeDaEtapaSchema.nullable().optional(),
  metaAccountId: z.string().uuid().nullable().optional(),
  campaigns: z.array(campaignSchema).optional(),
  googleAdsAccountId: z.string().uuid().nullable().optional(),
  googleAdsCampaigns: z.array(campaignSchema).optional(),
  switchyFolderIds: z.array(switchyFolderSchema).optional(),
  switchyLinkedLinks: z.array(switchyLinkRefSchema).optional(),
  sendflowReleases: z.array(campaignSchema).optional(),
  ga4PageFilter: z.string().max(2048).nullable().optional(),
  // Story 18.56: URL manual por LP (chave = lpName trim+lowercase). Valor
  // vazio = remover o link (o handler descarta chaves vazias antes de gravar).
  lpLinks: z
    .record(
      z.string().max(100),
      z.union([
        z.literal(""),
        z.string().trim().max(2048).url().regex(/^https?:\/\//i, "URL deve usar http:// ou https://"),
      ]),
    )
    .optional(),
  // Story 18.83 (AC5): correção manual da tabela de LPs por campanha
  // (chave = campaign_id; valor vazio remove). Ver `utils/lp-correcao-campanha.ts`.
  lpCampaignUrls: correcoesPorCampanhaSchema.optional(),
  // Controle Diário: observação por dia (chave = data YYYY-MM-DD). Valor vazio =
  // remover a nota (handler descarta chaves vazias antes de gravar).
  dayNotes: z.record(z.string().max(10), z.string().max(2000)).optional(),
  // Story 50.3: disparos de X1 que esta etapa não mostra (`template_id` da
  // Meta). Lista COMPLETA — o client manda o novo estado inteiro, como nos
  // mapas acima. Teto de 500: a conta tem ~100 modelos.
  x1Ocultos: z.array(z.string().trim().min(1).max(64)).max(500).optional(),
});

const paramsSchema = z.object({
  projectId: z.string().uuid(),
  funnelId: z.string().uuid(),
});

const stageParamsSchema = paramsSchema.extend({
  stageId: z.string().uuid(),
});

const leadInputsSchema = z.object({
  projectionEndDate: z.string().date().optional(),
  leadGoal: z.number().int().nonnegative().optional(),
});

// ============================================================
// HELPERS
// ============================================================

/**
 * O que vai pro banco no `match_code` da etapa.
 *
 * Vazio ou sÃ³ espaÃ§o â†’ `null`. Gravar `""` faria a etapa casar com TODA
 * campanha, porque substring de string vazia Ã© sempre verdadeira.
 */
function normalizarMatchCode(valor: string | null | undefined): string | null {
  const limpo = (valor ?? "").trim().toLowerCase();
  return limpo.length > 0 ? limpo : null;
}

function displayUserName(name: string | null | undefined, email: string | null | undefined): string {
  const looksLikeClerkId = typeof name === "string" && /^user_[A-Za-z0-9]+$/.test(name);
  const nameIsEmail = name && email && name === email;
  if (name && !looksLikeClerkId && !nameIsEmail) return name;

  if (email) {
    const local = email.split("@")[0].split("+")[0];
    return local
      .replace(/[._-]+/g, " ")
      .split(" ")
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ");
  }
  return "UsuÃ¡rio";
}

function stageShape(
  row: typeof funnelStages.$inferSelect,
  auditUser?: { id: string; name: string | null; email: string | null } | null,
) {
  return {
    id: row.id,
    funnelId: row.funnelId,
    name: row.name,
    stageType: (row.stageType ?? "free") as StageType,
    matchCode: row.matchCode ?? null,
    metaAccountId: row.metaAccountId,
    campaigns: (row.campaigns ?? []) as { id: string; name: string }[],
    googleAdsAccountId: row.googleAdsAccountId,
    googleAdsCampaigns: (row.googleAdsCampaigns ?? []) as { id: string; name: string }[],
    switchyFolderIds: (row.switchyFolderIds ?? []) as { id: number; name: string }[],
    switchyLinkedLinks: (row.switchyLinkedLinks ?? []) as { uniq: number; id: string; domain: string }[],
    sendflowReleases: (row.sendflowReleases ?? []) as { id: string; name: string }[],
    ga4PageFilter: row.ga4PageFilter ?? null,
    lpLinks: (row.lpLinks ?? {}) as Record<string, string>,
    // Story 18.83 (AC5): correção manual por campanha da tabela de LPs.
    lpCampaignUrls: (row.lpCampaignUrls ?? {}) as Record<string, string>,
    dayNotes: (row.dayNotes ?? {}) as Record<string, string>,
    // Story 50.3: disparos de X1 ocultos nesta etapa.
    x1Ocultos: (row.x1Ocultos ?? []) as string[],
    sortOrder: row.sortOrder,
    lastAuditAt: row.lastAuditAt ? row.lastAuditAt.toISOString() : null,
    lastAuditBy: auditUser?.id
      ? { id: auditUser.id, name: displayUserName(auditUser.name, auditUser.email) }
      : null,
    auditStatus: (row.auditStatus ?? "pending") as "pending" | "audited",
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// ============================================================
// ROUTES
// ============================================================

export default fp(async function funnelStageRoutes(fastify) {
  async function getProjectAccess(projectId: string, userId: string, userRole: string) {
    if (userRole === "guest") {
      const [member] = await fastify.db
        .select({ projectId: projectMembers.projectId })
        .from(projectMembers)
        .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)))
        .limit(1);
      if (!member) return null;
    }
    const [project] = await fastify.db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);
    return project ?? null;
  }

  // Epic 30 Story 30.2: fire-and-forget background sync histórico Meta (365d)
  // pra campanhas recém-vinculadas a uma stage.
  // Story 29.83: pede a CADA conta do expert, com o `act_` dela (antes ia o
  // UUID de meta_ads_accounts no lugar do número da conta — falhava sempre).
  async function fireBackgroundMetaSync(
    projectId: string,
    newCampaignIds: string[],
  ): Promise<void> {
    try {
      await sincronizarHistoricoDasCampanhasNovas(fastify.db, projectId, newCampaignIds);
    } catch (err) {
      fastify.log.error({ err, projectId }, "Failed to trigger Meta background sync (stage)");
    }
  }

  async function getFunnel(funnelId: string, projectId: string) {
    const [funnel] = await fastify.db
      .select({
        id: funnels.id,
        name: funnels.name,
        type: funnels.type,
        matchCode: funnels.matchCode,
      })
      .from(funnels)
      .where(and(eq(funnels.id, funnelId), eq(funnels.projectId, projectId)))
      .limit(1);
    return funnel ?? null;
  }

  // GET /api/projects/:projectId/funnels/:funnelId/stages
  fastify.get("/api/projects/:projectId/funnels/:funnelId/stages", async (request, reply) => {
    const params = paramsSchema.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "ParÃ¢metros invÃ¡lidos" });

    const project = await getProjectAccess(params.data.projectId, request.userId, request.userRole);
    if (!project) return reply.code(404).send({ error: "Projeto nÃ£o encontrado" });

    const funnel = await getFunnel(params.data.funnelId, params.data.projectId);
    if (!funnel) return reply.code(404).send({ error: "Funil nÃ£o encontrado" });

    const rows = await fastify.db
      .select({
        stage: funnelStages,
        auditUser: { id: users.id, name: users.name, email: users.email },
      })
      .from(funnelStages)
      .leftJoin(users, eq(funnelStages.lastAuditBy, users.id))
      .where(eq(funnelStages.funnelId, params.data.funnelId))
      .orderBy(funnelStages.sortOrder, funnelStages.createdAt);

    // Convidado preso a uma etapa vê só ela.
    const soDoEscopo = await etapaDoConvidado(
      fastify.db,
      request.userId,
      request.userRole,
      params.data.projectId,
    );
    const visiveis = soDoEscopo ? rows.filter((r) => r.stage.id === soDoEscopo) : rows;

    return visiveis.map((r) => stageShape(r.stage, r.auditUser));
  });

  // GET /api/projects/:projectId/funnels/:funnelId/stages/:stageId
  fastify.get("/api/projects/:projectId/funnels/:funnelId/stages/:stageId", async (request, reply) => {
    const params = stageParamsSchema.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "ParÃ¢metros invÃ¡lidos" });

    const project = await getProjectAccess(params.data.projectId, request.userId, request.userRole);
    if (!project) return reply.code(404).send({ error: "Projeto nÃ£o encontrado" });

    const [row] = await fastify.db
      .select({
        stage: funnelStages,
        auditUser: { id: users.id, name: users.name, email: users.email },
      })
      .from(funnelStages)
      .leftJoin(users, eq(funnelStages.lastAuditBy, users.id))
      .where(
        and(
          eq(funnelStages.id, params.data.stageId),
          eq(funnelStages.funnelId, params.data.funnelId)
        )
      )
      .limit(1);

    if (!row) return reply.code(404).send({ error: "Etapa nÃ£o encontrada" });
    return stageShape(row.stage, row.auditUser);
  });

  // POST /api/projects/:projectId/funnels/:funnelId/stages
  fastify.post("/api/projects/:projectId/funnels/:funnelId/stages", async (request, reply) => {
    const params = paramsSchema.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "ParÃ¢metros invÃ¡lidos" });

    if (request.userRole === "guest") return reply.code(403).send({ error: "Acesso negado" });

    const project = await getProjectAccess(params.data.projectId, request.userId, request.userRole);
    if (!project) return reply.code(404).send({ error: "Projeto nÃ£o encontrado" });

    const funnel = await getFunnel(params.data.funnelId, params.data.projectId);
    if (!funnel) return reply.code(404).send({ error: "Funil nÃ£o encontrado" });

    const bodyResult = createStageSchema.safeParse(request.body);
    if (!bodyResult.success) return reply.code(400).send({ error: "Dados invÃ¡lidos", details: bodyResult.error.flatten() });

    const body = bodyResult.data;

    const existing = await fastify.db
      .select({ sortOrder: funnelStages.sortOrder })
      .from(funnelStages)
      .where(eq(funnelStages.funnelId, params.data.funnelId));

    const nextOrder = existing.length > 0
      ? Math.max(...existing.map((r) => r.sortOrder)) + 1
      : 0;

    // Auto-popular `campaigns` quando o cliente nÃ£o passou nenhuma.
    //
    // A chave vem de `codigoDaEtapa` (migration 0169): o cÃ³digo DA ETAPA quando
    // preenchido, senÃ£o o do funil + o sufixo de fase adivinhado. Sem chave
    // (`codigo: null`) nÃ£o popula nada â€” era o caso de todo funil perpÃ©tuo,
    // etapa `cpl`/`event` e nome ambÃ­guo, e Ã© o que o cÃ³digo da etapa resolve.
    //
    // Falhas silenciam pra [] â€” criaÃ§Ã£o da etapa NÃƒO deve depender da Meta API.
    const codigoGravado = normalizarMatchCode(body.matchCode);
    let resolvedCampaigns = body.campaigns;
    if (resolvedCampaigns.length === 0) {
      const chave = codigoDaEtapa(
        funnel,
        { matchCode: codigoGravado },
        resolveStagePhaseSuffix(
          funnel.type as "launch" | "perpetual",
          body.stageType ?? "free",
          body.name,
        ),
      );
      if (chave.codigo) {
        // Story 29.83: casa o código da etapa nas campanhas de TODAS as contas
        // do expert. A conta que falhar fica de fora, com aviso no log — o
        // auto-popular é conveniência e o usuário confere a lista no seletor.
        try {
          const contas = await getAllMetaAccountsForProject(fastify.db, params.data.projectId);
          const leitura = await lerDeCadaConta(contas, (conta) =>
            findMatchingCampaignsForStage(
              conta.metaAccountId,
              conta.accessToken,
              chave.codigo,
              chave.sufixo,
            ),
          );
          for (const falha of leitura.falhas) {
            fastify.log.warn(
              { erro: falha.erro, conta: rotuloDaConta(falha.conta) },
              "[funnel-stages] auto-popular campaigns falhou nesta conta — seguindo sem ela",
            );
          }
          resolvedCampaigns = leitura.porConta.flatMap((p) => p.itens);
        } catch (err) {
          fastify.log.warn({ err }, "[funnel-stages] auto-popular campaigns falhou — seguindo com []");
        }
      }
    }

    const [row] = await fastify.db
      .insert(funnelStages)
      .values({
        funnelId: params.data.funnelId,
        name: body.name,
        stageType: body.stageType ?? "free",
        matchCode: codigoGravado,
        metaAccountId: body.metaAccountId ?? null,
        campaigns: resolvedCampaigns,
        googleAdsAccountId: body.googleAdsAccountId ?? null,
        googleAdsCampaigns: body.googleAdsCampaigns,
        switchyFolderIds: body.switchyFolderIds,
        switchyLinkedLinks: body.switchyLinkedLinks,
        sendflowReleases: body.sendflowReleases,
        sortOrder: nextOrder,
      })
      .returning();

    return reply.code(201).send(stageShape(row));
  });

  // PUT /api/projects/:projectId/funnels/:funnelId/stages/:stageId
  fastify.put("/api/projects/:projectId/funnels/:funnelId/stages/:stageId", async (request, reply) => {
    const params = stageParamsSchema.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "ParÃ¢metros invÃ¡lidos" });

    if (request.userRole === "guest") return reply.code(403).send({ error: "Acesso negado" });

    const project = await getProjectAccess(params.data.projectId, request.userId, request.userRole);
    if (!project) return reply.code(404).send({ error: "Projeto nÃ£o encontrado" });

    const [existing] = await fastify.db
      .select()
      .from(funnelStages)
      .where(
        and(
          eq(funnelStages.id, params.data.stageId),
          eq(funnelStages.funnelId, params.data.funnelId)
        )
      )
      .limit(1);

    if (!existing) return reply.code(404).send({ error: "Etapa nÃ£o encontrada" });

    const bodyResult = updateStageSchema.safeParse(request.body);
    if (!bodyResult.success) return reply.code(400).send({ error: "Dados invÃ¡lidos", details: bodyResult.error.flatten() });

    const body = bodyResult.data;
    const updates: Partial<typeof funnelStages.$inferInsert> = { updatedAt: new Date() };

    if (body.name !== undefined) updates.name = body.name;
    if (body.stageType !== undefined) updates.stageType = body.stageType;
    // Vazio limpa o campo (volta a casar pelo funil + fase). Ver `normalizarMatchCode`.
    if (body.matchCode !== undefined) updates.matchCode = normalizarMatchCode(body.matchCode);
    if (body.metaAccountId !== undefined) updates.metaAccountId = body.metaAccountId;
    if (body.campaigns !== undefined) updates.campaigns = body.campaigns;
    if (body.googleAdsAccountId !== undefined) updates.googleAdsAccountId = body.googleAdsAccountId;
    if (body.googleAdsCampaigns !== undefined) updates.googleAdsCampaigns = body.googleAdsCampaigns;
    if (body.switchyFolderIds !== undefined) updates.switchyFolderIds = body.switchyFolderIds;
    if (body.switchyLinkedLinks !== undefined) updates.switchyLinkedLinks = body.switchyLinkedLinks;
    if (body.sendflowReleases !== undefined) updates.sendflowReleases = body.sendflowReleases;
    if (body.ga4PageFilter !== undefined) updates.ga4PageFilter = body.ga4PageFilter;
    // Story 18.56: normaliza chaves (trim+lowercase) e descarta valores vazios
    // (vazio = remoção do link). O objeto substitui o anterior por inteiro —
    // o client envia o mapa completo com merge por chave.
    if (body.lpLinks !== undefined) {
      const cleaned: Record<string, string> = {};
      for (const [lp, url] of Object.entries(body.lpLinks)) {
        const key = lp.trim().toLowerCase();
        const value = url.trim();
        if (key && value) cleaned[key] = value;
      }
      updates.lpLinks = cleaned;
    }
    // Story 18.83 (AC5): mesma convenção do lpLinks — mapa inteiro, vazio remove.
    if (body.lpCampaignUrls !== undefined) {
      updates.lpCampaignUrls = normalizarCorrecoesPorCampanha(body.lpCampaignUrls);
    }

    // Controle Diário: observação por dia. Chave = data (trim, sem lowercase);
    // valor vazio = remover a nota. Substitui o mapa por inteiro (merge no client).
    if (body.dayNotes !== undefined) {
      const cleaned: Record<string, string> = {};
      for (const [date, note] of Object.entries(body.dayNotes)) {
        const key = date.trim();
        const value = note.trim();
        if (key && value) cleaned[key] = value;
      }
      updates.dayNotes = cleaned;
    }

    // Story 50.3: disparos de X1 ocultos. Substitui a lista inteira (o client
    // manda o novo estado); sem repetido, para o toggle não empilhar o mesmo id.
    if (body.x1Ocultos !== undefined) {
      updates.x1Ocultos = Array.from(
        new Set(body.x1Ocultos.map((id) => id.trim()).filter((id) => id.length > 0)),
      );
    }

    const [row] = await fastify.db
      .update(funnelStages)
      .set(updates)
      .where(eq(funnelStages.id, params.data.stageId))
      .returning();

    // Epic 30 Story 30.2: detecta campanhas adicionadas e dispara sync histÃ³rico.
    if (body.campaigns !== undefined && row.metaAccountId) {
      const oldIds = new Set((existing.campaigns ?? []).map((c) => c.id));
      const newCampaignIds = (row.campaigns ?? [])
        .map((c) => c.id)
        .filter((id) => !oldIds.has(id));
      if (newCampaignIds.length > 0) {
        void fireBackgroundMetaSync(params.data.projectId, newCampaignIds);
      }
    }

    return stageShape(row);
  });

  // POST /api/projects/:projectId/funnels/:funnelId/stages/reorder
  // Body: { stageIds: string[] } â€” nova ordem das etapas
  fastify.post(
    "/api/projects/:projectId/funnels/:funnelId/stages/reorder",
    async (request, reply) => {
      const params = paramsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "ParÃ¢metros invÃ¡lidos" });

      const userId = request.userId;
      if (!userId) return reply.code(401).send({ error: "Unauthorized" });

      const bodySchema = z.object({
        stageIds: z.array(z.string().uuid()).min(1),
      });
      const body = bodySchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send({ error: "Body invÃ¡lido", details: body.error.flatten() });

      const project = await getProjectAccess(params.data.projectId, userId, request.userRole);
      if (!project) return reply.code(404).send({ error: "Projeto nÃ£o encontrado" });

      // Verifica que todas as stages pertencem ao funil
      const existing = await fastify.db
        .select({ id: funnelStages.id })
        .from(funnelStages)
        .where(eq(funnelStages.funnelId, params.data.funnelId));
      const existingIds = new Set(existing.map((r) => r.id));
      for (const id of body.data.stageIds) {
        if (!existingIds.has(id)) {
          return reply.code(400).send({ error: `Stage ${id} nÃ£o pertence ao funil` });
        }
      }

      // Atualiza sortOrder de cada stage de acordo com a posiÃ§Ã£o na lista
      const now = new Date();
      for (let i = 0; i < body.data.stageIds.length; i++) {
        await fastify.db
          .update(funnelStages)
          .set({ sortOrder: i, updatedAt: now })
          .where(
            and(
              eq(funnelStages.id, body.data.stageIds[i]),
              eq(funnelStages.funnelId, params.data.funnelId)
            )
          );
      }

      return { success: true };
    }
  );

  // POST /api/projects/:projectId/funnels/:funnelId/stages/:stageId/audit
  fastify.post(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/audit",
    async (request, reply) => {
      const params = stageParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "ParÃ¢metros invÃ¡lidos" });

      const userId = request.userId;
      if (!userId) return reply.code(401).send({ error: "Unauthorized" });

      const project = await getProjectAccess(params.data.projectId, userId, request.userRole);
      if (!project) return reply.code(404).send({ error: "Projeto nÃ£o encontrado" });

      const [existing] = await fastify.db
        .select({ id: funnelStages.id })
        .from(funnelStages)
        .where(
          and(
            eq(funnelStages.id, params.data.stageId),
            eq(funnelStages.funnelId, params.data.funnelId)
          )
        )
        .limit(1);

      if (!existing) return reply.code(404).send({ error: "Etapa nÃ£o encontrada" });

      const now = new Date();
      await fastify.db
        .update(funnelStages)
        .set({
          lastAuditAt: now,
          lastAuditBy: userId,
          auditStatus: "audited",
          updatedAt: now,
        })
        .where(eq(funnelStages.id, params.data.stageId));

      const [user] = await fastify.db
        .select({ id: users.id, name: users.name, email: users.email })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);

      return reply.send({
        lastAuditAt: now.toISOString(),
        lastAuditBy: {
          id: user?.id ?? userId,
          name: displayUserName(user?.name, user?.email),
        },
        auditStatus: "audited" as const,
      });
    }
  );

  /**
   * PATCH /api/projects/:projectId/funnels/:funnelId/stages/:stageId/cadeia-cac-config
   *
   * Story 44.9 (AC4) — os dois campos que o benchmark de Conv. LP da spec §5
   * exige: se a LP tem VSL e o ticket médio.
   *
   * ⚠️ O caminho é escopado por PROJETO de propósito: o `guest-guard` global só
   * valida membership em `/api/projects/:id/*` (`middleware/guest-guard.ts`).
   * Uma rota `/api/funnels/...` passaria batido para convidados — que é a
   * lacuna que as irmãs têm. Aqui a proteção vem de graça.
   *
   * ⚠️ `null` é valor legítimo e diferente de ausente:
   *   `{ lpTemVsl: null }`  → "voltei a não saber" (limpa a resposta)
   *   campo fora do corpo   → "não mexi neste campo"
   * Sem essa distinção não haveria como desfazer uma resposta errada.
   */
  fastify.patch(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/cadeia-cac-config",
    async (request, reply) => {
      const params = z
        .object({
          projectId: z.string().uuid(),
          funnelId: z.string().uuid(),
          stageId: z.string().uuid(),
        })
        .safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const body = z
        .object({
          lpTemVsl: z.boolean().nullable().optional(),
          // String para não perder centavos no round-trip de float.
          ticketMedioManual: z
            .union([z.number().nonnegative(), z.string().regex(/^\d+(\.\d{1,2})?$/)])
            .nullable()
            .optional(),
        })
        .safeParse(request.body);
      if (!body.success)
        return reply.code(400).send({ error: "Dados inválidos", details: body.error.issues });

      // Prova a cadeia etapa→funil→projeto antes de escrever.
      const [stage] = await fastify.db
        .select({ id: funnelStages.id })
        .from(funnelStages)
        .innerJoin(funnels, eq(funnels.id, funnelStages.funnelId))
        .where(
          and(
            eq(funnelStages.id, params.data.stageId),
            eq(funnelStages.funnelId, params.data.funnelId),
            eq(funnels.projectId, params.data.projectId),
          ),
        )
        .limit(1);
      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      const patch: Record<string, unknown> = { updatedAt: new Date() };
      if ("lpTemVsl" in body.data) patch.lpTemVsl = body.data.lpTemVsl;
      if ("ticketMedioManual" in body.data) {
        patch.ticketMedioManual =
          body.data.ticketMedioManual === null || body.data.ticketMedioManual === undefined
            ? null
            : String(body.data.ticketMedioManual);
      }

      const [updated] = await fastify.db
        .update(funnelStages)
        .set(patch)
        .where(eq(funnelStages.id, params.data.stageId))
        .returning({
          id: funnelStages.id,
          lpTemVsl: funnelStages.lpTemVsl,
          ticketMedioManual: funnelStages.ticketMedioManual,
        });

      return reply.code(200).send({ success: true, stage: updated });
    },
  );

  // DELETE /api/projects/:projectId/funnels/:funnelId/stages/:stageId/audit
  // Cancela (desfaz) a auditoria da etapa â€” volta pro estado "pending" e
  // zera lastAuditAt/lastAuditBy. Isolado por stage.
  fastify.delete(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/audit",
    async (request, reply) => {
      const params = stageParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "ParÃ¢metros invÃ¡lidos" });

      const userId = request.userId;
      if (!userId) return reply.code(401).send({ error: "Unauthorized" });

      const project = await getProjectAccess(params.data.projectId, userId, request.userRole);
      if (!project) return reply.code(404).send({ error: "Projeto nÃ£o encontrado" });

      const [existing] = await fastify.db
        .select({ id: funnelStages.id })
        .from(funnelStages)
        .where(
          and(
            eq(funnelStages.id, params.data.stageId),
            eq(funnelStages.funnelId, params.data.funnelId)
          )
        )
        .limit(1);

      if (!existing) return reply.code(404).send({ error: "Etapa nÃ£o encontrada" });

      await fastify.db
        .update(funnelStages)
        .set({
          lastAuditAt: null,
          lastAuditBy: null,
          auditStatus: "pending",
          updatedAt: new Date(),
        })
        .where(eq(funnelStages.id, params.data.stageId));

      return reply.send({
        lastAuditAt: null,
        lastAuditBy: null,
        auditStatus: "pending" as const,
      });
    }
  );

  // PATCH /api/funnels/:funnelId/stages/:stageId/lead-inputs
  fastify.patch("/api/funnels/:funnelId/stages/:stageId/lead-inputs", async (request, reply) => {
    const params = z.object({
      funnelId: z.string().uuid(),
      stageId: z.string().uuid(),
    }).safeParse(request.params);

    if (!params.success) return reply.code(400).send({ error: "ParÃ¢metros invÃ¡lidos" });

    const body = leadInputsSchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: "Dados invÃ¡lidos", details: body.error.issues });

    // ValidaÃ§Ã£o: projectionEndDate >= hoje (em horÃ¡rio local)
    if (body.data.projectionEndDate) {
      const today = new Date();
      const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
      if (body.data.projectionEndDate < todayStr) {
        return reply.code(400).send({ error: "Data final nÃ£o pode ser menor que hoje" });
      }
    }

    const stage = await fastify.db
      .select()
      .from(funnelStages)
      .where(
        and(
          eq(funnelStages.id, params.data.stageId),
          eq(funnelStages.funnelId, params.data.funnelId)
        )
      )
      .then(rows => rows[0]);

    if (!stage) {
      return reply.code(404).send({ error: "Etapa nÃ£o encontrada" });
    }

    const updated = await fastify.db
      .update(funnelStages)
      .set({
        projectionEndDate: body.data.projectionEndDate,
        leadGoal: body.data.leadGoal ?? undefined,
        updatedAt: new Date(),
      })
      .where(eq(funnelStages.id, params.data.stageId))
      .returning();

    return reply.code(200).send({ success: true, stage: updated[0] });
  });

  // DELETE /api/projects/:projectId/funnels/:funnelId/stages/:stageId
  fastify.delete("/api/projects/:projectId/funnels/:funnelId/stages/:stageId", async (request, reply) => {
    const params = stageParamsSchema.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "ParÃ¢metros invÃ¡lidos" });

    if (request.userRole === "guest") return reply.code(403).send({ error: "Acesso negado" });

    const project = await getProjectAccess(params.data.projectId, request.userId, request.userRole);
    if (!project) return reply.code(404).send({ error: "Projeto nÃ£o encontrado" });

    const allStages = await fastify.db
      .select({ id: funnelStages.id })
      .from(funnelStages)
      .where(eq(funnelStages.funnelId, params.data.funnelId));

    if (allStages.length <= 1) {
      return reply.code(409).send({ error: "NÃ£o Ã© possÃ­vel remover a Ãºltima etapa do funil" });
    }

    await fastify.db
      .delete(funnelStages)
      .where(
        and(
          eq(funnelStages.id, params.data.stageId),
          eq(funnelStages.funnelId, params.data.funnelId)
        )
      );

    return reply.code(204).send();
  });
});
