import { describe, it, expect, afterEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import fp from "fastify-plugin";
import type { AddressInfo } from "node:net";
import publicMcpRoutes, { ROTA_DO_MCP } from "../routes/public-mcp.js";

/**
 * O MCP remoto é um protocolo, não um JSON nosso: quem decide se a resposta
 * presta é o cliente da Claude. Por isso o teste sobe um servidor de verdade e
 * fala HTTP com ele — `inject` não exercita o `reply.hijack()`, que é justamente
 * onde o transporte escreve.
 *
 * A autenticação NÃO entra aqui (é do `api-key-auth`, que tem o teste dela).
 * Aqui se verifica o handshake e o roster: são eles que quebram em silêncio.
 */

let app: FastifyInstance | null = null;

async function subirServidor(): Promise<string> {
  app = Fastify();
  // `config.PORT` só alimenta a base do loopback, usada quando uma tool é
  // chamada de verdade. Handshake e tools/list não saem do processo.
  await app.register(fp(async (f) => {
    f.decorate("config", { PORT: 0 } as never);
  }));
  await app.register(publicMcpRoutes);
  await app.listen({ port: 0, host: "127.0.0.1" });
  const { port } = app.server.address() as AddressInfo;
  return `http://127.0.0.1:${port}${ROTA_DO_MCP}`;
}

/**
 * O `baseUrl` do loopback é calculado no registro da rota, então a porta precisa
 * ser conhecida ANTES de subir — daí reservar uma e liberar.
 */
async function portaLivre(): Promise<number> {
  const efemero = Fastify();
  await efemero.listen({ port: 0, host: "127.0.0.1" });
  const { port } = efemero.server.address() as AddressInfo;
  await efemero.close();
  return port;
}

afterEach(async () => {
  await app?.close();
  app = null;
});

/** Os headers que um cliente MCP manda — inclusive o Accept duplo da spec. */
function headers(extra: Record<string, string> = {}): Record<string, string> {
  return {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "x-api-key": "lyx_chave_de_teste",
    ...extra,
  };
}

async function rpc(url: string, metodo: string, params: unknown = {}, extra = {}) {
  const res = await fetch(url, {
    method: "POST",
    headers: headers(extra),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: metodo, params }),
  });
  return { status: res.status, corpo: (await res.json()) as Record<string, never> };
}

const INICIALIZAR = {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "teste", version: "1.0.0" },
};

describe("MCP remoto por HTTP", () => {
  it("responde o handshake se apresentando como loyola-x", async () => {
    const url = await subirServidor();
    const { status, corpo } = await rpc(url, "initialize", INICIALIZAR);

    expect(status).toBe(200);
    const resultado = corpo.result as unknown as {
      serverInfo: { name: string };
      capabilities: Record<string, unknown>;
    };
    expect(resultado.serverInfo.name).toBe("loyola-x");
    expect(resultado.capabilities.tools).toBeDefined();
  });

  // O roster é o que some em silêncio quando o bundle fica atrás — foi assim que
  // cinco tools passaram dois meses invisíveis no gateway do Inácio.
  it("serve as 29 tools, com list_projects entre elas", async () => {
    const url = await subirServidor();
    const { status, corpo } = await rpc(url, "tools/list");

    expect(status).toBe(200);
    const tools = (corpo.result as unknown as { tools: { name: string }[] }).tools;
    expect(tools).toHaveLength(29);

    const nomes = tools.map((t) => t.name);
    expect(nomes).toContain("list_projects");
    expect(nomes).toContain("get_esteira_anual");
  });

  // Cada requisição monta servidor e transporte novos (sem sessão). Se isso
  // regredir para um servidor compartilhado, duas chaves diferentes passariam a
  // se ver — e este teste é o que avisa.
  it("atende tools/list sem exigir initialize antes (sem sessão)", async () => {
    const url = await subirServidor();
    const { status, corpo } = await rpc(url, "tools/list");
    expect(status).toBe(200);
    expect(corpo.error).toBeUndefined();
  });

  it("recusa quem não aceita text/event-stream, como manda a spec", async () => {
    const url = await subirServidor();
    const res = await fetch(url, {
      method: "POST",
      headers: headers({ accept: "application/json" }),
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect(res.status).toBe(406);
  });

  /**
   * A peça que só existe no MCP remoto: a tool não fala com a Meta, ela volta
   * na PRÓPRIA API por loopback levando a chave de quem chamou. É isso que
   * mantém scope e revogação numa única verdade — e se o repasse da chave
   * quebrar, toda tool passa a responder 401 sem explicação.
   */
  it("a tool volta na própria API por loopback, repassando a chave", async () => {
    const porta = await portaLivre();
    const recebido: { chave?: string; caminho?: string } = {};

    app = Fastify();
    await app.register(fp(async (f) => {
      f.decorate("config", { PORT: porta } as never);
    }));
    // Faz o papel da rota pública de verdade (aqui ela não é o objeto do teste).
    app.get("/api/public/v1/projects", async (req) => {
      recebido.chave = req.headers["x-api-key"] as string;
      recebido.caminho = req.url;
      return [{ id: "p1", name: "Projeto de teste" }];
    });
    await app.register(publicMcpRoutes);
    await app.listen({ port: porta, host: "127.0.0.1" });

    const url = `http://127.0.0.1:${porta}${ROTA_DO_MCP}`;
    const { status, corpo } = await rpc(
      url,
      "tools/call",
      { name: "list_projects", arguments: {} },
      { "x-api-key": "lyx_chave_da_vez" },
    );

    expect(status).toBe(200);
    expect(recebido.caminho).toBe("/api/public/v1/projects");
    expect(recebido.chave).toBe("lyx_chave_da_vez");

    const resultado = corpo.result as unknown as { isError?: boolean; content: { text: string }[] };
    expect(resultado.isError).toBeFalsy();
    expect(resultado.content[0]!.text).toContain("Projeto de teste");
  });

  it("chave em Bearer chega no loopback como X-API-Key", async () => {
    const porta = await portaLivre();
    let chave: string | undefined;

    app = Fastify();
    await app.register(fp(async (f) => {
      f.decorate("config", { PORT: porta } as never);
    }));
    app.get("/api/public/v1/projects", async (req) => {
      chave = req.headers["x-api-key"] as string;
      return [];
    });
    await app.register(publicMcpRoutes);
    await app.listen({ port: porta, host: "127.0.0.1" });

    const res = await fetch(`http://127.0.0.1:${porta}${ROTA_DO_MCP}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: "Bearer lyx_via_bearer",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "list_projects", arguments: {} },
      }),
    });

    expect(res.status).toBe(200);
    expect(chave).toBe("lyx_via_bearer");
  });

  // O 401 é seco de propósito: com `WWW-Authenticate: Bearer`, o conector da
  // Claude entende que há OAuth, procura `/.well-known/oauth-*`, não acha,
  // tenta `POST /register` e falha no registro (medido em 11/12/2026).
  it("sem chave devolve 401 seco, sem desafio que acione OAuth", async () => {
    const url = await subirServidor();
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBeNull();
  });
});
