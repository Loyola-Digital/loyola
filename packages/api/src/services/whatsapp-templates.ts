/**
 * Story 50.1 — a conta de WhatsApp (WABA) na Graph API: os modelos de mensagem
 * e o analítico de cada disparo.
 *
 * Medido em produção em 03/12/2026 na conta `Awsales <> Danilo Gato`
 * (`2048137009373688`, moeda USD, 98 modelos aprovados):
 *
 * - `template_analytics` aceitou **10 `template_ids` por chamada** e janela de
 *   60 dias. Por isso o lote abaixo, e por isso a rota limita `days` a 60.
 * - `conversation_analytics` **não existe mais** ("no longer available"). Custo
 *   agregado por categoria, se um dia precisar, sai de `pricing_analytics`.
 * - `/me/assigned_whatsapp_business_accounts` devolve `{"data":[]}` para esta
 *   conta mesmo com o ativo atribuído (ela vive em outra BM). Logo o `wabaId` é
 *   DIGITADO na credencial — nada aqui pode depender de listagem.
 *
 * Este módulo **não envia mensagem**. O token tem `whatsapp_business_messaging`
 * e o sistema não usa: o envio continua onde está.
 */

import { eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { whatsappAccountProjects, whatsappAccounts } from "../db/schema.js";
import { decrypt } from "./encryption.js";
import { botaoDeUrlDoModelo, type BotaoDoModelo } from "../utils/utm-do-disparo.js";
import {
  normalizarAnalitico,
  type AnaliticoDoModelo,
} from "../utils/analitico-de-modelos.js";

const GRAPH_API_VERSION = "v21.0";
const GRAPH_API_BASE = `https://graph.facebook.com/${GRAPH_API_VERSION}`;

/** O teto que a Meta aceitou numa chamada de `template_analytics`. */
export const LOTE_DE_MODELOS = 10;

const METRICAS = ["SENT", "DELIVERED", "READ", "CLICKED", "COST"];

/** Teto de páginas de `message_templates` — 100 por página, 98 modelos hoje. */
const MAX_PAGINAS = 20;

/**
 * `limit` dos `data_points` do `template_analytics`.
 *
 * Sem ele a Meta devolve 25 pontos — e são os 25 dias MAIS ANTIGOS da janela.
 * Com os 30 dias que a aba pede, a primeira página termina duas semanas atrás e
 * o disparo de ontem fica na página seguinte, que ninguém buscava: a tela dizia
 * "nenhum disparo teve envio no período" com o disparo na conta.
 *
 * Medido em 17/12/2026 na conta `Awsales <> Danilo Gato`, janela de 30 dias e 9
 * modelos `dgpg06`: sem `limit`, 25 pontos e `sent: 0` em tudo; com `limit=500`,
 * 279 pontos e 1.602 envios — o mesmo total de seguir as 12 páginas na mão.
 */
const PONTOS_POR_PAGINA = 500;

/** Teto de páginas do analítico — 60 dias × 10 modelos cabem em duas. */
const MAX_PAGINAS_DE_ANALITICO = 10;

/**
 * Quantos lotes do analítico vão à Meta ao mesmo tempo.
 *
 * Os 106 modelos da conta viram 11 lotes de 10. Em fila, cada um espera o
 * anterior e a aba X1 levava dezenas de segundos para abrir. Os lotes são
 * independentes (ids distintos, nada compartilhado), então a fila era só
 * desperdício.
 *
 * 4 e não 11 porque o rate limit do WhatsApp é por conta: `buscar` já recua em
 * 429, mas disparar tudo de uma vez transforma o recuo na regra em vez da
 * exceção. 4 × 10 = 40 modelos por onda, 3 ondas para a conta inteira.
 */
const LOTES_EM_PARALELO = 4;

const MAX_TENTATIVAS = 4;
const BACKOFF_BASE_MS = 500;

export interface ModeloDeMensagem {
  id: string;
  name: string;
  status: string;
  /** `null` em 63 dos 98 modelos: só quick reply, ou nenhum botão. */
  botao: BotaoDoModelo | null;
}

export interface ContaDeWhatsapp {
  nome: string;
  moeda: string;
}

function comToken(url: string, token: string): string {
  if (url.includes("access_token=")) return url;
  return `${url}${url.includes("?") ? "&" : "?"}access_token=${encodeURIComponent(token)}`;
}

function dormir(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * GET na Graph API com backoff exponencial em 429 e 5xx.
 *
 * Não reusa o `fetchMeta` de `meta-ads.ts`: lá o cooldown é global e dirigido
 * pelos headers de uso da CONTA DE ANÚNCIOS. Travar as duas coisas no mesmo
 * balde faria o dashboard de criativos pagar pelo rate limit do WhatsApp.
 *
 * ⚠️ A URL carrega o token — nunca entra em log nem em mensagem de erro.
 */
async function buscar(url: string, token: string): Promise<unknown> {
  let ultimoErro = "";

  for (let tentativa = 0; tentativa < MAX_TENTATIVAS; tentativa++) {
    const res = await fetch(comToken(url, token));

    if (res.ok) return res.json();

    const corpo = await res.text().catch(() => "");
    ultimoErro = `${res.status} ${corpo.slice(0, 300)}`;

    const vaiRetentar = res.status === 429 || res.status >= 500;
    if (!vaiRetentar || tentativa === MAX_TENTATIVAS - 1) break;

    const retryAfter = Number(res.headers.get("retry-after")) * 1_000;
    const espera = retryAfter > 0 ? retryAfter : BACKOFF_BASE_MS * 2 ** tentativa;
    await dormir(espera);
  }

  throw new Error(`WhatsApp Graph API: ${ultimoErro}`);
}

function lista(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function objeto(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
}

/** A conta existe e o token a alcança? Devolve nome e moeda para a credencial. */
export async function validarContaDeWhatsapp(
  wabaId: string,
  token: string,
): Promise<ContaDeWhatsapp> {
  const raw = objeto(await buscar(`${GRAPH_API_BASE}/${wabaId}?fields=id,name,currency`, token));
  const nome = typeof raw.name === "string" ? raw.name : "";
  if (!nome) throw new Error("A Meta respondeu sem o nome da conta de WhatsApp");
  return { nome, moeda: typeof raw.currency === "string" ? raw.currency : "USD" };
}

/** Todos os modelos de mensagem da conta, seguindo a paginação. */
export async function listarModelos(
  wabaId: string,
  token: string,
): Promise<ModeloDeMensagem[]> {
  const modelos: ModeloDeMensagem[] = [];
  let url: string | null =
    `${GRAPH_API_BASE}/${wabaId}/message_templates?fields=id,name,status,components&limit=100`;

  for (let pagina = 0; url && pagina < MAX_PAGINAS; pagina++) {
    const raw = objeto(await buscar(url, token));
    for (const m of lista(raw.data)) {
      const modelo = objeto(m);
      const id = typeof modelo.id === "string" ? modelo.id : null;
      if (!id) continue;
      modelos.push({
        id,
        name: typeof modelo.name === "string" ? modelo.name : id,
        status: typeof modelo.status === "string" ? modelo.status : "UNKNOWN",
        botao: botaoDeUrlDoModelo(modelo.components),
      });
    }
    const proxima = objeto(raw.paging).next;
    url = typeof proxima === "string" && proxima.length > 0 ? proxima : null;
  }

  return modelos;
}

function segundos(d: Date): number {
  return Math.floor(d.getTime() / 1000);
}

/**
 * Enviadas, entregues, lidas, cliques e custo por modelo no período, em lotes
 * de `LOTE_DE_MODELOS`. As pegadinhas da resposta crua moram em
 * `normalizarAnalitico` (`utils/analitico-de-modelos.ts`).
 */
export async function analiticoDeModelos(
  wabaId: string,
  token: string,
  p: { templateIds: string[]; de: Date; ate: Date },
): Promise<Map<string, AnaliticoDoModelo>> {
  const total = new Map<string, AnaliticoDoModelo>();
  if (p.templateIds.length === 0) return total;

  const metricas = encodeURIComponent(JSON.stringify(METRICAS));

  /** Um lote: segue a paginação dele e devolve os blocos crus. */
  const buscarLote = async (lote: string[]): Promise<unknown[]> => {
    const ids = encodeURIComponent(JSON.stringify(lote));
    let url: string | null =
      `${GRAPH_API_BASE}/${wabaId}/template_analytics` +
      `?start=${segundos(p.de)}&end=${segundos(p.ate)}&granularity=DAILY` +
      `&metric_types=${metricas}&template_ids=${ids}&limit=${PONTOS_POR_PAGINA}`;

    // As páginas do lote entram juntas no normalizador: o mesmo modelo aparece
    // em mais de uma, e normalizar página a página sobrescreveria os dias da
    // anterior em vez de somá-los.
    const blocos: unknown[] = [];
    for (let pagina = 0; url && pagina < MAX_PAGINAS_DE_ANALITICO; pagina++) {
      const raw = objeto(await buscar(url, token));
      const desta = lista(raw.data);
      blocos.push(...desta);
      // O `paging.next` vem mesmo na última página; página sem ponto é o fim.
      const temPonto = desta.some((b) => lista(objeto(b).data_points).length > 0);
      const proxima = objeto(raw.paging).next;
      url = temPonto && typeof proxima === "string" && proxima.length > 0 ? proxima : null;
    }
    return blocos;
  };

  const lotes: string[][] = [];
  for (let i = 0; i < p.templateIds.length; i += LOTE_DE_MODELOS) {
    lotes.push(p.templateIds.slice(i, i + LOTE_DE_MODELOS));
  }

  // Ondas de `LOTES_EM_PARALELO`. Cada lote tem ids distintos, então nenhum
  // `total.set` disputa chave com outro e a ordem não importa.
  for (let i = 0; i < lotes.length; i += LOTES_EM_PARALELO) {
    const onda = await Promise.all(lotes.slice(i, i + LOTES_EM_PARALELO).map(buscarLote));
    for (const blocos of onda) {
      for (const [id, analitico] of normalizarAnalitico({ data: blocos })) {
        total.set(id, analitico);
      }
    }
  }

  return total;
}

/**
 * A conta de WhatsApp vinculada ao projeto, com o token já decifrado.
 *
 * Mesmo molde de `getMetaAccountForProject` (`services/traffic-analytics.ts`):
 * uma conta por projeto (`.limit(1)`). Se um dia um projeto tiver duas contas de
 * WhatsApp, isto precisa virar lista — hoje nenhum tem.
 */
export async function contaDeWhatsappDoProjeto(
  db: Database,
  projectId: string,
): Promise<{ id: string; wabaId: string; token: string; moeda: string } | null> {
  const [vinculo] = await db
    .select({ accountId: whatsappAccountProjects.accountId })
    .from(whatsappAccountProjects)
    .where(eq(whatsappAccountProjects.projectId, projectId))
    .limit(1);
  if (!vinculo) return null;

  const [conta] = await db
    .select()
    .from(whatsappAccounts)
    .where(eq(whatsappAccounts.id, vinculo.accountId))
    .limit(1);
  if (!conta || !conta.isActive) return null;

  return {
    id: conta.id,
    wabaId: conta.wabaId,
    token: decrypt(conta.accessTokenEncrypted, conta.accessTokenIv),
    moeda: conta.currency,
  };
}
