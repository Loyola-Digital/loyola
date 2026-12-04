import { eq } from "drizzle-orm";
import fp from "fastify-plugin";
import { projectMembers } from "../db/schema.js";
import {
  algumEscopoPermite,
  escopoPermite,
  type EscopoDoConvidado,
} from "../services/escopo-do-convidado.js";

type GuestPermissions = {
  instagram?: boolean;
  conversations?: boolean;
  mind?: boolean;
};

/**
 * Detects which module a project sub-path belongs to.
 * Returns null if not a module-scoped path.
 */
function detectModule(subPath: string): keyof GuestPermissions | null {
  if (subPath.includes("/instagram")) return "instagram";
  if (subPath.includes("/conversations")) return "conversations";
  if (subPath.includes("/minds")) return "mind";
  return null;
}

/**
 * Endpoints de ESCRITA que convidados PODEM usar (operação de Evento Presencial:
 * marcar status do lead e atribuir vendedor). Os próprios handlers validam o
 * acesso via membership — esta allowlist apenas evita que o bloqueio genérico de
 * writes do guard global os barre antes de chegar lá.
 */
const GUEST_WRITABLE_PROJECT_PATHS: RegExp[] = [
  /\/event-lead-status$/,
  /\/event-lead-seller$/,
  /\/event-lead-seller-bulk$/,
  // Tentativa de contato: é o vendedor (guest) quem registra que ligou.
  /\/event-lead-contact$/,
  // Vendas manuais do evento presencial: guest (vendedor no evento) lança,
  // edita, deleta e matricula no MemberKit. Membership validada nos handlers.
  /\/manual-sales$/,
  /\/manual-sales\/[^/]+$/,
  /\/manual-sales\/[^/]+\/memberkit-enroll$/,
  // Reembolso do sinal (venda de evento): guest vendedor pode lançar/desfazer.
  /\/manual-sales\/[^/]+\/refund$/,
  // Recebimentos da venda (parcela que entrou): lançar e apagar lançamento.
  /\/manual-sales\/[^/]+\/payments$/,
  /\/manual-sales\/[^/]+\/payments\/[^/]+$/,
  // NPS: marcar brinde entregue (operação de evento).
  /\/nps\/[^/]+\/brinde$/,
];

/**
 * Global preHandler that enforces guest access restrictions:
 *
 * - Guests cannot use write operations on project routes
 * - Guests cannot access global (non-project-scoped) routes
 * - Guests accessing /api/projects/:id/* must be members with matching permissions
 * - GET /api/projects is NOT blocked here — filtered in route handler
 */
export default fp(async function guestGuardPlugin(fastify) {
  fastify.addHook("preHandler", async (request, reply) => {
    if (request.userRole !== "guest") return;

    const rawUrl = request.url.split("?")[0];
    const method = request.method.toUpperCase();

    /**
     * Os acessos do convidado, com o escopo de cada um — buscados só quando
     * alguma checagem precisa deles. As rotas que o convidado não pode ver de
     * jeito nenhum são recusadas antes, sem ir ao banco.
     *
     * Uma consulta por requisição, quase sempre uma linha, e serve tanto para a
     * checagem por empresa quanto para as rotas soltas de funil.
     */
    let cache: { projectId: string; permissions: unknown; funnelId: string | null; stageId: string | null }[] | null = null;
    const acessos = async () =>
      (cache ??= await fastify.db
        .select({
          projectId: projectMembers.projectId,
          permissions: projectMembers.permissions,
          funnelId: projectMembers.funnelId,
          stageId: projectMembers.stageId,
        })
        .from(projectMembers)
        .where(eq(projectMembers.userId, request.userId)));

    /**
     * Rotas de funil que NÃO dizem a empresa (`/api/funnels/:id/...`).
     *
     * Duas delas (`lp-campaigns`, `creative-performance`) não checam acesso
     * nenhum hoje; para o convidado, o escopo passa a ser essa checagem.
     */
    if (rawUrl.startsWith("/api/funnels/")) {
      if (!algumEscopoPermite((await acessos()) as EscopoDoConvidado[], rawUrl)) {
        return reply.code(403).send({ error: "fora_do_escopo" });
      }
    }

    // Block write operations on any project route, exceto as rotas que o guest
    // tem permissão explícita de escrever (evento presencial — ver allowlist).
    if (
      rawUrl.startsWith("/api/projects") &&
      ["POST", "PUT", "DELETE"].includes(method) &&
      !GUEST_WRITABLE_PROJECT_PATHS.some((re) => re.test(rawUrl))
    ) {
      return reply.code(403).send({ error: "project_access_denied" });
    }

    // Block global routes (non-project-scoped)
    // Debriefings (Story 37.1) — recurso global exclusivo do time interno:
    // guests não leem nem escrevem, qualquer método.
    if (rawUrl.startsWith("/api/debriefings")) {
      return reply.code(403).send({ error: "project_access_denied" });
    }
    if (rawUrl === "/api/instagram/accounts" && method === "GET") {
      return reply.code(403).send({ error: "project_access_denied" });
    }
    if (rawUrl === "/api/conversations" && method === "GET") {
      return reply.code(403).send({ error: "project_access_denied" });
    }
    if (rawUrl.startsWith("/api/tasks") && method === "GET") {
      return reply.code(403).send({ error: "project_access_denied" });
    }

    // Chat: if projectId is in body, validate mind permission
    if (rawUrl === "/api/chat" && method === "POST") {
      const body = request.body as Record<string, unknown> | null;
      const projectId = body?.projectId as string | undefined;
      if (projectId) {
        const member = (await acessos()).find((a) => a.projectId === projectId);

        if (!member) {
          return reply.code(403).send({ error: "project_access_denied" });
        }
        const perms = member.permissions as GuestPermissions;
        if (!perms.mind) {
          return reply.code(403).send({ error: "module_not_allowed", module: "mind" });
        }
      }
      return;
    }

    // /api/projects/:id/* — validate membership + module permissions
    const projectMatch = rawUrl.match(/^\/api\/projects\/([^/]+)(\/.*)?$/);
    if (!projectMatch) return;

    const projectId = projectMatch[1];
    const subPath = projectMatch[2] ?? "";

    const member = (await acessos()).find((a) => a.projectId === projectId);

    if (!member) {
      return reply.code(403).send({ error: "project_access_denied" });
    }

    const module = detectModule(subPath);
    if (module) {
      const perms = member.permissions as GuestPermissions;
      if (!perms[module]) {
        return reply.code(403).send({ error: "module_not_allowed", module });
      }
    }

    // Um funil, uma etapa: o corte fino dentro da empresa.
    if (!escopoPermite(member as EscopoDoConvidado, rawUrl)) {
      return reply.code(403).send({ error: "fora_do_escopo" });
    }
  });
});
