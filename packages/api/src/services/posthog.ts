/**
 * Story 51.1 — a leitura do PostHog.
 *
 * Duas chamadas, nenhuma mais: validar a credencial (ao cadastrar) e contar
 * pessoas distintas por evento numa janela (o funil do app). O PostHog tem uma
 * API enorme; o painel precisa de duas coisas.
 *
 * Medido no projeto 388531 em 07/12/2026: 108 eventos declarados, todos vistos
 * no dia; o `/api/projects/:id/event_definitions/` devolve `volume_30_day: null`
 * nesta instância, então a contagem SAI DO HogQL e não da taxonomia.
 */

import { eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { posthogConnectionProjects, posthogConnections } from "../db/schema.js";
import { decrypt } from "./encryption.js";

export interface ConexaoDePosthog {
  id: string;
  host: string;
  projectId: string;
  apiKey: string;
}

/**
 * O host é digitado por quem cadastra, e um host livre transformaria a
 * credencial num proxy para endereço interno da VPS (SSRF). Só PostHog Cloud ou
 * subdomínio `.posthog.com`, e só https.
 *
 * Instância auto-hospedada não passa por aqui de propósito: quando houver uma,
 * ela entra como allowlist explícita, não afrouxando a regra.
 */
export function hostDePosthogValido(host: string): boolean {
  try {
    const u = new URL(host);
    if (u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    return h === "posthog.com" || h.endsWith(".posthog.com");
  } catch {
    return false;
  }
}

function base(conexao: { host: string; projectId: string }): string {
  return `${conexao.host.replace(/\/+$/, "")}/api/projects/${encodeURIComponent(conexao.projectId)}`;
}

async function pedir(
  url: string,
  apiKey: string,
  init?: { method: "POST"; body: unknown },
): Promise<unknown> {
  const res = await fetch(url, {
    method: init?.method ?? "GET",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      ...(init ? { "Content-Type": "application/json" } : {}),
    },
    body: init ? JSON.stringify(init.body) : undefined,
  });

  if (!res.ok) {
    const corpo = await res.text().catch(() => "");
    // A chave vai no header, nunca na URL — a mensagem de erro pode ir para log.
    throw new Error(`PostHog ${res.status}: ${corpo.slice(0, 300)}`);
  }
  return res.json();
}

function objeto(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
}

/** A conexão responde? Devolve o nome do projeto, que confirma qual é. */
export async function validarConexaoDePosthog(
  host: string,
  projectId: string,
  apiKey: string,
): Promise<{ nome: string; fuso: string }> {
  if (!hostDePosthogValido(host)) {
    throw new Error("Host inválido: só https em posthog.com ou subdomínio");
  }
  const raw = objeto(await pedir(`${base({ host, projectId })}/`, apiKey));
  const nome = typeof raw.name === "string" ? raw.name : "";
  if (!nome) throw new Error("O PostHog respondeu sem o nome do projeto");
  return { nome, fuso: typeof raw.timezone === "string" ? raw.timezone : "UTC" };
}

function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Literal de texto para HogQL.
 *
 * ⚠️ Aspas DUPLAS não servem: no HogQL (como no ClickHouse) `"x"` é um
 * IDENTIFICADOR, não texto — `toDateTime("2026-11-08 00:00:00")` responde
 * `Unable to resolve field: 2026-11-08 00:00:00`. Medido em 07/12/2026.
 * Escape é com barra invertida, não com aspa dobrada.
 */
export function literal(s: string): string {
  return `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

/**
 * Pessoas DISTINTAS por evento na janela, numa consulta só.
 *
 * Nada aqui vem do usuário: `eventos` é a constante de
 * `utils/funil-do-app-lyrio.ts` e as datas são geradas pela rota. Mesmo assim os
 * nomes passam por `literal()` e as datas por `ymd`, porque um dia alguém vai
 * querer um evento configurável e o descuido ficaria pronto esperando.
 */
export async function pessoasPorEvento(
  conexao: ConexaoDePosthog,
  p: { eventos: string[]; de: Date; ate: Date },
): Promise<Map<string, number>> {
  const resultado = new Map<string, number>();
  if (p.eventos.length === 0) return resultado;

  const lista = p.eventos.map(literal).join(", ");
  const query = [
    "select event, count(distinct person_id) as pessoas",
    "from events",
    `where timestamp >= toDateTime(${literal(`${ymd(p.de)} 00:00:00`)})`,
    `  and timestamp <= toDateTime(${literal(`${ymd(p.ate)} 23:59:59`)})`,
    `  and event in [${lista}]`,
    "group by event",
  ].join("\n");

  const raw = objeto(
    await pedir(`${base(conexao)}/query/`, conexao.apiKey, {
      method: "POST",
      body: { query: { kind: "HogQLQuery", query } },
    }),
  );

  for (const linha of Array.isArray(raw.results) ? raw.results : []) {
    if (!Array.isArray(linha) || linha.length < 2) continue;
    const [evento, pessoas] = linha;
    if (typeof evento !== "string") continue;
    const n = Number(pessoas);
    resultado.set(evento, Number.isFinite(n) ? n : 0);
  }

  return resultado;
}

/** A conexão vinculada à empresa, com a chave decifrada. `null` sem vínculo. */
export async function conexaoDePosthogDoProjeto(
  db: Database,
  projectId: string,
): Promise<ConexaoDePosthog | null> {
  const [vinculo] = await db
    .select({ connectionId: posthogConnectionProjects.connectionId })
    .from(posthogConnectionProjects)
    .where(eq(posthogConnectionProjects.projectId, projectId))
    .limit(1);
  if (!vinculo) return null;

  const [conexao] = await db
    .select()
    .from(posthogConnections)
    .where(eq(posthogConnections.id, vinculo.connectionId))
    .limit(1);
  if (!conexao || !conexao.isActive) return null;

  return {
    id: conexao.id,
    host: conexao.host,
    projectId: conexao.projectId,
    apiKey: decrypt(conexao.apiKeyEncrypted, conexao.apiKeyIv),
  };
}
