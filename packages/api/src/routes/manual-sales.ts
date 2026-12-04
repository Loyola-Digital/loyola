/**
 * Story 19.9 — Manual Sales (Vendas PIX Direto)
 *
 * Persiste vendas lançadas manualmente no app (fora da planilha Sheets) pra
 * etapas tipo `sales`. Endpoint segrega essas vendas em seção própria no
 * dashboard — não soma com as vendas da planilha.
 */

import { z } from "zod";
import { eq, and, gte, desc, asc, inArray } from "drizzle-orm";
import fp from "fastify-plugin";
import {
  manualSales,
  funnelStages,
  funnels,
  projects,
  projectMembers,
  users,
  stageSalesSpreadsheets,
  memberkitConnections,
  stageMemberkitEnrollment,
  stageEventProducts,
} from "../db/schema.js";
import { readSheetData } from "../services/google-sheets.js";
import { classifyRefundStatus, isRefundBucket, reembolsosPorChave } from "../services/sales-status.js";
import { manualSaleReceipts, manualSalePayments } from "../db/schema.js";
import { enrollMember, decryptMemberkitKey } from "../services/memberkit.js";
import { extrairComprovante, MIMES_IMAGEM, MIME_PDF } from "../services/comprovante-extract.js";
import type { MemberkitEnrollmentStatus, MemberkitMemberStatus } from "@loyola-x/shared";

/** Story 19.15 — remove máscara do CPF, deixando só dígitos. */
function normalizeCpf(value: string): string {
  return value.replace(/\D/g, "");
}

/**
 * Story 19.15 — valida CPF (com ou sem máscara) via dígitos verificadores.
 * Inline de propósito: `@loyola-x/shared` é consumido como type-only — um
 * value import dele quebra o runtime (main aponta pro src/index.ts cru, cujos
 * re-exports `.js` não existem no build). Ver memória `web-shared-type-only`.
 */
function isValidCpf(value: string): boolean {
  const cpf = normalizeCpf(value);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  const calcDigit = (slice: string, factorStart: number): number => {
    let sum = 0;
    for (let i = 0; i < slice.length; i++) {
      sum += Number(slice[i]) * (factorStart - i);
    }
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  const d1 = calcDigit(cpf.slice(0, 9), 10);
  const d2 = calcDigit(cpf.slice(0, 10), 11);
  return d1 === Number(cpf[9]) && d2 === Number(cpf[10]);
}

/** Story 19.15 — valida CNPJ (14 dígitos) via dígitos verificadores. */
function isValidCnpj(value: string): boolean {
  const cnpj = normalizeCpf(value);
  if (cnpj.length !== 14 || /^(\d)\1{13}$/.test(cnpj)) return false;
  const digit = (base: string, weights: number[]): number => {
    let sum = 0;
    for (let i = 0; i < weights.length; i++) sum += Number(base[i]) * weights[i];
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const w2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const d1 = digit(cnpj.slice(0, 12), w1);
  const d2 = digit(cnpj.slice(0, 13), w2);
  return d1 === Number(cnpj[12]) && d2 === Number(cnpj[13]);
}

/** Aceita CPF (11 dígitos) ou CNPJ (14 dígitos) — venda pode ser p/ PF ou PJ. */
export function isValidCpfOrCnpj(value: string): boolean {
  return normalizeCpf(value).length === 14 ? isValidCnpj(value) : isValidCpf(value);
}

function parseBrNumber(val: string | undefined): number {
  if (!val) return 0;
  const cleaned = String(val).replace(/[^\d.,-]/g, "");
  if (!cleaned) return 0;
  const hasComma = cleaned.includes(",");
  const normalized = hasComma
    ? cleaned.replace(/\./g, "").replace(",", ".")
    : cleaned;
  return parseFloat(normalized) || 0;
}

function parseSheetDate(val: string | undefined): Date | null {
  if (!val) return null;
  const trimmed = String(val).trim();
  const br = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (br) {
    const d = new Date(parseInt(br[3]), parseInt(br[2]) - 1, parseInt(br[1]));
    return isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(trimmed);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Normaliza nome do usuário pra exibição: detecta Clerk ID literal
 * ("user_xxx") e converte usando o local-part do email; senão devolve
 * o nome real. Mesma lógica do funnel-stages.ts.
 */
function displayUserName(
  name: string | null | undefined,
  email: string | null | undefined,
): string {
  const looksLikeClerkId = typeof name === "string" && /^user_[A-Za-z0-9]+$/.test(name);
  const nameIsEmail = name && email && name === email;
  if (name && !looksLikeClerkId && !nameIsEmail) return name;

  if (email) {
    const local = email.split("@")[0].split("+")[0];
    return local
      .replace(/[._-]+/g, " ")
      .split(" ")
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ");
  }
  return "Usuário";
}

/** Shape único de venda manual pra todos os endpoints (GET/POST/PATCH). */
function shapeManualSale(r: typeof manualSales.$inferSelect) {
  return {
    id: r.id,
    stageId: r.stageId,
    customerName: r.customerName,
    customerEmail: r.customerEmail,
    customerPhone: r.customerPhone,
    value: Number(r.value),
    sellerUserId: r.sellerUserId,
    sellerName: r.sellerName,
    saleDate: r.saleDate.toISOString(),
    createdBy: r.createdBy,
    createdAt: r.createdAt.toISOString(),
    product: r.product,
    paymentMethod: r.paymentMethod,
    invoiceStatus: r.invoiceStatus as "emitida" | "pendente" | null,
    // Story 19.10 / 19.11
    valorRecebido: r.valorRecebido != null ? Number(r.valorRecebido) : null,
    negociacao: r.negociacao,
    customerCpf: r.customerCpf,
    customerAddress: r.customerAddress,
    valorNota: r.valorNota != null ? Number(r.valorNota) : null,
    memberkitStatus: r.memberkitStatus as MemberkitEnrollmentStatus | null,
    memberkitSyncedAt: r.memberkitSyncedAt ? r.memberkitSyncedAt.toISOString() : null,
    memberkitUserId: r.memberkitUserId,
    // Parcelamento (Evento Presencial) — calendário de pagamento
    installmentCount: r.installmentCount,
    installmentAmount: r.installmentAmount != null ? Number(r.installmentAmount) : null,
    firstInstallmentDate: r.firstInstallmentDate,
    // Reembolso (Evento Presencial)
    refundedAt: r.refundedAt ? r.refundedAt.toISOString() : null,
    refundReason: r.refundReason,
  };
}

const stageParamsSchema = z.object({
  projectId: z.string().uuid(),
  funnelId: z.string().uuid(),
  stageId: z.string().uuid(),
});

const saleParamsSchema = stageParamsSchema.extend({
  saleId: z.string().uuid(),
});

const listQuerySchema = z.object({
  days: z.coerce.number().int().positive().max(3650).default(30),
});

// Objeto base (sem refine) — reusado pelo updateSaleSchema via .partial().
const baseSaleObject = z.object({
  customerName: z.string().trim().min(2).max(255),
  customerEmail: z.string().trim().email().max(255).optional().or(z.literal("").transform(() => undefined)),
  customerPhone: z.string().trim().max(50).optional().or(z.literal("").transform(() => undefined)),
  value: z.number().positive().finite(),
  // Story 19.10: vendedor da plataforma (etapas sales/paid) — OPCIONAL. Na etapa
  // de Evento Presencial o vendedor é o Closer (texto livre via `sellerName`).
  sellerUserId: z.string().uuid().optional(),
  sellerName: z.string().trim().min(2).max(255).optional().or(z.literal("").transform(() => undefined)),
  saleDate: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
  product: z.string().trim().max(255).optional().or(z.literal("").transform(() => undefined)),
  // Captação de Evento: forma de pagamento do ingresso (PIX, Cartão, …).
  paymentMethod: z.string().trim().max(40).optional().or(z.literal("").transform(() => undefined)),
  invoiceStatus: z.enum(["emitida", "pendente"]).nullable().optional(),
  // Story 19.10 — Evento Presencial
  valorRecebido: z.number().positive().finite().nullable().optional(),
  // nullable pra permitir LIMPAR a negociação numa edição (PATCH).
  negociacao: z.string().trim().max(2000).nullable().optional().or(z.literal("").transform(() => null)),
  // Story 19.15 — dados fiscais p/ nota (obrigatórios na etapa de Evento, validados no handler).
  customerCpf: z.string().trim().max(14).optional().or(z.literal("").transform(() => undefined)),
  customerAddress: z.string().trim().max(500).optional().or(z.literal("").transform(() => undefined)),
  valorNota: z.number().positive().finite().nullable().optional(),
  // Parcelamento combinado (Evento Presencial) — calendário de pagamento.
  // Os 3 andam juntos: ou todos preenchidos, ou todos null (validado no handler).
  installmentCount: z.number().int().min(1).max(120).nullable().optional(),
  installmentAmount: z.number().positive().finite().nullable().optional(),
  firstInstallmentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});

/**
 * Parcelamento é tudo-ou-nada: com qualquer um dos 3 campos preenchido, os
 * outros 2 também precisam estar. Recebe os valores FINAIS (novo ?? existente).
 */
function installmentPlanError(
  count: number | null | undefined,
  amount: number | null | undefined,
  firstDate: string | null | undefined,
): string | null {
  const filled = [count != null, amount != null, firstDate != null].filter(Boolean).length;
  if (filled === 0 || filled === 3) return null;
  return "Parcelamento incompleto: informe nº de parcelas, valor mensal e data da 1ª parcela (ou nenhum)";
}

const createSaleSchema = baseSaleObject.refine(
  (d) => Boolean(d.sellerUserId) || Boolean(d.sellerName),
  { message: "Informe o vendedor (sellerUserId) ou o closer (sellerName)", path: ["sellerUserId"] },
);

export default fp(async function manualSalesRoutes(fastify) {
  async function getStageContext(
    projectId: string,
    funnelId: string,
    stageId: string,
    userId: string,
    userRole: string,
  ) {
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
    if (!project) return null;

    const [stage] = await fastify.db
      .select({ id: funnelStages.id, stageType: funnelStages.stageType })
      .from(funnelStages)
      .innerJoin(funnels, eq(funnels.id, funnelStages.funnelId))
      .where(
        and(
          eq(funnelStages.id, stageId),
          eq(funnelStages.funnelId, funnelId),
          eq(funnels.projectId, projectId),
        ),
      )
      .limit(1);
    return stage ?? null;
  }

  /**
   * Story 19.9 — Lista TODOS os usuários da plataforma como possíveis
   * vendedores. Filtra status `blocked`. Aplica `displayUserName` pra
   * normalizar entradas onde `users.name` é literalmente o Clerk ID
   * (ex: "user_2abc...") ou cópia do email.
   */
  async function getEligibleSellers() {
    const rows = await fastify.db
      .select({
        userId: users.id,
        rawName: users.name,
        email: users.email,
        status: users.status,
      })
      .from(users)
      // Mesmo controle do seletor de PDI: conta fantasma/de teste não aparece
      // como vendedor. Ajustável em Settings → Usuários.
      .where(and(eq(users.status, "active"), eq(users.listed, true)))
      .orderBy(asc(users.name));

    return rows
      .map((r) => ({
        userId: r.userId,
        name: displayUserName(r.rawName, r.email),
        email: r.email,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  }

  /**
   * O log de recebimentos das vendas pedidas, agrupado por venda e em ordem
   * cronológica de ENTRADA do dinheiro (não de lançamento).
   */
  async function listarRecebimentos(saleIds: string[]) {
    const porVenda = new Map<
      string,
      {
        id: string;
        amount: number;
        paidAt: string;
        method: string | null;
        installmentNumber: number | null;
        note: string | null;
        createdByName: string;
        createdAt: string;
      }[]
    >();
    if (saleIds.length === 0) return porVenda;

    const rows = await fastify.db
      .select({
        id: manualSalePayments.id,
        manualSaleId: manualSalePayments.manualSaleId,
        amount: manualSalePayments.amount,
        paidAt: manualSalePayments.paidAt,
        method: manualSalePayments.method,
        installmentNumber: manualSalePayments.installmentNumber,
        note: manualSalePayments.note,
        createdAt: manualSalePayments.createdAt,
        rawName: users.name,
        email: users.email,
      })
      .from(manualSalePayments)
      .leftJoin(users, eq(users.id, manualSalePayments.createdBy))
      .where(inArray(manualSalePayments.manualSaleId, saleIds))
      .orderBy(asc(manualSalePayments.paidAt), asc(manualSalePayments.createdAt));

    for (const r of rows) {
      const lista = porVenda.get(r.manualSaleId) ?? [];
      lista.push({
        id: r.id,
        amount: Number(r.amount),
        paidAt: r.paidAt,
        method: r.method,
        installmentNumber: r.installmentNumber,
        note: r.note,
        createdByName: displayUserName(r.rawName, r.email),
        createdAt: r.createdAt.toISOString(),
      });
      porVenda.set(r.manualSaleId, lista);
    }
    return porVenda;
  }

  /** Grava o status MemberKit numa venda manual (efeito colateral, nunca lança). */
  async function setMemberkitStatus(
    saleId: string,
    status: MemberkitEnrollmentStatus,
    syncedAt: Date | null,
    memberkitUserId: string | null,
  ): Promise<void> {
    try {
      await fastify.db
        .update(manualSales)
        .set({ memberkitStatus: status, memberkitSyncedAt: syncedAt, memberkitUserId })
        .where(eq(manualSales.id, saleId));
    } catch {
      fastify.log.error("Falha ao gravar status MemberKit da venda");
    }
  }

  /**
   * Story 19.11 — matricula o comprador no MemberKit (efeito colateral da venda
   * na etapa de Evento Presencial). NUNCA lança: a venda não pode falhar por
   * causa do MemberKit. Decisão de produto: email é obrigatório na venda de
   * evento, então `pending` aqui só ocorre em caminho defensivo.
   * Retorna o status final pra refletir na resposta imediata da venda.
   */
  async function runMemberkitEnrollment(
    projectId: string,
    sale: typeof manualSales.$inferSelect,
  ): Promise<MemberkitEnrollmentStatus> {
    try {
      if (!sale.customerEmail) {
        await setMemberkitStatus(sale.id, "pending", null, null);
        return "pending";
      }
      const [conn] = await fastify.db
        .select()
        .from(memberkitConnections)
        .where(eq(memberkitConnections.projectId, projectId))
        .limit(1);
      const [cfg] = await fastify.db
        .select()
        .from(stageMemberkitEnrollment)
        .where(eq(stageMemberkitEnrollment.stageId, sale.stageId))
        .limit(1);

      if (!conn || !cfg || !cfg.autoEnroll) {
        await setMemberkitStatus(sale.id, "skipped", null, null);
        return "skipped";
      }

      // Story 19.12: a turma vem do PRODUTO vendido (cada produto tem a sua).
      // - Produto CADASTRADO: honra exatamente a turma dele. classroomId null =
      //   "sem matrícula" intencional → [] → skipped (não cai no fallback).
      // - Produto NÃO cadastrado (ex: venda legada / fora da lista): usa a turma
      //   default da etapa (cfg.classroomIds) como fallback.
      let classroomIds: number[] = cfg.classroomIds ?? [];
      if (sale.product) {
        const [prod] = await fastify.db
          .select({ classroomId: stageEventProducts.memberkitClassroomId })
          .from(stageEventProducts)
          .where(
            and(
              eq(stageEventProducts.stageId, sale.stageId),
              eq(stageEventProducts.name, sale.product),
            ),
          )
          .orderBy(asc(stageEventProducts.sortOrder))
          .limit(1);
        if (prod) {
          // Produto cadastrado encontrado → turma dele é a verdade (null = skip).
          classroomIds = prod.classroomId != null ? [prod.classroomId] : [];
        }
      }

      if (classroomIds.length === 0) {
        await setMemberkitStatus(sale.id, "skipped", null, null);
        return "skipped";
      }

      let apiKey: string;
      try {
        apiKey = decryptMemberkitKey(conn.apiKeyEncrypted, conn.apiKeyIv);
      } catch {
        await setMemberkitStatus(sale.id, "failed", null, null);
        return "failed";
      }

      const result = await enrollMember(apiKey, {
        fullName: sale.customerName,
        email: sale.customerEmail,
        status: cfg.status as MemberkitMemberStatus,
        classroomIds,
      });

      if (result.ok) {
        await setMemberkitStatus(sale.id, "enrolled", new Date(), result.memberkitUserId ?? null);
        return "enrolled";
      }
      fastify.log.error("Matrícula MemberKit falhou (resposta de erro da API)");
      await setMemberkitStatus(sale.id, "failed", null, null);
      return "failed";
    } catch {
      fastify.log.error("Matrícula MemberKit falhou (exceção)");
      await setMemberkitStatus(sale.id, "failed", null, null);
      return "failed";
    }
  }

  // ---------------------------------------------------------------
  // GET /sellers — lista vendedores elegíveis (owner + members) do projeto
  // ---------------------------------------------------------------
  fastify.get(
    "/api/projects/:projectId/manual-sales/sellers",
    async (request, reply) => {
      const paramsResult = z
        .object({ projectId: z.string().uuid() })
        .safeParse(request.params);
      if (!paramsResult.success) {
        return reply.code(400).send({ error: "Parâmetros inválidos" });
      }
      const { projectId } = paramsResult.data;

      if (request.userRole === "guest") {
        const [member] = await fastify.db
          .select({ projectId: projectMembers.projectId })
          .from(projectMembers)
          .where(
            and(
              eq(projectMembers.projectId, projectId),
              eq(projectMembers.userId, request.userId),
            ),
          )
          .limit(1);
        if (!member) return reply.code(403).send({ error: "Acesso negado" });
      }

      const sellers = await getEligibleSellers();
      return sellers;
    },
  );

  // ---------------------------------------------------------------
  // GET — lista vendas manuais do stage + agregação
  // ---------------------------------------------------------------
  fastify.get(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/manual-sales",
    async (request, reply) => {
      const params = stageParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const query = listQuerySchema.safeParse(request.query);
      if (!query.success) return reply.code(400).send({ error: "Query inválida" });

      const stage = await getStageContext(
        params.data.projectId,
        params.data.funnelId,
        params.data.stageId,
        request.userId,
        request.userRole,
      );
      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      const since = new Date(Date.now() - query.data.days * 24 * 60 * 60 * 1000);

      const rows = await fastify.db
        .select()
        .from(manualSales)
        .where(
          and(
            eq(manualSales.stageId, params.data.stageId),
            gte(manualSales.saleDate, since),
          ),
        )
        .orderBy(desc(manualSales.saleDate));

      // Quais dessas vendas têm comprovante. Uma consulta só, e sem trazer o
      // binário: a lista precisa do ícone, não do arquivo.
      const idsComComprovante = new Set(
        rows.length === 0
          ? []
          : (
              await fastify.db
                .select({ manualSaleId: manualSaleReceipts.manualSaleId })
                .from(manualSaleReceipts)
                .where(inArray(manualSaleReceipts.manualSaleId, rows.map((r) => r.id)))
            ).map((r) => r.manualSaleId),
      );

      // O log de recebimentos de todas as vendas da janela, numa consulta só.
      // Vem com a lista (e não por uma rota por venda) porque a tabela mostra
      // quanto já entrou em cada linha — seriam N requisições para desenhar uma
      // tela.
      const pagamentosPorVenda = await listarRecebimentos(rows.map((r) => r.id));

      const sales = rows.map((r) => ({
        ...shapeManualSale(r),
        temComprovante: idsComComprovante.has(r.id),
        payments: pagamentosPorVenda.get(r.id) ?? [],
      }));

      // Vendas reembolsadas continuam na lista (histórico), mas saem dos
      // totais e do ranking — receita reembolsada não é receita.
      const active = sales.filter((s) => !s.refundedAt);
      const totalSales = active.length;
      const totalRevenue = active.reduce((acc, s) => acc + s.value, 0);
      const avgTicket = totalSales > 0 ? totalRevenue / totalSales : 0;

      const sellerMap = new Map<
        string,
        { sellerUserId: string | null; sellerName: string; totalSales: number; totalRevenue: number }
      >();
      for (const s of active) {
        const key = s.sellerUserId ?? `name:${s.sellerName}`;
        const entry = sellerMap.get(key) ?? {
          sellerUserId: s.sellerUserId,
          sellerName: s.sellerName,
          totalSales: 0,
          totalRevenue: 0,
        };
        entry.totalSales += 1;
        entry.totalRevenue += s.value;
        sellerMap.set(key, entry);
      }
      const sellersRanking = Array.from(sellerMap.values()).sort(
        (a, b) => b.totalRevenue - a.totalRevenue,
      );

      return {
        sales,
        summary: { totalSales, totalRevenue, avgTicket, sellersRanking },
      };
    },
  );

  // ---------------------------------------------------------------
  // POST — cria venda manual
  // ---------------------------------------------------------------
  fastify.post(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/manual-sales",
    async (request, reply) => {
      if (request.userRole === "guest") {
        // Guest pode visualizar (membership check no GET) mas não criar.
        const [member] = await fastify.db
          .select({ projectId: projectMembers.projectId })
          .from(projectMembers)
          .where(
            and(
              eq(projectMembers.projectId, (request.params as { projectId: string }).projectId),
              eq(projectMembers.userId, request.userId),
            ),
          )
          .limit(1);
        if (!member) return reply.code(403).send({ error: "Acesso negado" });
      }

      const params = stageParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const body = createSaleSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: "Dados inválidos", details: body.error.flatten() });
      }

      const stage = await getStageContext(
        params.data.projectId,
        params.data.funnelId,
        params.data.stageId,
        request.userId,
        request.userRole,
      );
      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      // Story 19.10: venda manual permitida em etapas "sales" e "event".
      // Captação Paga ("paid") e Gratuita ("free") também — ambas têm a seção
      // "Vendas da captação" com lançamento manual (ManualPixSalesSection).
      // "event_capture" (Captação de Evento) entra pelo mesmo motivo: a venda de
      // ingresso É um lançamento manual, e é o caminho principal da etapa.
      const isEvent = stage.stageType === "event";
      const allowedTypes = ["sales", "event", "event_capture", "paid", "free"];
      if (!allowedTypes.includes(stage.stageType ?? "")) {
        return reply.code(400).send({
          error: "Vendas manuais não são permitidas neste tipo de etapa",
        });
      }

      // Story 19.10/19.11: na etapa de Evento Presencial o email é OBRIGATÓRIO
      // (necessário para matricular o comprador no MemberKit).
      if (isEvent && !body.data.customerEmail) {
        return reply.code(400).send({
          error: "Email do cliente é obrigatório na etapa de Evento Presencial (necessário para matrícula no MemberKit)",
        });
      }

      // Story 19.14: telefone também é obrigatório na venda de evento.
      if (isEvent && !body.data.customerPhone) {
        return reply.code(400).send({ error: "Telefone do cliente é obrigatório na etapa de Evento Presencial" });
      }

      // Story 19.15: dados fiscais obrigatórios na venda de evento (emissão de nota).
      if (isEvent) {
        if (!body.data.customerCpf) {
          return reply.code(400).send({ error: "CPF/CNPJ do cliente é obrigatório na etapa de Evento Presencial" });
        }
        if (!isValidCpfOrCnpj(body.data.customerCpf)) {
          return reply.code(400).send({ error: "CPF/CNPJ inválido" });
        }
        if (!body.data.customerAddress) {
          return reply.code(400).send({ error: "Endereço do cliente é obrigatório na etapa de Evento Presencial" });
        }
        if (body.data.valorNota == null) {
          return reply.code(400).send({ error: "Valor da nota é obrigatório na etapa de Evento Presencial" });
        }
      }

      // Vendedor: usuário da plataforma (sellerUserId) OU closer texto livre (sellerName).
      let resolvedSellerUserId: string | null = null;
      let resolvedSellerName: string;
      if (body.data.sellerUserId) {
        const [sellerUser] = await fastify.db
          .select({ id: users.id, name: users.name, email: users.email, status: users.status })
          .from(users)
          .where(eq(users.id, body.data.sellerUserId))
          .limit(1);
        if (!sellerUser || sellerUser.status === "blocked") {
          return reply.code(403).send({ error: "Vendedor não é um usuário válido" });
        }
        resolvedSellerUserId = sellerUser.id;
        resolvedSellerName = displayUserName(sellerUser.name, sellerUser.email);
      } else {
        // Closer texto livre (etapa de Evento Presencial).
        resolvedSellerName = (body.data.sellerName ?? "").trim();
        if (resolvedSellerName.length < 2) {
          return reply.code(400).send({ error: "Informe o vendedor ou o closer" });
        }
      }

      // Parse saleDate — aceita ISO completo ou YYYY-MM-DD
      const saleDate = /^\d{4}-\d{2}-\d{2}$/.test(body.data.saleDate)
        ? new Date(body.data.saleDate + "T12:00:00")
        : new Date(body.data.saleDate);

      if (isNaN(saleDate.getTime())) {
        return reply.code(400).send({ error: "Data de venda inválida" });
      }

      // Parcelamento: tudo-ou-nada.
      const planError = installmentPlanError(
        body.data.installmentCount,
        body.data.installmentAmount,
        body.data.firstInstallmentDate,
      );
      if (planError) return reply.code(400).send({ error: planError });

      const [created] = await fastify.db
        .insert(manualSales)
        .values({
          stageId: params.data.stageId,
          customerName: body.data.customerName,
          customerEmail: body.data.customerEmail ?? null,
          customerPhone: body.data.customerPhone ?? null,
          value: body.data.value.toFixed(2),
          sellerUserId: resolvedSellerUserId,
          sellerName: resolvedSellerName,
          saleDate,
          createdBy: request.userId,
          product: body.data.product ?? null,
          paymentMethod: body.data.paymentMethod ?? null,
          invoiceStatus: body.data.invoiceStatus ?? null,
          valorRecebido: body.data.valorRecebido != null ? body.data.valorRecebido.toFixed(2) : null,
          negociacao: body.data.negociacao ?? null,
          customerCpf: body.data.customerCpf ? normalizeCpf(body.data.customerCpf) : null,
          customerAddress: body.data.customerAddress ?? null,
          valorNota: body.data.valorNota != null ? body.data.valorNota.toFixed(2) : null,
          installmentCount: body.data.installmentCount ?? null,
          installmentAmount: body.data.installmentAmount != null ? body.data.installmentAmount.toFixed(2) : null,
          firstInstallmentDate: body.data.firstInstallmentDate ?? null,
          memberkitStatus: isEvent ? "pending" : null,
        })
        .returning();

      // Story 19.11: dispara matrícula MemberKit (efeito colateral) na etapa de
      // evento. NUNCA derruba a venda — runMemberkitEnrollment trata o erro e
      // grava o status. Re-lê a linha pra refletir o status na resposta.
      let finalRow = created;
      if (isEvent) {
        await runMemberkitEnrollment(params.data.projectId, created);
        const [refreshed] = await fastify.db
          .select()
          .from(manualSales)
          .where(eq(manualSales.id, created.id))
          .limit(1);
        if (refreshed) finalRow = refreshed;
      }

      return reply.code(201).send(shapeManualSale(finalRow));
    },
  );

  // ---------------------------------------------------------------
  // PATCH — edita venda manual (parcial)
  // ---------------------------------------------------------------
  const updateSaleSchema = baseSaleObject.partial();

  fastify.patch(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/manual-sales/:saleId",
    async (request, reply) => {
      // Guest membro pode operar vendas no evento presencial — membership é
      // validada por getStageContext abaixo (retorna null se não for membro).
      const params = saleParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const body = updateSaleSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: "Dados inválidos", details: body.error.flatten() });
      }

      const stage = await getStageContext(
        params.data.projectId,
        params.data.funnelId,
        params.data.stageId,
        request.userId,
        request.userRole,
      );
      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      // Confirma que venda existe e pertence ao stage
      const [existing] = await fastify.db
        .select()
        .from(manualSales)
        .where(
          and(
            eq(manualSales.id, params.data.saleId),
            eq(manualSales.stageId, params.data.stageId),
          ),
        )
        .limit(1);
      if (!existing) return reply.code(404).send({ error: "Venda não encontrada" });

      // Story 19.10/19.11: na etapa de evento o email não pode ficar vazio
      // (matrícula MemberKit depende dele). Valida o email FINAL (novo ou existente).
      if (stage.stageType === "event") {
        const finalEmail =
          body.data.customerEmail !== undefined ? body.data.customerEmail : existing.customerEmail;
        if (!finalEmail) {
          return reply.code(400).send({
            error: "Email é obrigatório na etapa de Evento Presencial (necessário para matrícula no MemberKit)",
          });
        }
        const finalPhone =
          body.data.customerPhone !== undefined ? body.data.customerPhone : existing.customerPhone;
        if (!finalPhone) {
          return reply.code(400).send({ error: "Telefone é obrigatório na etapa de Evento Presencial" });
        }
        // Story 19.15 — dados fiscais não podem ficar vazios numa venda de evento.
        if (body.data.customerCpf !== undefined && body.data.customerCpf && !isValidCpfOrCnpj(body.data.customerCpf)) {
          return reply.code(400).send({ error: "CPF/CNPJ inválido" });
        }
        const finalCpf =
          body.data.customerCpf !== undefined ? body.data.customerCpf : existing.customerCpf;
        if (!finalCpf) {
          return reply.code(400).send({ error: "CPF/CNPJ é obrigatório na etapa de Evento Presencial" });
        }
        const finalAddress =
          body.data.customerAddress !== undefined ? body.data.customerAddress : existing.customerAddress;
        if (!finalAddress) {
          return reply.code(400).send({ error: "Endereço é obrigatório na etapa de Evento Presencial" });
        }
        const finalValorNota =
          body.data.valorNota !== undefined ? body.data.valorNota : existing.valorNota;
        if (finalValorNota == null) {
          return reply.code(400).send({ error: "Valor da nota é obrigatório na etapa de Evento Presencial" });
        }
      }

      // Monta SET parcial — só campos presentes no body
      const updates: Partial<typeof manualSales.$inferInsert> = {};

      if (body.data.customerName !== undefined) updates.customerName = body.data.customerName;
      if (body.data.customerEmail !== undefined) {
        updates.customerEmail = body.data.customerEmail ?? null;
      }
      if (body.data.customerPhone !== undefined) {
        updates.customerPhone = body.data.customerPhone ?? null;
      }
      if (body.data.value !== undefined) updates.value = body.data.value.toFixed(2);

      if (body.data.sellerUserId !== undefined) {
        const [sellerUser] = await fastify.db
          .select({ id: users.id, name: users.name, email: users.email, status: users.status })
          .from(users)
          .where(eq(users.id, body.data.sellerUserId))
          .limit(1);
        if (!sellerUser || sellerUser.status === "blocked") {
          return reply.code(403).send({ error: "Vendedor não é um usuário válido" });
        }
        updates.sellerUserId = sellerUser.id;
        updates.sellerName = displayUserName(sellerUser.name, sellerUser.email);
      } else if (body.data.sellerName !== undefined && body.data.sellerName) {
        // Story 19.10: closer texto livre (etapa de evento) — sem usuário da plataforma.
        updates.sellerName = body.data.sellerName.trim();
        updates.sellerUserId = null;
      }

      if (body.data.saleDate !== undefined) {
        const saleDate = /^\d{4}-\d{2}-\d{2}$/.test(body.data.saleDate)
          ? new Date(body.data.saleDate + "T12:00:00")
          : new Date(body.data.saleDate);
        if (isNaN(saleDate.getTime())) {
          return reply.code(400).send({ error: "Data de venda inválida" });
        }
        updates.saleDate = saleDate;
      }

      if (body.data.product !== undefined) updates.product = body.data.product ?? null;
      if (body.data.paymentMethod !== undefined) {
        updates.paymentMethod = body.data.paymentMethod ?? null;
      }
      if (body.data.invoiceStatus !== undefined) updates.invoiceStatus = body.data.invoiceStatus ?? null;
      // Story 19.10 — Evento Presencial
      if (body.data.valorRecebido !== undefined) {
        updates.valorRecebido = body.data.valorRecebido != null ? body.data.valorRecebido.toFixed(2) : null;
      }
      if (body.data.negociacao !== undefined) updates.negociacao = body.data.negociacao ?? null;
      // Story 19.15 — dados fiscais
      if (body.data.customerCpf !== undefined) {
        updates.customerCpf = body.data.customerCpf ? normalizeCpf(body.data.customerCpf) : null;
      }
      if (body.data.customerAddress !== undefined) {
        updates.customerAddress = body.data.customerAddress ?? null;
      }
      if (body.data.valorNota !== undefined) {
        updates.valorNota = body.data.valorNota != null ? body.data.valorNota.toFixed(2) : null;
      }
      // Parcelamento: valida o estado FINAL (novo ?? existente) — tudo-ou-nada.
      if (
        body.data.installmentCount !== undefined ||
        body.data.installmentAmount !== undefined ||
        body.data.firstInstallmentDate !== undefined
      ) {
        const finalCount =
          body.data.installmentCount !== undefined ? body.data.installmentCount : existing.installmentCount;
        const finalAmount =
          body.data.installmentAmount !== undefined
            ? body.data.installmentAmount
            : existing.installmentAmount != null
              ? Number(existing.installmentAmount)
              : null;
        const finalFirstDate =
          body.data.firstInstallmentDate !== undefined
            ? body.data.firstInstallmentDate
            : existing.firstInstallmentDate;
        const planError = installmentPlanError(finalCount, finalAmount, finalFirstDate);
        if (planError) return reply.code(400).send({ error: planError });

        if (body.data.installmentCount !== undefined) {
          updates.installmentCount = body.data.installmentCount ?? null;
        }
        if (body.data.installmentAmount !== undefined) {
          updates.installmentAmount =
            body.data.installmentAmount != null ? body.data.installmentAmount.toFixed(2) : null;
        }
        if (body.data.firstInstallmentDate !== undefined) {
          updates.firstInstallmentDate = body.data.firstInstallmentDate ?? null;
        }
      }

      if (Object.keys(updates).length === 0) {
        return reply.code(400).send({ error: "Nenhum campo pra atualizar" });
      }

      const [updated] = await fastify.db
        .update(manualSales)
        .set(updates)
        .where(eq(manualSales.id, params.data.saleId))
        .returning();

      return shapeManualSale(updated);
    },
  );

  // ---------------------------------------------------------------
  // GET /all-sales — Story 19.9 ext: vendas manuais + planilha unificadas
  // ---------------------------------------------------------------
  // Subtypes válidos de planilha de venda. 'all' = todos. Também aceita lista
  // CSV (ex: "main_product,tmb") pra a tabela unificada puxar só fontes
  // específicas. Vendas manuais SEMPRE entram, independente do subtype.
  const VALID_SALE_SUBTYPES = ["capture", "main_product", "sales", "tmb", "event_sales"] as const;
  const allSalesQuerySchema = z.object({
    // Default ALL. Cliente pode forçar subtypes específicos mandando
    // ?subtype=main_product ou ?subtype=main_product,tmb (CSV).
    subtype: z.string().default("all"),
    days: z.coerce.number().int().positive().max(3650).default(90),
  });

  fastify.get(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/all-sales",
    async (request, reply) => {
      const params = stageParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });
      const query = allSalesQuerySchema.safeParse(request.query);
      if (!query.success) return reply.code(400).send({ error: "Query inválida" });

      const stage = await getStageContext(
        params.data.projectId,
        params.data.funnelId,
        params.data.stageId,
        request.userId,
        request.userRole,
      );
      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      const cutoff = new Date(Date.now() - query.data.days * 24 * 60 * 60 * 1000);

      type UnifiedSale = {
        id: string;
        source: "manual" | "spreadsheet";
        customerName: string | null;
        customerEmail: string | null;
        customerPhone: string | null;
        product: string | null;
        value: number;
        sellerName: string | null;
        saleDate: string | null;
        invoiceStatus: "emitida" | "pendente" | null;
        manualSaleId: string | null;
        /** Rótulo da fonte da venda (ex: "TMB"). null = sem rótulo especial. */
        sourceLabel: string | null;
        /** Story 19.10 — valor recebido (Caixa) e negociação (evento). */
        valorRecebido: number | null;
        negociacao: string | null;
        /** Reembolso (Evento Presencial) — só vendas manuais podem ter. */
        refundedAt: string | null;
        refundReason: string | null;
        /**
         * Reembolso vindo da PLANILHA (coluna de status do checkout). Separado
         * de `refundedAt` porque ali não há data: a Kiwify só troca o status.
         */
        refundStatus: "refunded" | "chargeback" | null;
      };

      // 1. Vendas manuais
      const manualRows = await fastify.db
        .select()
        .from(manualSales)
        .where(
          and(
            eq(manualSales.stageId, params.data.stageId),
            gte(manualSales.saleDate, cutoff),
          ),
        )
        .orderBy(desc(manualSales.saleDate));

      const out: UnifiedSale[] = manualRows.map((r) => ({
        id: `manual:${r.id}`,
        source: "manual",
        customerName: r.customerName,
        customerEmail: r.customerEmail,
        customerPhone: r.customerPhone,
        product: r.product,
        value: Number(r.value) || 0,
        sellerName: r.sellerName,
        saleDate: r.saleDate.toISOString(),
        invoiceStatus: r.invoiceStatus as "emitida" | "pendente" | null,
        manualSaleId: r.id,
        sourceLabel: null,
        valorRecebido: r.valorRecebido != null ? Number(r.valorRecebido) : null,
        negociacao: r.negociacao,
        refundedAt: r.refundedAt ? r.refundedAt.toISOString() : null,
        refundReason: r.refundReason,
        refundStatus: null,
      }));

      // 2. Vendas da planilha — 'all' pega todos os subtypes; CSV
      // (ex: "main_product,tmb") restringe às fontes pedidas. A tabela
      // unificada do dash usa "main_product,tmb" pra NÃO incluir Captação
      // nem "Outras planilhas".
      const requestedSubtypes =
        query.data.subtype === "all"
          ? [...VALID_SALE_SUBTYPES]
          : query.data.subtype
              .split(",")
              .map((s) => s.trim())
              .filter((s): s is (typeof VALID_SALE_SUBTYPES)[number] =>
                (VALID_SALE_SUBTYPES as readonly string[]).includes(s),
              );

      // Story 19.12b: a etapa de Evento NÃO tem planilha própria — agrega as
      // planilhas de vendas ESPELHADAS (escolhidas de outras etapas do funil).
      // Essas planilhas são do formato padrão (com email), lidas pelo reader
      // normal abaixo. Para as demais etapas, o comportamento segue por subtype.
      // Story 19.12c: na etapa de Evento, a tabela mostra SÓ as vendas manuais
      // (vendas reais do evento). As planilhas espelhadas do funil NÃO viram
      // venda aqui — elas alimentam o POOL DE LEADS (endpoint event-leads) usado
      // pra buscar/selecionar o cliente na hora de lançar a venda.
      let sheets: (typeof stageSalesSpreadsheets.$inferSelect)[];
      if (stage.stageType === "event") {
        sheets = [];
      } else {
        sheets =
          requestedSubtypes.length === 0
            ? []
            : await fastify.db
                .select()
                .from(stageSalesSpreadsheets)
                .where(
                  and(
                    eq(stageSalesSpreadsheets.stageId, params.data.stageId),
                    inArray(stageSalesSpreadsheets.subtype, requestedSubtypes),
                  ),
                );
      }

      const seenDedup = new Set<string>();
      for (const sheet of sheets) {
        const mapping = sheet.columnMapping as {
          email?: string;
          transactionId?: string;
          customerName?: string;
          productName?: string;
          valorBruto?: string;
          canalOrigem?: string;
          dataVenda?: string;
          status?: string;
          utm_source?: string;
          closer?: string;
          telefone?: string;
          caixa?: string;
          negociacao?: string;
        };
        let data;
        try {
          data = await readSheetData(sheet.spreadsheetId, sheet.sheetName);
        } catch {
          continue;
        }
        const { headers, rows } = data;
        const idxOf = (n: string | undefined) => (n ? headers.indexOf(n) : -1);
        // Rótulo da fonte: planilha do slot 'tmb' marca cada venda com badge
        // "TMB" na tabela unificada. Demais subtypes ficam sem rótulo especial.
        const sheetSourceLabel = sheet.subtype === "tmb" ? "TMB" : null;

        const emailIdx = idxOf(mapping.email);
        const txIdx = idxOf(mapping.transactionId);
        const nameIdx = idxOf(mapping.customerName);
        const productIdx = idxOf(mapping.productName);
        const brutoIdx = idxOf(mapping.valorBruto);
        const canalIdx = idxOf(mapping.canalOrigem);
        const dataIdx = idxOf(mapping.dataVenda);
        const utmSourceIdx = idxOf(mapping.utm_source);
        const statusIdx = idxOf(mapping.status);

        /**
         * O que a planilha já reembolsou, ANTES do dedup.
         *
         * A Kiwify devolve o reembolso como linha nova com o MESMO id da
         * compra; o dedup por (id + produto) logo abaixo engole essa linha. Sem
         * esta varredura a venda reembolsada aparecia na tabela como venda
         * normal — e somava faturamento. Agora ela fica na tabela (a venda
         * ACONTECEU) com o selo de reembolso, e fora da receita.
         */
        const reembolsoPorChave =
          statusIdx === -1 || txIdx === -1
            ? new Map<string, "refunded" | "chargeback">()
            : reembolsosPorChave(
                rows.map((row) => {
                  const tx = (row[txIdx] ?? "").trim();
                  const produto = (productIdx !== -1 ? (row[productIdx] ?? "") : "").trim();
                  return {
                    chave: tx ? `${tx}|${produto.toLowerCase()}` : "",
                    status: row[statusIdx],
                  };
                }),
              );

        // Story 19.10 — planilha de Evento Presencial: SEM email. Cada linha com
        // nome OU valor = 1 venda; chave por índice de linha. Closer = vendedor;
        // Telefone = telefone do cliente. Badge "Presencial".
        if (sheet.subtype === "event_sales") {
          const closerIdx = idxOf(mapping.closer);
          const telefoneIdx = idxOf(mapping.telefone);
          const caixaIdx = idxOf(mapping.caixa);
          const negociacaoIdx = idxOf(mapping.negociacao);
          let evRowIndex = -1;
          for (const row of rows) {
            evRowIndex++;
            const nome = nameIdx !== -1 ? (row[nameIdx] ?? "").trim() : "";
            const valorRaw = brutoIdx !== -1 ? row[brutoIdx] : undefined;
            const value = parseBrNumber(valorRaw);
            // Pula linhas vazias (sem nome E sem valor).
            if (!nome && value <= 0) continue;

            const dt = dataIdx !== -1 ? parseSheetDate(row[dataIdx]) : null;
            if (dt && dt < cutoff) continue;

            const closer = closerIdx !== -1 ? (row[closerIdx] ?? "").trim() : "";
            const telefone = telefoneIdx !== -1 ? (row[telefoneIdx] ?? "").trim() : "";
            const produto = productIdx !== -1 ? (row[productIdx] ?? "").trim() : "";
            const caixa = caixaIdx !== -1 ? parseBrNumber(row[caixaIdx]) : 0;
            const negociacao = negociacaoIdx !== -1 ? (row[negociacaoIdx] ?? "").trim() : "";

            out.push({
              id: `sheet:${sheet.id}:row|${evRowIndex}`,
              source: "spreadsheet",
              customerName: nome || null,
              customerEmail: null,
              customerPhone: telefone || null,
              product: produto || null,
              value,
              sellerName: closer || null,
              saleDate: dt ? dt.toISOString() : null,
              invoiceStatus: null,
              manualSaleId: null,
              sourceLabel: "Presencial",
              valorRecebido: caixaIdx !== -1 ? caixa : null,
              negociacao: negociacao || null,
              refundedAt: null,
              refundReason: null,
              refundStatus: null,
            });
          }
          continue;
        }

        if (emailIdx === -1) continue;

        let rowIndex = -1;
        for (const row of rows) {
          rowIndex++;
          const email = (row[emailIdx] ?? "").trim().toLowerCase();
          if (!email) continue;

          const dt = dataIdx !== -1 ? parseSheetDate(row[dataIdx]) : null;
          if (dt && dt < cutoff) continue;

          // Dash de Vendas: dedup por (transaction_id + produto). Order bumps —
          // mesmo pedido (mesmo ID) com produtos diferentes, ex: Basic + Advanced
          // — contam como vendas separadas; só retry literal (mesmo pedido +
          // mesmo produto) é colapsado. Sem txId, cada linha é uma venda distinta.
          const txId = txIdx >= 0 ? (row[txIdx] ?? "").trim() : "";
          const explicitProduct = productIdx !== -1 ? (row[productIdx] ?? "").trim() : "";
          if (txId) {
            const dedupKey = `${sheet.id}|tx|${txId}|${explicitProduct.toLowerCase()}`;
            if (seenDedup.has(dedupKey)) continue;
            seenDedup.add(dedupKey);
          }
          const rowId = txId ? `tx|${txId}|${explicitProduct}` : `row|${rowIndex}`;

          const value = parseBrNumber(row[brutoIdx]);
          const canal = canalIdx !== -1 ? (row[canalIdx] ?? "").trim() : "";
          const utm = utmSourceIdx !== -1 ? (row[utmSourceIdx] ?? "").trim() : "";
          const explicitName = nameIdx !== -1 ? (row[nameIdx] ?? "").trim() : "";
          // Reembolso desta linha: o status dela própria, ou — quando a linha
          // de reembolso é outra com o mesmo id — o que a varredura achou.
          const bucket = classifyRefundStatus(statusIdx !== -1 ? row[statusIdx] : undefined, statusIdx !== -1);
          const refundStatus = isRefundBucket(bucket)
            ? (bucket as "refunded" | "chargeback")
            : txId
              ? reembolsoPorChave.get(`${txId}|${explicitProduct.toLowerCase()}`) ?? null
              : null;

          out.push({
            id: `sheet:${sheet.id}:${rowId}`,
            source: "spreadsheet",
            // Story 19.9 ext: usa coluna customerName quando mapeada, senão email
            customerName: explicitName || email,
            customerEmail: email,
            customerPhone: null,
            // Story 19.9 ext: productName mapeada > canal de origem como fallback
            product: explicitProduct || canal || null,
            value,
            sellerName: utm || null,
            saleDate: dt ? dt.toISOString() : null,
            invoiceStatus: null,
            manualSaleId: null,
            sourceLabel: sheetSourceLabel,
            valorRecebido: null,
            negociacao: null,
            refundedAt: null,
            refundReason: null,
            refundStatus,
          });
        }
      }

      out.sort((a, b) => {
        if (!a.saleDate) return 1;
        if (!b.saleDate) return -1;
        return b.saleDate.localeCompare(a.saleDate);
      });

      // Vendas reembolsadas ficam na lista (histórico) mas não somam receita —
      // tanto o reembolso lançado aqui (`refundedAt`) quanto o que veio da
      // coluna de status da planilha (`refundStatus`).
      const reembolsada = (x: UnifiedSale) => !!x.refundedAt || !!x.refundStatus;
      const totalRevenue = out.reduce((s, x) => s + (reembolsada(x) ? 0 : x.value), 0);
      const manualRevenue = out
        .filter((x) => x.source === "manual")
        .reduce((s, x) => s + (reembolsada(x) ? 0 : x.value), 0);
      const spreadsheetRevenue = totalRevenue - manualRevenue;

      return {
        sales: out,
        summary: {
          totalSales: out.length,
          totalRevenue,
          manualSales: manualRows.length,
          manualRevenue,
          spreadsheetSales: out.length - manualRows.length,
          spreadsheetRevenue,
        },
      };
    },
  );

  // ---------------------------------------------------------------
  // DELETE — remove venda manual
  // ---------------------------------------------------------------
  fastify.delete(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/manual-sales/:saleId",
    async (request, reply) => {
      // Guest membro pode operar vendas no evento presencial — membership é
      // validada por getStageContext abaixo (retorna null se não for membro).
      const params = saleParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const stage = await getStageContext(
        params.data.projectId,
        params.data.funnelId,
        params.data.stageId,
        request.userId,
        request.userRole,
      );
      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      const result = await fastify.db
        .delete(manualSales)
        .where(and(eq(manualSales.id, params.data.saleId), eq(manualSales.stageId, params.data.stageId)))
        .returning({ id: manualSales.id });

      if (result.length === 0) {
        return reply.code(404).send({ error: "Venda não encontrada" });
      }

      return { success: true };
    },
  );

  // ---------------------------------------------------------------
  // POST /:saleId/refund — marca a venda como reembolsada (com motivo).
  // Evento Presencial: cliente deu sinal e desistiu — a venda NÃO é apagada
  // (histórico rastreável); ela sai dos totais de faturado/coletado.
  // ---------------------------------------------------------------
  const refundBodySchema = z.object({
    reason: z.string().trim().min(3, "Informe o motivo do reembolso").max(1000),
  });

  fastify.post(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/manual-sales/:saleId/refund",
    async (request, reply) => {
      // Guest membro pode operar vendas no evento presencial — membership é
      // validada por getStageContext abaixo (retorna null se não for membro).
      const params = saleParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const body = refundBodySchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: "Dados inválidos", details: body.error.flatten() });
      }

      const stage = await getStageContext(
        params.data.projectId,
        params.data.funnelId,
        params.data.stageId,
        request.userId,
        request.userRole,
      );
      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      const [existing] = await fastify.db
        .select()
        .from(manualSales)
        .where(and(eq(manualSales.id, params.data.saleId), eq(manualSales.stageId, params.data.stageId)))
        .limit(1);
      if (!existing) return reply.code(404).send({ error: "Venda não encontrada" });
      if (existing.refundedAt) {
        return reply.code(409).send({ error: "Venda já está reembolsada" });
      }

      const [updated] = await fastify.db
        .update(manualSales)
        .set({
          refundedAt: new Date(),
          refundReason: body.data.reason,
          refundedBy: request.userId,
        })
        .where(eq(manualSales.id, params.data.saleId))
        .returning();

      return shapeManualSale(updated);
    },
  );

  // ---------------------------------------------------------------
  // DELETE /:saleId/refund — desfaz o reembolso (lançado por engano).
  // ---------------------------------------------------------------
  fastify.delete(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/manual-sales/:saleId/refund",
    async (request, reply) => {
      const params = saleParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const stage = await getStageContext(
        params.data.projectId,
        params.data.funnelId,
        params.data.stageId,
        request.userId,
        request.userRole,
      );
      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      const [existing] = await fastify.db
        .select()
        .from(manualSales)
        .where(and(eq(manualSales.id, params.data.saleId), eq(manualSales.stageId, params.data.stageId)))
        .limit(1);
      if (!existing) return reply.code(404).send({ error: "Venda não encontrada" });
      if (!existing.refundedAt) {
        return reply.code(409).send({ error: "Venda não está reembolsada" });
      }

      const [updated] = await fastify.db
        .update(manualSales)
        .set({ refundedAt: null, refundReason: null, refundedBy: null })
        .where(eq(manualSales.id, params.data.saleId))
        .returning();

      return shapeManualSale(updated);
    },
  );

  // ---------------------------------------------------------------
  // POST /:saleId/payments — lança um recebimento (o dinheiro entrou).
  // Evento Presencial: a venda combina 10x de R$ 1.000 e, a cada mês, quem
  // cuida do financeiro registra aqui o que caiu — com o dia em que caiu.
  // ---------------------------------------------------------------
  const paymentBodySchema = z.object({
    amount: z.number().positive().finite(),
    /** Dia da ENTRADA do dinheiro. */
    paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Informe a data no formato AAAA-MM-DD"),
    method: z.string().trim().max(40).optional().or(z.literal("").transform(() => undefined)),
    installmentNumber: z.number().int().min(1).max(120).nullable().optional(),
    note: z.string().trim().max(500).optional().or(z.literal("").transform(() => undefined)),
  });

  const paymentParamsSchema = saleParamsSchema.extend({
    paymentId: z.string().uuid(),
  });

  fastify.post(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/manual-sales/:saleId/payments",
    async (request, reply) => {
      const params = saleParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const body = paymentBodySchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: "Dados inválidos", details: body.error.flatten() });
      }

      const stage = await getStageContext(
        params.data.projectId,
        params.data.funnelId,
        params.data.stageId,
        request.userId,
        request.userRole,
      );
      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      const [sale] = await fastify.db
        .select({ id: manualSales.id, installmentCount: manualSales.installmentCount })
        .from(manualSales)
        .where(and(eq(manualSales.id, params.data.saleId), eq(manualSales.stageId, params.data.stageId)))
        .limit(1);
      if (!sale) return reply.code(404).send({ error: "Venda não encontrada" });

      // Apontar para uma parcela que o acordo não tem é erro de digitação, não
      // dado novo: 12ª parcela num acordo de 10 some do calendário em silêncio.
      const parcela = body.data.installmentNumber ?? null;
      if (parcela != null && (sale.installmentCount == null || parcela > sale.installmentCount)) {
        return reply.code(400).send({
          error: sale.installmentCount == null
            ? "Esta venda não tem parcelamento combinado — lance o recebimento sem número de parcela"
            : `O acordo tem ${sale.installmentCount} parcelas — ${parcela} não existe`,
        });
      }

      const [created] = await fastify.db
        .insert(manualSalePayments)
        .values({
          manualSaleId: params.data.saleId,
          amount: body.data.amount.toFixed(2),
          paidAt: body.data.paidAt,
          method: body.data.method ?? null,
          installmentNumber: parcela,
          note: body.data.note ?? null,
          createdBy: request.userId,
        })
        .returning();

      return reply.code(201).send({
        id: created.id,
        amount: Number(created.amount),
        paidAt: created.paidAt,
        method: created.method,
        installmentNumber: created.installmentNumber,
        note: created.note,
        createdAt: created.createdAt.toISOString(),
      });
    },
  );

  // ---------------------------------------------------------------
  // DELETE /:saleId/payments/:paymentId — apaga um lançamento errado.
  // Não existe editar: o log vale pelo que foi lançado, e corrigir é apagar e
  // lançar de novo (quem apagou fica no log do servidor).
  // ---------------------------------------------------------------
  fastify.delete(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/manual-sales/:saleId/payments/:paymentId",
    async (request, reply) => {
      const params = paymentParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const stage = await getStageContext(
        params.data.projectId,
        params.data.funnelId,
        params.data.stageId,
        request.userId,
        request.userRole,
      );
      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      // O saleId entra no WHERE (e não só o paymentId) pra um recebimento de
      // outra venda não ser apagado por um id trocado na URL.
      const [sale] = await fastify.db
        .select({ id: manualSales.id })
        .from(manualSales)
        .where(and(eq(manualSales.id, params.data.saleId), eq(manualSales.stageId, params.data.stageId)))
        .limit(1);
      if (!sale) return reply.code(404).send({ error: "Venda não encontrada" });

      const result = await fastify.db
        .delete(manualSalePayments)
        .where(
          and(
            eq(manualSalePayments.id, params.data.paymentId),
            eq(manualSalePayments.manualSaleId, params.data.saleId),
          ),
        )
        .returning({ id: manualSalePayments.id });

      if (result.length === 0) {
        return reply.code(404).send({ error: "Recebimento não encontrado" });
      }

      return { success: true };
    },
  );

  // ---------------------------------------------------------------
  // POST /:saleId/memberkit-enroll — Story 19.11: matrícula manual/retry
  // ---------------------------------------------------------------
  fastify.post(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/manual-sales/:saleId/memberkit-enroll",
    async (request, reply) => {
      // Guest membro pode operar vendas no evento presencial — membership é
      // validada por getStageContext abaixo (retorna null se não for membro).
      const params = saleParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const stage = await getStageContext(
        params.data.projectId,
        params.data.funnelId,
        params.data.stageId,
        request.userId,
        request.userRole,
      );
      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      const [sale] = await fastify.db
        .select()
        .from(manualSales)
        .where(and(eq(manualSales.id, params.data.saleId), eq(manualSales.stageId, params.data.stageId)))
        .limit(1);
      if (!sale) return reply.code(404).send({ error: "Venda não encontrada" });

      if (!sale.customerEmail) {
        return reply.code(400).send({ error: "Venda sem email — preencha o email do cliente antes de matricular" });
      }

      const status = await runMemberkitEnrollment(params.data.projectId, sale);
      const [refreshed] = await fastify.db
        .select()
        .from(manualSales)
        .where(eq(manualSales.id, sale.id))
        .limit(1);

      if (status !== "enrolled") {
        return reply.code(502).send({ error: "Matrícula no MemberKit não concluída", status, sale: refreshed ? shapeManualSale(refreshed) : null });
      }
      return { status, sale: refreshed ? shapeManualSale(refreshed) : null };
    },
  );

  /**
   * Captação de Evento — lê um comprovante (print ou PDF) e devolve os campos da
   * venda de ingresso preenchidos, pra pessoa conferir e confirmar.
   *
   * NÃO grava nada: quem grava é o POST de sempre, depois da confirmação. Isso
   * é de propósito — extração de imagem erra, e uma venda entrando na base sem
   * ninguém ter olhado é pior do que digitar à mão.
   */
  fastify.post(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/manual-sales/extract-receipt",
    {
      config: {
        // Cada chamada é uma request multimodal paga; 20/min por usuário já cobre
        // o lançamento de uma fila de ingressos sem virar torneira aberta.
        rateLimit: { max: 20, timeWindow: "1 minute" },
      },
    },
    async (request, reply) => {
      if (request.userRole === "guest") return reply.code(403).send({ error: "Acesso negado" });
      const params = stageParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const stage = await getStageContext(
        params.data.projectId,
        params.data.funnelId,
        params.data.stageId,
        request.userId,
        request.userRole,
      );
      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      const arquivo = await request.file();
      if (!arquivo) return reply.code(400).send({ error: "Envie o comprovante (print ou PDF)" });

      const mimeType = arquivo.mimetype;
      if (!MIMES_IMAGEM.has(mimeType) && mimeType !== MIME_PDF) {
        return reply.code(400).send({
          error: "Formato não suportado — envie um print (PNG, JPG, WEBP) ou um PDF",
        });
      }

      const buffer = await arquivo.toBuffer();
      if (buffer.length === 0) return reply.code(400).send({ error: "Arquivo vazio" });

      try {
        const dados = await extrairComprovante(fastify.claude.client, { buffer, mimeType });
        return { dados };
      } catch (err) {
        const mensagem = err instanceof Error ? err.message : String(err);
        fastify.log.error({ err, stageId: params.data.stageId }, "[comprovante] extração falhou");
        // 502: a falha é do provedor/leitura, não do que o cliente mandou — a UI
        // usa isso pra oferecer o preenchimento manual em vez de culpar o arquivo.
        return reply.code(502).send({
          error: "Não consegui ler o comprovante. Preencha os dados à mão.",
          details: mensagem,
        });
      }
    },
  );

  // ---------------------------------------------------------------
  // Comprovante da venda (print ou PDF) — guardar, ver e baixar
  // ---------------------------------------------------------------

  const vendaParamsSchema = stageParamsSchema.extend({ saleId: z.string().uuid() });

  /** A venda existe nesta etapa? Evita anexar comprovante em venda de outro funil. */
  async function acharVendaDaEtapa(stageId: string, saleId: string) {
    const [venda] = await fastify.db
      .select({ id: manualSales.id, customerName: manualSales.customerName })
      .from(manualSales)
      .where(and(eq(manualSales.id, saleId), eq(manualSales.stageId, stageId)))
      .limit(1);
    return venda ?? null;
  }

  /**
   * Anexa (ou substitui) o comprovante de uma venda manual.
   *
   * Separado da criação da venda de propósito: a venda entra por JSON e o
   * arquivo por multipart, e juntar os dois num request só obrigaria a mudar o
   * POST que já funciona — inclusive para quem lança venda sem comprovante.
   */
  fastify.post(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/manual-sales/:saleId/receipt",
    async (request, reply) => {
      if (request.userRole === "guest") return reply.code(403).send({ error: "Acesso negado" });
      const params = vendaParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const stage = await getStageContext(
        params.data.projectId,
        params.data.funnelId,
        params.data.stageId,
        request.userId,
        request.userRole,
      );
      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      const venda = await acharVendaDaEtapa(params.data.stageId, params.data.saleId);
      if (!venda) return reply.code(404).send({ error: "Venda não encontrada nesta etapa" });

      const arquivo = await request.file();
      if (!arquivo) return reply.code(400).send({ error: "Envie o comprovante (print ou PDF)" });
      if (!MIMES_IMAGEM.has(arquivo.mimetype) && arquivo.mimetype !== MIME_PDF) {
        return reply.code(400).send({
          error: "Formato não suportado — envie um print (PNG, JPG, WEBP) ou um PDF",
        });
      }

      const buffer = await arquivo.toBuffer();
      if (buffer.length === 0) return reply.code(400).send({ error: "Arquivo vazio" });
      // O plugin multipart já corta em 10MB; este limite é o do que a gente
      // aceita GUARDAR, que é decisão diferente de quanto aceita receber.
      if (buffer.length > 5 * 1024 * 1024) {
        return reply.code(413).send({ error: "Comprovante maior que 5MB" });
      }

      const valores = {
        manualSaleId: params.data.saleId,
        mimeType: arquivo.mimetype,
        fileName: arquivo.filename?.slice(0, 255) ?? null,
        byteSize: buffer.length,
        conteudo: buffer,
        uploadedBy: request.userId,
      };
      await fastify.db
        .insert(manualSaleReceipts)
        .values(valores)
        // Reenviar substitui: duas versões do mesmo comprovante deixariam
        // qualquer pessoa em dúvida sobre qual vale.
        .onConflictDoUpdate({
          target: manualSaleReceipts.manualSaleId,
          set: {
            mimeType: valores.mimeType,
            fileName: valores.fileName,
            byteSize: valores.byteSize,
            conteudo: valores.conteudo,
            uploadedBy: valores.uploadedBy,
            createdAt: new Date(),
          },
        });

      return reply.code(201).send({ ok: true, byteSize: buffer.length, mimeType: arquivo.mimetype });
    },
  );

  /**
   * Devolve o comprovante para a tela exibir.
   *
   * `inline` para o navegador renderizar dentro do app (imagem ou PDF); com
   * `?download=1`, vira anexo com o nome original. Cache privado: é documento de
   * cliente, não pode ficar em cache compartilhado de proxy.
   */
  fastify.get(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/manual-sales/:saleId/receipt",
    async (request, reply) => {
      const params = vendaParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const stage = await getStageContext(
        params.data.projectId,
        params.data.funnelId,
        params.data.stageId,
        request.userId,
        request.userRole,
      );
      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      const [receipt] = await fastify.db
        .select()
        .from(manualSaleReceipts)
        .where(eq(manualSaleReceipts.manualSaleId, params.data.saleId))
        .limit(1);
      if (!receipt) return reply.code(404).send({ error: "Sem comprovante para esta venda" });

      const baixar = (request.query as { download?: string }).download === "1";
      const nome = receipt.fileName ?? `comprovante-${params.data.saleId.slice(0, 8)}`;
      return reply
        .header("Content-Type", receipt.mimeType)
        .header("Content-Length", String(receipt.byteSize))
        .header("Cache-Control", "private, max-age=300")
        .header(
          "Content-Disposition",
          `${baixar ? "attachment" : "inline"}; filename="${nome.replace(/"/g, "")}"`,
        )
        .send(receipt.conteudo);
    },
  );

  /** Remove o comprovante (a venda continua). */
  fastify.delete(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/manual-sales/:saleId/receipt",
    async (request, reply) => {
      if (request.userRole === "guest") return reply.code(403).send({ error: "Acesso negado" });
      const params = vendaParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const stage = await getStageContext(
        params.data.projectId,
        params.data.funnelId,
        params.data.stageId,
        request.userId,
        request.userRole,
      );
      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      const apagados = await fastify.db
        .delete(manualSaleReceipts)
        .where(eq(manualSaleReceipts.manualSaleId, params.data.saleId))
        .returning({ id: manualSaleReceipts.id });
      if (apagados.length === 0) return reply.code(404).send({ error: "Sem comprovante para esta venda" });
      return reply.code(204).send();
    },
  );

  // ---------------------------------------------------------------
  // Exportação CSV
  // ---------------------------------------------------------------

  /** Escapa um campo de CSV: aspas dobradas e o valor entre aspas quando precisa. */
  function csvCampo(valor: unknown): string {
    if (valor === null || valor === undefined) return "";
    const texto = String(valor);
    return /[";\n\r]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
  }

  /**
   * Todas as vendas manuais da etapa em CSV.
   *
   * Separador `;` e BOM UTF-8 porque o destino real é o Excel em português: com
   * vírgula ele joga a linha inteira numa coluna só, e sem BOM come os acentos.
   * O valor sai com vírgula decimal pelo mesmo motivo.
   *
   * Sem recorte de período: exportação existe para fechar mês e conferir com o
   * financeiro, e um filtro escondido de 30 dias faria a planilha mentir por
   * omissão. Quem quiser recortar, recorta na planilha.
   */
  fastify.get(
    "/api/projects/:projectId/funnels/:funnelId/stages/:stageId/manual-sales/export.csv",
    async (request, reply) => {
      const params = stageParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "Parâmetros inválidos" });

      const stage = await getStageContext(
        params.data.projectId,
        params.data.funnelId,
        params.data.stageId,
        request.userId,
        request.userRole,
      );
      if (!stage) return reply.code(404).send({ error: "Etapa não encontrada" });

      const rows = await fastify.db
        .select()
        .from(manualSales)
        .where(eq(manualSales.stageId, params.data.stageId))
        .orderBy(desc(manualSales.saleDate));

      const comComprovante = new Set(
        rows.length === 0
          ? []
          : (
              await fastify.db
                .select({ manualSaleId: manualSaleReceipts.manualSaleId })
                .from(manualSaleReceipts)
                .where(inArray(manualSaleReceipts.manualSaleId, rows.map((r) => r.id)))
            ).map((r) => r.manualSaleId),
      );

      const dataBr = (d: Date | string | null) => {
        if (!d) return "";
        const data = typeof d === "string" ? new Date(d) : d;
        return Number.isNaN(data.getTime()) ? "" : data.toLocaleDateString("pt-BR");
      };
      const numeroBr = (v: unknown) => String(Number(v ?? 0).toFixed(2)).replace(".", ",");

      const colunas = [
        "Data da venda", "Cliente", "E-mail", "Telefone", "CPF", "Produto",
        "Valor", "Valor recebido", "Forma de pagamento", "Parcelas", "Valor da parcela",
        "Vendedor", "Status nota", "Negociação", "Memberkit", "Reembolsada em",
        "Motivo do reembolso", "Tem comprovante", "Criada em",
      ];

      const linhas = rows.map((r) =>
        [
          dataBr(r.saleDate),
          r.customerName,
          r.customerEmail,
          r.customerPhone,
          r.customerCpf,
          r.product,
          numeroBr(r.value),
          r.valorRecebido === null || r.valorRecebido === undefined ? "" : numeroBr(r.valorRecebido),
          r.paymentMethod,
          r.installmentCount ?? "",
          r.installmentAmount === null || r.installmentAmount === undefined ? "" : numeroBr(r.installmentAmount),
          r.sellerName,
          r.invoiceStatus,
          r.negociacao,
          r.memberkitStatus,
          dataBr(r.refundedAt),
          r.refundReason,
          comComprovante.has(r.id) ? "sim" : "não",
          dataBr(r.createdAt),
        ]
          .map(csvCampo)
          .join(";"),
      );

      // BOM na frente: sem ele o Excel abre "João" como "JoÃ£o".
      const csv = "\uFEFF" + [colunas.join(";"), ...linhas].join("\r\n");
      const nomeArquivo = `vendas-manuais-${new Date().toISOString().slice(0, 10)}.csv`;

      return reply
        .header("Content-Type", "text/csv; charset=utf-8")
        .header("Content-Disposition", `attachment; filename="${nomeArquivo}"`)
        .send(csv);
    },
  );
});
