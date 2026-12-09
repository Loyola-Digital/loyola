/**
 * Cliente do Plausible self-hosted.
 *
 * Fala com DUAS versões da API porque instância self-hosted é versionada pelo
 * dono, não por nós: as novas expõem `POST /api/v2/query` (uma chamada resolve
 * agregado + breakdowns), as antigas só `GET /api/v1/stats/*`. Tentamos v2 e
 * caímos pra v1 no primeiro sinal de que ela não existe (404/400). Sem isso, a
 * integração dependeria de adivinhar a versão do servidor de alguém.
 *
 * A saída é moldada no formato do dashboard GA4 de propósito: a tela da etapa já
 * sabe desenhar aquilo, e o pedido é justamente "trocar a fonte", não trocar a
 * leitura. Métrica que o Plausible não tem vem zerada em vez de inventada.
 */

import type { Ga4PageRow, Ga4StageDashboard } from "./ga4.js";

export interface PlausibleCreds {
  baseUrl: string;
  apiKey: string;
}

/** Sem barra no fim — a montagem de URL abaixo assume isso. */
export function normalizarBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

async function chamar<T>(
  creds: PlausibleCreds,
  caminho: string,
  init?: { method?: string; body?: unknown },
): Promise<
  { ok: true; data: T } | { ok: false; status: number; erro: string }
> {
  const res = await fetch(`${normalizarBaseUrl(creds.baseUrl)}${caminho}`, {
    method: init?.method ?? "GET",
    headers: {
      Authorization: `Bearer ${creds.apiKey}`,
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
    },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    // Instância de terceiro pode estar fora do ar; sem timeout a rota do
    // dashboard ficaria pendurada até o proxy derrubar.
    signal: AbortSignal.timeout(20_000),
  });

  const texto = await res.text();
  if (!res.ok) {
    return { ok: false, status: res.status, erro: texto.slice(0, 300) };
  }
  try {
    return { ok: true, data: JSON.parse(texto) as T };
  } catch {
    return {
      ok: false,
      status: res.status,
      erro: "Resposta não é JSON — a URL aponta pro Plausible?",
    };
  }
}

export interface ResultadoTeste {
  ok: boolean;
  detalhe: string;
  /** true = a instância respondeu, mas a chave não pôde ser verificada aqui. */
  inconclusivo?: boolean;
}

/**
 * Testa a config GLOBAL (URL + chave).
 *
 * A Sites API é o único endpoint que valida a chave sozinha — todo o resto do
 * Plausible exige um `site_id` junto. Onde ela não está habilitada (comum em
 * self-hosted), o resultado é INCONCLUSIVO de propósito: o 401 de `/query` diz
 * literalmente "invalid API key OR site ID", então tratá-lo como "chave errada"
 * mandaria o admin trocar uma credencial que talvez esteja certa. Quem fecha o
 * diagnóstico é `testarSite`, na hora de escolher o domínio do projeto.
 */
export async function validarCredenciais(
  creds: PlausibleCreds,
): Promise<ResultadoTeste> {
  const r = await chamar<unknown>(creds, "/api/v1/sites?limit=1");
  if (r.ok)
    return {
      ok: true,
      detalhe: "Conexão ok — chave válida (Sites API respondeu).",
    };

  if (r.status === 401 || r.status === 403) {
    return {
      ok: false,
      detalhe:
        "A instância respondeu, mas recusou a chave (401/403). Gere uma nova em Settings → API Keys.",
    };
  }
  if (r.status === 404) {
    // 404 na Sites API tanto acontece em instância Plausible sem ela habilitada
    // quanto em QUALQUER site do mundo. Sem esta segunda checagem, salvar
    // "https://exemplo.com" passava como configuração válida. `/api/health` é a
    // assinatura do Plausible: responde o status de postgres e clickhouse.
    const saude = await chamar<Record<string, string>>(creds, "/api/health");
    const pareceePlausible =
      saude.ok && ("clickhouse" in saude.data || "postgres" in saude.data);
    if (!pareceePlausible) {
      return {
        ok: false,
        detalhe:
          "Essa URL não parece ser uma instância Plausible (nem /api/v1/sites nem /api/health responderam).",
      };
    }
    return {
      ok: true,
      inconclusivo: true,
      detalhe:
        "Instância encontrada, mas sem Sites API — os domínios terão de ser digitados à mão, " +
        "e a chave só pode ser confirmada ao escolher o site de um projeto.",
    };
  }
  return {
    ok: false,
    detalhe: `A URL não respondeu como uma instância Plausible (HTTP ${r.status}).`,
  };
}

/**
 * Testa chave + domínio juntos — o teste que de fato conclui.
 *
 * Um 401 aqui já não é ambíguo em UM sentido: se a chave funcionou em outro
 * site, o problema é o domínio; se falha em todos, é a chave. A mensagem diz as
 * duas hipóteses porque o Plausible não distingue, mas o teste é o real.
 */
export async function testarSite(
  creds: PlausibleCreds,
  siteId: string,
): Promise<ResultadoTeste> {
  const r = await chamar<V2Resposta>(creds, "/api/v2/query", {
    method: "POST",
    body: { site_id: siteId, metrics: ["visitors"], date_range: "7d" },
  });
  if (r.ok) {
    const visitantes = r.data.results?.[0]?.metrics?.[0] ?? 0;
    return {
      ok: true,
      detalhe: `Site lido com sucesso — ${visitantes} visitantes nos últimos 7 dias.`,
    };
  }
  if (r.status === 401 || r.status === 403) {
    return {
      ok: false,
      detalhe: `O Plausible recusou "${siteId}": chave sem acesso a esse site, ou domínio inexistente na instância.`,
    };
  }
  // Instância antiga (sem v2) — tenta a v1 antes de dar erro.
  if (r.status === 404 || r.status === 400) {
    const v1 = await consultarV1Agregado(creds, siteId, ymd(-7), ymd(0));
    if (v1)
      return {
        ok: true,
        detalhe: `Site lido pela API v1 — ${v1.visitors?.value ?? 0} visitantes nos últimos 7 dias.`,
      };
    return {
      ok: false,
      detalhe: `Não foi possível ler "${siteId}" em nenhuma versão da API.`,
    };
  }
  return { ok: false, detalhe: `Erro ao consultar o site (HTTP ${r.status}).` };
}

export interface PlausibleSite {
  domain: string;
}

export interface PlausibleLogin {
  email: string;
  senha: string;
}

/** De onde veio a lista — a tela explica ao admin por que ela está vazia. */
export type FonteDaLista = "sites-api" | "sessao" | "indisponivel";

/**
 * Sites da instância.
 *
 * Dois caminhos, nesta ordem:
 *
 * 1. `/api/v1/sites` — a Sites API documentada. **Não existe no Community
 *    Edition**: a rota devolve 404 em HTML (não 401), porque o Plausible a
 *    restringiu à Enterprise. Tentamos mesmo assim, porque quem roda EE tem.
 *
 * 2. `/api/sites` com sessão de login — é o endpoint que o próprio painel usa.
 *    Ele existe no CE, mas recusa API key em qualquer forma (testadas: Bearer,
 *    Token, X-API-KEY, query param e cookie — todas 401). Por isso o login é
 *    opcional na configuração: sem ele, o seletor de site vira digitação livre.
 */
export async function listarSites(
  creds: PlausibleCreds,
  login?: PlausibleLogin | null,
): Promise<{ sites: PlausibleSite[]; fonte: FonteDaLista }> {
  const r = await chamar<{ sites?: { domain: string }[] }>(
    creds,
    "/api/v1/sites?limit=100",
  );
  if (r.ok) {
    return {
      sites: (r.data.sites ?? []).map((s) => ({ domain: s.domain })),
      fonte: "sites-api",
    };
  }

  if (login?.email && login.senha) {
    const porSessao = await listarSitesPorSessao(creds.baseUrl, login);
    if (porSessao) return { sites: porSessao, fonte: "sessao" };
  }
  return { sites: [], fonte: "indisponivel" };
}

/** Junta os cookies de um Set-Cookie em um header `Cookie`. */
function juntarCookies(...respostas: Response[]): string {
  const pares = new Map<string, string>();
  for (const res of respostas) {
    for (const bruto of res.headers.getSetCookie?.() ?? []) {
      const [par] = bruto.split(";");
      const idx = par.indexOf("=");
      if (idx > 0) pares.set(par.slice(0, idx).trim(), par.slice(idx + 1));
    }
  }
  return [...pares].map(([k, v]) => `${k}=${v}`).join("; ");
}

/**
 * Faz login no painel e lê `/api/sites`. `null` = não conseguiu (credencial
 * errada, instância diferente, layout de login mudado).
 *
 * Só é chamado para montar a lista do seletor. Nenhuma métrica passa por aqui:
 * estatística continua saindo da API key, que é a credencial certa para isso.
 */
export async function listarSitesPorSessao(
  baseUrl: string,
  login: PlausibleLogin,
): Promise<PlausibleSite[] | null> {
  const base = normalizarBaseUrl(baseUrl);
  try {
    const paginaLogin = await fetch(`${base}/login`, {
      signal: AbortSignal.timeout(20_000),
    });
    if (!paginaLogin.ok) return null;
    const html = await paginaLogin.text();
    // O Phoenix exige o token do formulário; sem ele o POST é rejeitado antes
    // de sequer olhar a senha.
    const csrf = html.match(/name="_csrf_token"[^>]*value="([^"]+)"/)?.[1];
    if (!csrf) return null;

    const resposta = await fetch(`${base}/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: juntarCookies(paginaLogin),
      },
      body: new URLSearchParams({
        _csrf_token: csrf,
        email: login.email,
        password: login.senha,
      }),
      redirect: "manual",
      signal: AbortSignal.timeout(20_000),
    });

    // Login OK redireciona; credencial errada devolve 200 com o formulário de
    // volta ("Wrong email or password"). É assim que se distingue os dois.
    const cookieSessao = juntarCookies(paginaLogin, resposta);
    if (!cookieSessao) return null;

    const sites = await fetch(`${base}/api/sites?limit=300`, {
      headers: { Cookie: cookieSessao, Accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!sites.ok) return null;
    const dados = (await sites.json()) as {
      data?: Array<{ domain?: string }>;
      sites?: Array<{ domain?: string }>;
    };
    const lista = dados.data ?? dados.sites ?? [];
    const dominios = lista
      .map((s) => s.domain)
      .filter((d): d is string => Boolean(d));
    return dominios.length > 0 ? dominios.map((domain) => ({ domain })) : null;
  } catch {
    return null;
  }
}

// ============================================================
// Estatísticas
// ============================================================

interface V2Resposta {
  results?: Array<{ metrics: number[]; dimensions: string[] }>;
}

function n(v: unknown): number {
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
}

/** aaaa-mm-dd de N dias atrás (N negativo = passado). */
export function ymd(offsetDias: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDias);
  return d.toISOString().slice(0, 10);
}

/** `2026-08-01,2026-08-17` — o formato de intervalo aceito pelas duas versões. */
function intervalo(inicio: string, fim: string): string {
  return `${inicio},${fim}`;
}

/**
 * Erro que a rota converte em 502 com a mensagem do Plausible.
 *
 * Existe porque o modo de falha silencioso é pior aqui do que em quase todo o
 * resto: chave errada devolvendo "0 visitantes" é indistinguível de uma semana
 * sem tráfego, e o time discutiria uma queda que nunca houve.
 */
export class PlausibleErro extends Error {}

type RespostaV2 =
  | { tipo: "ok"; linhas: Array<{ metrics: number[]; dimensions: string[] }> }
  /** Instância antiga: a v2 não existe, vale tentar a v1. */
  | { tipo: "sem-v2" }
  | { tipo: "erro"; detalhe: string };

async function consultarV2(
  creds: PlausibleCreds,
  siteId: string,
  inicio: string,
  fim: string,
  metrics: string[],
  dimensions: string[],
  pageFilter?: string | null,
): Promise<RespostaV2> {
  // Mesmo papel do `ga4_page_filter` da etapa: recortar a instância inteira
  // no pedaço que é daquela etapa. Sem isso, toda etapa do projeto mostraria
  // o número do site todo.
  return consultarV2ComFiltros(
    creds,
    siteId,
    inicio,
    fim,
    metrics,
    dimensions,
    pageFilter ? [["contains", "event:page", [pageFilter]]] : null,
  );
}

/** `consultarV2` com os filtros prontos (Story 18.110: `is` com a lista de caminhos). */
async function consultarV2ComFiltros(
  creds: PlausibleCreds,
  siteId: string,
  inicio: string,
  fim: string,
  metrics: string[],
  dimensions: string[],
  filters: unknown[] | null,
): Promise<RespostaV2> {
  const r = await chamar<V2Resposta>(creds, "/api/v2/query", {
    method: "POST",
    body: {
      site_id: siteId,
      metrics,
      date_range: [inicio, fim],
      dimensions,
      ...(filters ? { filters } : {}),
    },
  });
  // 404 = a rota não existe (instância antiga): vale tentar a v1.
  //
  // 400 é ambíguo e a distinção importa: quando vem com um corpo JSON de erro,
  // a v2 EXISTE e recusou a consulta (ex.: "Metric `views_per_visit` cannot be
  // queried with a filter on `event:page`"). Tratar isso como "sem v2" trocava
  // uma mensagem que diz o que consertar por outra que culpa a instância.
  if (!r.ok) {
    if (r.status === 404) return { tipo: "sem-v2" };
    if (r.status === 400 && !temErroJson(r.erro)) return { tipo: "sem-v2" };
    return { tipo: "erro", detalhe: mensagemDoPlausible(r.erro, r.status) };
  }
  return { tipo: "ok", linhas: r.data.results ?? [] };
}

/** O corpo é um erro estruturado do Plausible (e não uma página 404 qualquer)? */
function temErroJson(corpo: string): boolean {
  try {
    return typeof (JSON.parse(corpo) as { error?: unknown }).error === "string";
  } catch {
    return false;
  }
}

/** Extrai o `error` do corpo do Plausible; cai pro HTTP quando não há corpo JSON. */
function mensagemDoPlausible(corpo: string, status: number): string {
  try {
    const j = JSON.parse(corpo) as { error?: string };
    if (j.error) return j.error;
  } catch {
    /* corpo não-JSON */
  }
  return `HTTP ${status}`;
}

/** Só as linhas — para as quebras, onde uma falha não deve derrubar o resto. */
function linhasOuVazio(
  r: RespostaV2,
): Array<{ metrics: number[]; dimensions: string[] }> {
  return r.tipo === "ok" ? r.linhas : [];
}

/**
 * Na v1 o filtro não tem operador `contains` — usa glob. `*trecho*` é o
 * equivalente mais próximo do CONTAINS que a etapa configurou.
 */
function filtroV1(pageFilter?: string | null): string {
  return pageFilter
    ? `&filters=${encodeURIComponent(`event:page==*${pageFilter}*`)}`
    : "";
}

async function consultarV1Agregado(
  creds: PlausibleCreds,
  siteId: string,
  inicio: string,
  fim: string,
  pageFilter?: string | null,
): Promise<Record<string, { value: number }> | null> {
  const metricas =
    "visitors,visits,pageviews,bounce_rate,visit_duration,events";
  const r = await chamar<{ results?: Record<string, { value: number }> }>(
    creds,
    `/api/v1/stats/aggregate?site_id=${encodeURIComponent(siteId)}&period=custom&date=${intervalo(inicio, fim)}&metrics=${metricas}${filtroV1(pageFilter)}`,
  );
  if (!r.ok) return null;
  return r.data.results ?? {};
}

async function consultarV1Breakdown(
  creds: PlausibleCreds,
  siteId: string,
  inicio: string,
  fim: string,
  propriedade: string,
  pageFilter?: string | null,
  limite = 12,
): Promise<Array<Record<string, unknown>>> {
  const r = await chamar<{ results?: Array<Record<string, unknown>> }>(
    creds,
    `/api/v1/stats/breakdown?site_id=${encodeURIComponent(siteId)}&period=custom&date=${intervalo(inicio, fim)}` +
      `&property=${encodeURIComponent(propriedade)}&metrics=visitors,visits,events&limit=${limite}` +
      filtroV1(pageFilter),
  );
  return r.ok ? (r.data.results ?? []) : [];
}

export interface PlausibleDashboard extends Ga4StageDashboard {
  /** Fonte real do dado — a tela mostra de onde veio em vez de deixar implícito. */
  fonte: "plausible";
  /** Versão da API que respondeu, pra diagnosticar instância antiga. */
  apiVersion: "v2" | "v1";
  /** Mesmas chaves do GA4 — a tela desenha a tabela de páginas sem saber a fonte. */
  byPage: Ga4PageRow[];
  pageFilter: string | null;
  configured: boolean;
  /** Domínio lido no Plausible, pro rodapé de auditoria da tela. */
  siteId: string;
}

/**
 * Dashboard da etapa a partir do Plausible, no formato que a tela já desenha.
 *
 * Equivalências (e o que NÃO existe):
 *  - visitors → users/activeUsers;  visits → sessions;  pageviews → pageViews
 *  - events (goals) → conversions
 *  - engagementRate = 1 − bounce_rate, que é o mais próximo honesto
 *  - newUsers e revenue ficam ZERADOS: o Plausible CE não expõe os dois, e
 *    preencher com estimativa criaria número que ninguém consegue auditar.
 */
export async function montarDashboard(
  creds: PlausibleCreds,
  siteId: string,
  inicio: string,
  fim: string,
  pageFilter?: string | null,
): Promise<PlausibleDashboard> {
  const filtro = pageFilter?.trim() || null;
  const vazio: PlausibleDashboard = {
    fonte: "plausible",
    apiVersion: "v2",
    byPage: [],
    pageFilter: filtro,
    configured: Boolean(filtro),
    siteId,
    totals: {
      sessions: 0,
      users: 0,
      activeUsers: 0,
      newUsers: 0,
      engagedSessions: 0,
      engagementRate: 0,
      conversions: 0,
      pageViews: 0,
      revenue: 0,
    },
    byChannel: [],
    topSources: [],
    topCampaigns: [],
  };

  const METRICAS_V2 = [
    "visitors",
    "visits",
    "pageviews",
    "events",
    "bounce_rate",
  ];
  const agregadoV2 = await consultarV2(
    creds,
    siteId,
    inicio,
    fim,
    METRICAS_V2,
    [],
    filtro,
  );
  if (agregadoV2.tipo === "erro") throw new PlausibleErro(agregadoV2.detalhe);

  if (agregadoV2.tipo === "ok") {
    // Linha ausente = período sem tráfego. Os `?? 0` são o que impede o
    // destructuring de um array vazio virar `undefined` e, na conta de
    // engajamento, NaN — que serializa como `null` e quebra a tela.
    const m = agregadoV2.linhas[0]?.metrics ?? [];
    const [visitors, visits, pageviews, events, bounce] = [0, 1, 2, 3, 4].map(
      (i) => n(m[i] ?? 0),
    );

    const [canais, origens, campanhas, paginas] = await Promise.all([
      consultarV2(
        creds,
        siteId,
        inicio,
        fim,
        ["visits", "events"],
        ["visit:channel"],
        filtro,
      ),
      consultarV2(
        creds,
        siteId,
        inicio,
        fim,
        ["visits", "events"],
        ["visit:source"],
        filtro,
      ),
      consultarV2(
        creds,
        siteId,
        inicio,
        fim,
        ["visits", "events"],
        ["visit:utm_campaign"],
        filtro,
      ),
      consultarV2(
        creds,
        siteId,
        inicio,
        fim,
        ["visits", "visitors"],
        ["event:page"],
        filtro,
      ),
    ]);

    const engajadas = Math.round(visits * (1 - bounce / 100));
    return {
      ...vazio,
      apiVersion: "v2",
      totals: {
        sessions: visits,
        users: visitors,
        activeUsers: visitors,
        newUsers: 0,
        engagedSessions: engajadas,
        engagementRate: visits > 0 ? engajadas / visits : 0,
        conversions: events,
        pageViews: pageviews,
        revenue: 0,
      },
      byChannel: linhasOuVazio(canais).map((r) => ({
        channel: r.dimensions[0] || "(sem canal)",
        sessions: n(r.metrics[0]),
        conversions: n(r.metrics[1]),
      })),
      topSources: linhasOuVazio(origens)
        .slice(0, 8)
        .map((r) => ({
          sourceMedium: r.dimensions[0] || "(direto)",
          sessions: n(r.metrics[0]),
          conversions: n(r.metrics[1]),
        })),
      topCampaigns: linhasOuVazio(campanhas)
        .slice(0, 8)
        .map((r) => ({
          campaign: r.dimensions[0] || "(sem campanha)",
          sessions: n(r.metrics[0]),
          conversions: n(r.metrics[1]),
          revenue: 0,
        })),
      byPage: linhasOuVazio(paginas)
        .map((r) => ({
          page: r.dimensions[0] || "/",
          sessions: n(r.metrics[0]),
          activeUsers: n(r.metrics[1]),
          // O Plausible CE não separa visitante novo de recorrente; deixar 0 é
          // mais honesto que repetir `visitors` e sugerir que todos são novos.
          newUsers: 0,
        }))
        .sort((a, b) => b.sessions - a.sessions)
        .slice(0, 100),
    };
  }

  // --- v1 (instância antiga) ---
  const agregado = await consultarV1Agregado(
    creds,
    siteId,
    inicio,
    fim,
    filtro,
  );
  if (!agregado) {
    throw new PlausibleErro(
      `Nem a API v2 nem a v1 responderam para "${siteId}" — confira o domínio e o acesso da chave a ele.`,
    );
  }

  const visitors = n(agregado.visitors?.value);
  const visits = n(agregado.visits?.value) || visitors;
  const pageviews = n(agregado.pageviews?.value);
  const events = n(agregado.events?.value);
  const bounce = n(agregado.bounce_rate?.value);
  const engajadas = Math.round(visits * (1 - bounce / 100));

  const [origens, campanhas, paginasV1] = await Promise.all([
    consultarV1Breakdown(creds, siteId, inicio, fim, "visit:source", filtro),
    consultarV1Breakdown(
      creds,
      siteId,
      inicio,
      fim,
      "visit:utm_campaign",
      filtro,
    ),
    consultarV1Breakdown(creds, siteId, inicio, fim, "event:page", filtro, 100),
  ]);

  const linhaBreakdown = (r: Record<string, unknown>, chave: string) => ({
    nome: String(r[chave] ?? "") || "(direto)",
    sessions: n(r.visits) || n(r.visitors),
    conversions: n(r.events),
  });

  return {
    ...vazio,
    apiVersion: "v1",
    totals: {
      sessions: visits,
      users: visitors,
      activeUsers: visitors,
      newUsers: 0,
      engagedSessions: engajadas,
      engagementRate: visits > 0 ? engajadas / visits : 0,
      conversions: events,
      pageViews: pageviews,
      revenue: 0,
    },
    // v1 não tem a dimensão `visit:channel`; a origem é o mais próximo, e
    // repetir a mesma lista nos dois lugares seria fingir uma quebra que não há.
    byChannel: [],
    topSources: origens.slice(0, 8).map((r) => {
      const x = linhaBreakdown(r, "source");
      return {
        sourceMedium: x.nome,
        sessions: x.sessions,
        conversions: x.conversions,
      };
    }),
    topCampaigns: campanhas.slice(0, 8).map((r) => {
      const x = linhaBreakdown(r, "utm_campaign");
      return {
        campaign: x.nome,
        sessions: x.sessions,
        conversions: x.conversions,
        revenue: 0,
      };
    }),
    byPage: paginasV1.map((r) => ({
      page: String(r.page ?? "") || "/",
      sessions: n(r.visits) || n(r.visitors),
      activeUsers: n(r.visitors),
      newUsers: 0,
    })),
  };
}

// ============================================================
// Dashboard completo — o mesmo recorte que a tela do Plausible mostra
// ============================================================

/**
 * Períodos aceitos. São os mesmos nomes da API v2, e o rótulo de cada um mora
 * na tela — repetir a tradução aqui daria dois lugares para desencontrar.
 */
export type PlausiblePeriodo = "day" | "7d" | "30d" | "month" | "6mo" | "12mo";

/**
 * Converte o período em um intervalo EXPLÍCITO de datas.
 *
 * Os períodos nomeados da v2 terminam ONTEM, não hoje: `"30d"` responde
 * 19/07→17/08 e `"12mo"` para no mês passado. Num site que começou a receber
 * tráfego hoje, isso devolve zero em toda janela maior que "day" — o número da
 * tela ficaria em branco justamente quando há movimento. O painel do Plausible
 * inclui o dia corrente, e é esse recorte que a gente reproduz.
 *
 * As datas saem no fuso de São Paulo porque o servidor roda em UTC: perto da
 * meia-noite, "hoje" em UTC já é amanhã aqui, e o dia atual sumiria da conta.
 */
export function intervaloDoPeriodo(
  periodo: PlausiblePeriodo,
  agora = new Date(),
): [string, string] {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const hojeIso = fmt.format(agora); // aaaa-mm-dd
  const [ano, mes, dia] = hojeIso.split("-").map(Number);
  // Meio-dia UTC evita que somar/subtrair dias cruze fuso por acidente.
  const base = new Date(Date.UTC(ano, mes - 1, dia, 12));

  const menosDias = (n: number) => {
    const d = new Date(base);
    d.setUTCDate(d.getUTCDate() - n);
    return d.toISOString().slice(0, 10);
  };
  const inicioDeMesAtras = (n: number) => {
    const d = new Date(Date.UTC(ano, mes - 1 - n, 1, 12));
    return d.toISOString().slice(0, 10);
  };

  switch (periodo) {
    case "day":
      return [hojeIso, hojeIso];
    case "7d":
      return [menosDias(6), hojeIso];
    case "30d":
      return [menosDias(29), hojeIso];
    case "month":
      return [inicioDeMesAtras(0), hojeIso];
    case "6mo":
      return [inicioDeMesAtras(5), hojeIso];
    case "12mo":
      return [inicioDeMesAtras(11), hojeIso];
  }
}

/**
 * A janela imediatamente anterior, do mesmo tamanho.
 *
 * É o que dá sentido às setinhas de variação do painel: "30 dias" só é bom ou
 * ruim comparado aos 30 dias anteriores.
 */
export function intervaloAnterior(
  periodo: PlausiblePeriodo,
  agora = new Date(),
): [string, string] {
  const [inicio, fim] = intervaloDoPeriodo(periodo, agora);
  const d0 = new Date(`${inicio}T12:00:00Z`);
  const d1 = new Date(`${fim}T12:00:00Z`);
  const dias = Math.round((d1.getTime() - d0.getTime()) / 86_400_000) + 1;
  const fimAnterior = new Date(d0);
  fimAnterior.setUTCDate(fimAnterior.getUTCDate() - 1);
  const inicioAnterior = new Date(fimAnterior);
  inicioAnterior.setUTCDate(inicioAnterior.getUTCDate() - (dias - 1));
  return [
    inicioAnterior.toISOString().slice(0, 10),
    fimAnterior.toISOString().slice(0, 10),
  ];
}

/** Granularidade do gráfico: um dia inteiro se lê por hora; o resto, por dia. */
function granularidade(
  periodo: PlausiblePeriodo,
): "time:hour" | "time:day" | "time:month" {
  if (periodo === "day") return "time:hour";
  if (periodo === "12mo" || periodo === "6mo") return "time:month";
  return "time:day";
}

export interface LinhaBreakdown {
  nome: string;
  visitors: number;
  /** Fração do total do bloco (0..1) — é a barra de proporção da tela. */
  share: number;
  /**
   * Valor cru vindo do Plausible, quando `nome` foi trocado por algo legível.
   *
   * A UTM de campanha da Meta chega como id (`120247296069430489`), que não diz
   * nada a ninguém. Trocamos pelo nome cadastrado, mas o id continua aqui: sem
   * ele, ninguém consegue conferir a linha no Gerenciador de Anúncios.
   */
  idOriginal?: string;
}

export interface BlocoBreakdown {
  /** Chave da aba (ex.: "channels", "sources"). */
  chave: string;
  rows: LinhaBreakdown[];
}

export interface PlausibleDashboardCompleto {
  siteId: string;
  periodo: PlausiblePeriodo;
  pageFilter: string | null;
  /** Visitantes nos últimos 5 minutos — o "current visitors" do Plausible. */
  agora: number;
  totals: {
    visitors: number;
    visits: number;
    pageviews: number;
    viewsPerVisit: number;
    /** 0..1 */
    bounceRate: number;
    /** Segundos. */
    visitDuration: number;
  };
  /**
   * Série do gráfico com TODAS as métricas do topo — é o que permite clicar em
   * "Rejeição" e ver aquela curva sem uma nova ida ao servidor, como no painel.
   */
  serie: Array<{
    label: string;
    visitors: number;
    visits: number;
    pageviews: number;
    viewsPerVisit: number;
    bounceRate: number;
    visitDuration: number;
  }>;
  /**
   * Os mesmos totais na janela anterior de igual tamanho. É o que vira a seta
   * de variação ao lado de cada número. `null` quando a consulta falhou — a
   * comparação é acessório, e perdê-la não pode derrubar o painel.
   */
  anterior: PlausibleDashboardCompleto["totals"] | null;
  /** Raiz da instância — a tela monta com ela o favicon de cada origem. */
  baseUrl: string;
  /**
   * Páginas com tráfego no site, IGNORANDO o filtro. Só é preenchido quando há
   * um filtro que não casou com nada.
   *
   * Existe porque o modo de falha aqui é mudo: um filtro com um caractere fora
   * do lugar (`bbe-pr2` para uma URL `/bbepr2-captura-a/`) devolve zero, e zero
   * é indistinguível de "não houve tráfego". Em vez de deixar a pessoa
   * conferindo o Plausible para descobrir a diferença, a tela mostra o que o
   * site realmente tem.
   */
  sugestoesDePagina: Array<{ page: string; visitors: number }> | null;
  /** Grupos de abas, na mesma divisão da tela do Plausible. */
  fontes: BlocoBreakdown[];
  paginas: BlocoBreakdown[];
  locais: BlocoBreakdown[];
  dispositivos: BlocoBreakdown[];
}

/** Converte linhas cruas em `LinhaBreakdown` com a proporção já calculada. */
function comShare(
  linhas: Array<{ metrics: number[]; dimensions: string[] }>,
  vazio: string,
  // Guardamos bem mais do que cabe no card: o "Detalhes" abre a lista inteira
  // sem uma segunda ida ao Plausible.
  limite = 100,
): LinhaBreakdown[] {
  const total = linhas.reduce((soma, r) => soma + n(r.metrics[0]), 0);
  return linhas.slice(0, limite).map((r) => {
    const visitors = n(r.metrics[0]);
    return {
      nome: r.dimensions[0]?.trim() || vazio,
      visitors,
      // Proporção sobre o total do BLOCO, como o Plausible faz — não sobre o
      // total do site, senão a soma das linhas visíveis nunca fecha em 100%.
      share: total > 0 ? visitors / total : 0,
    };
  });
}

/**
 * Visitantes nos últimos 5 minutos — o "current visitors" do painel.
 *
 * Vai pela v1 porque a v2 NÃO tem tempo real: `date_range: "realtime"` responde
 * `Invalid date range "realtime"`. Como a falha aqui vira 0 (é indicador, não
 * dado duro), o erro passava despercebido e o contador ficava zerado para
 * sempre, mesmo com gente no site.
 *
 * A resposta deste endpoint é o número puro em texto ("3"), não JSON — por isso
 * não usa `chamar`.
 */
export async function visitantesAgora(
  creds: PlausibleCreds,
  siteId: string,
): Promise<number> {
  try {
    const res = await fetch(
      `${normalizarBaseUrl(creds.baseUrl)}/api/v1/stats/realtime/visitors?site_id=${encodeURIComponent(siteId)}`,
      {
        headers: { Authorization: `Bearer ${creds.apiKey}` },
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!res.ok) return 0;
    return n((await res.text()).trim());
  } catch {
    return 0;
  }
}

/**
 * Uma consulta por dimensão, todas em paralelo.
 *
 * O Plausible não devolve vários breakdowns numa chamada só — cada aba da tela
 * é uma query. Rodar em paralelo é o que mantém o dashboard em um round-trip de
 * latência em vez de doze.
 */
async function breakdowns(
  creds: PlausibleCreds,
  siteId: string,
  periodo: PlausiblePeriodo,
  filtro: string | null,
  defs: Array<{ chave: string; dimensao: string; vazio: string }>,
): Promise<BlocoBreakdown[]> {
  const resultados = await Promise.all(
    defs.map(async (d) => {
      const r = await consultarV2Periodo(
        creds,
        siteId,
        periodo,
        ["visitors"],
        [d.dimensao],
        filtro,
        100,
      );
      return { chave: d.chave, rows: comShare(linhasOuVazio(r), d.vazio) };
    }),
  );
  return resultados;
}

/** Igual a `consultarV2`, mas recebendo o período já resolvido em datas. */
async function consultarV2Periodo(
  creds: PlausibleCreds,
  siteId: string,
  periodo: PlausiblePeriodo,
  metrics: string[],
  dimensions: string[],
  pageFilter?: string | null,
  limite?: number,
  janela?: [string, string],
): Promise<RespostaV2> {
  const [inicio, fim] = janela ?? intervaloDoPeriodo(periodo);
  const r = await chamar<V2Resposta>(creds, "/api/v2/query", {
    method: "POST",
    body: {
      site_id: siteId,
      metrics,
      date_range: [inicio, fim],
      dimensions,
      ...(pageFilter
        ? { filters: [["contains", "event:page", [pageFilter]]] }
        : {}),
    },
  });
  if (!r.ok) {
    if (r.status === 404 || r.status === 400) return { tipo: "sem-v2" };
    return { tipo: "erro", detalhe: mensagemDoPlausible(r.erro, r.status) };
  }
  return { tipo: "ok", linhas: r.data.results ?? [] };
}

/**
 * O dashboard inteiro do site, no mesmo recorte da tela do Plausible.
 *
 * Exige a v2: as abas de entrada/saída, região/cidade e canal não existem na v1,
 * e montar meia tela em silêncio seria pior que dizer que a instância é antiga.
 */
export async function montarDashboardCompleto(
  creds: PlausibleCreds,
  siteId: string,
  periodo: PlausiblePeriodo,
  pageFilter?: string | null,
): Promise<PlausibleDashboardCompleto> {
  const filtro = pageFilter?.trim() || null;
  // `views_per_visit` é a ÚNICA métrica que o Plausible recusa junto de um
  // filtro em `event:page` — a consulta inteira volta 400. Com filtro, ela sai
  // da lista e é derivada de pageviews/visits, que é a própria definição dela.
  const METRICAS = filtro
    ? ["visitors", "visits", "pageviews", "bounce_rate", "visit_duration"]
    : [
        "visitors",
        "visits",
        "pageviews",
        "views_per_visit",
        "bounce_rate",
        "visit_duration",
      ];

  // Na série `views_per_visit` NUNCA entra: o Plausible a recusa junto de
  // qualquer dimensão ("cannot be queried with `dimensions`"), e time:hour é uma
  // dimensão. Ela é derivada de pageviews/visits ponto a ponto, que é a
  // definição — pedir a métrica derrubaria o gráfico inteiro com 400.
  const METRICAS_SERIE = [
    "visitors",
    "visits",
    "pageviews",
    "bounce_rate",
    "visit_duration",
  ];

  const [
    agregado,
    serie,
    anterior,
    agora,
    fontes,
    paginas,
    locais,
    dispositivos,
  ] = await Promise.all([
    consultarV2Periodo(creds, siteId, periodo, METRICAS, [], filtro),
    consultarV2Periodo(
      creds,
      siteId,
      periodo,
      METRICAS_SERIE,
      [granularidade(periodo)],
      filtro,
    ),
    consultarV2Periodo(
      creds,
      siteId,
      periodo,
      METRICAS,
      [],
      filtro,
      undefined,
      intervaloAnterior(periodo),
    ),
    visitantesAgora(creds, siteId),
    breakdowns(creds, siteId, periodo, filtro, [
      { chave: "channels", dimensao: "visit:channel", vazio: "Direto" },
      { chave: "sources", dimensao: "visit:source", vazio: "Direto" },
      {
        chave: "campaigns",
        dimensao: "visit:utm_campaign",
        vazio: "(sem campanha)",
      },
    ]),
    breakdowns(creds, siteId, periodo, filtro, [
      { chave: "pages", dimensao: "event:page", vazio: "/" },
      { chave: "entry", dimensao: "visit:entry_page", vazio: "/" },
      { chave: "exit", dimensao: "visit:exit_page", vazio: "/" },
    ]),
    breakdowns(creds, siteId, periodo, filtro, [
      {
        chave: "countries",
        dimensao: "visit:country_name",
        vazio: "(desconhecido)",
      },
      {
        chave: "regions",
        dimensao: "visit:region_name",
        vazio: "(desconhecido)",
      },
      { chave: "cities", dimensao: "visit:city_name", vazio: "(desconhecido)" },
    ]),
    breakdowns(creds, siteId, periodo, filtro, [
      { chave: "browsers", dimensao: "visit:browser", vazio: "(desconhecido)" },
      { chave: "os", dimensao: "visit:os", vazio: "(desconhecido)" },
      { chave: "devices", dimensao: "visit:device", vazio: "(desconhecido)" },
    ]),
  ]);

  if (agregado.tipo === "erro") throw new PlausibleErro(agregado.detalhe);
  if (agregado.tipo === "sem-v2") {
    throw new PlausibleErro(
      "Esta instância do Plausible não expõe a API v2 — o dashboard completo depende dela.",
    );
  }

  /**
   * Lê uma linha de métricas. `temVpv` diz se `views_per_visit` está na lista —
   * quando não está, as métricas seguintes andam uma posição para trás e o
   * valor é derivado de pageviews/visits.
   */
  const lerTotais = (
    linha: number[],
    temVpv: boolean,
  ): PlausibleDashboardCompleto["totals"] => {
    const [visitors, visits, pageviews] = [0, 1, 2].map((i) =>
      n(linha[i] ?? 0),
    );
    const desloc = temVpv ? 1 : 0;
    return {
      visitors,
      visits,
      pageviews,
      viewsPerVisit: temVpv
        ? n(linha[3] ?? 0)
        : visits > 0
          ? Math.round((pageviews / visits) * 100) / 100
          : 0,
      // O Plausible devolve 0..100; a tela formata como porcentagem.
      bounceRate: n(linha[3 + desloc] ?? 0) / 100,
      visitDuration: n(linha[4 + desloc] ?? 0),
    };
  };

  const agregadoTemVpv = !filtro;
  const totais = lerTotais(agregado.linhas[0]?.metrics ?? [], agregadoTemVpv);

  // Filtro que não casou com nada: descobrimos o que existe para poder dizer.
  let sugestoes: Array<{ page: string; visitors: number }> | null = null;
  if (filtro && totais.visitors === 0) {
    const semFiltro = await consultarV2Periodo(
      creds,
      siteId,
      periodo,
      ["visitors"],
      ["event:page"],
      null,
      10,
    );
    const linhas = linhasOuVazio(semFiltro);
    if (linhas.length > 0) {
      sugestoes = linhas.map((r) => ({
        page: r.dimensions[0] || "/",
        visitors: n(r.metrics[0]),
      }));
    }
  }

  return {
    siteId,
    baseUrl: normalizarBaseUrl(creds.baseUrl),
    sugestoesDePagina: sugestoes,
    periodo,
    pageFilter: filtro,
    agora,
    totals: totais,
    anterior:
      anterior.tipo === "ok"
        ? lerTotais(anterior.linhas[0]?.metrics ?? [], agregadoTemVpv)
        : null,
    serie: linhasOuVazio(serie).map((r) => {
      const t = lerTotais(r.metrics, false);
      return {
        label: r.dimensions[0] ?? "",
        visitors: t.visitors,
        visits: t.visits,
        pageviews: t.pageviews,
        viewsPerVisit: t.viewsPerVisit,
        bounceRate: t.bounceRate,
        visitDuration: t.visitDuration,
      };
    }),
    fontes,
    paginas,
    locais,
    dispositivos,
  };
}

/**
 * Visitantes e conversões de UMA variação de teste A/B.
 *
 * ## Igualdade, não `contains`
 *
 * O resto do arquivo filtra página com `contains` — o recorte de uma etapa quer
 * pegar tudo abaixo de um prefixo. Aqui seria um erro silencioso: `/vendas`
 * casaria também com `/vendas-b`, e a variação A somaria as visitas da B. O
 * teste inteiro ficaria errado sem nenhum sinal de que está.
 *
 * ## `visitors`, não `pageviews`
 *
 * O teste de proporção precisa de ensaios independentes: cada PESSOA converteu
 * ou não. `pageviews` conta recarregamento de página, então quem atualiza três
 * vezes vira três "ensaios" — infla o denominador e derruba a taxa de quem tem
 * visitante mais engajado.
 */
/**
 * As duas grafias do mesmo caminho — com e sem a barra final.
 *
 * ## Por que isto existe
 *
 * O filtro é `is`, exato, e para o Plausible `/captura` e `/captura/` são
 * páginas DIFERENTES. Qual delas ele registrou depende de como o site serve a
 * URL, e quem digita o caminho na tela não tem como saber.
 *
 * Medido no site do time: `/bbepr2-captura-a/` devolve 15 conversões;
 * `/bbepr2-captura-a`, a mesma página sem a barra, devolve **0**. Zero sem
 * erro nenhum — o pior resultado possível, porque parece dado e é engano.
 *
 * Mandar as duas resolve: `is` com lista é OR, e `visitors` conta visitante
 * distinto, então quem passou pelas duas formas não é contado duas vezes.
 *
 * A query string também sai. O `event:page` do Plausible nunca a inclui, e um
 * `?utm_source=x` colado junto daria outro zero silencioso.
 */
export function formasDoCaminho(url: string): string[] {
  const limpo = url.trim().split("?")[0]!.split("#")[0]!;
  if (!limpo) return [url];
  // A raiz é só "/" — tirar a barra dela deixaria string vazia.
  if (limpo === "/") return ["/"];
  const sem = limpo.replace(/\/+$/, "");
  return sem === limpo ? [limpo, `${limpo}/`] : [sem, limpo];
}

export async function contarVariacao(
  creds: PlausibleCreds,
  siteId: string,
  inicio: string,
  fim: string,
  url: string,
  /** O goal do Plausible. Obrigatório: sem dizer o que é conversão, não há o que medir. */
  metaConversao: string,
): Promise<{ visitas: number; conversoes: number }> {
  const filtroDaPagina = ["is", "event:page", formasDoCaminho(url)];

  const consulta = async (filtros: unknown[]) => {
    const r = await chamar<V2Resposta>(creds, "/api/v2/query", {
      method: "POST",
      body: {
        site_id: siteId,
        metrics: ["visitors"],
        date_range: [inicio, fim],
        filters: filtros,
      },
    });
    if (!r.ok) throw new PlausibleErro(mensagemDoPlausible(r.erro, r.status));
    return Number(r.data.results?.[0]?.metrics?.[0] ?? 0);
  };

  const visitas = await consulta([filtroDaPagina]);
  // Sem visita não há o que contar de conversão, e a segunda chamada só
  // gastaria cota para devolver zero.
  if (visitas === 0) return { visitas: 0, conversoes: 0 };

  const conversoes = await consulta([
    filtroDaPagina,
    ["is", "event:goal", [metaConversao]],
  ]);
  return { visitas, conversoes };
}

/**
 * As metas (goals) configuradas no site, com quantas conversões cada uma teve.
 *
 * Existe para a tela oferecer uma lista em vez de um campo de texto: o nome da
 * meta precisa bater EXATO com o do Plausible, e "Form: Submission" digitado
 * como "Form Submission" devolve zero sem nenhum erro — o mesmo engano calado
 * que a barra final causava no caminho.
 *
 * A janela é dos últimos 30 dias só para ordenar por uso; uma meta sem
 * conversão recente continua existindo e é o caso de um teste que vai começar.
 */
export async function listarMetas(
  creds: PlausibleCreds,
  siteId: string,
): Promise<{ nome: string; conversoes: number }[]> {
  const [inicio, fim] = intervaloDoPeriodo("30d");
  const r = await chamar<V2Resposta>(creds, "/api/v2/query", {
    method: "POST",
    body: {
      site_id: siteId,
      metrics: ["visitors"],
      date_range: [inicio, fim],
      dimensions: ["event:goal"],
    },
  });
  if (!r.ok) throw new PlausibleErro(mensagemDoPlausible(r.erro, r.status));
  return (r.data.results ?? [])
    .map((linha) => ({
      nome: String(linha.dimensions?.[0] ?? ""),
      conversoes: Number(linha.metrics?.[0] ?? 0),
    }))
    .filter((m) => m.nome);
}

// ============================================================
// Story 18.108 — visitantes da LP por dia e do período (Tx Conv. Consolidada)
// ============================================================

/** Visitantes únicos da LP na janela: por dia e do período inteiro. */
export interface VisitantesDaLp {
  apiVersion: "v2" | "v1";
  /** `YYYY-MM-DD` → visitantes únicos do dia. Só os dias com visita. */
  porDia: Map<string, number>;
  /**
   * Visitantes únicos da janela inteira — consulta própria, NUNCA a soma dos
   * dias: a mesma pessoa em dois dias é um visitante do período (AC1).
   */
  periodo: number;
}

/** `time:day` da v2: `{ dimensions: ["2026-12-01"], metrics: [12] }` → mapa. */
export function serieDeVisitantesV2(
  linhas: ReadonlyArray<{ metrics: number[]; dimensions: string[] }>,
): Map<string, number> {
  const porDia = new Map<string, number>();
  for (const linha of linhas) {
    const dia = String(linha.dimensions?.[0] ?? "").slice(0, 10);
    const v = n(linha.metrics?.[0]);
    if (/^\d{4}-\d{2}-\d{2}$/.test(dia) && v > 0) porDia.set(dia, v);
  }
  return porDia;
}

/** `timeseries` da v1: `{ date: "2026-12-01", visitors: 12 }` → mapa (dias zerados ficam fora). */
export function serieDeVisitantesV1(
  linhas: ReadonlyArray<Record<string, unknown>>,
): Map<string, number> {
  const porDia = new Map<string, number>();
  for (const linha of linhas) {
    const dia = String(linha.date ?? "").slice(0, 10);
    const v = n(linha.visitors);
    if (/^\d{4}-\d{2}-\d{2}$/.test(dia) && v > 0) porDia.set(dia, v);
  }
  return porDia;
}

/**
 * Visitantes da LP por dia e do período, com o filtro de página da etapa
 * (`contains event:page`, o mesmo da aba Analytics). Tenta a v2 e cai para a
 * v1 como `montarDashboard`. Falha vira `PlausibleErro` — nunca "0 visitante",
 * que seria indistinguível de um período sem tráfego.
 */
export async function visitantesDaLp(
  creds: PlausibleCreds,
  siteId: string,
  desde: string,
  ate: string,
  pageFilter: string,
): Promise<VisitantesDaLp> {
  const [serie, periodo] = await Promise.all([
    consultarV2(creds, siteId, desde, ate, ["visitors"], ["time:day"], pageFilter),
    consultarV2(creds, siteId, desde, ate, ["visitors"], [], pageFilter),
  ]);
  if (serie.tipo === "erro") throw new PlausibleErro(serie.detalhe);
  if (periodo.tipo === "erro") throw new PlausibleErro(periodo.detalhe);
  if (serie.tipo === "ok" && periodo.tipo === "ok") {
    return {
      apiVersion: "v2",
      porDia: serieDeVisitantesV2(serie.linhas),
      // Linha ausente = período sem tráfego (mesma leitura de `montarDashboard`).
      periodo: n(periodo.linhas[0]?.metrics?.[0] ?? 0),
    };
  }

  // --- v1 (instância antiga) ---
  const [serieV1, agregado] = await Promise.all([
    chamar<{ results?: Array<Record<string, unknown>> }>(
      creds,
      `/api/v1/stats/timeseries?site_id=${encodeURIComponent(siteId)}&period=custom&date=${intervalo(desde, ate)}` +
        `&metrics=visitors&interval=date${filtroV1(pageFilter)}`,
    ),
    consultarV1Agregado(creds, siteId, desde, ate, pageFilter),
  ]);
  if (!serieV1.ok) throw new PlausibleErro(mensagemDoPlausible(serieV1.erro, serieV1.status));
  if (!agregado) {
    throw new PlausibleErro(
      `Nem a API v2 nem a v1 responderam para "${siteId}" — confira o domínio e o acesso da chave a ele.`,
    );
  }
  return {
    apiVersion: "v1",
    porDia: serieDeVisitantesV1(serieV1.data.results ?? []),
    periodo: n(agregado.visitors?.value ?? 0),
  };
}

// ============================================================
// Story 18.110 — visitantes de cada LP da tabela de testes (Tx Conv. Consolidada por LP)
// ============================================================

/** Visitantes únicos por caminho exato e do conjunto dos caminhos. */
export interface VisitantesPorPagina {
  apiVersion: "v2" | "v1";
  /**
   * Caminho pedido (sem barra final) → visitantes únicos da página. Na v1, o
   * caminho que o filtro não expressa exato (`RESERVADO_NO_FILTRO_V1`) fica
   * AUSENTE: não foi contado, o que é diferente de 0 visitante.
   */
  porCaminho: Map<string, number>;
  /**
   * Visitantes únicos do CONJUNTO — consulta própria com a lista inteira, nunca
   * a soma das páginas (AC4). Falha da consulta do conjunto não derruba as
   * linhas: vem como `{ erro }`.
   */
  conjunto: number | { erro: string };
}

/** Breakdown `event:page` da v2: `{ dimensions: ["/a/"], metrics: [visitors] }` → mapa. */
export function paginasDoBreakdownV2(
  linhas: ReadonlyArray<{ metrics: number[]; dimensions: string[] }>,
): Map<string, number> {
  const m = new Map<string, number>();
  for (const linha of linhas) {
    const pagina = String(linha.dimensions?.[0] ?? "");
    if (pagina) m.set(pagina, (m.get(pagina) ?? 0) + n(linha.metrics?.[0]));
  }
  return m;
}

/** Breakdown `event:page` da v1: `{ page: "/a/", visitors: 12 }` → mapa. */
export function paginasDoBreakdownV1(linhas: ReadonlyArray<Record<string, unknown>>): Map<string, number> {
  const m = new Map<string, number>();
  for (const linha of linhas) {
    const pagina = String(linha.page ?? "");
    if (pagina) m.set(pagina, (m.get(pagina) ?? 0) + n(linha.visitors));
  }
  return m;
}

/**
 * Caminho → visitantes, pelo casamento EXATO com as grafias do caminho (com e
 * sem barra final, `formasDoCaminho`). Nunca `contains`: `/captura-a` não leva
 * as visitas de `/captura-ab`, nem as de `/captura-a/#ingresso` (o Plausible
 * grava o fragmento como outra página).
 *
 * As duas grafias somam: o site grava uma só delas (na T0, sempre com barra),
 * então a soma não conta ninguém duas vezes na prática.
 */
export function visitantesDosCaminhos(
  caminhos: readonly string[],
  porPagina: ReadonlyMap<string, number>,
): Map<string, number> {
  const r = new Map<string, number>();
  for (const caminho of caminhos) {
    r.set(caminho, formasDoCaminho(caminho).reduce((soma, forma) => soma + (porPagina.get(forma) ?? 0), 0));
  }
  return r;
}

/** O texto de uma chamada que LANÇOU (timeout, rede), para o `{ erro }` do conjunto. */
function textoDaExcecao(err: unknown): string {
  return err instanceof Error && err.message ? err.message : "o Plausible não respondeu";
}

/**
 * O que o filtro em texto da v1 lê como sintaxe, e não como parte do caminho:
 * `|` (OU), `;` (outro filtro), `*` (curinga, medido na instância), `\` (escape)
 * e os operadores `==`/`!=`. Um caminho com isso poderia contar mais páginas do
 * que a dele, então não vai para a v1. A v2 manda a lista em JSON: lá é literal.
 */
const RESERVADO_NO_FILTRO_V1 = /[|;*\\]|[!=]=/;

/**
 * Visitantes únicos de cada caminho e do conjunto, na janela. Duas consultas
 * com o MESMO filtro (`is event:page` com as grafias de todos os caminhos, lista
 * = OU): o breakdown por `event:page` dá as linhas; a mesma consulta sem
 * dimensão dá o conjunto. v2 com fallback v1 (`event:page==/a|/a/|/b…`, medido
 * na T0: o `|` da v1 casa exato e devolve os mesmos números da v2).
 *
 * Só o breakdown derruba a função. O conjunto que falha, por resposta de erro ou
 * por exceção (timeout, rede), vira `{ erro }` e as linhas ficam (AC4).
 */
export async function visitantesPorPagina(
  creds: PlausibleCreds,
  siteId: string,
  desde: string,
  ate: string,
  caminhos: readonly string[],
): Promise<VisitantesPorPagina> {
  const formas = [...new Set(caminhos.flatMap((c) => formasDoCaminho(c)))];
  const filtros = [["is", "event:page", formas]];
  const [breakdown, conjunto] = await Promise.all([
    consultarV2ComFiltros(creds, siteId, desde, ate, ["visitors"], ["event:page"], filtros),
    consultarV2ComFiltros(creds, siteId, desde, ate, ["visitors"], [], filtros).catch(
      (err: unknown): RespostaV2 => ({ tipo: "erro", detalhe: textoDaExcecao(err) }),
    ),
  ]);
  if (breakdown.tipo === "erro") throw new PlausibleErro(breakdown.detalhe);
  if (breakdown.tipo === "ok") {
    return {
      apiVersion: "v2",
      porCaminho: visitantesDosCaminhos(caminhos, paginasDoBreakdownV2(breakdown.linhas)),
      conjunto:
        conjunto.tipo === "ok"
          ? n(conjunto.linhas[0]?.metrics?.[0] ?? 0)
          : { erro: conjunto.tipo === "erro" ? conjunto.detalhe : "A API v2 do Plausible não respondeu ao conjunto." },
    };
  }

  // --- v1 (instância antiga) ---
  const contaveis = caminhos.filter((c) => !RESERVADO_NO_FILTRO_V1.test(c));
  const foraDaV1 = caminhos.filter((c) => RESERVADO_NO_FILTRO_V1.test(c));
  // Sem uma das LPs o conjunto sairia menor que o real, e a taxa do Total, maior.
  const erroForaDaV1 =
    foraDaV1.length > 0
      ? { erro: `a API v1 do Plausible não filtra pelo caminho exato de ${foraDaV1.join(", ")}` }
      : null;
  if (erroForaDaV1 && contaveis.length === 0) {
    return { apiVersion: "v1", porCaminho: new Map(), conjunto: erroForaDaV1 };
  }
  const formasV1 = [...new Set(contaveis.flatMap((c) => formasDoCaminho(c)))];
  const filtroV1Lista = `&filters=${encodeURIComponent(`event:page==${formasV1.join("|")}`)}`;
  const base = `site_id=${encodeURIComponent(siteId)}&period=custom&date=${intervalo(desde, ate)}`;
  const consultarConjuntoV1 = async (): Promise<VisitantesPorPagina["conjunto"]> => {
    try {
      const r = await chamar<{ results?: Record<string, { value: number }> }>(
        creds,
        `/api/v1/stats/aggregate?${base}&metrics=visitors${filtroV1Lista}`,
      );
      return r.ok ? n(r.data.results?.visitors?.value ?? 0) : { erro: mensagemDoPlausible(r.erro, r.status) };
    } catch (err) {
      return { erro: textoDaExcecao(err) };
    }
  };
  const [breakdownV1, conjuntoV1] = await Promise.all([
    chamar<{ results?: Array<Record<string, unknown>> }>(
      creds,
      `/api/v1/stats/breakdown?${base}&property=event:page&metrics=visitors&limit=${Math.max(100, formasV1.length)}${filtroV1Lista}`,
    ),
    erroForaDaV1 ?? consultarConjuntoV1(),
  ]);
  if (!breakdownV1.ok) throw new PlausibleErro(mensagemDoPlausible(breakdownV1.erro, breakdownV1.status));
  return {
    apiVersion: "v1",
    porCaminho: visitantesDosCaminhos(contaveis, paginasDoBreakdownV1(breakdownV1.data.results ?? [])),
    conjunto: conjuntoV1,
  };
}
