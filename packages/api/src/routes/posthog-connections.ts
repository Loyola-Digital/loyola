/**
 * Story 51.1 — CRUD da credencial do PostHog.
 *
 * Molde de `routes/whatsapp-accounts.ts`: criar, listar, apagar e vincular a
 * empresa. A chave NUNCA sai na resposta.
 */

import { and, eq } from "drizzle-orm";
import fp from "fastify-plugin";
import { z } from "zod";
import { posthogConnectionProjects, posthogConnections, projects } from "../db/schema.js";
import { encrypt } from "../services/encryption.js";
import { hostDePosthogValido, validarConexaoDePosthog } from "../services/posthog.js";

const criarSchema = z.object({
  connectionName: z.string().min(1).max(100),
  host: z.string().trim().min(1).max(255).default("https://us.posthog.com"),
  projectId: z.string().trim().min(1).max(50),
  apiKey: z.string().min(1),
});

const idParamSchema = z.object({ id: z.string().uuid() });

const vinculoParamSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
});

export default fp(async function posthogConnectionsRoutes(fastify) {
  async function conexaoPorId(id: string) {
    const [c] = await fastify.db
      .select()
      .from(posthogConnections)
      .where(eq(posthogConnections.id, id))
      .limit(1);
    return c ?? null;
  }

  // ---- POST /api/posthog/connections ----
  fastify.post("/api/posthog/connections", async (request, reply) => {
    if (request.userRole === "guest") {
      return reply.code(403).send({ error: "Acesso negado" });
    }

    const parsed = criarSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: "Dados invalidos",
        details: parsed.error.flatten().fieldErrors,
      });
    }

    const { connectionName, host, projectId, apiKey } = parsed.data;

    // Antes de qualquer chamada: host livre viraria SSRF (ver `posthog.ts`).
    if (!hostDePosthogValido(host)) {
      return reply.code(400).send({
        error: "Host invalido",
        details: "Use https em posthog.com ou subdominio (ex.: https://us.posthog.com)",
      });
    }

    let projeto: { nome: string; fuso: string };
    try {
      projeto = await validarConexaoDePosthog(host, projectId, apiKey);
    } catch (err) {
      return reply.code(400).send({
        error: "Chave invalida ou projeto nao encontrado no PostHog",
        details: err instanceof Error ? err.message : String(err),
      });
    }

    const { encrypted, iv } = encrypt(apiKey);

    const [criada] = await fastify.db
      .insert(posthogConnections)
      .values({
        connectionName,
        host,
        projectId,
        apiKeyEncrypted: encrypted,
        apiKeyIv: iv,
        createdBy: request.userId,
      })
      .returning();

    return reply.code(201).send({
      id: criada.id,
      connectionName: criada.connectionName,
      host: criada.host,
      projectId: criada.projectId,
      isActive: criada.isActive,
      createdAt: criada.createdAt,
      /** O nome que o próprio PostHog dá ao projeto — confirma que é o certo. */
      nomeNoPosthog: projeto.nome,
      fuso: projeto.fuso,
    });
  });

  // ---- GET /api/posthog/connections ----
  fastify.get("/api/posthog/connections", async (request, reply) => {
    if (request.userRole === "guest") {
      return reply.code(403).send({ error: "Acesso negado" });
    }

    const conexoes = await fastify.db
      .select({
        id: posthogConnections.id,
        connectionName: posthogConnections.connectionName,
        host: posthogConnections.host,
        projectId: posthogConnections.projectId,
        isActive: posthogConnections.isActive,
        createdAt: posthogConnections.createdAt,
        updatedAt: posthogConnections.updatedAt,
      })
      .from(posthogConnections);

    const vinculos =
      conexoes.length > 0
        ? await fastify.db
            .select({
              connectionId: posthogConnectionProjects.connectionId,
              projectId: posthogConnectionProjects.projectId,
              projectName: projects.name,
            })
            .from(posthogConnectionProjects)
            .innerJoin(projects, eq(posthogConnectionProjects.projectId, projects.id))
        : [];

    const porConexao = new Map<string, { projectId: string; projectName: string }[]>();
    for (const v of vinculos) {
      const lista = porConexao.get(v.connectionId) ?? [];
      lista.push({ projectId: v.projectId, projectName: v.projectName });
      porConexao.set(v.connectionId, lista);
    }

    return conexoes.map((c) => ({ ...c, projects: porConexao.get(c.id) ?? [] }));
  });

  // ---- DELETE /api/posthog/connections/:id ----
  fastify.delete("/api/posthog/connections/:id", async (request, reply) => {
    if (request.userRole === "guest") {
      return reply.code(403).send({ error: "Acesso negado" });
    }

    const parsed = idParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send({ error: "ID invalido" });

    if (!(await conexaoPorId(parsed.data.id))) {
      return reply.code(404).send({ error: "Conexao nao encontrada" });
    }

    await fastify.db.delete(posthogConnections).where(eq(posthogConnections.id, parsed.data.id));
    return reply.code(204).send();
  });

  // ---- POST /api/posthog/connections/:id/projects/:projectId ----
  fastify.post("/api/posthog/connections/:id/projects/:projectId", async (request, reply) => {
    if (request.userRole === "guest") {
      return reply.code(403).send({ error: "Acesso negado" });
    }

    const parsed = vinculoParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send({ error: "Parametros invalidos" });

    const { id: connectionId, projectId } = parsed.data;

    if (!(await conexaoPorId(connectionId))) {
      return reply.code(404).send({ error: "Conexao nao encontrada" });
    }

    const [projeto] = await fastify.db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);
    if (!projeto) return reply.code(404).send({ error: "Projeto nao encontrado" });

    const [existente] = await fastify.db
      .select({ id: posthogConnectionProjects.id })
      .from(posthogConnectionProjects)
      .where(
        and(
          eq(posthogConnectionProjects.connectionId, connectionId),
          eq(posthogConnectionProjects.projectId, projectId),
        ),
      )
      .limit(1);
    if (existente) {
      return reply.code(409).send({ error: "Conexao ja vinculada a este projeto" });
    }

    const [vinculo] = await fastify.db
      .insert(posthogConnectionProjects)
      .values({ connectionId, projectId })
      .returning();

    return reply.code(201).send(vinculo);
  });

  // ---- DELETE /api/posthog/connections/:id/projects/:projectId ----
  fastify.delete("/api/posthog/connections/:id/projects/:projectId", async (request, reply) => {
    if (request.userRole === "guest") {
      return reply.code(403).send({ error: "Acesso negado" });
    }

    const parsed = vinculoParamSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send({ error: "Parametros invalidos" });

    await fastify.db
      .delete(posthogConnectionProjects)
      .where(
        and(
          eq(posthogConnectionProjects.connectionId, parsed.data.id),
          eq(posthogConnectionProjects.projectId, parsed.data.projectId),
        ),
      );

    return reply.code(204).send();
  });
});
