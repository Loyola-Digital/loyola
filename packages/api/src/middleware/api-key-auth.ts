import fp from "fastify-plugin";
import { eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { apiKeys } from "../db/schema.js";
import { hashApiKey, safeCompareHash } from "../services/api-key.js";

/**
 * Autenticação por API Key (Story 36.2) para a API pública read-only (`/api/public/*`).
 *
 * Roda como onRequest hook DEPOIS do authPlugin (que ignora /api/public/*) e do
 * dbPlugin. Valida o header X-API-Key contra `api_keys` (lookup por hash +
 * comparação constant-time), bloqueia chaves revogadas, exige GET (read-only),
 * aplica rate limit por chave e popula `request.apiKey = { id, scopes }`.
 */

const PUBLIC_PREFIX = "/api/public/";

// Exceções ao read-only: rotas públicas de ESCRITA (ingestão via API key com
// scope próprio). O guard genérico bloqueia todo POST/PUT/DELETE em /api/public/*;
// estas rotas são liberadas p/ escrita e protegidas pelo requireScope da própria
// rota. Compara só o pathname (ignora querystring).
const PUBLIC_WRITE_ALLOWLIST = new Set([
  "/api/public/v1/reports",
  // MCP remoto (Story 53.1): o protocolo Streamable HTTP conversa por POST, e
  // usa DELETE para encerrar. Não é escrita de dado — quem grava são as tools do
  // Planner, e cada uma passa pelo `requireScope` da sua própria rota.
  "/api/public/v1/mcp-loyola-x",
]);

/**
 * Prefixos inteiros liberados para escrita. O Planner tem rota com parâmetro
 * (`/campanhas/:id/fases/:faseId`), que a lista de caminhos exatos não
 * alcança. Cada rota exige `planner:write` por conta própria.
 */
const PUBLIC_WRITE_PREFIXES = ["/api/public/v1/planner/"];

function isPublicWriteAllowed(url: string): boolean {
  const pathname = url.split("?")[0]!;
  return (
    PUBLIC_WRITE_ALLOWLIST.has(pathname) ||
    PUBLIC_WRITE_PREFIXES.some((p) => pathname.startsWith(p))
  );
}

// Rate limit por chave — janela fixa in-memory.
// LIMITAÇÃO: não funciona com múltiplas instâncias (cada uma tem seu contador).
// Documentado na Story 36.2; migrar p/ store compartilhado se houver multi-instância.
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_PER_WINDOW = 120;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(keyId: string, reply: FastifyReply): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(keyId);
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(keyId, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  bucket.count += 1;
  if (bucket.count > RATE_MAX_PER_WINDOW) {
    reply.header("Retry-After", String(Math.ceil((bucket.resetAt - now) / 1000)));
    return false;
  }
  return true;
}

/**
 * De onde sai a chave da requisição.
 *
 * `X-API-Key` é o header de sempre. O `Authorization: Bearer` passou a valer
 * porque o **conector personalizado da Claude** manda a chave assim — é a forma
 * que a tela dele oferece. Sem aceitar Bearer, a única saída seria embutir a
 * chave na URL do conector, e aí ela apareceria em log de proxy e no histórico
 * de quem compartilhasse o link.
 *
 * A rota do MCP remoto também usa esta função: ela precisa do valor BRUTO da
 * chave para repassar nas chamadas em loopback, e `request.apiKey` só guarda id
 * e scopes.
 */
export function chaveDaRequisicao(request: FastifyRequest): string | undefined {
  const bruto = request.headers["x-api-key"];
  const doHeaderProprio = Array.isArray(bruto) ? bruto[0] : bruto;
  if (doHeaderProprio) return doHeaderProprio;

  const auth = request.headers.authorization;
  if (auth && auth.startsWith("Bearer ")) return auth.slice(7).trim() || undefined;

  return undefined;
}

/**
 * preHandler de scope para rotas públicas (usado pela Story 36.3).
 * Ex.: `{ preHandler: requireScope("meta:read") }` na definição da rota.
 *
 * Com mais de um scope, basta ter UM: a leitura do Planner aceita
 * `planner:read` ou `planner:write`, porque quem escreve precisa ler antes.
 */
export function requireScope(...scopes: string[]) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    if (!request.apiKey || !scopes.some((s) => request.apiKey!.scopes.includes(s))) {
      return reply.code(403).send({
        error: "Escopo insuficiente",
        code: "SCOPE_REQUIRED",
        required: scopes.length === 1 ? scopes[0] : scopes,
      });
    }
  };
}

export default fp(async function apiKeyAuthPlugin(fastify) {
  fastify.addHook("onRequest", async (request, reply) => {
    if (request.method === "OPTIONS") return;
    if (!request.url.startsWith(PUBLIC_PREFIX)) return; // só rotas públicas

    // API read-only — qualquer método de escrita é recusado, EXCETO rotas na
    // allowlist de escrita (protegidas por scope próprio via requireScope).
    if (request.method !== "GET" && request.method !== "HEAD" && !isPublicWriteAllowed(request.url)) {
      return reply.code(405).send({ error: "Método não permitido (API read-only)" });
    }

    const provided = chaveDaRequisicao(request);
    if (!provided) {
      // ⚠️ NÃO mandar `WWW-Authenticate: Bearer` aqui. Parece a coisa certa a
      // fazer num 401, e é exatamente o que quebra o conector da Claude: o
      // cliente lê o desafio como "este servidor fala OAuth", sai atrás de
      // `/.well-known/oauth-protected-resource` e `/.well-known/
      // oauth-authorization-server`, leva 404 nos dois, tenta registrar-se em
      // `POST /register`, leva 404 de novo e falha com "não foi possível fazer
      // o registro no serviço de login". Medido nos logs em 11/12/2026.
      //
      // Sem o desafio, a discovery de OAuth nem começa e a chave vai no header,
      // que é como esta API sempre autenticou.
      return reply.code(401).send({ error: "API key ausente", code: "API_KEY_MISSING" });
    }

    const incomingHash = hashApiKey(provided);
    const [record] = await fastify.db
      .select({
        id: apiKeys.id,
        keyHash: apiKeys.keyHash,
        scopes: apiKeys.scopes,
        revokedAt: apiKeys.revokedAt,
      })
      .from(apiKeys)
      .where(eq(apiKeys.keyHash, incomingHash))
      .limit(1);

    // Constant-time defense-in-depth (o lookup já é por hash).
    if (!record || !safeCompareHash(incomingHash, record.keyHash)) {
      return reply.code(401).send({ error: "API key inválida", code: "API_KEY_INVALID" });
    }
    if (record.revokedAt !== null) {
      return reply.code(403).send({ error: "API key revogada", code: "API_KEY_REVOKED" });
    }

    if (!checkRateLimit(record.id, reply)) {
      return reply.code(429).send({ error: "Rate limit excedido", code: "RATE_LIMITED" });
    }

    request.apiKey = { id: record.id, scopes: record.scopes };

    // lastUsedAt: fire-and-forget — não bloqueia a resposta.
    void fastify.db
      .update(apiKeys)
      .set({ lastUsedAt: new Date() })
      .where(eq(apiKeys.id, record.id))
      .catch(() => {});
  });
});
