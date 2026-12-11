/**
 * MCP remoto por HTTP — a URL que o conector personalizado da Claude usa.
 *
 * O MCP do Loyola X nasceu **stdio** (`packages/mcp`): o cliente de IA inicia um
 * processo `node` na máquina de quem usa. Isso atende Claude Code e Claude
 * Desktop, e não atende o claude.ai — conector personalizado só aceita uma URL.
 * Esta rota é essa URL.
 *
 * Ela **não redefine nenhuma tool**. Monta o mesmo `registerTools` de
 * `packages/mcp` a cada requisição e aponta o cliente dele para esta própria API
 * em loopback, repassando a chave de quem chamou. Resultado: scope, revogação e
 * rate limit continuam sendo decididos pelas rotas `/api/public/*` de sempre, e
 * não existe uma segunda cópia da regra para divergir em silêncio — que é
 * exatamente o modo de falhar já pago aqui, quando o bundle do gateway ficou
 * dois meses atrás da `main` sem dar erro.
 *
 * **Sem sessão** (`sessionIdGenerator: undefined`): cada POST é independente.
 * Reinício de container não derruba conector nenhum, e não há estado em memória
 * para vazar entre chaves diferentes.
 *
 * Preço do loopback, medido: cada tool call gasta **2** do limite de 120/min por
 * chave — o envelope do MCP mais a rota pública que ele chama. É o custo de não
 * ter duas verdades sobre quem pode ler o quê.
 */

import fp from "fastify-plugin";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { LoyolaClient } from "@loyola-x/mcp/client";
import { registerTools } from "@loyola-x/mcp/tools";
import { chaveDaRequisicao } from "../middleware/api-key-auth.js";

export const ROTA_DO_MCP = "/api/public/v1/mcp-loyola-x";

/** Nome e versão anunciados no handshake — os mesmos do servidor stdio. */
const SERVIDOR = { name: "loyola-x", version: "0.1.0" };

export default fp(async function publicMcpRoutes(fastify) {
  // Loopback: o servidor escuta em 0.0.0.0, então 127.0.0.1 chega nele sem
  // passar por DNS, Traefik ou TLS.
  const baseUrl = `http://127.0.0.1:${fastify.config.PORT}`;

  fastify.route({
    // GET e DELETE fazem parte do protocolo Streamable HTTP. Sem sessão, o
    // transporte responde a eles conforme a spec (não inventamos resposta).
    method: ["POST", "GET", "DELETE"],
    url: ROTA_DO_MCP,
    handler: async (request, reply) => {
      const apiKey = chaveDaRequisicao(request);
      // O plugin de API key já validou a chave. O que falta aqui é o valor
      // bruto, que é o que o loopback precisa repassar.
      if (!apiKey) {
        // Sem `WWW-Authenticate` — ver o comentário no `api-key-auth.ts`: o
        // desafio Bearer manda o conector da Claude procurar OAuth que não
        // existe aqui.
        return reply.code(401).send({ error: "API key ausente", code: "API_KEY_MISSING" });
      }

      const server = new McpServer(SERVIDOR);
      registerTools(server, new LoyolaClient({ baseUrl, apiKey }));

      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        // Resposta JSON em vez de SSE: todas as tools são pergunta-resposta, e
        // uma resposta única atravessa proxy sem depender de streaming.
        enableJsonResponse: true,
      });

      // O transporte escreve direto no socket; o Fastify sai do caminho.
      reply.hijack();
      reply.raw.on("close", () => {
        void transport.close();
        void server.close();
      });

      try {
        await server.connect(transport);
        await transport.handleRequest(request.raw, reply.raw, request.body);
      } catch (err) {
        fastify.log.error({ err }, "[mcp-http] falha ao atender a requisição");
        if (!reply.raw.headersSent) {
          reply.raw.writeHead(500, { "content-type": "application/json" });
          reply.raw.end(JSON.stringify({ error: "Falha interna no MCP" }));
        } else {
          reply.raw.end();
        }
      }
    },
  });
});
