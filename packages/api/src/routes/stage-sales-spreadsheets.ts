import { z } from "zod";
import { eq, and } from "drizzle-orm";
import fp from "fastify-plugin";
import {
  stageSalesSpreadsheets,
  funnelStages,
  funnels,
  projects,
  projectMembers,
} from "../db/schema.js";
import { readSheetData, clearSheetDataCache } from "../services/google-sheets.js";
import { esquecerCreativePerformanceDaEtapa } from "../utils/cache-da-creative-performance.js";
import { esquecerCriativosDoFunil } from "../utils/cache-dos-criativos-do-funil.js";

// ============================================================
// SCHEMAS
// ============================================================

const paramsSchema = z.object({
  projectId: z.string().uuid(),
  funnelId: z.string().uuid(),
  stageId: z.string().uuid(),
});

const saleColumnMappingSchema = z.object({
  // Story 19.10: email opcional aqui — exigência é validada por subtype no
  // createSchema.superRefine (obrigatório p/ checkout, dispensado p/ evento).
  email: z.string().min(1).optional(),
  /** Story 28.4 */
  transactionId: z.string().optional(),
  /** Story 19.9 ext: nome do cliente e do produto pra exibir na tabela unificada */
  customerName: z.string().optional(),
  productName: z.string().optional(),
  valorBruto: z.string().optional(),
  valorLiquido: z.string().optional(),
  formaPagamento: z.string().optional(),
  canalOrigem: z.string().optional(),
  dataVenda: z.string().optional(),
  status: z.string().optional(),
  utm_source: z.string().optional(),
  utm_medium: z.string().optional(),
  utm_campaign: z.string().optional(),
  utm_content: z.string().optional(),
  utm_term: z.string().optional(),
  // Story 19.10 — campos da planilha de Evento Presencial
  closer: z.string().optional(),
  telefone: z.string().optional(),
  caixa: z.string().optional(),
  negociacao: z.string().optional(),
});

const createSchema = z
  .object({
    subtype: z.enum(["capture", "main_product", "sales", "tmb", "event_sales"]),
    spreadsheetId: z.string().min(1),
    spreadsheetName: z.string().min(1),
    sheetName: z.string().min(1),
    columnMapping: saleColumnMappingSchema,
    // Story 18.51a: productNames marcados como order bump. Opcional (default []).
    orderBumpProducts: z.array(z.string()).optional(),
    /**
     * Story 18.69 — `produto → tipo`. Substitui conceitualmente a lista acima,
     * que só sabia dizer "é bump ou não é" e por isso não expressava o COMBO.
     * As duas coexistem: onde houver mapa ele manda.
     */
    productTypes: z.record(z.string(), z.enum(["ingresso","principal","order_bump","combo","upsell"])).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.subtype === "event_sales") {
      // Story 19.10: planilha de evento não exige email; exige nome.
      if (!data.columnMapping.customerName) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["columnMapping", "customerName"], message: "Mapeie a coluna de Nome" });
      }
    } else if (!data.columnMapping.email) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["columnMapping", "email"], message: "Mapeie a coluna de Email" });
    }
    // Valor é exigido de TODA fonte de venda, não só da de evento.
    //
    // Fonte salva sem coluna de valor é aceita em silêncio e some: o painel
    // mostra R$ 0, o gráfico diário mostra R$ 0 e o aviso de venda diz
    // "R$ 0,00" — nenhum dos três diz que falta mapear. Foi o que aconteceu na
    // Captação Paga do dg-pg06 em 2/dez/2026, e só apareceu quando alguém
    // estranhou a notificação. As 36 fontes em produção já têm a coluna, então
    // a exigência não quebra nenhuma edição existente.
    if (!data.columnMapping.valorBruto) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["columnMapping", "valorBruto"], message: "Mapeie a coluna de Valor" });
    }
  });

const deleteParamsSchema = paramsSchema.extend({
  subtype: z.enum(["capture", "main_product", "sales", "tmb", "event_sales"]),
});

// ============================================================
// SHAPE
// ============================================================

function shapeRow(row: typeof stageSalesSpreadsheets.$inferSelect) {
  return {
    id: row.id,
    stageId: row.stageId,
    subtype: row.subtype as "capture" | "main_product" | "sales" | "tmb" | "event_sales",
    spreadsheetId: row.spreadsheetId,
    spreadsheetName: row.spreadsheetName,
    sheetName: row.sheetName,
    columnMapping: row.columnMapping as {
      email?: string;
      customerName?: string;
      productName?: string;
      valorBruto?: string;
      valorLiquido?: string;
      formaPagamento?: string;
      canalOrigem?: string;
      dataVenda?: string;
      status?: string;
      utm_source?: string;
      utm_medium?: string;
      utm_campaign?: string;
      utm_content?: string;
      utm_term?: string;
      closer?: string;
      telefone?: string;
      caixa?: string;
      negociacao?: string;
    },
    // Story 18.51a: order bumps marcados (productNames). Default [] p/ linhas
    // antigas sem a coluna preenchida.
    orderBumpProducts: (row.orderBumpProducts as string[] | null) ?? [],
    productTypes: (row.productTypes as Record<string, string> | null) ?? {},
    createdAt: row.createdAt.toISOString(),
  };
}

// ============================================================
// ROUTES
// ============================================================

export default fp(async function stageSalesSpreadsheetsRoutes(fastify) {
  async function getProjectAccess(projectId: string, userId: string, userRole: string) {
    if (userRole === "guest") {
      const [member] = await fastify.db
        .select({ projectId: projectMembers.projectId })
        .from(projectMembers)
        .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)))
        .limit(1);
      if (!member) return null;
    }
    const [project] = await fastify.db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);
    return project ?? null;
  }

  async function getStage(stageId: string, funnelId: string, projectId: string) {
    const [stage] = await fastify.db
      .select({ id: funnelStages.id, stageType: funnelStages.stageType })
      .from(funnelStages)
      .innerJoin(funnels, eq(funnels.id, funnelStages.funnelId))
      .where(
        and(
          eq(funnelStages.id, stageId),
          eq(funnelStages.funnelId, funnelId),
          eq(funnels.projectId, projectId)
        )
      )
      .limit(1);
    return stage ?? null;
  }

  // GET /api/projects/:projectId/funnels/:funnelId/stages/:stageId/sales-spreadsheets
  fastify.get(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/sales-spreadsheets",
    async (request, reply) => {
      const params = paramsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const project = await getProjectAccess(params.data.projectId, request.userId, request.userRole);
      if (!project) return reply.code(404).send({ error: "Projeto não encontrado" });

      const stage = await getStage(params.data.stageId, params.data.funnelId, params.data.projectId);
      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      const rows = await fastify.db
        .select()
        .from(stageSalesSpreadsheets)
        .where(eq(stageSalesSpreadsheets.stageId, params.data.stageId));

      return rows.map(shapeRow);
    }
  );

  // POST /api/projects/:projectId/funnels/:funnelId/stages/:stageId/sales-spreadsheets
  fastify.post(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/sales-spreadsheets",
    async (request, reply) => {
      const params = paramsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      if (request.userRole === "guest") return reply.code(403).send({ error: "Acesso negado" });

      const project = await getProjectAccess(params.data.projectId, request.userId, request.userRole);
      if (!project) return reply.code(404).send({ error: "Projeto não encontrado" });

      const stage = await getStage(params.data.stageId, params.data.funnelId, params.data.projectId);
      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      const bodyResult = createSchema.safeParse(request.body);
      if (!bodyResult.success)
        return reply.code(400).send({ error: "Dados inválidos", details: bodyResult.error.flatten() });

      const body = bodyResult.data;

      // Invalida cache da planilha NOVA (se já tem dado em cache de outro lugar)
      clearSheetDataCache(body.spreadsheetId, body.sheetName);

      // Subtype 'sales' permite N planilhas por stage (etapa do tipo Vendas).
      // Capture/main_product seguem comportamento de upsert (1 por subtype).
      if (body.subtype !== "sales") {
        // Pega planilha antiga pra invalidar cache dela também (caso usuário
        // esteja trocando de planilha — o cache antigo ainda retornaria dados
        // velhos por até 30s)
        const [oldSheet] = await fastify.db
          .select({ spreadsheetId: stageSalesSpreadsheets.spreadsheetId, sheetName: stageSalesSpreadsheets.sheetName })
          .from(stageSalesSpreadsheets)
          .where(
            and(
              eq(stageSalesSpreadsheets.stageId, params.data.stageId),
              eq(stageSalesSpreadsheets.subtype, body.subtype)
            )
          )
          .limit(1);
        if (oldSheet) {
          clearSheetDataCache(oldSheet.spreadsheetId, oldSheet.sheetName);
        }

        await fastify.db
          .delete(stageSalesSpreadsheets)
          .where(
            and(
              eq(stageSalesSpreadsheets.stageId, params.data.stageId),
              eq(stageSalesSpreadsheets.subtype, body.subtype)
            )
          );
      }

      const [row] = await fastify.db
        .insert(stageSalesSpreadsheets)
        .values({
          stageId: params.data.stageId,
          subtype: body.subtype,
          spreadsheetId: body.spreadsheetId,
          spreadsheetName: body.spreadsheetName,
          sheetName: body.sheetName,
          columnMapping: body.columnMapping,
          orderBumpProducts: body.orderBumpProducts ?? [],
          productTypes: body.productTypes ?? null,
        })
        .returning();

      // Story 18.104 (AC6): a tabela de LPs/Criativos guarda a resposta por 2 h;
      // depois de mudar a planilha de vendas, a próxima abertura recalcula.
      await esquecerCreativePerformanceDaEtapa(fastify.db, params.data.projectId, params.data.stageId, (err) =>
        fastify.log.warn({ err }, "sales-spreadsheets: falha ao esquecer o cache da creative-performance"),
      );
      // Story 18.113: a seção Criativos do funil lê as vendas de todas as etapas.
      await esquecerCriativosDoFunil(fastify.db, params.data.projectId, params.data.funnelId, (err) =>
        fastify.log.warn({ err }, "sales-spreadsheets: falha ao esquecer o cache dos criativos do funil"),
      );

      return reply.code(201).send(shapeRow(row));
    }
  );

  // DELETE /api/projects/:projectId/funnels/:funnelId/stages/:stageId/sales-spreadsheets/:subtype
  // Deleta TODAS as planilhas do subtype (legado — capture/main_product têm só 1).
  fastify.delete(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/sales-spreadsheets/:subtype",
    async (request, reply) => {
      const params = deleteParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      if (request.userRole === "guest") return reply.code(403).send({ error: "Acesso negado" });

      const project = await getProjectAccess(params.data.projectId, request.userId, request.userRole);
      if (!project) return reply.code(404).send({ error: "Projeto não encontrado" });

      const stage = await getStage(params.data.stageId, params.data.funnelId, params.data.projectId);
      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      await fastify.db
        .delete(stageSalesSpreadsheets)
        .where(
          and(
            eq(stageSalesSpreadsheets.stageId, params.data.stageId),
            eq(stageSalesSpreadsheets.subtype, params.data.subtype)
          )
        );

      // Story 18.104 (AC6): a tabela de LPs/Criativos guarda a resposta por 2 h;
      // depois de mudar a planilha de vendas, a próxima abertura recalcula.
      await esquecerCreativePerformanceDaEtapa(fastify.db, params.data.projectId, params.data.stageId, (err) =>
        fastify.log.warn({ err }, "sales-spreadsheets: falha ao esquecer o cache da creative-performance"),
      );
      // Story 18.113: a seção Criativos do funil lê as vendas de todas as etapas.
      await esquecerCriativosDoFunil(fastify.db, params.data.projectId, params.data.funnelId, (err) =>
        fastify.log.warn({ err }, "sales-spreadsheets: falha ao esquecer o cache dos criativos do funil"),
      );

      return reply.code(204).send();
    }
  );

  // DELETE /api/projects/:projectId/funnels/:funnelId/stages/:stageId/sales-spreadsheets/by-id/:id
  // Deleta uma planilha específica por id (necessário pra etapa Vendas que tem N).
  fastify.delete(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/sales-spreadsheets/by-id/:id",
    async (request, reply) => {
      const byIdParamsSchema = paramsSchema.extend({ id: z.string().uuid() });
      const params = byIdParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      if (request.userRole === "guest") return reply.code(403).send({ error: "Acesso negado" });

      const project = await getProjectAccess(params.data.projectId, request.userId, request.userRole);
      if (!project) return reply.code(404).send({ error: "Projeto não encontrado" });

      const stage = await getStage(params.data.stageId, params.data.funnelId, params.data.projectId);
      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      await fastify.db
        .delete(stageSalesSpreadsheets)
        .where(
          and(
            eq(stageSalesSpreadsheets.id, params.data.id),
            eq(stageSalesSpreadsheets.stageId, params.data.stageId)
          )
        );

      // Story 18.104 (AC6): a tabela de LPs/Criativos guarda a resposta por 2 h;
      // depois de mudar a planilha de vendas, a próxima abertura recalcula.
      await esquecerCreativePerformanceDaEtapa(fastify.db, params.data.projectId, params.data.stageId, (err) =>
        fastify.log.warn({ err }, "sales-spreadsheets: falha ao esquecer o cache da creative-performance"),
      );
      // Story 18.113: a seção Criativos do funil lê as vendas de todas as etapas.
      await esquecerCriativosDoFunil(fastify.db, params.data.projectId, params.data.funnelId, (err) =>
        fastify.log.warn({ err }, "sales-spreadsheets: falha ao esquecer o cache dos criativos do funil"),
      );

      return reply.code(204).send();
    }
  );

  // PUT /api/projects/:projectId/funnels/:funnelId/stages/:stageId/sales-spreadsheets/by-id/:id
  // Atualiza uma planilha específica por id (edita mapeamento sem remapear tudo).
  fastify.put(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/sales-spreadsheets/by-id/:id",
    async (request, reply) => {
      const byIdParamsSchema = paramsSchema.extend({ id: z.string().uuid() });
      const params = byIdParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      if (request.userRole === "guest") return reply.code(403).send({ error: "Acesso negado" });

      const project = await getProjectAccess(params.data.projectId, request.userId, request.userRole);
      if (!project) return reply.code(404).send({ error: "Projeto não encontrado" });

      const stage = await getStage(params.data.stageId, params.data.funnelId, params.data.projectId);
      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      const [existing] = await fastify.db
        .select()
        .from(stageSalesSpreadsheets)
        .where(
          and(
            eq(stageSalesSpreadsheets.id, params.data.id),
            eq(stageSalesSpreadsheets.stageId, params.data.stageId)
          )
        )
        .limit(1);
      if (!existing) return reply.code(404).send({ error: "Planilha não encontrada" });

      const updateSchema = z.object({
        spreadsheetId: z.string().min(1),
        spreadsheetName: z.string().min(1),
        sheetName: z.string().min(1),
        columnMapping: saleColumnMappingSchema,
        // Story 18.51a: order bumps. Opcional — quando ausente, preserva o
        // valor existente (não sobrescreve com []).
        orderBumpProducts: z.array(z.string()).optional(),
        productTypes: z.record(z.string(), z.enum(["ingresso","principal","order_bump","combo","upsell"])).optional(),
      });
      const bodyResult = updateSchema.safeParse(request.body);
      if (!bodyResult.success)
        return reply.code(400).send({ error: "Dados inválidos", details: bodyResult.error.flatten() });
      const body = bodyResult.data;

      // Mesma validação de mapeamento do create (por subtype da planilha existente).
      if (existing.subtype === "event_sales") {
        if (!body.columnMapping.customerName)
          return reply.code(400).send({ error: "Mapeie a coluna de Nome" });
      } else if (!body.columnMapping.email) {
        return reply.code(400).send({ error: "Mapeie a coluna de Email" });
      }
      // Ver o create: fonte de venda sem coluna de valor zera painel, gráfico e
      // aviso de venda sem reclamar de nada.
      if (!body.columnMapping.valorBruto) {
        return reply.code(400).send({ error: "Mapeie a coluna de Valor" });
      }

      // Invalida cache da planilha antiga e da nova (caso tenha trocado de aba/arquivo).
      clearSheetDataCache(existing.spreadsheetId, existing.sheetName);
      clearSheetDataCache(body.spreadsheetId, body.sheetName);

      const [row] = await fastify.db
        .update(stageSalesSpreadsheets)
        .set({
          spreadsheetId: body.spreadsheetId,
          spreadsheetName: body.spreadsheetName,
          sheetName: body.sheetName,
          columnMapping: body.columnMapping,
          // Preserva order bumps existentes quando o body não manda (edição só
          // de mapeamento não deve zerar a marcação).
          orderBumpProducts: body.orderBumpProducts ?? (existing.orderBumpProducts as string[] | null) ?? [],
          productTypes: body.productTypes ?? (existing.productTypes as Record<string, string> | null) ?? null,
        })
        .where(
          and(
            eq(stageSalesSpreadsheets.id, params.data.id),
            eq(stageSalesSpreadsheets.stageId, params.data.stageId)
          )
        )
        .returning();

      // Story 18.104 (AC6): a tabela de LPs/Criativos guarda a resposta por 2 h;
      // depois de mudar a planilha de vendas, a próxima abertura recalcula.
      await esquecerCreativePerformanceDaEtapa(fastify.db, params.data.projectId, params.data.stageId, (err) =>
        fastify.log.warn({ err }, "sales-spreadsheets: falha ao esquecer o cache da creative-performance"),
      );
      // Story 18.113: a seção Criativos do funil lê as vendas de todas as etapas.
      await esquecerCriativosDoFunil(fastify.db, params.data.projectId, params.data.funnelId, (err) =>
        fastify.log.warn({ err }, "sales-spreadsheets: falha ao esquecer o cache dos criativos do funil"),
      );

      return reply.code(200).send(shapeRow(row));
    }
  );

  // GET /api/projects/:projectId/funnels/:funnelId/stages/:stageId/sales-spreadsheets/by-id/:id/products
  // Story 18.51a: lista os productName DISTINTOS da planilha, com contagem de
  // linhas por produto. Alimenta o wizard de order bumps (usuário marca quais
  // são bump). `productMapped=false` quando a coluna de produto não foi mapeada.
  fastify.get(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/sales-spreadsheets/by-id/:id/products",
    async (request, reply) => {
      const byIdParamsSchema = paramsSchema.extend({ id: z.string().uuid() });
      const params = byIdParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const project = await getProjectAccess(params.data.projectId, request.userId, request.userRole);
      if (!project) return reply.code(404).send({ error: "Projeto não encontrado" });

      const stage = await getStage(params.data.stageId, params.data.funnelId, params.data.projectId);
      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      const [sheet] = await fastify.db
        .select()
        .from(stageSalesSpreadsheets)
        .where(
          and(
            eq(stageSalesSpreadsheets.id, params.data.id),
            eq(stageSalesSpreadsheets.stageId, params.data.stageId)
          )
        )
        .limit(1);
      if (!sheet) return reply.code(404).send({ error: "Planilha não encontrada" });

      const mapping = sheet.columnMapping as { productName?: string };
      const orderBumps = ((sheet.orderBumpProducts as string[] | null) ?? []);
      const productTypes = (sheet.productTypes as Record<string, string> | null) ?? {};
      if (!mapping.productName) {
        // Story 18.51a AC0.3: sem coluna de produto → não dá pra separar.
        return { productMapped: false, products: [], orderBumpProducts: orderBumps, productTypes };
      }

      let sheetData;
      try {
        sheetData = await readSheetData(sheet.spreadsheetId, sheet.sheetName);
      } catch {
        return reply.code(502).send({ error: "Não foi possível ler a planilha" });
      }

      const productIdx = sheetData.headers.indexOf(mapping.productName);
      if (productIdx === -1) {
        return { productMapped: false, products: [], orderBumpProducts: orderBumps, productTypes };
      }

      // Agrupa preservando o primeiro rótulo visto (case original), mas dedup
      // case-insensitive pra não listar "Imersão" e "imersão" separado.
      const byKey = new Map<string, { name: string; count: number }>();
      for (const row of sheetData.rows) {
        const raw = (row[productIdx] ?? "").trim();
        if (!raw) continue;
        const key = raw.toLowerCase();
        const entry = byKey.get(key) ?? { name: raw, count: 0 };
        entry.count += 1;
        byKey.set(key, entry);
      }

      const bumpSet = new Set(orderBumps.map((p) => p.trim().toLowerCase()));
      const products = Array.from(byKey.values())
        .map((p) => ({ name: p.name, count: p.count, isOrderBump: bumpSet.has(p.name.trim().toLowerCase()) }))
        .sort((a, b) => b.count - a.count);

      return { productMapped: true, products, orderBumpProducts: orderBumps, productTypes };
    }
  );

  // ============================================================
  // Story 18.72 — GET .../sales-spreadsheets/rows
  // ============================================================
  //
  // As LINHAS das planilhas de venda da etapa, enriquecidas com `named`.
  //
  // Por que uma rota nova: nenhuma das irmãs entrega linha crua. A de cadastro
  // devolve só metadata, a `/products` devolve produtos já agregados, e
  // `stage-sales-data` devolve KPIs somados. A tabela "Leads & vendas por UTM"
  // agrupa no browser, linha a linha, e por isso enxergava zero venda em toda
  // etapa cuja planilha vive aqui e não em `funnel_spreadsheets` — 6 etapas em
  // 5 funis de produção.
  //
  // O `named` sai no MESMO vocabulário de `funnel-spreadsheets.ts` (`value`,
  // `date`, `name`, `phone`, `email`, `utm_*`), não no desta tabela
  // (`valorBruto`, `dataVenda`, `customerName`…). A ponte é feita aqui porque o
  // consumidor não deve precisar saber que existem dois vocabulários para a
  // mesma coisa — foi exatamente essa diferença que transformaria "0 vendas"
  // em "N vendas, R$ 0" se o front lesse `named.value` de um mapping que chama
  // o campo de `valorBruto`.
  fastify.get(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/sales-spreadsheets/rows",
    async (request, reply) => {
      const params = paramsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      // Mesmos guards das rotas irmãs deste arquivo. A resposta carrega nome,
      // e-mail e telefone de comprador: o guard de projeto é o que impede um
      // usuário de ler a base de outro, e não pode ser herdado só do guard
      // global de guest.
      const project = await getProjectAccess(params.data.projectId, request.userId, request.userRole);
      if (!project) return reply.code(404).send({ error: "Projeto não encontrado" });

      const stage = await getStage(params.data.stageId, params.data.funnelId, params.data.projectId);
      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      const sheets = await fastify.db
        .select()
        .from(stageSalesSpreadsheets)
        .where(eq(stageSalesSpreadsheets.stageId, params.data.stageId));

      // Uma etapa pode ter mais de uma planilha (dg-pg04/Vendas tem três), e
      // duas podem apontar para a MESMA aba com subtypes diferentes. Ler a
      // mesma aba duas vezes dobraria as vendas na tela.
      const vistas = new Set<string>();
      const resultado: Array<{
        id: string;
        subtype: string;
        sheetName: string;
        headers: string[];
        rows: Array<{ values: string[]; named: Record<string, string> }>;
        erro?: string;
      }> = [];

      for (const sheet of sheets) {
        const chave = `${sheet.spreadsheetId}|${sheet.sheetName}`;
        if (vistas.has(chave)) continue;
        vistas.add(chave);

        const mapping = (sheet.columnMapping ?? {}) as Record<string, string | undefined>;
        const base = {
          id: sheet.id,
          subtype: sheet.subtype as string,
          sheetName: sheet.sheetName,
        };

        let data;
        try {
          data = await readSheetData(sheet.spreadsheetId, sheet.sheetName);
        } catch (error) {
          // AC4: falha de leitura NÃO pode chegar na tela como "0 vendas". O
          // consumidor precisa distinguir "não vendeu" de "não consegui ler".
          request.log.error(
            { err: error, sheetId: sheet.id, sheetName: sheet.sheetName },
            "Story 18.72: falha ao ler planilha de vendas da etapa",
          );
          resultado.push({
            ...base,
            headers: [],
            rows: [],
            erro: error instanceof Error ? error.message : "Falha ao ler a planilha",
          });
          continue;
        }

        const idx = (nome: string | undefined): number =>
          nome
            ? data.headers.findIndex(
                (h: string) => h.trim().toLowerCase() === nome.trim().toLowerCase(),
              )
            : -1;

        // Vocabulário desta tabela → vocabulário comum.
        const col = {
          email: idx(mapping.email),
          name: idx(mapping.customerName),
          phone: idx(mapping.telefone),
          date: idx(mapping.dataVenda),
          status: idx(mapping.status),
          bruto: idx(mapping.valorBruto),
          liquido: idx(mapping.valorLiquido),
          utm_source: idx(mapping.utm_source),
          utm_medium: idx(mapping.utm_medium),
          utm_campaign: idx(mapping.utm_campaign),
          utm_content: idx(mapping.utm_content),
          utm_term: idx(mapping.utm_term),
        };

        const rows = data.rows.map((row: string[]) => {
          const named: Record<string, string> = {};
          const put = (chave: string, i: number) => {
            if (i >= 0) named[chave] = row[i] ?? "";
          };
          put("email", col.email);
          put("name", col.name);
          put("phone", col.phone);
          put("date", col.date);
          put("status", col.status);
          put("utm_source", col.utm_source);
          put("utm_medium", col.utm_medium);
          put("utm_campaign", col.utm_campaign);
          put("utm_content", col.utm_content);
          put("utm_term", col.utm_term);
          // `value`: bruto com fallback no líquido, como o resto da etapa faz.
          // Sem isto o consumidor lê `named.value` de um mapping que não tem
          // esse campo, e o faturamento sai zerado com a contagem certa.
          const bruto = col.bruto >= 0 ? (row[col.bruto] ?? "") : "";
          const liquido = col.liquido >= 0 ? (row[col.liquido] ?? "") : "";
          named.value = bruto.trim() ? bruto : liquido;
          return { values: row, named };
        });

        resultado.push({ ...base, headers: data.headers, rows });
      }

      return resultado;
    }
  );
});
