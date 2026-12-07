/**
 * Story 50.1 — CRUD da credencial da conta de WhatsApp.
 *
 * Molde de `routes/meta-ads.ts` (as contas de anúncio): criar, listar, apagar e
 * vincular a projeto. Sem PUT, igual lá — trocar token é apagar e cadastrar de
 * novo, e aqui isso é seguro porque nada referencia `whatsapp_accounts`.
 *
 * O token NUNCA sai na resposta.
 */

import { and, eq } from "drizzle-orm";
import fp from "fastify-plugin";
import { z } from "zod";
import { projects, whatsappAccountProjects, whatsappAccounts } from "../db/schema.js";
import { encrypt } from "../services/encryption.js";
import { validarContaDeWhatsapp } from "../services/whatsapp-templates.js";

const criarContaSchema = z.object({
  accountName: z.string().min(1).max(100),
  wabaId: z.string().trim().min(1).max(50),
  accessToken: z.string().min(1),
});

const idParamSchema = z.object({ id: z.string().uuid() });

const vinculoParamSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
});

export default fp(async function whatsappAccountsRoutes(fastify) {
  async function contaPorId(accountId: string) {
    const [conta] = await fastify.db
      .select()
      .from(whatsappAccounts)
      .where(eq(whatsappAccounts.id, accountId))
      .limit(1);
    return conta ?? null;
  }

  // ---- POST /api/whatsapp/accounts ----
  fastify.post("/api/whatsapp/accounts", async (request, reply) => {
    if (request.userRole === "guest") {
      return reply.code(403).send({ error: "Acesso negado" });
    }

    const parsed = criarContaSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: "Dados invalidos",
        details: parsed.error.flatten().fieldErrors,
      });
    }

    const { accountName, wabaId, accessToken } = parsed.data;

    // A Meta é a juíza: sem isto, um WABA ID errado só apareceria como aba
    // vazia semanas depois.
    let conta: { nome: string; moeda: string };
    try {
      conta = await validarContaDeWhatsapp(wabaId, accessToken);
    } catch (err) {
      return reply.code(400).send({
        error: "Token invalido ou conta de WhatsApp nao encontrada na Meta",
        details: err instanceof Error ? err.message : String(err),
      });
    }

    const { encrypted, iv } = encrypt(accessToken);

    const [criada] = await fastify.db
      .insert(whatsappAccounts)
      .values({
        accountName,
        wabaId,
        accessTokenEncrypted: encrypted,
        accessTokenIv: iv,
        currency: conta.moeda,
        createdBy: request.userId,
      })
      .returning();

    return reply.code(201).send({
      id: criada.id,
      accountName: criada.accountName,
      wabaId: criada.wabaId,
      currency: criada.currency,
      isActive: criada.isActive,
      createdAt: criada.createdAt,
      /** O nome que a própria Meta dá à conta — confirma que é a certa. */
      nomeNaMeta: conta.nome,
    });
  });

  // ---- GET /api/whatsapp/accounts ----
  fastify.get("/api/whatsapp/accounts", async (request, reply) => {
    if (request.userRole === "guest") {
      return reply.code(403).send({ error: "Acesso negado" });
    }

    const contas = await fastify.db
      .select({
        id: whatsappAccounts.id,
        accountName: whatsappAccounts.accountName,
        wabaId: whatsappAccounts.wabaId,
        currency: whatsappAccounts.currency,
        isActive: whatsappAccounts.isActive,
        createdAt: whatsappAccounts.createdAt,
        updatedAt: whatsappAccounts.updatedAt,
      })
      .from(whatsappAccounts);

    const vinculos =
      contas.length > 0
        ? await fastify.db
            .select({
              accountId: whatsappAccountProjects.accountId,
              projectId: whatsappAccountProjects.projectId,
              projectName: projects.name,
            })
            .from(whatsappAccountProjects)
            .innerJoin(projects, eq(whatsappAccountProjects.projectId, projects.id))
        : [];

    const porConta = new Map<string, { projectId: string; projectName: string }[]>();
    for (const v of vinculos) {
      const lista = porConta.get(v.accountId) ?? [];
      lista.push({ projectId: v.projectId, projectName: v.projectName });
      porConta.set(v.accountId, lista);
    }

    return contas.map((c) => ({ ...c, projects: porConta.get(c.id) ?? [] }));
  });

  // ---- DELETE /api/whatsapp/accounts/:id ----
  fastify.delete("/api/whatsapp/accounts/:id", async (request, reply) => {
    if (request.userRole === "guest") {
      return reply.code(403).send({ error: "Acesso negado" });
    }

    const parsed = idParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send({ error: "ID invalido" });

    if (!(await contaPorId(parsed.data.id))) {
      return reply.code(404).send({ error: "Conta nao encontrada" });
    }

    await fastify.db.delete(whatsappAccounts).where(eq(whatsappAccounts.id, parsed.data.id));
    return reply.code(204).send();
  });

  // ---- POST /api/whatsapp/accounts/:id/projects/:projectId ----
  fastify.post("/api/whatsapp/accounts/:id/projects/:projectId", async (request, reply) => {
    if (request.userRole === "guest") {
      return reply.code(403).send({ error: "Acesso negado" });
    }

    const parsed = vinculoParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send({ error: "Parametros invalidos" });

    const { id: accountId, projectId } = parsed.data;

    if (!(await contaPorId(accountId))) {
      return reply.code(404).send({ error: "Conta nao encontrada" });
    }

    const [projeto] = await fastify.db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);
    if (!projeto) return reply.code(404).send({ error: "Projeto nao encontrado" });

    const [existente] = await fastify.db
      .select({ id: whatsappAccountProjects.id })
      .from(whatsappAccountProjects)
      .where(
        and(
          eq(whatsappAccountProjects.accountId, accountId),
          eq(whatsappAccountProjects.projectId, projectId),
        ),
      )
      .limit(1);
    if (existente) {
      return reply.code(409).send({ error: "Conta ja vinculada a este projeto" });
    }

    const [vinculo] = await fastify.db
      .insert(whatsappAccountProjects)
      .values({ accountId, projectId })
      .returning();

    return reply.code(201).send(vinculo);
  });

  // ---- DELETE /api/whatsapp/accounts/:id/projects/:projectId ----
  fastify.delete("/api/whatsapp/accounts/:id/projects/:projectId", async (request, reply) => {
    if (request.userRole === "guest") {
      return reply.code(403).send({ error: "Acesso negado" });
    }

    const parsed = vinculoParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send({ error: "Parametros invalidos" });

    await fastify.db
      .delete(whatsappAccountProjects)
      .where(
        and(
          eq(whatsappAccountProjects.accountId, parsed.data.id),
          eq(whatsappAccountProjects.projectId, parsed.data.projectId),
        ),
      );

    return reply.code(204).send();
  });
});
