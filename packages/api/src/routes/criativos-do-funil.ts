/**
 * Story 18.113 — `GET /api/projects/:projectId/funnels/:funnelId/criativos`
 *
 * A seção "Criativos do funil": cada criativo do lançamento, do lead à venda,
 * somado em todas as etapas. A conta mora em `utils/criativos-do-funil.ts`;
 * esta rota só busca, recorta pela janela, compacta e guarda.
 *
 * Desenho do @architect (story, "Decisão de arquitetura"):
 * - A-1: gasto por anúncio e por dia do BANCO (`meta_ad_insights_daily`), nunca
 *   da Meta ao vivo; o imposto sai por dia na conta pura.
 * - A-2: o primeiro dia com gasto ("Lançamento inteiro") por
 *   `getCampaignDailySpendFromDb`, também só banco.
 * - A-3: planilha de leads ou de vendas que falha derruba a resposta (cache
 *   vencido, ou 503 `falha_leitura`); pesquisa que falha só tira a faixa.
 * - A-5: `fontesDeVendaDaEtapa` UMA vez por etapa, papel pelo tipo da etapa.
 * - Leituras externas com no máximo 4 ao mesmo tempo e 30 s de orçamento; passou,
 *   a conta segue em segundo plano e grava o cache (503 `calculando`).
 * - Cache `criativos-do-funil` de 2 h, chave com a janela já resolvida.
 *
 * Respostas do @po às questões da fatia API (story, "Validação do PO"):
 * - Q1: lead pago que não é da Meta (`google-ads`) sai da seção; só a contagem
 *   de pessoas vai para `avisos.leadsDeOutrasOrigensPagas`.
 * - Q3: da fonte Kiwify, só a venda paga entra (o reembolso sai). A planilha
 *   segue a leitura de `creative-sales-metrics.ts`, sem coluna de status.
 * - Q4: o `semEmail` da fonte Kiwify soma em `avisos.vendasSemEmail`.
 * - Q5: planilha de leads sem `utm_source` mapeado → `avisos.planilhasSemUtmSource`.
 *
 * Nenhum e-mail, telefone ou nome de pessoa sai daqui nem vai para o cache.
 */
import { z } from "zod";
import { and, asc, eq, inArray } from "drizzle-orm";
import fp from "fastify-plugin";
import {
  ehCaptacaoPaga,
  ehOrigemMetaDeLead,
  ehOrigemPagaDeLead,
  inicioDaJanela,
  shiftDayKey,
  type CriativosDoFunilResposta,
  type EtapaDoAviso,
  type JanelaDosCriativosDoFunil,
  type MotivoDosCriativosDoFunil,
} from "@loyola-x/shared";
import { funnels, funnelStages, publicMetricsCache, stageSalesSpreadsheets } from "../db/schema.js";
import { readSheetData } from "../services/google-sheets.js";
import { carregarGastoPorAnuncioEDia } from "../services/meta-ad-daily.js";
import { getCampaignDailySpendFromDb } from "../services/meta-db-source.js";
import { getProjectMetaFreshness } from "../services/meta-sync-state.js";
import { getAllMetaAccountsForProject } from "../services/traffic-analytics.js";
import { fontesDeVendaDaEtapa, type FonteDeVendas } from "../services/kiwify-vendas-cache.js";
import { classifyRefundStatus, isRevenueBucket } from "../services/sales-status.js";
import { respostasComFaixaDaEtapa, type RespostasComFaixaDaEtapa } from "./lead-scoring.js";
import {
  CRIATIVOS_DO_FUNIL_SCOPE,
  TTL_DO_CACHE_CRIATIVOS_DO_FUNIL_MS,
  chaveDoCacheCriativosDoFunil,
} from "../utils/cache-dos-criativos-do-funil.js";
import { chaveDeRetryDaVenda, valorDaLinhaDeVenda } from "../utils/creative-sales-metrics.js";
import {
  contarCriativosDoFunil,
  type CadastroDoFunil,
  type PesquisaDaEtapa,
  type VendaDoFunil,
} from "../utils/criativos-do-funil.js";
import { recortarLinhasEntre } from "../utils/janela-das-linhas.js";
import { comOrcamento, OrcamentoEstourado } from "../utils/orcamento-de-tempo.js";
import {
  CAMPOS_DE_LEADS_DA_API,
  buscarPlanilhasDeLeads,
  unirPlanilhasDeLeadsLidas,
  type PlanilhaDeLeads,
} from "../utils/planilhas-de-leads.js";
import { businessToday, saleDayKey } from "../utils/sale-date.js";
import { utmContentEfetivo } from "../utils/utm-value.js";

/** Orçamento das leituras externas (planilhas e pesquisas). */
export const ORCAMENTO_DOS_CRIATIVOS_DO_FUNIL_MS = 30_000;
/** No máximo 4 leituras externas ao mesmo tempo: a quota do Sheets é da conta de serviço. */
export const LEITURAS_AO_MESMO_TEMPO = 4;
/** O "Lançamento inteiro" procura o primeiro gasto em até 730 dias (`meta-ads-comparison.ts`). */
const DIAS_DO_LANCAMENTO_INTEIRO = 730;
/** Espaço de índice por planilha dentro da etapa (a ordem da união, depois a linha). */
const LINHAS_POR_PLANILHA = 10_000_000;

const paramsSchema = z.object({
  projectId: z.string().uuid(),
  funnelId: z.string().uuid(),
});

const querySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).optional(),
  periodo: z.literal("lancamento").optional(),
  refresh: z.enum(["0", "1", "true", "false"]).optional(),
});

/** Uma planilha de leads ou de vendas que não pôde ser lida (A-3). */
class FalhaDeLeitura extends Error {
  constructor(
    readonly etapa: string,
    readonly causa: unknown,
  ) {
    super(`falha lendo as planilhas da etapa ${etapa}`);
    this.name = "FalhaDeLeitura";
  }
}

/** Roda as tarefas com no máximo `limite` ao mesmo tempo, na ordem. Nunca rejeita. */
async function executarComLimite<T>(
  tarefas: readonly (() => Promise<T>)[],
  limite: number,
): Promise<PromiseSettledResult<T>[]> {
  const resultados: PromiseSettledResult<T>[] = new Array(tarefas.length);
  let proxima = 0;
  const trabalhador = async () => {
    while (proxima < tarefas.length) {
      const i = proxima++;
      try {
        resultados[i] = { status: "fulfilled", value: await tarefas[i]() };
      } catch (reason) {
        resultados[i] = { status: "rejected", reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limite, tarefas.length) }, trabalhador));
  return resultados;
}

/** O `findCol` de `creative-revenue.ts`: cabeçalho igual, sem caixa nem espaços nas pontas. */
function findCol(headers: readonly string[], name: string | undefined): number {
  if (!name) return -1;
  const alvo = name.trim().toLowerCase();
  return headers.findIndex((h) => (h ?? "").trim().toLowerCase() === alvo);
}

type Payload = Omit<CriativosDoFunilResposta, "_cache">;

function respostaVazia(
  janela: JanelaDosCriativosDoFunil,
  primeiroDiaComGasto: string | null,
  motivo: MotivoDosCriativosDoFunil,
  metaAtualizadoEm: string | null,
): CriativosDoFunilResposta {
  return {
    janela,
    primeiroDiaComGasto,
    motivo,
    linhas: [],
    naoIdentificado: { leads: 0, leadsComFaixa: 0, leadsAB: 0, vendas: 0, faturamento: null },
    total: { investimento: 0, leads: 0, leadsComFaixa: 0, leadsAB: 0, vendas: 0, faturamento: null },
    conciliacao: { gastoDasCampanhas: 0, gastoDosAnuncios: 0, diferenca: 0, fecha: true },
    fontes: { temLeadScoring: false, temVendas: false },
    avisos: {
      etapasSemPlanilhaDeLeads: [],
      etapasComFalhaNaPesquisa: [],
      planilhasSemColunaDeData: [],
      vendasSemEmail: 0,
      linhasSemData: 0,
      leadsDeOutrasOrigensPagas: 0,
      planilhasSemUtmSource: [],
    },
    metaAtualizadoEm,
    _cache: { hit: false, computedAt: new Date().toISOString() },
  };
}

interface OpcoesDaRota {
  /** Só para o teste: o orçamento das leituras externas. */
  orcamentoMs?: number;
}

export default fp(async function criativosDoFunilRoutes(fastify, opts: OpcoesDaRota) {
  const orcamentoMs = opts.orcamentoMs ?? ORCAMENTO_DOS_CRIATIVOS_DO_FUNIL_MS;
  /** A conta em andamento por chave de cache: o segundo pedido espera a mesma. */
  const emAndamento = new Map<string, Promise<Payload>>();

  fastify.get("/api/projects/:projectId/funnels/:funnelId/criativos", async (request, reply) => {
    // AC12: o convidado não lê as planilhas, então também não lê a conta feita sobre elas.
    if (request.userRole === "guest") return reply.code(403).send({ error: "Acesso negado" });
    const params = paramsSchema.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });
    const query = querySchema.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: "Parâmetros inválidos" });
    if (query.data.days !== undefined && query.data.periodo) {
      return reply.code(400).send({ error: "Use `days` ou `periodo=lancamento`, não os dois" });
    }
    const { projectId, funnelId } = params.data;
    const refresh = query.data.refresh === "1" || query.data.refresh === "true";

    const [funil] = await fastify.db
      .select({ id: funnels.id, name: funnels.name, type: funnels.type, campaigns: funnels.campaigns })
      .from(funnels)
      .where(and(eq(funnels.id, funnelId), eq(funnels.projectId, projectId)))
      .limit(1);
    if (!funil) return reply.code(404).send({ error: "Funil não encontrado" });
    if (funil.type !== "launch") {
      return reply.code(400).send({ error: "A seção Criativos existe só no funil de lançamento" });
    }

    const etapas = (
      await fastify.db
        .select({
          id: funnelStages.id,
          name: funnelStages.name,
          stageType: funnelStages.stageType,
          campaigns: funnelStages.campaigns,
        })
        .from(funnelStages)
        .where(eq(funnelStages.funnelId, funnelId))
        .orderBy(asc(funnelStages.sortOrder), asc(funnelStages.createdAt))
    ).map((e, ordem) => ({ ...e, ordem }));

    // AC2: a união sem repetição de `funnel.campaigns` e das campanhas de TODAS as
    // etapas — a regra de `selectedAnywhere` (`routes/funnels.ts`).
    const campanhas = [
      ...new Set(
        [...(funil.campaigns ?? []), ...etapas.flatMap((e) => e.campaigns ?? [])]
          .map((c) => String(c?.id ?? "").trim())
          .filter(Boolean),
      ),
    ];

    const hoje = businessToday();
    const preset = query.data.periodo ? ("lancamento" as const) : ("dias" as const);
    const days = preset === "dias" ? (query.data.days ?? 30) : null;
    const janelaDosDias = (inicio: string | null): JanelaDosCriativosDoFunil => ({ preset, days, inicio, fim: hoje });

    // AC11 motivo 3. Sai ANTES de qualquer leitura: com a lista vazia,
    // `getCampaignDailySpendFromDb` tiraria o filtro e somaria o projeto inteiro.
    if (campanhas.length === 0) {
      return respostaVazia(janelaDosDias(days ? inicioDaJanela(days, hoje) : null), null, "sem_campanhas", null);
    }
    // AC11 motivo 4: sem chamada ao vivo, o "erro da Meta" é o projeto sem conta.
    const contas = await getAllMetaAccountsForProject(fastify.db, projectId);
    if (contas.length === 0) {
      return respostaVazia(janelaDosDias(days ? inicioDaJanela(days, hoje) : null), null, "sem_conta_meta", null);
    }

    const [serieDasCampanhas, frescor] = await Promise.all([
      getCampaignDailySpendFromDb(
        fastify.db,
        projectId,
        shiftDayKey(hoje, -(DIAS_DO_LANCAMENTO_INTEIRO - 1)),
        hoje,
        campanhas,
      ),
      getProjectMetaFreshness(fastify.db, projectId),
    ]);
    const metaAtualizadoEm = frescor.lastSyncedAt;
    let primeiroDiaComGasto: string | null = null;
    for (const d of serieDasCampanhas) {
      if (Number(d.spend) > 0 && (primeiroDiaComGasto === null || d.dateStart < primeiroDiaComGasto)) {
        primeiroDiaComGasto = d.dateStart;
      }
    }

    const inicio = days ? inicioDaJanela(days, hoje) : primeiroDiaComGasto;
    const janela = janelaDosDias(inicio);
    if (!inicio) return respostaVazia(janela, null, "sem_gasto", metaAtualizadoEm);

    // ── Cache (a janela já resolvida entra na chave) ──────────
    // REL-001: o preset e o `days` entram na chave — e, com ela, na conta em andamento.
    const chave = chaveDoCacheCriativosDoFunil(funnelId, { preset, days, inicio, fim: hoje });
    let vencido: { payload: unknown; computedAt: Date } | null = null;
    const [guardado] = await fastify.db
      .select({ payload: publicMetricsCache.payload, computedAt: publicMetricsCache.computedAt })
      .from(publicMetricsCache)
      .where(
        and(
          eq(publicMetricsCache.projectId, projectId),
          eq(publicMetricsCache.scope, CRIATIVOS_DO_FUNIL_SCOPE),
          eq(publicMetricsCache.key, chave),
        ),
      )
      .limit(1);
    if (guardado) {
      vencido = { payload: guardado.payload, computedAt: guardado.computedAt };
      const idade = Date.now() - new Date(guardado.computedAt).getTime();
      if (!refresh && idade < TTL_DO_CACHE_CRIATIVOS_DO_FUNIL_MS) {
        return {
          ...(guardado.payload as Payload),
          _cache: { hit: true, computedAt: new Date(guardado.computedAt).toISOString() },
        };
      }
    }

    // ── A conta ───────────────────────────────────────────────
    const calcular = async (): Promise<Payload> => {
      const log = (dados: Record<string, unknown>) => fastify.log.info({ rota: "criativos-do-funil", funnelId, ...dados });

      // Primeiro o banco, em paralelo.
      const idsDasEtapas = etapas.map((e) => e.id);
      const etapasDeLeads = etapas.filter((e) => e.stageType === "free" || e.stageType === "application");
      const [gasto, planilhasDeVenda, planilhasDeLeads] = await Promise.all([
        carregarGastoPorAnuncioEDia(fastify.db, { projectId, campaignIds: campanhas, from: inicio, to: hoje }),
        idsDasEtapas.length === 0
          ? Promise.resolve([] as (typeof stageSalesSpreadsheets.$inferSelect)[])
          : fastify.db
              .select()
              .from(stageSalesSpreadsheets)
              .where(
                and(
                  inArray(stageSalesSpreadsheets.stageId, idsDasEtapas),
                  // AC5 / R-1: só ingresso e produto principal (`sales`, `tmb` e `event_sales` ficam fora).
                  inArray(stageSalesSpreadsheets.subtype, ["capture", "main_product"]),
                ),
              ),
        Promise.all(etapasDeLeads.map((e) => buscarPlanilhasDeLeads(fastify.db, e.id))),
      ]);

      // A-5: UMA chamada por etapa; o papel sai do tipo da etapa (Paga = ingresso).
      const fontesPorEtapa = await Promise.all(
        etapas.map(async (etapa) => {
          try {
            return await fontesDeVendaDaEtapa(
              fastify.db,
              projectId,
              etapa.id,
              planilhasDeVenda.filter((p) => p.stageId === etapa.id) as FonteDeVendas[],
              ehCaptacaoPaga(etapa.stageType) ? "capture" : "main_product",
            );
          } catch (err) {
            throw new FalhaDeLeitura(etapa.name, err);
          }
        }),
      );

      const avisos: Payload["avisos"] = {
        etapasSemPlanilhaDeLeads: [],
        etapasComFalhaNaPesquisa: [],
        planilhasSemColunaDeData: [],
        vendasSemEmail: 0,
        linhasSemData: 0,
        leadsDeOutrasOrigensPagas: 0,
        planilhasSemUtmSource: [],
      };
      const etapasSemLeads: EtapaDoAviso[] = [];
      etapasDeLeads.forEach((e, i) => {
        if (planilhasDeLeads[i].length === 0) etapasSemLeads.push({ id: e.id, nome: e.name });
      });
      avisos.etapasSemPlanilhaDeLeads = etapasSemLeads;

      // Depois, as leituras externas, no máximo 4 ao mesmo tempo, cada uma
      // compactada na hora (as linhas brutas não passam daqui).
      type Leitura =
        | { tipo: "leads"; etapa: string; cadastros: CadastroDoFunil[]; outros: { email: string; telefone: string }[] }
        | { tipo: "vendas"; etapa: string; vendas: VendaDoFunil[] }
        | { tipo: "pesquisa"; etapa: { id: string; nome: string; ordem: number }; leitura: RespostasComFaixaDaEtapa };
      const tarefas: { etapa: string; tipo: Leitura["tipo"]; rodar: () => Promise<Leitura> }[] = [];

      const recortar = (rows: string[][], iData: number, rotulo: string) => {
        const recorte = recortarLinhasEntre(rows, iData, inicio, hoje);
        if (!recorte.aplicada) avisos.planilhasSemColunaDeData.push(rotulo);
        avisos.linhasSemData += recorte.semData;
        return recorte.linhas;
      };

      etapasDeLeads.forEach((etapa, i) => {
        planilhasDeLeads[i].forEach((planilha: PlanilhaDeLeads, indiceDaPlanilha) => {
          tarefas.push({
            etapa: etapa.name,
            tipo: "leads",
            rodar: async () => {
              const t0 = Date.now();
              const dados = await readSheetData(planilha.spreadsheetId, planilha.sheetName);
              // O mesmo pedido de campos da rota `faixas-por-dia` (com o telefone).
              const unida = unirPlanilhasDeLeadsLidas([{ planilha, dados }], [...CAMPOS_DE_LEADS_DA_API, { campo: "phone" }]);
              const col = (campo: string) => unida.headers.indexOf(campo);
              const [iData, iEmail, iTel, iOrigem, iConteudo] = ["date", "email", "phone", "utm_source", "utm_content"].map(col);
              const celula = (row: string[], c: number) => (c >= 0 ? (row[c] ?? "").trim() : "");
              const cadastros: CadastroDoFunil[] = [];
              const outros: { email: string; telefone: string }[] = [];
              // 18.89: sem a coluna de origem nenhum lead é pago (a regra do Top Criativos).
              if (iOrigem >= 0) {
                recortar(unida.rows, iData, planilha.label).forEach((row, j) => {
                  if (!ehOrigemPagaDeLead(row[iOrigem])) return;
                  // Q1: a seção é só Meta. O lead pago de outra origem não é cadastro aqui.
                  if (!ehOrigemMetaDeLead(row[iOrigem])) {
                    outros.push({ email: celula(row, iEmail), telefone: celula(row, iTel) });
                    return;
                  }
                  cadastros.push({
                    etapaId: etapa.id,
                    ordemDaEtapa: etapa.ordem,
                    ordemNaEtapa: indiceDaPlanilha * LINHAS_POR_PLANILHA + j,
                    dia: iData >= 0 ? saleDayKey(row[iData]) : null,
                    email: celula(row, iEmail),
                    telefone: celula(row, iTel),
                    conteudo: utmContentEfetivo(celula(row, iConteudo)),
                  });
                });
              } else {
                // Q5: nunca zero calado — a planilha sem origem entra no aviso.
                avisos.planilhasSemUtmSource.push(planilha.label);
                recortar(unida.rows, iData, planilha.label);
              }
              log({ etapa: etapa.name, fonte: planilha.label, linhas: unida.rows.length, ms: Date.now() - t0 });
              return { tipo: "leads", etapa: etapa.name, cadastros, outros };
            },
          });
        });
      });

      etapas.forEach((etapa, e) => {
        fontesPorEtapa[e].forEach((fonte, indiceDaFonte) => {
          tarefas.push({
            etapa: etapa.name,
            tipo: "vendas",
            rodar: async () => {
              const t0 = Date.now();
              const dados = fonte.dados ?? (await readSheetData(fonte.spreadsheetId, fonte.sheetName));
              const mapa = (fonte.columnMapping ?? {}) as Record<string, string | undefined>;
              const h = dados.headers ?? [];
              const idx = {
                email: findCol(h, mapa.email),
                bruto: findCol(h, mapa.valorBruto),
                liquido: findCol(h, mapa.valorLiquido),
                tx: findCol(h, mapa.transactionId),
                product: findCol(h, mapa.productName),
                data: findCol(h, mapa.dataVenda),
                conteudo: findCol(h, mapa.utm_content),
                status: findCol(h, mapa.status),
              };
              const ehIngresso = ehCaptacaoPaga(etapa.stageType) && fonte.subtype === "capture";
              const rotulo = fonte.dados ? `Kiwify (${etapa.name})` : `${fonte.spreadsheetName} › ${fonte.sheetName}`;
              // Q3: da Kiwify só a venda paga entra — o reembolso (e o estorno) sai. A
              // fonte já tirou recusada e aguardando pagamento (`naoSaoVenda`).
              const ehVendaPaga = (row: string[]) =>
                !fonte.dados || idx.status < 0 || isRevenueBucket(classifyRefundStatus(row[idx.status], true));
              const vendas: VendaDoFunil[] = recortar(dados.rows ?? [], idx.data, rotulo).flatMap((row, j) => {
                if (!ehVendaPaga(row)) return [];
                const retry = chaveDeRetryDaVenda(row, idx, j);
                return [{
                  etapaId: etapa.id,
                  ordemDaEtapa: etapa.ordem,
                  ordemNaEtapa: indiceDaFonte * LINHAS_POR_PLANILHA + j,
                  dia: idx.data >= 0 ? saleDayKey(row[idx.data]) : null,
                  email: idx.email >= 0 ? (row[idx.email] ?? "") : "",
                  valor: valorDaLinhaDeVenda(row, idx),
                  // A transação vale no funil inteiro (A-5); a linha, só na fonte dela.
                  chaveDeRetry: retry.startsWith("tx|") ? retry : `${fonte.id}|${retry}`,
                  conteudo: idx.conteudo >= 0 ? utmContentEfetivo(row[idx.conteudo] ?? "") : "",
                  ehIngressoDaPaga: ehIngresso,
                }];
              });
              log({ etapa: etapa.name, fonte: rotulo, linhas: dados.rows?.length ?? 0, ms: Date.now() - t0 });
              return { tipo: "vendas", etapa: etapa.name, vendas };
            },
          });
        });
      });

      for (const etapa of etapas) {
        if (etapa.stageType !== "free" && etapa.stageType !== "application" && !ehCaptacaoPaga(etapa.stageType)) continue;
        tarefas.push({
          etapa: etapa.name,
          tipo: "pesquisa",
          rodar: async () => {
            const t0 = Date.now();
            const leitura = await respostasComFaixaDaEtapa(fastify.db, etapa.id, projectId).catch(
              (erro: unknown): RespostasComFaixaDaEtapa => ({ configurado: true, erro }),
            );
            log({ etapa: etapa.name, fonte: "pesquisa", linhas: "respostas" in leitura ? leitura.respostas.length : 0, ms: Date.now() - t0 });
            return { tipo: "pesquisa", etapa: { id: etapa.id, nome: etapa.name, ordem: etapa.ordem }, leitura };
          },
        });
      }

      const resultados = await executarComLimite(
        tarefas.map((t) => t.rodar),
        LEITURAS_AO_MESMO_TEMPO,
      );

      const cadastros: CadastroDoFunil[] = [];
      const leadsDeOutrasOrigens: { email: string; telefone: string }[] = [];
      const vendas: VendaDoFunil[] = [];
      const pesquisas: PesquisaDaEtapa[] = [];
      let temLeadScoring = false;
      for (let i = 0; i < resultados.length; i++) {
        const r = resultados[i];
        if (r.status === "rejected") {
          // A-3: leads e vendas decidem o primeiro cadastro de outras pessoas — nunca número parcial.
          throw new FalhaDeLeitura(tarefas[i].etapa, r.reason);
        }
        const v = r.value;
        if (v.tipo === "leads") {
          cadastros.push(...v.cadastros);
          leadsDeOutrasOrigens.push(...v.outros);
        } else if (v.tipo === "vendas") vendas.push(...v.vendas);
        else if (v.leitura.configurado) {
          temLeadScoring = true;
          if ("erro" in v.leitura) {
            fastify.log.warn({ err: v.leitura.erro, stageId: v.etapa.id }, "criativos-do-funil: falha lendo a pesquisa — faixas em \"—\"");
            avisos.etapasComFalhaNaPesquisa.push({ id: v.etapa.id, nome: v.etapa.nome });
          } else {
            pesquisas.push({ etapaId: v.etapa.id, ordemDaEtapa: v.etapa.ordem, respostas: v.leitura.respostas });
          }
        }
      }

      const temVendas = fontesPorEtapa.some((f) => f.length > 0);
      const temListaDeLeads =
        etapasDeLeads.some((_, i) => planilhasDeLeads[i].length > 0) ||
        etapas.some((e, i) => ehCaptacaoPaga(e.stageType) && fontesPorEtapa[i].some((f) => f.subtype === "capture"));

      const conta = contarCriativosDoFunil({
        gasto,
        gastoDasCampanhasPorDia: serieDasCampanhas
          .filter((d) => d.dateStart >= inicio && d.dateStart <= hoje)
          .map((d) => ({ dia: d.dateStart, spend: Number(d.spend) || 0 })),
        cadastros,
        vendas,
        temVendas,
        pesquisas,
        pesquisaFalhou: avisos.etapasComFalhaNaPesquisa.length > 0,
        leadsDeOutrasOrigens,
      });
      // Q4: a venda da Kiwify sem e-mail é descartada pela fonte (`semEmail`), antes
      // de chegar às linhas — soma aqui, junto com as da planilha.
      const semEmailDaKiwify = fontesPorEtapa.flat().reduce((s, f) => s + (f.semEmail ?? 0), 0);
      avisos.vendasSemEmail = conta.vendasSemEmail + semEmailDaKiwify;
      avisos.leadsDeOutrasOrigensPagas = conta.leadsDeOutrasOrigensPagas;
      if (!conta.conciliacao.fecha) {
        fastify.log.warn(
          { funnelId, inicio, fim: hoje, ...conta.conciliacao },
          "criativos-do-funil: o gasto por anúncio não fecha com o das campanhas",
        );
      }

      const payload: Payload = {
        janela,
        primeiroDiaComGasto,
        motivo: temListaDeLeads ? null : "sem_leads",
        linhas: conta.linhas,
        naoIdentificado: conta.naoIdentificado,
        total: conta.total,
        conciliacao: conta.conciliacao,
        fontes: { temLeadScoring, temVendas },
        avisos,
        metaAtualizadoEm,
      };

      // Só o payload final (somas) vai para o cache. Sem esperar a escrita.
      const agora = new Date();
      void fastify.db
        .insert(publicMetricsCache)
        .values({ projectId, scope: CRIATIVOS_DO_FUNIL_SCOPE, key: chave, payload, computedAt: agora })
        .onConflictDoUpdate({
          target: [publicMetricsCache.projectId, publicMetricsCache.scope, publicMetricsCache.key],
          set: { payload, computedAt: agora },
        })
        .catch((err: unknown) => fastify.log.error({ err }, "criativos-do-funil: falha ao gravar o cache"));
      return payload;
    };

    let conta = emAndamento.get(chave);
    if (!conta) {
      conta = calcular();
      emAndamento.set(chave, conta);
      // Segue mesmo depois do orçamento (grava o cache); a falha em segundo plano vai só para o log.
      conta
        .finally(() => emAndamento.delete(chave))
        .catch((err: unknown) => fastify.log.warn({ err }, "criativos-do-funil: a conta falhou"));
    }

    const servirVencido = () => ({
      ...(vencido!.payload as Payload),
      _cache: { hit: true, stale: true, computedAt: new Date(vencido!.computedAt).toISOString() },
    });

    try {
      const payload = await comOrcamento(conta, orcamentoMs);
      return { ...payload, _cache: { hit: false, computedAt: new Date().toISOString() } };
    } catch (err) {
      if (vencido) {
        fastify.log.warn({ err }, "criativos-do-funil: servindo o cache vencido");
        return servirVencido();
      }
      if (err instanceof OrcamentoEstourado) {
        return reply.code(503).send({ error: "A conta ainda está sendo feita. Tente de novo em instantes.", motivo: "calculando" });
      }
      if (err instanceof FalhaDeLeitura) {
        fastify.log.warn({ err: err.causa, etapa: err.etapa }, "criativos-do-funil: falha de leitura");
        return reply.code(503).send({
          error: `Não foi possível ler as planilhas da etapa ${err.etapa}.`,
          motivo: "falha_leitura",
          fonte: err.etapa,
        });
      }
      throw err;
    }
  });
});
