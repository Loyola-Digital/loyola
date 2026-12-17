/**
 * ## Unicidade: o NOME e a FORMA têm de bater com o banco
 *
 * O boot roda `drizzle-kit push`, que compara este arquivo com o banco. Quando
 * uma regra de unicidade existe no banco com OUTRO nome, ou como índice onde
 * aqui está declarada como constraint, o push a considera faltando, tenta
 * criá-la e — se a tabela tiver linhas — abre o diálogo "quer truncar?". Sem
 * terminal, ele encerra ali com status 0: nada do schema é aplicado e nem a
 * tabela nova de outra feature chega ao banco (foi o que aconteceu em
 * 23/11/2026). Daí as duas regras:
 *
 * - **`.unique()` pelado só em coluna cuja constraint o drizzle criou** (nome
 *   `<tabela>_<coluna>_unique`). O que nasceu por SQL à mão leva o nome do
 *   Postgres, `<tabela>_<coluna>_key`, e precisa de `.unique("..._key")`.
 * - **`unique(...)` para constraint, `uniqueIndex(...)` para índice.** São
 *   coisas diferentes no catálogo, e o push não aceita uma pela outra.
 *
 * Para conferir tudo de uma vez: compare `unique("x")`/`uniqueIndex("x")` deste
 * arquivo com `pg_constraint` (contype='u') e `pg_indexes`.
 */

import {
  pgTable,
  uuid,
  text,
  varchar,
  timestamp,
  date,
  integer,
  boolean,
  pgEnum,
  jsonb,
  index,
  uniqueIndex,
  unique,
  check,
  primaryKey,
  numeric,
  bigint,
  bigserial,
  real,
  doublePrecision,
  customType,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
// Story 49.1 — só tipos (apagados no build): o vocabulário vive no service.
import type {
  DimensaoDeCriativo,
  EtapaDoLancamento,
  PerguntasConfirmadasGravadas,
  RespostaEtapaExtraEmAndamento,
  FaseQuePodeNaoTerAcontecido,
  SituacaoDoLancamento,
} from "../services/debriefing-config.js";

/**
 * `bytea` — binário cru no Postgres.
 *
 * O Drizzle não traz esse tipo pronto. A alternativa seria guardar base64 em
 * `text`, que infla 33% e obriga a converter dos dois lados a cada leitura.
 */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

// ============================================================
// ENUMS
// ============================================================

export const userRoleEnum = pgEnum("user_role", [
  "copywriter",
  "strategist",
  "manager",
  "admin",
  "guest",
]);

export const userStatusEnum = pgEnum("user_status", [
  "active",
  "pending",
  "blocked",
]);

export const messageRoleEnum = pgEnum("message_role", ["user", "assistant"]);

export const taskStatusEnum = pgEnum("task_status", [
  "pending",
  "open",
  "in_progress",
  "review",
  "done",
  "cancelled",
]);

export const taskPriorityEnum = pgEnum("task_priority", [
  "urgent",
  "high",
  "normal",
  "low",
]);

// ============================================================
// TABLES
// ============================================================

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clerkId: text("clerk_id").notNull(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    avatarUrl: text("avatar_url"),
    role: userRoleEnum("role").notNull().default("copywriter"),
    /**
     * Aparece nas listas de seleção de pessoa (atribuir PDI, escolher vendedor…).
     * Existe porque nem toda linha de `users` é gente do time: sobra conta de
     * teste, de ambiente local e a provisionada com e-mail placeholder quando o
     * Clerk não devolve o e-mail. Elas não podem ser apagadas (viram donas de
     * dados), mas não deveriam poluir um seletor.
     */
    listed: boolean("listed").notNull().default(true),
    status: userStatusEnum("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("uq_users_clerk_id").on(table.clerkId),
    uniqueIndex("uq_users_email").on(table.email),
  ],
);

// ============================================================
// API KEYS (EPIC-36 — Meta Ads Creative Intelligence API / MCP)
// ============================================================
// Credencial máquina-a-máquina para consumo da API pública (Story 36.1).
// Guarda apenas o hash SHA-256 da chave (irreversível) — o texto puro é exibido
// uma única vez na criação. Consumida pelo middleware da Story 36.2.

export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    keyPrefix: text("key_prefix").notNull(),
    keyHash: text("key_hash").notNull(),
    scopes: jsonb("scopes").$type<string[]>().notNull().default(["meta:read"]),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("uq_api_keys_key_hash").on(table.keyHash),
    index("idx_api_keys_created_by").on(table.createdBy),
  ],
);

// ============================================================
// PROJECTS TABLES (EPIC-4)
// ============================================================

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: varchar("name", { length: 100 }).notNull(),
    clientName: varchar("client_name", { length: 100 }).notNull(),
    description: text("description"),
    color: varchar("color", { length: 7 }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("idx_projects_created_by").on(table.createdBy)],
);

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    mindId: text("mind_id").notNull(),
    mindName: text("mind_name").notNull(),
    squadId: text("squad_id").notNull(),
    title: text("title"),
    messageCount: integer("message_count").notNull().default(0),
    totalTokens: integer("total_tokens").notNull().default(0),
    projectId: uuid("project_id").references(() => projects.id, {
      onDelete: "set null",
    }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_conversations_user_updated")
      .on(table.userId, table.updatedAt)
      .where(sql`deleted_at IS NULL`),
    index("idx_conversations_user_mind")
      .on(table.userId, table.mindId)
      .where(sql`deleted_at IS NULL`),
    index("idx_conversations_project").on(table.projectId),
    check("chk_message_count_positive", sql`message_count >= 0`),
    check("chk_total_tokens_positive", sql`total_tokens >= 0`),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    role: messageRoleEnum("role").notNull(),
    content: text("content").notNull(),
    tokensUsed: integer("tokens_used"),
    metadata: jsonb("metadata").$type<{
      model?: string;
      inputTokens?: number;
      outputTokens?: number;
      taskDetected?: boolean;
      finishReason?: string;
      attachments?: Array<{
        filename: string;
        mimeType: string;
        textLength: number;
      }>;
    }>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_messages_conversation_created").on(
      table.conversationId,
      table.createdAt,
    ),
    check("chk_message_content_not_empty", sql`length(content) > 0`),
  ],
);

export const delegatedTasks = pgTable(
  "delegated_tasks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    messageId: uuid("message_id").references(() => messages.id, {
      onDelete: "set null",
    }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    mindId: text("mind_id").notNull(),
    clickupTaskId: text("clickup_task_id").notNull(),
    clickupUrl: text("clickup_url").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    status: taskStatusEnum("status").notNull().default("open"),
    priority: taskPriorityEnum("priority").notNull().default("normal"),
    tags: text("tags").array(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_tasks_user_created").on(table.userId, table.createdAt),
    index("idx_tasks_user_status").on(table.userId, table.status),
    index("idx_tasks_conversation").on(table.conversationId),
    uniqueIndex("uq_tasks_clickup_task_id").on(table.clickupTaskId),
    check("chk_task_title_not_empty", sql`length(title) > 0`),
    check("chk_task_clickup_url", sql`clickup_url LIKE 'https://%'`),
  ],
);

// ============================================================
// INSTAGRAM TABLES (EPIC-3)
// ============================================================

export const instagramAccounts = pgTable(
  "instagram_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountName: varchar("account_name", { length: 100 }).notNull(),
    instagramUserId: varchar("instagram_user_id", { length: 50 }).notNull(),
    instagramUsername: varchar("instagram_username", { length: 50 }),
    accessTokenEncrypted: text("access_token_encrypted").notNull(),
    accessTokenIv: text("access_token_iv").notNull(),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    profilePictureUrl: text("profile_picture_url"),
    isActive: boolean("is_active").notNull().default(true),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("uq_ig_accounts_instagram_user_id").on(table.instagramUserId),
    index("idx_ig_accounts_user").on(table.userId),
  ],
);

// Many-to-many: one Instagram account can belong to multiple projects
export const instagramAccountProjects = pgTable(
  "instagram_account_projects",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => instagramAccounts.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("uq_ig_account_project").on(table.accountId, table.projectId),
    index("idx_ig_account_projects_account").on(table.accountId),
    index("idx_ig_account_projects_project").on(table.projectId),
  ],
);

// ============================================================
// GUEST ACCESS TABLES (EPIC-5)
// ============================================================

export const projectInvitations = pgTable(
  "project_invitations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    invitedBy: uuid("invited_by")
      .notNull()
      .references(() => users.id),
    email: text("email").notNull(),
    token: text("token").notNull().unique(),
    /** O escopo já vai no convite: quem aceitar entra limitado (migration 0152). */
    funnelId: uuid("funnel_id"),
    stageId: uuid("stage_id"),
    permissions: jsonb("permissions").notNull().default({
      instagram: true,
      traffic: true,
      youtubeAds: true,
      youtubeOrganic: true,
      conversations: true,
      mind: true,
    }),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_project_invitations_token").on(table.token),
    index("idx_project_invitations_project").on(table.projectId),
  ],
);

export const projectMembers = pgTable(
  "project_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("guest"),
    /**
     * Até onde o convidado enxerga DENTRO da empresa (migration 0152).
     * `null` = sem limite, que é o convidado de antes. Ver
     * `services/escopo-do-convidado.ts`.
     */
    funnelId: uuid("funnel_id").references(() => funnels.id, { onDelete: "cascade" }),
    stageId: uuid("stage_id").references(() => funnelStages.id, { onDelete: "cascade" }),
    permissions: jsonb("permissions").notNull().default({
      instagram: true,
      traffic: true,
      youtubeAds: true,
      youtubeOrganic: true,
      conversations: true,
      mind: true,
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("uq_project_members_project_user").on(table.projectId, table.userId),
    index("idx_project_members_project").on(table.projectId),
    index("idx_project_members_user").on(table.userId),
  ],
);

export const projectMinds = pgTable(
  "project_minds",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    mindId: text("mind_id").notNull(),
    addedBy: uuid("added_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("uq_project_minds_project_mind").on(table.projectId, table.mindId),
    index("idx_project_minds_project").on(table.projectId),
    index("idx_project_minds_mind").on(table.mindId),
  ],
);

export const instagramMetricsCache = pgTable(
  "instagram_metrics_cache",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => instagramAccounts.id, { onDelete: "cascade" }),
    metricType: varchar("metric_type", { length: 50 }).notNull(),
    metricData: jsonb("metric_data").notNull(),
    periodStart: date("period_start"),
    periodEnd: date("period_end"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    unique("uq_ig_metrics_account_type_period").on(
      table.accountId,
      table.metricType,
      table.periodStart,
      table.periodEnd,
    ),
    index("idx_ig_metrics_account").on(table.accountId),
    index("idx_ig_metrics_expires").on(table.expiresAt),
  ],
);

/**
 * Métricas de cada post do Instagram, guardadas de vez.
 *
 * A Meta deixa fazer 200 chamadas por hora por conta, e a lista de posts
 * pedia insights de UM EM UM: 100 posts = 100 chamadas por abertura de tela.
 * Aqui o número fica guardado — o de um post de ontem não muda mais — e a
 * tela lê do banco. `insightsAt` diz quando foi buscado e decide se vale
 * perguntar de novo (ver `precisaBuscarInsights`).
 */
export const instagramPostMetrics = pgTable(
  "instagram_post_metrics",
  {
    accountId: uuid("account_id")
      .notNull()
      .references(() => instagramAccounts.id, { onDelete: "cascade" }),
    mediaId: varchar("media_id", { length: 64 }).notNull(),
    postedAt: timestamp("posted_at", { withTimezone: true }).notNull(),
    mediaType: varchar("media_type", { length: 32 }),
    mediaProductType: varchar("media_product_type", { length: 32 }),
    caption: text("caption"),
    permalink: text("permalink"),
    likeCount: integer("like_count"),
    commentsCount: integer("comments_count"),
    reach: integer("reach"),
    views: integer("views"),
    saved: integer("saved"),
    shares: integer("shares"),
    follows: integer("follows"),
    /** % das views do Reels que pularam nos 3 primeiros segundos. */
    skipRate: numeric("skip_rate", { precision: 5, scale: 2 }),
    avgWatchTimeMs: integer("avg_watch_time_ms"),
    /** Quando os insights foram buscados. Null = nunca. */
    insightsAt: timestamp("insights_at", { withTimezone: true }),
    /**
     * Seguidores digitados à mão, copiados do painel do Instagram.
     *
     * Coluna separada de `follows`: a Meta recusa essa métrica em Reels, e o
     * que a API devolve não pode se misturar com o que alguém digitou.
     */
    followsManual: integer("follows_manual"),
    followsManualBy: uuid("follows_manual_by").references(() => users.id, { onDelete: "set null" }),
    followsManualAt: timestamp("follows_manual_at", { withTimezone: true }),
    /**
     * Tema do conteúdo — a etiqueta que agrupa posts por assunto.
     *
     * Não há tabela de temas: a lista de uma conta é o `distinct` desta coluna.
     * Uma tabela exigiria cadastrar antes de etiquetar, e o vocabulário de cada
     * perfil só aparece depois de ver os posts. A IA recebe os temas que já
     * existem e é instruída a reaproveitá-los, para a lista não virar sinônimo.
     */
    tema: varchar("tema", { length: 60 }),
    /** `ia` = sugerido e ainda não revisado; `manual` = alguém do time decidiu. */
    temaFonte: varchar("tema_fonte", { length: 10 }),
    temaPor: uuid("tema_por").references(() => users.id, { onDelete: "set null" }),
    temaEm: timestamp("tema_em", { withTimezone: true }),
    /** Leitura da IA sobre este post (ver `instagram-analise-de-post.ts`). */
    analise: jsonb("analise"),
    analiseEm: timestamp("analise_em", { withTimezone: true }),
    analisePor: uuid("analise_por").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.accountId, table.mediaId] }),
    index("idx_ig_post_metrics_conta_data").on(table.accountId, table.postedAt),
  ],
);

/**
 * As metas do mês de uma conta do Instagram.
 *
 * Sem meta não existe semáforo: "683 mil de alcance" não é bom nem ruim até
 * alguém dizer o que se esperava. É a linha que transforma a tela de relatório
 * em tela de decisão.
 *
 * Uma linha por conta e mês (`YYYY-MM`). Metas por formato ficam em JSONB
 * porque são três números para cada um dos três formatos e mudam juntas —
 * nove colunas diriam a mesma coisa e exigiriam migration a cada formato novo.
 */
export const instagramMonthlyGoals = pgTable(
  "instagram_monthly_goals",
  {
    accountId: uuid("account_id")
      .notNull()
      .references(() => instagramAccounts.id, { onDelete: "cascade" }),
    /** `YYYY-MM`. */
    mes: varchar("mes", { length: 7 }).notNull(),
    /** Seguidores novos menos os que saíram. */
    saldoSeguidores: integer("saldo_seguidores"),
    alcance: integer("alcance"),
    posts: integer("posts"),
    /**
     * `{ reels: { freq, alcance, interesse }, carrossel: {...}, estatico: {...} }`
     * — posts por semana, alcance mediano por post e interesse por mil.
     */
    metasPorFormato: jsonb("metas_por_formato"),
    /**
     * As três frases do relatório do mês: onde estamos, o que aprendemos e
     * qual é a prioridade seguinte.
     *
     * Texto de gente, não número: é a leitura que nenhum dado produz sozinho,
     * e é a primeira coisa que o cliente lê no relatório.
     */
    resumoOndeEstamos: text("resumo_onde_estamos"),
    resumoAprendizado: text("resumo_aprendizado"),
    resumoPrioridade: text("resumo_prioridade"),
    /** `[{ oQue, responsavel, prazo, status }]` — no máximo três por mês. */
    plano: jsonb("plano"),
    atualizadoEm: timestamp("atualizado_em", { withTimezone: true }).defaultNow().notNull(),
    atualizadoPor: uuid("atualizado_por").references(() => users.id, { onDelete: "set null" }),
  },
  (table) => [primaryKey({ columns: [table.accountId, table.mes] })],
);

// ============================================================
// META ADS TABLES (EPIC-6)
// ============================================================

export const metaAdsAccounts = pgTable(
  "meta_ads_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountName: varchar("account_name", { length: 100 }).notNull(),
    metaAccountId: varchar("meta_account_id", { length: 50 }).notNull(),
    accessTokenEncrypted: text("access_token_encrypted").notNull(),
    accessTokenIv: text("access_token_iv").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    /**
     * Story 52.1 — último `account_status` visto pelo ciclo da Meta. `null` =
     * nunca lido. É o que permite avisar por TRANSIÇÃO: sem ele, o aviso de
     * pagamento travado sairia a cada 15 min, para sempre.
     */
    lastAccountStatus: integer("last_account_status"),
    lastStatusAt: timestamp("last_status_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("uq_meta_ads_meta_account_id").on(table.metaAccountId),
    index("idx_meta_ads_created_by").on(table.createdBy),
  ],
);

export const metaAdsAccountProjects = pgTable(
  "meta_ads_account_projects",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => metaAdsAccounts.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("uq_meta_ads_account_project").on(table.accountId, table.projectId),
    index("idx_meta_ads_account_projects_account").on(table.accountId),
    index("idx_meta_ads_account_projects_project").on(table.projectId),
  ],
);

// ============================================================
// CONTAS DE WHATSAPP (EPIC-50 — Story 50.1)
// ============================================================
// A credencial da conta de WhatsApp (WABA), de onde saem os disparos de X1.
//
// PRÓPRIA, e não uma coluna em `meta_ads_accounts`: o token do WhatsApp não tem
// `ads_read` e o de anúncios não tem `whatsapp_business_management` — escopo de
// token é congelado no nascimento, então são dois tokens por força da Meta.
// Também é proteção: apagar uma linha de `meta_ads_accounts` anula o vínculo
// Meta de todo funil e etapa (ON DELETE SET NULL). Nada referencia esta tabela.

export const whatsappAccounts = pgTable(
  "whatsapp_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountName: varchar("account_name", { length: 100 }).notNull(),
    /**
     * DIGITADO, nunca descoberto: `/me/assigned_whatsapp_business_accounts`
     * devolve `{"data":[]}` mesmo com o ativo atribuído, porque a conta vive em
     * outra BM. Bater no id direto funciona.
     */
    wabaId: varchar("waba_id", { length: 50 }).notNull(),
    accessTokenEncrypted: text("access_token_encrypted").notNull(),
    accessTokenIv: text("access_token_iv").notNull(),
    /** O `template_analytics` devolve custo sem dizer a moeda. */
    currency: varchar("currency", { length: 3 }).notNull().default("USD"),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("uq_whatsapp_waba_id").on(table.wabaId),
    index("idx_whatsapp_accounts_created_by").on(table.createdBy),
  ],
);

export const whatsappAccountProjects = pgTable(
  "whatsapp_account_projects",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => whatsappAccounts.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("uq_whatsapp_account_project").on(table.accountId, table.projectId),
    index("idx_whatsapp_account_projects_account").on(table.accountId),
    index("idx_whatsapp_account_projects_project").on(table.projectId),
  ],
);

// ============================================================
// CONEXÕES DE POSTHOG (EPIC-51 — Story 51.1)
// ============================================================
// A credencial do PostHog, preenchida pela tela de Ajustes — não por variável
// de ambiente. Mesmo molde de `meta_ads_accounts` e `whatsapp_accounts`, e pelo
// mesmo motivo: a chave é por EMPRESA, e quem administra o painel troca a chave
// sem precisar de deploy.

export const posthogConnections = pgTable(
  "posthog_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    connectionName: varchar("connection_name", { length: 100 }).notNull(),
    /** Só PostHog Cloud ou subdomínio `.posthog.com` — validado na API, para a
     * credencial não virar um proxy para endereço interno. */
    host: varchar("host", { length: 255 }).notNull().default("https://us.posthog.com"),
    /** O id numérico do projeto no PostHog (ex.: `388531`), como texto. */
    projectId: varchar("project_id", { length: 50 }).notNull(),
    apiKeyEncrypted: text("api_key_encrypted").notNull(),
    apiKeyIv: text("api_key_iv").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("uq_posthog_host_project").on(table.host, table.projectId),
    index("idx_posthog_connections_created_by").on(table.createdBy),
  ],
);

export const posthogConnectionProjects = pgTable(
  "posthog_connection_projects",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => posthogConnections.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("uq_posthog_connection_project").on(table.connectionId, table.projectId),
    index("idx_posthog_connection_projects_connection").on(table.connectionId),
    index("idx_posthog_connection_projects_project").on(table.projectId),
  ],
);

// ============================================================
// GOOGLE ADS TABLES (EPIC-12)
// ============================================================

export const googleAdsAccounts = pgTable(
  "google_ads_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountName: varchar("account_name", { length: 100 }).notNull(),
    customerId: varchar("customer_id", { length: 20 }).notNull(),
    developerTokenEncrypted: text("developer_token_encrypted").notNull(),
    developerTokenIv: text("developer_token_iv").notNull(),
    refreshTokenEncrypted: text("refresh_token_encrypted").notNull(),
    refreshTokenIv: text("refresh_token_iv").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("uq_google_ads_customer_id").on(table.customerId),
    index("idx_google_ads_created_by").on(table.createdBy),
  ],
);

export const googleAdsAccountProjects = pgTable(
  "google_ads_account_projects",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => googleAdsAccounts.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("uq_google_ads_account_project").on(
      table.accountId,
      table.projectId,
    ),
    index("idx_google_ads_account_projects_account").on(table.accountId),
    index("idx_google_ads_account_projects_project").on(table.projectId),
  ],
);

// ============================================================
// YOUTUBE CHANNELS TABLES (EPIC-13)
// ============================================================

export const youtubeChannels = pgTable(
  "youtube_channels",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    channelId: varchar("channel_id", { length: 50 }).notNull(),
    channelName: varchar("channel_name", { length: 255 }).notNull(),
    thumbnailUrl: text("thumbnail_url"),
    subscriberCount: integer("subscriber_count").default(0),
    refreshTokenEncrypted: text("refresh_token_encrypted").notNull(),
    refreshTokenIv: text("refresh_token_iv").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("uq_youtube_channel_id").on(table.channelId),
    index("idx_youtube_channels_created_by").on(table.createdBy),
  ],
);

export const youtubeChannelProjects = pgTable(
  "youtube_channel_projects",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    channelId: uuid("channel_id")
      .notNull()
      .references(() => youtubeChannels.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("uq_youtube_channel_project").on(table.channelId, table.projectId),
    index("idx_youtube_channel_projects_channel").on(table.channelId),
    index("idx_youtube_channel_projects_project").on(table.projectId),
  ],
);

// ============================================================
// FUNNELS TABLES (EPIC-10)
// ============================================================

export const funnelTypeEnum = pgEnum("funnel_type", [
  "launch",
  "perpetual",
  "mobile",
]);

export const funnels = pgTable(
  "funnels",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 255 }).notNull(),
    type: funnelTypeEnum("type").notNull(),
    metaAccountId: uuid("meta_account_id").references(
      () => metaAdsAccounts.id,
      {
        onDelete: "set null",
      },
    ),
    campaigns: jsonb("campaigns")
      .notNull()
      .default([])
      .$type<{ id: string; name: string }[]>(),
    googleAdsAccountId: uuid("google_ads_account_id").references(
      () => googleAdsAccounts.id,
      { onDelete: "set null" },
    ),
    googleAdsCampaigns: jsonb("google_ads_campaigns")
      .notNull()
      .default([])
      .$type<{ id: string; name: string }[]>(),
    switchyFolderIds: jsonb("switchy_folder_ids")
      .notNull()
      .default([])
      .$type<{ id: number; name: string }[]>(),
    switchyLinkedLinks: jsonb("switchy_linked_links")
      .notNull()
      .default([])
      .$type<{ uniq: number; id: string; domain: string }[]>(),
    compareFunnelId: uuid("compare_funnel_id").references(
      (): AnyPgColumn => funnels.id,
      { onDelete: "set null" },
    ),
    /**
     * Dia 1 do funil comparado, quando não é o primeiro dia de veiculação.
     *
     * Lançamento que roda tráfego semanas antes de abrir carrinho tem um começo
     * "de verdade" diferente do primeiro anúncio — alinhar por veiculação põe o
     * D1 do antigo num dia sem venda e entorta a comparação inteira.
     */
    compareStartDate: varchar("compare_start_date", { length: 10 }),
    matchCode: varchar("match_code", { length: 50 }),
    /** IDs de campanhas órfãs (Epic 25) que o usuário escolheu OCULTAR do banner
     * de "campanhas não selecionadas". Persistido no funil → vale pra todos os
     * usuários do projeto. Campanhas novas que casem o matchCode ainda aparecem. */
    dismissedOrphanCampaigns: jsonb("dismissed_orphan_campaigns")
      .notNull()
      .default([])
      .$type<string[]>(),
    /** Story 18.19 fix: persistir Meta Total e Data Final do gráfico
     * "Leads: Reais vs Projeção vs Meta" no DB (antes em localStorage). */
    leadsGoalMeta: integer("leads_goal_meta"),
    leadsGoalDataFinal: date("leads_goal_data_final"),
    lastAuditAt: timestamp("last_audit_at", { withTimezone: true }),
    lastAuditBy: uuid("last_audit_by").references(() => users.id, {
      onDelete: "set null",
    }),
    auditStatus: varchar("audit_status", { length: 20 })
      .default("pending")
      .notNull(),
    /** Story 10.8: ordem manual dentro do tipo (perpetuals/launches). Hard rule
     * "perpétuos antes de lançamentos" é enforced no endpoint, não no schema. */
    sortOrder: integer("sort_order").notNull().default(0),
    /**
     * A chave pública do tracking próprio (migration 0187).
     *
     * Mora no funil, e não em tabela à parte, porque o coletor resolve a chave
     * em TODA requisição: índice único aqui é uma busca, não um join. NULL =
     * tracking desligado. Rotacionar invalida o que já foi colado no GTM.
     */
    trackingKey: varchar("tracking_key", { length: 32 }),
    /**
     * Quais caminhos do domínio são desta campanha (migration 0188).
     *
     * O GTM é do domínio inteiro: a tag dispara em toda LP do expert, de todas
     * as campanhas. Esta lista é o que separa. VAZIA = modo descoberta, mostra
     * tudo que chega — é como se descobre quais caminhos existem.
     */
    trackingPaths: jsonb("tracking_paths").$type<string[]>().notNull().default([]),
    /** Story 10.9: soft archive. NULL = ativo, NOT NULL = arquivado. */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    archivedBy: uuid("archived_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_funnels_project").on(table.projectId),
    index("idx_funnels_project_sort").on(
      table.projectId,
      table.type,
      table.sortOrder,
    ),
  ],
);

// ============================================================
// FUNNEL STAGES (EPIC-19)
// ============================================================

/**
 * Mapa do funil — os blocos e conectores que o time desenha.
 *
 * Um lançamento real tem mais peças do que etapas: anúncio, LP, VSL, checkout,
 * order bump, upsell, e-mail, remarketing. A cadeia de `funnel_stages` cobre as
 * etapas; o resto vivia em Figma, Miro ou na cabeça de quem montou.
 *
 * O desenho é um DOCUMENTO — lido e salvo inteiro, por um funil só, sem
 * consulta relacional em cima —, então mora em JSONB. Normalizar traria junção
 * e migração a cada campo novo do canvas, sem ganho nenhum de consulta.
 */
export const funnelMaps = pgTable("funnel_maps", {
  id: uuid("id").defaultRandom().primaryKey(),
  /**
   * O mapa é de uma ETAPA do tipo `mapa`, não do funil.
   *
   * Assim ele aparece na lista de etapas como qualquer outra, com nome próprio
   * — e um funil pode ter mais de um desenho (o do lançamento e o do perpétuo,
   * por exemplo) sem que um sobrescreva o outro.
   */
  stageId: uuid("stage_id")
    .unique("funnel_maps_stage_id_key")
    .references(() => funnelStages.id, { onDelete: "cascade" }),
  /**
   * Nome próprio, para o mapa que não tem etapa.
   *
   * Quando há etapa, o nome vem dela — e é assim nos mapas antigos, que têm
   * este campo vazio. A leitura resolve com `stage.name ?? map.name`.
   */
  name: varchar("name", { length: 160 }),
  /**
   * Empresa, opcional e independente do funil.
   *
   * Um rascunho pode já ser "da FZ" sem estar preso a um lançamento. Vazio
   * significa interno: a regra de acesso é "membro do projeto", e sem projeto
   * não há membro para conferir — então guest não vê.
   */
  projectId: uuid("project_id").references(() => projects.id, {
    onDelete: "set null",
  }),
  /** Abas do mapa, cada uma com seus blocos e conectores. */
  tabs: jsonb("tabs")
    .$type<
      Array<{
        id: string;
        name: string;
        boxes: Array<{
          id: string;
          type: string;
          label: string;
          x: number;
          y: number;
          width: number;
          height: number;
          color: string;
          /** ativo | construcao | otimizar | pausado */
          status: string;
          /** Etapa do Loyola X que este bloco representa, quando representa. */
          stageId?: string | null;
          notes?: string | null;
          url?: string | null;
          /**
           * Imagem do bloco `imagem` — print de página, criativo, referência.
           *
           * Mora no JSONB junto com o resto do bloco, sem coluna nova. O
           * arquivo vai para o bucket com prefixo `mapa/`, e `imageKey` é o
           * que permite apagá-lo de lá quando o bloco sair.
           */
          imageUrl?: string | null;
          imageKey?: string | null;
          /** Bloco `forma`: qual figura desenhar (quadrado, círculo…). */
          forma?: string | null;
        }>;
        connectors: Array<{
          id: string;
          fromBox: string;
          fromPoint: string;
          toBox: string;
          toPoint: string;
          /** solid | dashed */
          type: string;
          label?: string | null;
        }>;
      }>
    >()
    .notNull()
    .default([]),
  /**
   * Segredo do link público. `null` = mapa não compartilhado.
   *
   * Não é o `id`: o id circula em URL interna, log e print, e publicar por ele
   * tornaria público todo mapa cujo id alguém já viu, sem volta. Revogar é
   * voltar a `null` — o link antigo morre na hora. Índice único parcial na
   * migration 0147.
   */
  shareToken: varchar("share_token", { length: 64 }),
  updatedBy: uuid("updated_by").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const funnelStages = pgTable(
  "funnel_stages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    funnelId: uuid("funnel_id")
      .notNull()
      .references(() => funnels.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 255 }).notNull(),
    metaAccountId: uuid("meta_account_id").references(
      () => metaAdsAccounts.id,
      {
        onDelete: "set null",
      },
    ),
    campaigns: jsonb("campaigns")
      .notNull()
      .default([])
      .$type<{ id: string; name: string }[]>(),
    googleAdsAccountId: uuid("google_ads_account_id").references(
      () => googleAdsAccounts.id,
      { onDelete: "set null" },
    ),
    googleAdsCampaigns: jsonb("google_ads_campaigns")
      .notNull()
      .default([])
      .$type<{ id: string; name: string }[]>(),
    switchyFolderIds: jsonb("switchy_folder_ids")
      .notNull()
      .default([])
      .$type<{ id: number; name: string }[]>(),
    switchyLinkedLinks: jsonb("switchy_linked_links")
      .notNull()
      .default([])
      .$type<{ uniq: number; id: string; domain: string }[]>(),
    /**
     * As campanhas do SendFlow que a etapa `redirect` observa.
     *
     * A etapa `redirect` é a campanha que NÃO capta lead: o anuncio manda
     * direto para o grupo de WhatsApp, então não há planilha, não há e-mail e
     * o número de gente no grupo é o único resultado que existe.
     *
     * ⚠️ É a CAMPANHA (release), não o grupo, e não é preferência de tela: o
     * SendFlow só devolve série DIÁRIA de entradas e saídas por campanha
     * (`analyticsDaCampanha`). Por grupo existe apenas o total de participantes
     * de agora — escolher grupo a grupo mataria o gráfico por dia, que é o que
     * responde "o anúncio de ontem encheu o grupo?".
     */
    sendflowReleases: jsonb("sendflow_releases")
      .notNull()
      .default([])
      .$type<{ id: string; name: string }[]>(),
    // 20 e não 10: "debriefing" já ocupava o limite exato, e "event_capture"
    // (Captação de Evento) passou. Ampliado na migration 0102.
    stageType: varchar("stage_type", { length: 20 }).notNull().default("free"),
    /**
     * O código que as campanhas Meta desta ETAPA têm no nome (ex.: `fz-a1`).
     *
     * Preenchido, é a chave completa e dispensa o sufixo de fase adivinhado
     * (`resolveStagePhaseSuffix`) — que devolve `null`, e portanto não casa
     * nada, em funil perpétuo, em etapa `cpl`/`event` e em nome ambíguo. Vazio,
     * o casamento continua sendo o do funil + sufixo. Ver `codigoDaEtapa` em
     * `services/funnel-match-code.ts` e a migration 0169.
     */
    matchCode: varchar("match_code", { length: 120 }),
    sortOrder: integer("sort_order").notNull().default(0),
    lastAuditAt: timestamp("last_audit_at", { withTimezone: true }),
    lastAuditBy: uuid("last_audit_by").references(() => users.id, {
      onDelete: "set null",
    }),
    auditStatus: varchar("audit_status", { length: 20 })
      .default("pending")
      .notNull(),
    projectionEndDate: date("projection_end_date"),
    leadGoal: integer("lead_goal"),
    /**
     * Story 44.9 (AC4) — a LP desta etapa tem VSL?
     *
     * ⚠️ É por ETAPA, não por LP, e a decisão é do @po (2026-08-19). O campo
     * existe para liberar o benchmark de Conv. LP da spec §5 (4% / 7,5%), que
     * a spec aplica *"somente quando a LP tem VSL"* — e esse benchmark é
     * comparado contra o `convLP` DA ETAPA, um número agregado. Não existe
     * Conv. LP por LP na spec, então um booleano por LP seria falsa precisão:
     * exigiria inventar uma regra de agregação ("todas têm?", "a dominante
     * tem?") que a spec não define.
     *
     * `null` = ninguém respondeu ainda — diferente de `false` ("não tem VSL").
     * Sem resposta, o benchmark de Conv. LP não se aplica e a coluna fica sem
     * alvo, com o motivo (regra 7.4).
     */
    lpTemVsl: boolean("lp_tem_vsl"),
    /**
     * Story 44.9 (AC4) — ticket médio da etapa, em reais.
     *
     * Decide entre os dois benchmarks de Conv. LP: 4% se > R$147, 7,5% se
     * abaixo (spec §5). Campo MANUAL **apenas enquanto não houver venda real** —
     * com venda, o número certo é `faturamento ÷ nº de vendas` do Loyola.
     */
    ticketMedioManual: numeric("ticket_medio_manual", {
      precision: 12,
      scale: 2,
    }),
    // Story 18.56: URL manual de cada LP da tabela "Desempenho de Testes de
    // LPs". Chave = lpName normalizado (trim+lowercase, ex. "lpa"); valor =
    // URL http(s). As LPs são derivadas do Campaign Name (18.46), então o
    // link é metadado por etapa — LPA da Paga ≠ LPA da Gratuita.
    lpLinks: jsonb("lp_links")
      .notNull()
      .default({})
      .$type<Record<string, string>>(),
    // Story 18.83 (AC5): correção manual da tabela de LPs, POR CAMPANHA. Chave =
    // campaign_id da Meta; valor = URL http(s). Vale só para o que da campanha
    // está em "Sem link resolvido" — anúncio com URL no cache não muda. Por
    // etapa, como o `lp_links` (que deixa de ser editável e não é apagado).
    lpCampaignUrls: jsonb("lp_campaign_urls")
      .notNull()
      .default({})
      .$type<Record<string, string>>(),
    // Controle Diário (Meta Ads TESTE): observação de texto livre por dia.
    // Chave = data YYYY-MM-DD; valor = texto da observação. Nota vazia = removida.
    dayNotes: jsonb("day_notes")
      .notNull()
      .default({})
      .$type<Record<string, string>>(),
    // Story 50.3: disparos de X1 que esta etapa NÃO mostra. Lista de
    // `template_id` da Meta.
    //
    // A aba lista os disparos do funil inteiro, porque nome de modelo de
    // WhatsApp não carrega a fase (ver `modeloCasaComAEtapa`): a etapa de Vendas
    // e a de Captação Paga recebem o mesmo conjunto. É aqui que quem configurou
    // tira da tabela o que não é da etapa — e por etapa, já que o mesmo disparo
    // pode ser da Captação sem ser da Vendas.
    x1Ocultos: jsonb("x1_ocultos").notNull().default([]).$type<string[]>(),
    // GA4 (Epic 37): filtro de página desta etapa (substring de
    // landingPagePlusQueryString) usado no runReport da GA4 Data API. A property
    // GA4 e o token ficam em ga4_connections (por projeto); cada etapa só escolhe
    // QUAL página analisar. NULL = etapa sem análise GA4 configurada.
    ga4PageFilter: text("ga4_page_filter"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_funnel_stages_funnel").on(table.funnelId),
    index("idx_funnel_stages_projection").on(table.projectionEndDate),
  ],
);

// ============================================================
// STAGE SALES SPREADSHEETS (EPIC-19 — Story 19.5)
// ============================================================

export const stageSalesSpreadsheets = pgTable(
  "stage_sales_spreadsheets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stageId: uuid("stage_id")
      .notNull()
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    subtype: varchar("subtype", { length: 20 }).notNull(),
    spreadsheetId: varchar("spreadsheet_id", { length: 255 }).notNull(),
    spreadsheetName: varchar("spreadsheet_name", { length: 255 }).notNull(),
    sheetName: varchar("sheet_name", { length: 255 }).notNull(),
    columnMapping: jsonb("column_mapping").notNull().default({}).$type<{
      // Story 19.10: email opcional — planilha de Evento Presencial
      // ("event_sales") identifica venda por linha (nome+telefone), sem email.
      email?: string;
      customerName?: string;
      productName?: string;
      valorBruto?: string;
      valorLiquido?: string;
      formaPagamento?: string;
      canalOrigem?: string;
      dataVenda?: string;
      utm_source?: string;
      utm_medium?: string;
      utm_campaign?: string;
      utm_content?: string;
      utm_term?: string;
      // Story 19.10 — campos do Evento Presencial
      closer?: string;
      telefone?: string;
      caixa?: string;
      negociacao?: string;
    }>(),
    // Story 18.51a: nomes de produtos (productName) marcados como ORDER BUMP.
    // Todo produto NÃO listado aqui é tratado como "produto da captação" (o
    // ingresso). Base das métricas "únicas" (dedup por e-mail, só captação) vs
    // "totais" (todos os produtos, sem dedup) na etapa Paga. Match é
    // case-insensitive sobre productName.trim().toLowerCase(). Default [].
    orderBumpProducts: jsonb("order_bump_products")
      .notNull()
      .default([])
      .$type<string[]>(),
    /**
     * Story 18.69 — `produto → tipo` (principal | order_bump | combo | upsell).
     *
     * Substitui conceitualmente `orderBumpProducts`, que só sabia dizer "é bump
     * ou não é" e por isso não expressava o COMBO — a oferta que substitui o
     * ingresso com o extra embutido, e que é 65,97% da receita da captação no
     * dg-pg02.
     *
     * NULO enquanto o gestor não classificar: o backend cai na lista antiga e
     * o comportamento é o de hoje. Mesma chave canônica da 29.49 (produto em
     * minúsculas, sem espaços nas pontas).
     */
    productTypes: jsonb("product_types").$type<Record<string, string> | null>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    // UNIQUE total foi dropado (migration 0031) — etapas tipo "sales" precisam
    // de N planilhas por stage. Capture/main_product seguem com partial UNIQUE
    // criado por SQL: WHERE subtype IN ('capture', 'main_product').
    index("idx_stage_sales_spreadsheets_stage").on(table.stageId),
  ],
);

// ============================================================
// FUNNEL SURVEYS (EPIC-14 — Google Sheets)
// ============================================================

export const surveyTypeEnum = pgEnum("survey_type", ["paid", "organic"]);

export const funnelSurveys = pgTable(
  "funnel_surveys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    funnelId: uuid("funnel_id")
      .notNull()
      .references(() => funnels.id, { onDelete: "cascade" }),
    stageId: uuid("stage_id").references(() => funnelStages.id, {
      onDelete: "cascade",
    }),
    spreadsheetId: varchar("spreadsheet_id", { length: 255 }).notNull(),
    spreadsheetName: varchar("spreadsheet_name", { length: 255 }).notNull(),
    sheetName: varchar("sheet_name", { length: 255 }).notNull(),
    surveyType: surveyTypeEnum("survey_type").notNull().default("paid"),
    columnMapping: jsonb("column_mapping")
      .notNull()
      .$type<{
        utm_source?: string;
        utm_medium?: string;
        utm_campaign?: string;
        utm_content?: string;
        email?: string;
        phone?: string;
        timestamp?: string;
        /** Story 18.17: coluna com a FAIXA pré-calculada do lead (A/B/C/D).
         * Quando setado, computeBands usa direto da célula em vez de recalcular
         * via scoring_model. Workflow: n8n grava a faixa na planilha; app só lê. */
        faixa?: string;
        questions?: Array<{
          columnName: string;
          label: string;
          showInDashboard: boolean;
        }>;
      }>()
      .default({}),
    /**
     * O segredo que autoriza POSTar resposta nesta pesquisa, quando ela chega
     * por webhook em vez de planilha (`spreadsheet_id` = `webhook-pesquisa:<id>`).
     *
     * Mora aqui, e não numa tabela de fonte como a dos leads, porque a fonte da
     * pesquisa JÁ é esta linha — não há planilha virtual a representar. Nulo em
     * toda pesquisa que é planilha de verdade do Google.
     */
    webhookToken: varchar("webhook_token", { length: 64 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_funnel_surveys_funnel").on(table.funnelId),
    index("idx_funnel_surveys_stage").on(table.stageId),
    index("idx_funnel_surveys_type").on(table.surveyType),
  ],
);

// ============================================================
// NPS DATASETS (Epic 38 — cruzamento de NPS com respostas do funil)
// ============================================================
// Lista de NPS (ex.: "NPS Dia 1") subida por etapa, lida ao vivo do Google Sheets
// (mesmo padrão de funnel_surveys: spreadsheet + sheet + column_mapping). O app
// cruza por e-mail (fallback: nome) com as respostas da pesquisa daquela etapa,
// classifica promotor/neutro/detrator e mostra tudo numa aba. Vários datasets por
// etapa (Dia 1, Dia 2, ...). score/name/email/timestamp são nomes de COLUNAS.
export const funnelNpsDatasets = pgTable(
  "funnel_nps_datasets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    funnelId: uuid("funnel_id")
      .notNull()
      .references(() => funnels.id, { onDelete: "cascade" }),
    stageId: uuid("stage_id").references(() => funnelStages.id, {
      onDelete: "cascade",
    }),
    label: varchar("label", { length: 120 }).notNull().default("NPS"),
    spreadsheetId: varchar("spreadsheet_id", { length: 255 }).notNull(),
    spreadsheetName: varchar("spreadsheet_name", { length: 255 }).notNull(),
    sheetName: varchar("sheet_name", { length: 255 }).notNull(),
    columnMapping: jsonb("column_mapping")
      .notNull()
      .$type<{
        name?: string;
        email?: string;
        score?: string;
        timestamp?: string;
      }>()
      .default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_funnel_nps_funnel").on(table.funnelId),
    index("idx_funnel_nps_stage").on(table.stageId),
  ],
);

/** Epic 38 — status do brinde por respondente do NPS (marcado no evento). */
export const npsBrindeStatus = pgTable(
  "nps_brinde_status",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    datasetId: uuid("dataset_id")
      .notNull()
      .references(() => funnelNpsDatasets.id, { onDelete: "cascade" }),
    /** Chave estável do respondente (Respondent ID do Tally, ou email/nome). */
    respondentKey: varchar("respondent_key", { length: 255 }).notNull(),
    delivered: boolean("delivered").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("uq_nps_brinde_dataset_respondent").on(
      table.datasetId,
      table.respondentKey,
    ),
    index("idx_nps_brinde_dataset").on(table.datasetId),
  ],
);

// ============================================================
// LEAD SCORING SCHEMAS (Story 22.1 — v2 enriquecido)
// ============================================================

export const stageLeadScoringSchemas = pgTable(
  "stage_lead_scoring_schemas",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stageId: uuid("stage_id")
      .notNull()
      .unique("stage_lead_scoring_schemas_stage_id_key")
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    surveyId: uuid("survey_id").references(() => funnelSurveys.id, {
      onDelete: "set null",
    }),
    /**
     * O formulário do Tally de onde as RESPOSTAS vêm.
     *
     * Preenchido = o motor lê a API do Tally; vazio = lê a planilha do Google,
     * como sempre leu. Guardar a escolha aqui deixa as duas conviverem: etapa
     * antiga continua na planilha, etapa nova nasce no Tally, e ninguém precisa
     * migrar nada num domingo.
     */
    tallyFormId: varchar("tally_form_id", { length: 100 }),
    schemaJson: jsonb("schema_json").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("idx_lead_scoring_stage").on(table.stageId)],
);

/**
 * Para quais faixas o Loyola X devolve evento ao Meta, e por onde.
 *
 * ## Por que existe
 *
 * O Meta otimiza para "lead", e lead é qualquer formulário preenchido — então
 * ele persegue o mais barato, que costuma ser o pior. Mandando de volta um
 * evento só para a faixa que importa, o algoritmo passa a perseguir ESSE: a
 * conta de mídia aprende o que a pesquisa descobriu.
 *
 * A configuração é por ETAPA porque é onde o modelo de scoring vive. `bands`
 * guarda as faixas escolhidas (`["A"]`, `["A","B"]`), e lista vazia é um estado
 * legítimo: significa "ainda não quero ensinar nada ao Meta".
 */
export const stageLeadCapi = pgTable("stage_lead_capi", {
  id: uuid("id").defaultRandom().primaryKey(),
  stageId: uuid("stage_id")
    .notNull()
    .unique("stage_lead_capi_stage_id_key")
    .references(() => funnelStages.id, { onDelete: "cascade" }),
  /** O dataset (pixel) que recebe os eventos. */
  datasetId: varchar("dataset_id", { length: 50 }).notNull(),
  /** De qual conta de anúncio sai o token usado no envio. */
  metaAccountId: uuid("meta_account_id").references(() => metaAdsAccounts.id, {
    onDelete: "set null",
  }),
  /**
   * O nome BASE do evento. Cada faixa ganha o seu a partir dele.
   *
   * Era um evento só, com a faixa dentro do corpo — e isso não serve para o que
   * a feature existe: o Meta otimiza para UM evento, então uma campanha mirando
   * lead A e outra mirando lead B precisam de eventos DIFERENTES para escolher
   * no Gerenciador. Com um nome só, as duas aprenderiam a mesma coisa.
   */
  eventName: varchar("event_name", { length: 60 }).notNull().default("LeadQualificado"),
  /**
   * O nome do evento de cada faixa: `{ "A": "LeadFaixaA", "B": "LeadFaixaB" }`.
   *
   * Faixa ausente aqui cai no padrão `${eventName}${faixa}` — quem não quer
   * escolher nome nenhum não precisa, e quem já criou o evento no Gerenciador
   * com outro nome escreve o dele.
   */
  eventosPorFaixa: jsonb("eventos_por_faixa")
    .$type<Record<string, string>>()
    .notNull()
    .default({}),
  /** As faixas que viram evento: `["A"]`, `["A","B"]`… */
  bands: jsonb("bands").$type<string[]>().notNull().default([]),
  /**
   * A página onde a pessoa respondeu o formulário (migration 0170).
   *
   * O Meta exige `event_source_url` nos eventos de site, e a Qualidade da
   * Correspondência só é calculada para evento de SITE — sem URL, o evento vai
   * como `system_generated` e não recebe nota. Preenchida, o evento sai como
   * `website` apontando para cá. Ver `eventoDoLead` em `services/meta-capi.ts`.
   */
  eventSourceUrl: text("event_source_url"),
  /**
   * Código de teste do Gerenciador.
   *
   * Com ele o evento aparece em "Test Events" e NÃO entra na otimização — dá
   * para conferir o formato sem ensinar bobagem ao algoritmo.
   */
  testEventCode: varchar("test_event_code", { length: 40 }),
  ativo: boolean("ativo").notNull().default(false),
  ultimoEnvioEm: timestamp("ultimo_envio_em", { withTimezone: true }),
  /** O resumo do último envio, para a tela não precisar reenviar para informar. */
  ultimoResultado: jsonb("ultimo_resultado"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

/**
 * Quem já foi enviado — para não ir duas vezes.
 *
 * Guarda o HASH do identificador do lead, nunca o e-mail: o dedup funciona
 * igual e nenhum dado pessoal novo entra no banco por causa desta feature.
 *
 * O `event_id` que vai ao Meta também é determinístico, então há duas defesas
 * contra o envio dobrado — esta, que evita a chamada, e a do próprio Meta, que
 * descarta o repetido se esta falhar.
 */
export const stageLeadCapiEnviados = pgTable(
  "stage_lead_capi_enviados",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stageId: uuid("stage_id")
      .notNull()
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    /** SHA-256 do identificador do lead. */
    leadHash: varchar("lead_hash", { length: 64 }).notNull(),
    faixa: varchar("faixa", { length: 10 }).notNull(),
    /**
     * O evento sob o qual este lead foi enviado.
     *
     * Entra na chave única junto do lead: trocar o nome do evento passa a
     * permitir reenviar o mesmo lead sob o nome novo. Sem isto, mudar a
     * configuração deixaria os leads antigos presos ao evento velho — e o
     * evento novo nasceria sem histórico nenhum, o pior momento para o
     * algoritmo aprender.
     */
    eventName: varchar("event_name", { length: 60 }).notNull().default(""),
    enviadoEm: timestamp("enviado_em", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("uq_lead_capi_enviado").on(table.stageId, table.leadHash, table.eventName),
    index("idx_lead_capi_enviado_stage").on(table.stageId),
  ],
);

// ============================================================
// SALES PRODUCTS & SPREADSHEET MAPPINGS (Settings — Sales Integration)
// ============================================================

export const salesProductTypeEnum = pgEnum("sales_product_type", [
  "inferior",
  "superior",
]);

export const salesProducts = pgTable(
  "sales_products",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 255 }).notNull(),
    type: salesProductTypeEnum("type").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("idx_sales_products_project").on(table.projectId)],
);

export const salesSpreadsheetMappings = pgTable(
  "sales_spreadsheet_mappings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id")
      .notNull()
      .references(() => salesProducts.id, { onDelete: "cascade" }),
    spreadsheetId: varchar("spreadsheet_id", { length: 255 }).notNull(),
    spreadsheetName: varchar("spreadsheet_name", { length: 255 }).notNull(),
    sheetName: varchar("sheet_name", { length: 255 }).notNull(),
    columnMapping: jsonb("column_mapping").notNull().$type<{
      email: string;
      date: string;
      origin?: string;
      type?: string;
      value?: string;
      name?: string;
      phone?: string;
      status?: string;
      utm_source?: string;
      utm_medium?: string;
      utm_campaign?: string;
      utm_content?: string;
      utm_term?: string;
    }>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("idx_sales_mappings_product").on(table.productId)],
);

// ============================================================
// MANUAL SALES (Story 19.9 — Vendas PIX Direto lançadas no app)
// ============================================================

export const manualSales = pgTable(
  "manual_sales",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stageId: uuid("stage_id")
      .notNull()
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    customerName: varchar("customer_name", { length: 255 }).notNull(),
    customerEmail: varchar("customer_email", { length: 255 }),
    customerPhone: varchar("customer_phone", { length: 50 }),
    value: numeric("value", { precision: 12, scale: 2 }).notNull(),
    /** Story 19.9 ext: nome do produto vendido (texto livre). */
    product: varchar("product", { length: 255 }),
    /** Captação de Evento: forma de pagamento do ingresso (PIX, Cartão, …). */
    paymentMethod: varchar("payment_method", { length: 40 }),
    /** Story 19.9 ext: status da nota fiscal — 'emitida' | 'pendente' | null. */
    invoiceStatus: varchar("invoice_status", { length: 20 }),
    sellerUserId: uuid("seller_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    sellerName: varchar("seller_name", { length: 255 }).notNull(),
    saleDate: timestamp("sale_date", { withTimezone: true }).notNull(),
    /** Story 19.10 — valor efetivamente recebido (Caixa) na venda de evento. */
    valorRecebido: numeric("valor_recebido", { precision: 12, scale: 2 }),
    /** Story 19.10 — texto livre da negociação (evento presencial). */
    negociacao: text("negociacao"),
    /** Story 19.15 — CPF do cliente p/ nota (Evento Presencial), normalizado (11 dígitos). */
    /**
     * CPF (11) ou CNPJ (14) — venda pode ser para pessoa física ou jurídica.
     *
     * Era `varchar(11)`, de quando só havia CPF. A 19.15 passou a aceitar CNPJ
     * na validação (`isValidCpfOrCnpj`) e no corpo (`max(14)`), mas ninguém
     * alargou a coluna: toda venda com CNPJ morria com 500 e
     * `value too long for type character varying(11)` — e como o erro vinha do
     * banco, não havia mensagem para quem estava preenchendo o formulário.
     * Descoberto em 06/10/2026; as 16 vendas gravadas até ali tinham 11 dígitos.
     */
    customerCpf: varchar("customer_cpf", { length: 14 }),
    /** Story 19.15 — endereço do cliente p/ emissão da nota (Evento Presencial). */
    customerAddress: text("customer_address"),
    /** Story 19.15 — valor da nota fiscal, distinto do valor da venda (Evento Presencial). */
    valorNota: numeric("valor_nota", { precision: 12, scale: 2 }),
    /** Story 19.11 — status da matrícula MemberKit: pending|enrolled|failed|skipped. */
    memberkitStatus: varchar("memberkit_status", { length: 12 }),
    /** Story 19.11 — quando a matrícula foi sincronizada com o MemberKit. */
    memberkitSyncedAt: timestamp("memberkit_synced_at", { withTimezone: true }),
    /** Story 19.11 — id do membro retornado pelo MemberKit. */
    memberkitUserId: varchar("memberkit_user_id", { length: 64 }),
    /** Parcelamento (Evento Presencial): nº de parcelas combinadas. null = à vista. */
    installmentCount: integer("installment_count"),
    /** Parcelamento: valor combinado mensal de cada parcela. */
    installmentAmount: numeric("installment_amount", {
      precision: 12,
      scale: 2,
    }),
    /** Parcelamento: data da 1ª parcela (as demais vencem mensalmente). */
    firstInstallmentDate: date("first_installment_date"),
    /** Reembolso (Evento Presencial): quando a venda foi reembolsada. null = ativa. */
    refundedAt: timestamp("refunded_at", { withTimezone: true }),
    /** Motivo do reembolso (obrigatório ao reembolsar). */
    refundReason: text("refund_reason"),
    /** Quem lançou o reembolso. */
    refundedBy: uuid("refunded_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_manual_sales_stage_date").on(table.stageId, table.saleDate),
    check("manual_sales_value_positive", sql`${table.value} > 0`),
  ],
);

// ============================================================
// FUNNEL SPREADSHEETS (EPIC-17 — Planilhas Genéricas no Funil)
// ============================================================

/**
 * Comprovante (print ou PDF) de uma venda manual.
 *
 * Tabela à parte, e não coluna em `manual_sales`, por um motivo prático: aquela
 * tabela é lida com `select()` inteiro em vários lugares do dashboard, e trazer
 * alguns MB de binário junto em toda listagem seria pago em toda tela que
 * mostra venda manual — inclusive nas que nem sabem que comprovante existe.
 *
 * O arquivo mora no Postgres porque não há storage de objetos neste ambiente, e
 * o volume não pede um: são dezenas de vendas manuais, com prints de PIX. Se um
 * dia virar milhares, o caminho é mover o conteúdo para um bucket e manter esta
 * linha como ponteiro — o resto do código não muda.
 */
export const manualSaleReceipts = pgTable(
  "manual_sale_receipts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    manualSaleId: uuid("manual_sale_id")
      .notNull()
      .references(() => manualSales.id, { onDelete: "cascade" }),
    /** `image/png`, `image/jpeg`, `application/pdf`… — define como a tela exibe. */
    mimeType: varchar("mime_type", { length: 100 }).notNull(),
    /** Nome original, só para o download fazer sentido para quem baixa. */
    fileName: varchar("file_name", { length: 255 }),
    byteSize: integer("byte_size").notNull(),
    conteudo: bytea("conteudo").notNull(),
    uploadedBy: uuid("uploaded_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    // Um comprovante por venda: reenviar substitui, em vez de acumular versões
    // que ninguém saberia qual é a boa.
    uniqueIndex("uq_manual_sale_receipt").on(table.manualSaleId),
  ],
);

/**
 * Recebimento de uma venda manual: cada vez que dinheiro entrou de verdade.
 *
 * O acordo de parcelamento vive na própria venda (`installment_count`,
 * `installment_amount`, `first_installment_date`) e é só uma PROJEÇÃO — o que
 * se espera receber. Esta tabela é o fato: quanto entrou, em que dia, por qual
 * meio e quem lançou. Uma linha por entrada, nunca sobrescrita, porque o pedido
 * era justamente o log — corrigir um lançamento errado é apagar e lançar de novo.
 *
 * `installment_number` amarra a entrada a uma parcela do acordo, pro calendário
 * saber que aquela data já foi quitada. É anulável de propósito: entra dinheiro
 * que não é parcela (reforço, acerto final, pagamento avulso).
 */
export const manualSalePayments = pgTable(
  "manual_sale_payments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    manualSaleId: uuid("manual_sale_id")
      .notNull()
      .references(() => manualSales.id, { onDelete: "cascade" }),
    amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
    /** Dia em que o dinheiro entrou (não o dia do lançamento). */
    paidAt: date("paid_at").notNull(),
    /** PIX, Cartão, Boleto, Dinheiro… texto livre curto. */
    method: varchar("method", { length: 40 }),
    /** A qual parcela do acordo esta entrada se refere. null = avulso. */
    installmentNumber: integer("installment_number"),
    note: text("note"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_manual_sale_payments_sale").on(table.manualSaleId, table.paidAt),
    check("manual_sale_payments_amount_positive", sql`${table.amount} > 0`),
  ],
);

export const funnelSpreadsheetTypeEnum = pgEnum("funnel_spreadsheet_type", [
  "leads",
  "sales",
  "custom",
  "perpetual_sales",
  // Story 29.22: planilha de upsell high ticket conectada ao funil perpétuo,
  // usada para o cruzamento de cross-sell (quem comprou o perpétuo e depois o HT).
  "perpetual_upsell",
  // Aplicações do comercial que roda depois do lançamento pago. Tipo próprio (e
  // não "custom") porque o gráfico de volume diário precisa achar essa planilha
  // pelo tipo, tanto no lançamento atual quanto no de comparação.
  "applications",
]);

export const funnelSpreadsheets = pgTable(
  "funnel_spreadsheets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    funnelId: uuid("funnel_id")
      .notNull()
      .references(() => funnels.id, { onDelete: "cascade" }),
    stageId: uuid("stage_id").references(() => funnelStages.id, {
      onDelete: "cascade",
    }),
    label: varchar("label", { length: 255 }).notNull(),
    type: funnelSpreadsheetTypeEnum("type").notNull(),
    // Story 29.7: plataforma de pagamento (relevante pra perpetual_sales) —
    // determina o fee% descontado da Receita Bruta pra calcular Margem real.
    // Null = sem desconto (compatibilidade com lançamentos antigos).
    platform: varchar("platform", { length: 20 }),
    spreadsheetId: varchar("spreadsheet_id", { length: 255 }).notNull(),
    spreadsheetName: varchar("spreadsheet_name", { length: 255 }).notNull(),
    sheetName: varchar("sheet_name", { length: 255 }).notNull(),
    columnMapping: jsonb("column_mapping").notNull().$type<{
      name?: string;
      email?: string;
      phone?: string;
      date?: string;
      status?: string;
      value?: string;
      valorBruto?: string;
      valorLiquido?: string;
      formaPagamento?: string;
      /**
       * Story 29.31: nome do produto de cada venda — pré-requisito da 29.30
       * (classificar Principal / Order Bump / Upsell / Downsell).
       *
       * Mesmo nome usado por `stageSalesSpreadsheets.columnMapping` (:739) e
       * por `SaleColumnMapping` no shared. Este tipo era o único dos três sem
       * o campo; a story fecha a divergência.
       */
      productName?: string;
      /** Story 18.17: faixa de lead scoring (A/B/C/D) */
      faixa?: string;
      /**
       * A página que captou o lead, como a planilha escreve (slug ou URL).
       *
       * Não é um utm: quem preenche é o formulário da página, então ela
       * responde "qual LP trouxe este lead" inclusive quando o lead chega sem
       * utm — o caminho que o `utm_content` → anúncio → LP não cobre.
       */
      pagina?: string;
      utm_source?: string;
      utm_medium?: string;
      utm_campaign?: string;
      utm_content?: string;
      utm_term?: string;
    }>(),
    /**
     * Story 29.49: tipo de cada produto vendido — `productName` → tipo.
     *
     * A 29.31 mapeou a coluna e o rótulo do wizard já prometia "classificar
     * Order Bump / Upsell"; a classificação em si nunca existiu.
     *
     * **Mapa, e não a lista `orderBumpProducts` de `stageSalesSpreadsheets`
     * (:761):** aquela só distingue bump de não-bump, e o perpétuo precisa dos
     * três estados. Produto **ausente do mapa = `principal`**, mesmo default da
     * Captação Paga (o que não é marcado é o produto de entrada) — assim
     * planilha antiga não muda de comportamento ao ganhar a coluna.
     *
     * Match case-insensitive sobre `productName.trim().toLowerCase()`, igual ao
     * da 18.51a, para não separar "Imersão" de "imersão".
     *
     * A tabela é compartilhada por TODOS os tipos de planilha (leads, sales,
     * applications, upsell). Só `perpetual_sales` lê esta coluna; para os
     * demais o default `{}` mantém o comportamento anterior intacto.
     */
    productTypes: jsonb("product_types")
      .notNull()
      .default({})
      // Story 18.70: `combo` faltava aqui, na rota e no zod. A 29.61 levou o
      // Combo ao diálogo e ao cálculo do Perpétuo e parou antes da persistência.
      .$type<Record<string, "principal" | "order_bump" | "combo" | "upsell">>(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_funnel_spreadsheets_funnel").on(table.funnelId),
    index("idx_funnel_spreadsheets_stage").on(table.stageId),
  ],
);

// ============================================================
// ORGANIC POSTS LINKED TO STAGES (EPIC-23 — Story 23.1)
// ============================================================

export const organicPostSourceEnum = pgEnum("organic_post_source", [
  "youtube",
  "instagram",
]);

export const stageOrganicPosts = pgTable(
  "stage_organic_posts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stageId: uuid("stage_id")
      .notNull()
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    source: organicPostSourceEnum("source").notNull(),
    externalId: varchar("external_id", { length: 100 }).notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    // `uniqueIndex` e não `unique`: no banco esta regra existe como UNIQUE
    // INDEX, não como constraint. Declarada como constraint, o drizzle não
    // achava a dela, queria criar `uq_stage_organic_post` — o nome do índice
    // que já existe — e abria o diálogo "a tabela tem 3 linhas, quer truncar?"
    // em TODO deploy, parando o `push` antes de aplicar o resto do schema.
    uniqueIndex("uq_stage_organic_post").on(table.stageId, table.source, table.externalId),
    index("idx_stage_organic_posts_stage").on(table.stageId),
    index("idx_stage_organic_posts_project_source").on(
      table.projectId,
      table.source,
    ),
  ],
);

// ============================================================
// INSTAGRAM MONTHLY REPORTS (EPIC-24 — Story 24.1)
// ============================================================

export const instagramMonthlyReports = pgTable(
  "instagram_monthly_reports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    month: varchar("month", { length: 7 }).notNull(), // formato YYYY-MM
    data: jsonb("data").notNull(),
    generatedBy: uuid("generated_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    generatedAt: timestamp("generated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("uq_instagram_monthly_report_project_month").on(
      table.projectId,
      table.month,
    ),
    index("idx_instagram_monthly_reports_project_generated_at").on(
      table.projectId,
      table.generatedAt,
    ),
  ],
);

// ============================================================
// FUNNEL GROUPS TRACKING (EPIC-26 — Story 26.1)
// ============================================================

export const funnelGroupsSpreadsheets = pgTable(
  "funnel_groups_spreadsheets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    funnelId: uuid("funnel_id")
      .notNull()
      // O NOME importa: no banco a constraint nasceu por SQL (`UNIQUE` na
      // coluna), e o Postgres a chamou de `..._funnel_id_key`. Sem nomear aqui,
      // o drizzle a quer como `..._funnel_id_unique`, vê uma constraint
      // faltando em TODO deploy e abre o diálogo "quer truncar a tabela?" — que
      // num boot sem terminal travava o `push` inteiro, e com ele qualquer
      // tabela ou coluna nova do schema (ver `runMigrationsOnBoot`).
      .unique("funnel_groups_spreadsheets_funnel_id_key")
      .references(() => funnels.id, { onDelete: "cascade" }),
    spreadsheetId: varchar("spreadsheet_id", { length: 255 }).notNull(),
    spreadsheetName: varchar("spreadsheet_name", { length: 255 }).notNull(),
    sheetName: varchar("sheet_name", { length: 255 }).notNull(),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_funnel_groups_spreadsheets_funnel").on(table.funnelId),
  ],
);

export const funnelGroupSnapshots = pgTable(
  "funnel_group_snapshots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    funnelId: uuid("funnel_id")
      .notNull()
      .references(() => funnels.id, { onDelete: "cascade" }),
    campaignId: varchar("campaign_id", { length: 255 }).notNull(),
    campaignName: varchar("campaign_name", { length: 500 }).notNull(),
    snapshotAt: timestamp("snapshot_at", { withTimezone: true }).notNull(),
    clicksTotal: integer("clicks_total").notNull().default(0),
    groupFull: integer("group_full").notNull().default(0),
    groupOpen: integer("group_open").notNull().default(0),
    groupTotal: integer("group_total").notNull().default(0),
    inputAmount: integer("input_amount").notNull().default(0),
    outputAmount: integer("output_amount").notNull().default(0),
    participantsAmount: integer("participants_amount").notNull().default(0),
    /** 'sendflow' (lido da fonte) ou 'planilha' (exportação manual, legado). */
    source: varchar("source", { length: 20 }).notNull().default("planilha"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("uq_group_snapshots_unique").on(
      table.funnelId,
      table.campaignId,
      table.snapshotAt,
    ),
    index("idx_group_snapshots_funnel_date").on(
      table.funnelId,
      table.snapshotAt,
    ),
    index("idx_group_snapshots_campaign").on(table.funnelId, table.campaignId),
  ],
);

// ============================================================
// FUNNEL BATCH TURNS (EPIC-27 — Story 27.1)
// ============================================================

export const funnelBatchTurns = pgTable(
  "funnel_batch_turns",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    funnelId: uuid("funnel_id")
      .notNull()
      .references(() => funnels.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    /**
     * A virada de lote. Vazio = este dia tem observação, mas não é virada.
     *
     * Era sempre preenchido, de quando a linha só existia para marcar lote. O
     * CHECK da migration 0145 garante que label OU nota tenha conteúdo.
     */
    label: varchar("label", { length: 255 }).notNull(),
    /** Observação de texto livre do dia. Teto de 2000 no CHECK. */
    nota: text("nota"),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("uq_batch_turns_funnel_date").on(table.funnelId, table.date),
    index("idx_batch_turns_funnel").on(table.funnelId),
  ],
);

// ============================================================
// ZOOM INTEGRATION (Story 19.8 — conexão por projeto)
// Migration 0101: a conexão era por etapa e virou POR PROJETO (mesmo padrão do
// Mautic). As reuniões vinculadas seguem por etapa — ver funnelStageZoomMeetings.
// ============================================================

export const projectZoomConnections = pgTable(
  "project_zoom_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .unique("project_zoom_connections_project_id_key")
      .references(() => projects.id, { onDelete: "cascade" }),
    accountId: varchar("account_id", { length: 255 }).notNull(),
    clientId: varchar("client_id", { length: 255 }).notNull(),
    clientSecretEncrypted: text("client_secret_encrypted").notNull(),
    clientSecretIv: text("client_secret_iv").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_project_zoom_connections_project").on(table.projectId),
  ],
);

// ============================================================
// Story 32.1 — Integração Mautic (email automation)
// Conexão é POR PROJETO (uma instância Mautic por cliente; reusa entre etapas).
// O vínculo da campanha Mautic é POR ETAPA (auto-match pelo nome do funil ou
// seleção manual). Credenciais (senha) criptografadas via AES-256-GCM.
// ============================================================
export const mauticConnections = pgTable(
  "mautic_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .unique()
      .references(() => projects.id, { onDelete: "cascade" }),
    baseUrl: varchar("base_url", { length: 500 }).notNull(),
    username: varchar("username", { length: 255 }).notNull(),
    passwordEncrypted: text("password_encrypted").notNull(),
    passwordIv: text("password_iv").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("idx_mautic_connections_project").on(table.projectId)],
);

export const funnelStageMauticCampaigns = pgTable(
  "funnel_stage_mautic_campaigns",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stageId: uuid("stage_id")
      .notNull()
      .unique()
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    mauticCampaignId: varchar("mautic_campaign_id", { length: 64 }).notNull(),
    mauticCampaignName: varchar("mautic_campaign_name", {
      length: 500,
    }).notNull(),
    /** "auto" (casado pelo nome do funil) | "manual" (selecionado na lista). */
    matchMode: varchar("match_mode", { length: 16 })
      .notNull()
      .default("manual"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("idx_mautic_stage_campaign_stage").on(table.stageId)],
);

// ============================================================
// Story 34.1 — Integração Hotmart (Assinaturas / recorrência)
// Conexão é POR PROJETO (1 credencial OAuth2 client_credentials por cliente).
// client_id e client_secret criptografados via AES-256-GCM (services/encryption.ts).
// O Basic base64(client_id:client_secret) é derivado em runtime, NÃO armazenado.
// ============================================================
export const hotmartConnections = pgTable(
  "hotmart_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .unique()
      .references(() => projects.id, { onDelete: "cascade" }),
    clientIdEncrypted: text("client_id_encrypted").notNull(),
    clientIdIv: text("client_id_iv").notNull(),
    clientSecretEncrypted: text("client_secret_encrypted").notNull(),
    clientSecretIv: text("client_secret_iv").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("idx_hotmart_connections_project").on(table.projectId)],
);

// Story 34.x (perf): cache persistente do dashboard/products Hotmart. A API
// Hotmart pagina /subscriptions/summary sequencialmente por cursor (lento).
// Persistir o payload agregado permite servir instantaneamente via
// stale-while-revalidate e sobreviver a restart/deploy (o LRU em memória se
// perde). cache_key = "dashboard:<productId>:<months>" ou "products:<months>".
// TTL de frescor aplicado no código (30min); fora disso serve stale + revalida.
export const hotmartCache = pgTable(
  "hotmart_cache",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    cacheKey: varchar("cache_key", { length: 200 }).notNull(),
    data: jsonb("data").notNull(),
    computedAt: timestamp("computed_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [primaryKey({ columns: [table.projectId, table.cacheKey] })],
);

// ============================================================
// Story 35.1 — Integração Kiwify (Assinaturas / recorrência, Pull-MVP)
// Conexão é POR PROJETO (1 credencial OAuth2 client_credentials por cliente).
// client_id, client_secret e account_id (store-id, header x-kiwify-account-id)
// criptografados via AES-256-GCM (services/encryption.ts). O account_id não é
// segredo, mas é cifrado por uniformidade do padrão; o token JWT (24h) é obtido
// em runtime e NÃO armazenado. A Public API da Kiwify NÃO expõe estado de
// assinatura (sem /subscriptions) — métricas derivam do stream de /sales.
// ============================================================
export const kiwifyConnections = pgTable(
  "kiwify_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .unique()
      .references(() => projects.id, { onDelete: "cascade" }),
    clientIdEncrypted: text("client_id_encrypted").notNull(),
    clientIdIv: text("client_id_iv").notNull(),
    clientSecretEncrypted: text("client_secret_encrypted").notNull(),
    clientSecretIv: text("client_secret_iv").notNull(),
    accountIdEncrypted: text("account_id_encrypted").notNull(),
    accountIdIv: text("account_id_iv").notNull(),
    // Story 35.6 (fase 2 — webhooks): token secreto por projeto, embutido na URL
    // única de webhook que o expert cola no painel da Kiwify
    // (/api/webhooks/kiwify/<projectId>?token=<webhookToken>). Roteamento é pelo
    // projectId no path; a autenticação do POST é a comparação constant-time deste
    // token. Gerado sob demanda (crypto.randomBytes). NUNCA logar.
    webhookToken: text("webhook_token").unique(),
    /**
     * Até onde a sincronização de vendas já foi (migration 0171).
     *
     * Fica aqui, e não em tabela própria, porque é 1:1 com a conexão e morre
     * junto com ela. `aaaa-mm-dd`, como a API da Kiwify pede.
     */
    vendasSyncDe: varchar("vendas_sync_de", { length: 10 }),
    vendasSyncAte: varchar("vendas_sync_ate", { length: 10 }),
    vendasSyncEm: timestamp("vendas_sync_em", { withTimezone: true }),
    vendasSyncTotal: integer("vendas_sync_total"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("idx_kiwify_connections_project").on(table.projectId)],
);

/**
 * As vendas da Kiwify, cacheadas (migration 0171).
 *
 * ## Por que cache e não consulta ao vivo
 *
 * `/v1/sales` exige janela e tem teto de **90 dias** por consulta. Dois anos de
 * perpétuo são ~8 chamadas paginadas, e fazer isso a cada abertura de tela é
 * lento e estoura o rate limit. Mesmo padrão do Meta: a sincronização é a única
 * que fala com a API, a tela lê o banco.
 *
 * ## Por que a chave é (projeto, venda)
 *
 * `sale_id` é único na Kiwify, e o upsert por ele deixa a sincronização
 * repetível: rodar a mesma janela de novo CORRIGE status e valor — a venda sai
 * de `waiting_payment` para `paid`, e depois pode ser reembolsada — sem
 * duplicar nada.
 */
export const kiwifySales = pgTable(
  "kiwify_sales",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    saleId: varchar("sale_id", { length: 64 }).notNull(),

    productId: varchar("product_id", { length: 64 }),
    productName: text("product_name"),
    /**
     * A OFERTA do produto ("Lote 1", "Lote Promocional", "OrderBump - DGPG05").
     *
     * A venda traz, mas `/v1/products` NÃO lista as ofertas — então a lista
     * para escolher sai daqui, das vendas que existem. Nulo é caso REAL: 91 das
     * 574 vendas medidas em 13/10/2026 não tinham oferta.
     */
    offerId: varchar("offer_id", { length: 64 }),
    offerName: text("offer_name"),

    status: varchar("status", { length: 24 }),
    paymentMethod: varchar("payment_method", { length: 24 }),
    /**
     * Centavos, como a API manda.
     *
     * ⚠️ `liquido` NÃO é `bruto − taxa`: numa venda real de 13/10/2026, bruto
     * 4490, taxa 473 e líquido 2008 — o resto é divisão com co-produtor ou
     * afiliado. Calcular à mão daria R$ 40,17 onde o produtor recebeu R$ 20,08.
     */
    brutoCentavos: integer("bruto_centavos"),
    liquidoCentavos: integer("liquido_centavos"),
    taxaCentavos: integer("taxa_centavos"),
    currency: varchar("currency", { length: 8 }),
    installments: integer("installments"),
    /** Vazio em venda nova, preenchido em renovação. */
    parentOrderId: varchar("parent_order_id", { length: 64 }),

    criadaEm: timestamp("criada_em", { withTimezone: true }),
    aprovadaEm: timestamp("aprovada_em", { withTimezone: true }),
    reembolsadaEm: timestamp("reembolsada_em", { withTimezone: true }),

    /** ⚠️ PII. O casamento da etapa é por e-mail, igual ao da planilha. */
    customerEmail: text("customer_email"),
    customerName: text("customer_name"),

    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmCampaign: text("utm_campaign"),
    utmContent: text("utm_content"),
    utmTerm: text("utm_term"),
    sck: text("sck"),

    sincronizadaEm: timestamp("sincronizada_em", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.saleId] }),
    index("idx_kiwify_sales_recorte").on(table.projectId, table.productId, table.criadaEm),
    index("idx_kiwify_sales_email").on(table.projectId, table.customerEmail),
  ],
);

// ============================================================
// Story 19.11 — Integração MemberKit (área de membros / matrícula)
// Conexão POR PROJETO (1 API key por cliente). A API key é cifrada via
// AES-256-GCM (services/encryption.ts). A integração é OUTBOUND: ao lançar uma
// venda na etapa de Evento Presencial, chamamos POST /api/v1/users (auth via
// ?api_key=) para matricular o comprador. A key vai na query string da API do
// MemberKit — NUNCA logar a URL com a key.
// ============================================================

/**
 * Qual recorte da Kiwify uma etapa deve conferir.
 *
 * A conexão (credenciais) é do PROJETO; o que muda por etapa é o recorte:
 * quais produtos entram na conta e a partir de que dia. Sem isso a comparação
 * não teria sentido — a conta da Kiwify tem todos os produtos do expert, e a
 * planilha da etapa tem só o lançamento dela.
 *
 * A data de início é do time, não derivada do funil: quem opera sabe quando a
 * contagem daquele lançamento começa a valer, e adivinhar isso por `created_at`
 * daria divergência logo na primeira comparação.
 */
/**
 * Etapa de Aplicação: quais planilhas de venda contam como "vendeu".
 *
 * A escolha é explícita, e não "todas as planilhas do funil", porque um funil
 * costuma ter mais de uma natureza de venda conectada — no `dg-pg04` são três
 * na mesma etapa (produto principal, TMB e captação). Somar as três contaria
 * coisas diferentes como se fossem a mesma, e o número ficaria errado sem
 * ninguém perceber.
 */
export const applicationStageConfigs = pgTable(
  "application_stage_configs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stageId: uuid("stage_id")
      .notNull()
      .unique("application_stage_configs_stage_id_key")
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    /**
     * Ids de `stage_sales_spreadsheets`, de QUALQUER etapa do mesmo funil.
     *
     * Vazio = ninguém escolheu ainda. A etapa mostra aplicações e tráfego e diz
     * que falta escolher a fonte de venda — em vez de exibir zero vendas, que
     * seria indistinguível de "não vendeu nada".
     */
    salesSpreadsheetIds: jsonb("sales_spreadsheet_ids")
      .$type<string[]>()
      .notNull()
      .default([]),
    /**
     * Quais vendas pertencem a esta etapa, pela UTM.
     *
     * A planilha é do FUNIL inteiro: sem filtro, a etapa contava venda que
     * nasceu de outro lugar. O que distingue umas das outras é a UTM, e só
     * quem montou a campanha sabe qual delas carrega essa marca — por isso é
     * configuração, não heurística.
     *
     * Lista vazia = sem filtro, tudo entra.
     */
    utmFilters: jsonb("utm_filters")
      .$type<{ campo: string; modo: "igual" | "contem"; valores: string[] }[]>()
      .notNull()
      .default([]),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("application_stage_configs_stage_idx").on(t.stageId)],
);

export const kiwifyStageConfigs = pgTable(
  "kiwify_stage_configs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stageId: uuid("stage_id")
      .notNull()
      .unique("kiwify_stage_configs_stage_id_key")
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    /** Ids de produto da Kiwify. Vazio = nenhum produto escolhido ainda. */
    productIds: jsonb("product_ids").$type<string[]>().notNull().default([]),
    /**
     * De onde a etapa tira as vendas (migration 0171).
     *
     * `planilha` (padrão) = tudo como antes. `kiwify` = lê `kiwify_sales`, e a
     * planilha da etapa é ignorada — foi a decisão: a planilha é cópia do que a
     * Kiwify já sabe, e somar as duas contaria a mesma venda duas vezes.
     */
    fonteDeVendas: varchar("fonte_de_vendas", { length: 10 }).notNull().default("planilha"),
    /**
     * Ofertas escolhidas. **Vazio = TODAS** as ofertas dos produtos escolhidos.
     *
     * Vazio não é "nenhuma": ligar a fonte sem escolher oferta zeraria a etapa,
     * e o padrão tem de ser o que não surpreende. A string `sem-oferta`
     * representa a venda sem oferta alguma — precisa ser escolhível, senão
     * desaparece do recorte em silêncio.
     */
    offerIds: jsonb("offer_ids").$type<string[]>().notNull().default([]),
    /**
     * aaaa-mm-dd — a partir de quando contar. Nulo = tudo que a sincronização
     * tem (a 0171 soltou o NOT NULL: como fonte de vendas a data é opcional,
     * e exigi-la impediria gravar o recorte antes de alguém decidi-la).
     */
    startDate: varchar("start_date", { length: 10 }),
    /**
     * aaaa-mm-dd — até quando contar (migration 0172). Nulo = aberta.
     *
     * Existe porque a oferta não separa tudo: 8 produtos vendem SEM oferta
     * nenhuma (Churrasco com Netão, 216 vendas em 92 dias; Supervisão Online,
     * 138 em 381) e são justamente os reaproveitados em mais de um funil. Sem
     * fim, a etapa de um lançamento encerrado segue recebendo a venda que o
     * perpétuo fez depois.
     */
    endDate: varchar("end_date", { length: 10 }),
    /**
     * Preço de UM ingresso. Com ele, `product_base_price ÷ unitário` revela
     * quantos ingressos a venda tem — a Kiwify não manda essa quantidade, e uma
     * compra de 3 chega como uma venda só. Nulo = cada venda conta 1.
     */
    ticketPrice: numeric("ticket_price"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("idx_kiwify_stage_configs_stage").on(table.stageId)],
);

export const memberkitConnections = pgTable(
  "memberkit_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .unique()
      .references(() => projects.id, { onDelete: "cascade" }),
    apiKeyEncrypted: text("api_key_encrypted").notNull(),
    apiKeyIv: text("api_key_iv").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("idx_memberkit_connections_project").on(table.projectId)],
);

// Config de matrícula POR ETAPA: em qual(is) turma(s) do MemberKit matricular o
// comprador, com qual status, e se o disparo é automático ao lançar a venda.
export const stageMemberkitEnrollment = pgTable(
  "stage_memberkit_enrollment",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stageId: uuid("stage_id")
      .notNull()
      .unique()
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    classroomIds: jsonb("classroom_ids")
      .notNull()
      .default([])
      .$type<number[]>(),
    /** active | inactive | pending | expired (enum do POST /users do MemberKit). */
    status: varchar("status", { length: 10 }).notNull().default("active"),
    autoEnroll: boolean("auto_enroll").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("idx_stage_memberkit_enrollment_stage").on(table.stageId)],
);

// ============================================================
// Story 19.12 — Config da etapa de Evento Presencial:
// produtos vendidos (cada um com sua turma MemberKit) + closers cadastrados.
// O lançamento de venda no evento só permite escolher produtos/closers daqui.
// ============================================================
export const stageEventProducts = pgTable(
  "stage_event_products",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stageId: uuid("stage_id")
      .notNull()
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 255 }).notNull(),
    /** Turma do MemberKit onde matricular quem compra este produto (null = sem matrícula). */
    memberkitClassroomId: integer("memberkit_classroom_id"),
    memberkitClassroomName: varchar("memberkit_classroom_name", {
      length: 255,
    }),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("idx_stage_event_products_stage").on(table.stageId)],
);

export const stageEventClosers = pgTable(
  "stage_event_closers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stageId: uuid("stage_id")
      .notNull()
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 255 }).notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("idx_stage_event_closers_stage").on(table.stageId)],
);

// Story 19.12b — planilhas de vendas do funil "espelhadas" na etapa de Evento.
// O evento NÃO conecta planilha própria: ele escolhe quais planilhas já
// conectadas em outras etapas do funil devem aparecer agregadas aqui.
export const stageEventMirroredSheets = pgTable(
  "stage_event_mirrored_sheets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventStageId: uuid("event_stage_id")
      .notNull()
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    sourceSpreadsheetId: uuid("source_spreadsheet_id")
      .notNull()
      .references(() => stageSalesSpreadsheets.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_stage_event_mirrored_event_stage").on(table.eventStageId),
    uniqueIndex("uq_stage_event_mirrored").on(
      table.eventStageId,
      table.sourceSpreadsheetId,
    ),
  ],
);

// Story 19.13 — Mapa do Evento: status de cada lead/participante na etapa de
// Evento (definido pelo closer). "comprou" é derivado das vendas manuais (não
// gravado aqui); aqui guardamos negativa / em negociação / pendente.
export const stageEventLeadStatus = pgTable(
  "stage_event_lead_status",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stageId: uuid("stage_id")
      .notNull()
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    leadEmail: varchar("lead_email", { length: 255 }).notNull(),
    /** pending | negotiating | declined (comprou é derivado das vendas manuais). */
    status: varchar("status", { length: 20 }).notNull().default("pending"),
    note: text("note"),
    /** Vendedor/closer atribuído ao lead (nome livre; espelha stage_event_closers). */
    assignedSeller: varchar("assigned_seller", { length: 255 }),
    /**
     * Tentativas de contato, da mais antiga para a mais nova — o histórico que
     * o vendedor vai consultando ("já liguei 3 vezes, ninguém atende").
     *
     * Array no próprio lead, e não tabela separada, porque a tela já carrega
     * esta linha inteira: o histórico chega de graça, sem join nem segunda
     * query. São poucas tentativas por pessoa, e o append é feito em SQL
     * (`||`), então dois vendedores clicando junto não perdem registro.
     */
    contactAttempts: jsonb("contact_attempts")
      .$type<
        {
          at: string;
          canal: "ligacao" | "whatsapp" | "presencial" | "outro";
          falou: boolean;
          nota?: string;
          por: string;
        }[]
      >()
      .notNull()
      .default([]),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_stage_event_lead_status_stage").on(table.stageId),
    uniqueIndex("uq_stage_event_lead_status").on(
      table.stageId,
      table.leadEmail,
    ),
  ],
);

// ============================================================
// Story 19.15 — Plano de Vendas (Evento Presencial).
// N planilhas de pesquisa (1 por tipo) cruzadas por email + matriz GLOBAL de
// faixas de faturamento → oferta. As pesquisas SÃO a lista de participantes.
// ============================================================
export const stageSalesPlanSources = pgTable(
  "stage_sales_plan_sources",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stageId: uuid("stage_id")
      .notNull()
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    /** Papel: "participants" (lista mestre) | "survey" (respostas/faturamento). */
    role: varchar("role", { length: 20 }).notNull().default("participants"),
    /** Rótulo livre da planilha (identificação na lista). */
    tipo: varchar("tipo", { length: 80 }).notNull().default(""),
    /** ID da planilha do Google (string, não uuid). */
    spreadsheetId: varchar("spreadsheet_id", { length: 255 }).notNull(),
    spreadsheetName: varchar("spreadsheet_name", { length: 500 })
      .notNull()
      .default(""),
    sheetName: varchar("sheet_name", { length: 255 }).notNull(),
    /** { name?, email?, telefone?, tipo?, faturamento? } — colunas mapeadas. */
    mapping: jsonb("mapping")
      .$type<{
        name?: string;
        email?: string;
        telefone?: string;
        tipo?: string;
        faturamento?: string;
      }>()
      .notNull()
      .default({}),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("idx_stage_sales_plan_sources_stage").on(table.stageId)],
);

// Matriz de decisão (global): faixa [min, max) de faturamento → oferta.
// Oferta é TEXTO (não FK pra stage_event_products: o PUT de produtos recria os
// IDs a cada save e quebraria a referência).
export const stageSalesPlanRules = pgTable(
  "stage_sales_plan_rules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stageId: uuid("stage_id")
      .notNull()
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    label: varchar("label", { length: 255 }).notNull(),
    minRevenue: numeric("min_revenue", { precision: 14, scale: 2 }),
    maxRevenue: numeric("max_revenue", { precision: 14, scale: 2 }),
    offer: varchar("offer", { length: 500 }).notNull().default(""),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("idx_stage_sales_plan_rules_stage").on(table.stageId)],
);

// Story 35.6 (Epic 35 fase 2 — webhooks de assinatura). A Public API da Kiwify
// NÃO expõe estado de assinatura (sem /subscriptions); o estado real (vigente,
// cancelada, atrasada, reembolsada) chega via WEBHOOKS. Esta tabela é o log BRUTO
// de TODO evento recebido (auditoria + reprocessamento). A idempotência usa
// dedup_key = sha256(corpo cru) — reenvios da Kiwify (mesmo corpo) são ignorados.
// O payload completo é sempre preservado, então a normalização pode ser refeita.
export const kiwifyWebhookEvents = pgTable(
  "kiwify_webhook_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    // webhook_event_type / order_status cru da Kiwify (ex.: order_approved,
    // subscription_canceled, subscription_late, subscription_renewed).
    eventType: text("event_type"),
    orderId: text("order_id"),
    subscriptionId: text("subscription_id"),
    // sha256 hex do corpo cru — idempotência por projeto.
    dedupKey: text("dedup_key").notNull(),
    payload: jsonb("payload").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("kiwify_webhook_events_project_dedup_unique").on(
      table.projectId,
      table.dedupKey,
    ),
    index("idx_kiwify_webhook_events_project").on(table.projectId),
    index("idx_kiwify_webhook_events_subscription").on(
      table.projectId,
      table.subscriptionId,
    ),
  ],
);

// Story 35.6 (fase 2): estado NORMALIZADO atual da assinatura — 1 linha por
// assinatura (subscription_id) por projeto. Derivado dos webhooks (último evento
// vence, com guarda anti-reordenação por last_event_at). É a fonte de verdade de
// "vigentes / canceladas / atrasadas / churn" que o pull (/sales) não fornece.
// amount em CENTAVOS. customer_email/customer_name são PII — NUNCA logar.
export const kiwifySubscriptions = pgTable(
  "kiwify_subscriptions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    subscriptionId: text("subscription_id").notNull(),
    productId: text("product_id"),
    productName: text("product_name"),
    planName: text("plan_name"),
    customerEmail: text("customer_email"),
    customerName: text("customer_name"),
    // Status canônico: active | waiting_payment | late | canceled | refunded |
    // chargedback | trialing | completed | unknown.
    status: text("status").notNull(),
    orderId: text("order_id"),
    /** valor da recorrência em CENTAVOS. */
    amount: integer("amount"),
    currency: text("currency"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    nextChargeAt: timestamp("next_charge_at", { withTimezone: true }),
    canceledAt: timestamp("canceled_at", { withTimezone: true }),
    lastEventType: text("last_event_type"),
    lastEventAt: timestamp("last_event_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("kiwify_subscriptions_project_sub_unique").on(
      table.projectId,
      table.subscriptionId,
    ),
    index("idx_kiwify_subscriptions_project_status").on(
      table.projectId,
      table.status,
    ),
  ],
);

// Epic 37 — Integração GA4 (Google Analytics Data API) por projeto. Conexão via
// OAuth Google (mesmo client GOOGLE_ADS_CLIENT_ID/SECRET, escopo analytics.readonly).
// Guardamos o refresh_token cifrado (AES-256-GCM) + a property GA4 selecionada
// (numérica, ex.: "313646970"). O access_token (1h) é obtido em runtime e NUNCA
// armazenado. 1 property por projeto; cada ETAPA escolhe a página via
// funnel_stages.ga4_page_filter. NUNCA logar refresh_token.
export const ga4Connections = pgTable(
  "ga4_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .unique()
      .references(() => projects.id, { onDelete: "cascade" }),
    refreshTokenEncrypted: text("refresh_token_encrypted").notNull(),
    refreshTokenIv: text("refresh_token_iv").notNull(),
    /** ID numérico da property GA4 (sem o prefixo "properties/"). */
    propertyId: varchar("property_id", { length: 32 }).notNull(),
    propertyName: text("property_name"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("idx_ga4_connections_project").on(table.projectId)],
);

// Story 35.1 (perf): cache persistente do dashboard/products Kiwify. A API
// Kiwify pagina /sales por offset em janelas de até 90 dias (várias chamadas no
// cold miss). Persistir o payload agregado serve via stale-while-revalidate e
// sobrevive a restart/deploy. cache_key = "dashboard:<productId>:<months>" ou
// "products:<months>". TTL de frescor aplicado no código (30min).
export const kiwifyCache = pgTable(
  "kiwify_cache",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    cacheKey: varchar("cache_key", { length: 200 }).notNull(),
    data: jsonb("data").notNull(),
    computedAt: timestamp("computed_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [primaryKey({ columns: [table.projectId, table.cacheKey] })],
);

// ============================================================
// Epic — Etapa Lyrio (app mobile) — Integração RevenueCat
// ============================================================
// Conexão POR PROJETO: uma Secret API Key (v2) do RevenueCat, cifrada via
// AES-256-GCM (services/encryption.ts). Usada pra validar a conexão e listar os
// projects do RevenueCat (dropdown da etapa). NUNCA logar/serializar a key.
export const revenuecatConnections = pgTable(
  "revenuecat_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .unique("revenuecat_connections_project_id_key")
      .references(() => projects.id, { onDelete: "cascade" }),
    apiKeyEncrypted: text("api_key_encrypted").notNull(),
    apiKeyIv: text("api_key_iv").notNull(),
    /**
     * ⚠️ Sem `login_email`/`login_password_*` — eles são do Plausible.
     *
     * Story 42.9: o bloco da 0108 foi colado aqui e em `memberkitConnections`
     * além do `plausibleConfig`, com o comentário sobre a Sites API junto. A
     * migration criou as colunas SÓ em `plausible_config`, então o Drizzle
     * passou a gerar `SELECT … login_email …` para uma tabela que não a tem —
     * e toda rota que lesse esta tabela devolvia 500. Foi assim que o overview
     * do RevenueCat apareceu zerado na tela do Lyrio.
     */
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("idx_revenuecat_connections_project").on(table.projectId)],
);

// Config POR ETAPA (stageType "lyrio"): qual RevenueCat project a etapa observa
// + token secreto do webhook. A URL única do webhook que o expert cola no
// RevenueCat é /api/webhooks/revenuecat/<stageId>?token=<webhookToken> —
// roteamento pelo stageId no path, auth pela comparação constant-time do token.
export const revenuecatStageConfig = pgTable(
  "revenuecat_stage_config",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stageId: uuid("stage_id")
      .notNull()
      .unique("revenuecat_stage_config_stage_id_key")
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** id do project no RevenueCat (v2) que esta etapa observa. */
    rcProjectId: varchar("rc_project_id", { length: 64 }),
    /** nome amigável do app/project no RevenueCat (só exibição). */
    label: varchar("label", { length: 255 }),
    /**
     * Story 42.4 — percentuais da Margem de Contribuição, todos incidindo sobre
     * o faturamento BRUTO (não em cascata). Configuráveis porque a comissão da
     * loja muda por contrato e por tempo de assinatura.
     * Drizzle devolve `numeric` como string: converter antes de calcular.
     */
    platformFeePct: numeric("platform_fee_pct", { precision: 5, scale: 2 })
      .notNull()
      .default("15.00"),
    taxPct: numeric("tax_pct", { precision: 5, scale: 2 })
      .notNull()
      .default("5.00"),
    otherCostsPct: numeric("other_costs_pct", { precision: 5, scale: 2 })
      .notNull()
      .default("1.00"),
    /** token secreto embutido na URL do webhook. Gerado sob demanda. NUNCA logar. */
    webhookToken: text("webhook_token").unique("revenuecat_stage_config_webhook_token_key"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_revenuecat_stage_config_stage").on(table.stageId),
    index("idx_revenuecat_stage_config_project").on(table.projectId),
  ],
);

// Vendas/eventos vindos do webhook do RevenueCat, por etapa. Idempotente via
// event_id (id do evento no RevenueCat); dedup_key (sha256 do corpo) é fallback.
// Valores: revenue_usd = event.price (USD estimado); price_in_purchased_currency
// + currency = valor na moeda da compra. NUNCA logar app_user_id (PII).
export const revenuecatSales = pgTable(
  "revenuecat_sales",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stageId: uuid("stage_id")
      .notNull()
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** event.id do RevenueCat — chave de idempotência por etapa. */
    eventId: varchar("event_id", { length: 255 }).notNull(),
    /** sha256 hex do corpo cru — fallback de idempotência. */
    dedupKey: text("dedup_key").notNull(),
    /** event.type: INITIAL_PURCHASE, RENEWAL, NON_RENEWING_PURCHASE, CANCELLATION... */
    eventType: varchar("event_type", { length: 40 }),
    /** APP_STORE | PLAY_STORE | STRIPE | AMAZON | ... */
    store: varchar("store", { length: 30 }),
    /** PRODUCTION | SANDBOX */
    environment: varchar("environment", { length: 20 }),
    appUserId: varchar("app_user_id", { length: 255 }),
    productId: varchar("product_id", { length: 255 }),
    countryCode: varchar("country_code", { length: 8 }),
    currency: varchar("currency", { length: 8 }),
    priceInPurchasedCurrency: numeric("price_in_purchased_currency", {
      precision: 14,
      scale: 4,
    }),
    revenueUsd: numeric("revenue_usd", { precision: 14, scale: 4 }),
    purchasedAt: timestamp("purchased_at", { withTimezone: true }),
    /**
     * Instante do EVENTO — sempre preenchido. `purchased_at` só existe em compra
     * (vem de `purchased_at_ms`); paywall usa `event_timestamp_ms` e ficava sem
     * data nenhuma, invisível pra leitura por período.
     */
    eventAt: timestamp("event_at", { withTimezone: true }),
    /**
     * Story 42.6 — atribuição extraída de `payload.event.subscriber_attributes`.
     * O dado sempre esteve no `payload`; estas colunas existem para poder ler
     * por período e cruzar com as entidades da Meta sem varrer jsonb.
     *
     * Em campanha da Meta bem configurada, `utm_campaign`/`utm_medium`/
     * `utm_content` trazem campaign id / adset id / ad id — mesmo contrato da
     * planilha do Perpétuo, de propósito: o cruzamento é o mesmo código.
     */
    utmSource: varchar("utm_source", { length: 255 }),
    /** adset id da Meta quando o rastreio está correto. */
    utmMedium: varchar("utm_medium", { length: 255 }),
    /** campaign id da Meta quando o rastreio está correto. */
    utmCampaign: varchar("utm_campaign", { length: 255 }),
    utmTerm: varchar("utm_term", { length: 255 }),
    /** ad id da Meta quando o rastreio está correto. */
    utmContent: varchar("utm_content", { length: 255 }),
    /** Click id do Google — sem limite de tamanho documentado, daí `text`. */
    gclid: text("gclid"),
    fbclid: text("fbclid"),
    /** Atributo custom do app: paid_ads | referral_url | play_store_organic. */
    acquisitionSource: varchar("acquisition_source", { length: 64 }),
    payload: jsonb("payload").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("revenuecat_sales_stage_event_unique").on(
      table.stageId,
      table.eventId,
    ),
    index("idx_revenuecat_sales_stage_purchased").on(
      table.stageId,
      table.purchasedAt,
    ),
    index("idx_revenuecat_sales_stage_event_at").on(
      table.stageId,
      table.eventAt,
    ),
    index("idx_revenuecat_sales_project").on(table.projectId),
    // Story 42.6: chaves de cruzamento com campanha e anúncio da Meta.
    index("idx_revenuecat_sales_stage_utm_campaign").on(
      table.stageId,
      table.utmCampaign,
    ),
    index("idx_revenuecat_sales_stage_utm_content").on(
      table.stageId,
      table.utmContent,
    ),
  ],
);

/**
 * Estado das assinaturas lido da API v2 (backfill do histórico anterior ao
 * webhook). Tabela separada de `revenuecat_sales` de propósito: aquela é log de
 * EVENTO (imutável, chegou por webhook), esta é ESTADO — muda com o tempo e é
 * reescrita a cada sincronização.
 */
export const revenuecatSubscriptions = pgTable(
  "revenuecat_subscriptions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stageId: uuid("stage_id")
      .notNull()
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    subscriptionId: varchar("subscription_id", { length: 255 }).notNull(),
    customerId: varchar("customer_id", { length: 255 }).notNull(),
    productId: varchar("product_id", { length: 255 }),
    store: varchar("store", { length: 30 }),
    country: varchar("country", { length: 8 }),
    autoRenewalStatus: varchar("auto_renewal_status", { length: 40 }),
    status: varchar("status", { length: 40 }),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    currentPeriodStartsAt: timestamp("current_period_starts_at", {
      withTimezone: true,
    }),
    currentPeriodEndsAt: timestamp("current_period_ends_at", {
      withTimezone: true,
    }),
    entitlements: jsonb("entitlements"),
    payload: jsonb("payload").notNull(),
    syncedAt: timestamp("synced_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("uq_revenuecat_subscriptions_stage_sub").on(
      table.stageId,
      table.subscriptionId,
    ),
    index("idx_revenuecat_subscriptions_stage_starts").on(
      table.stageId,
      table.startsAt,
    ),
    index("idx_revenuecat_subscriptions_customer").on(
      table.stageId,
      table.customerId,
    ),
  ],
);

/**
 * Cursor de retomada do backfill. A base tem milhares de clientes e o backfill
 * custa uma chamada por cliente — sem cursor, falhar no meio obrigaria a
 * recomeçar do zero.
 */

/**
 * Story 42.10 — um ponto por dia das métricas do RevenueCat.
 *
 * ## Por que a tabela existe
 *
 * `/v2/.../metrics/overview` devolve o estado de AGORA. Não há endpoint que
 * devolva o MRR de uma data passada — cada dia sem gravar é um ponto perdido
 * para sempre. MRR Movement e Cohort, que o gestor pediu, dependem desta série.
 *
 * ## Por que `metrics` é JSONB e não uma coluna por métrica
 *
 * A API devolve 6 métricas hoje e pode devolver uma sétima amanhã. Uma coluna
 * por métrica exigiria migration a cada mudança do provedor, no ponto mais caro
 * de mudar. `getRevenuecatOverview` já tolera shapes diferentes e
 * `metricValue()` já lê por id — a tabela mantém essa tolerância.
 *
 * ⚠️ `revenue` e `new_customers` são acumulados de 28 DIAS, não do dia. A
 * diferença entre dois dias consecutivos NÃO é a receita do dia: as janelas se
 * sobrepõem em 27. Quem for montar gráfico precisa saber disso.
 */
export const revenuecatMetricSnapshots = pgTable(
  "revenuecat_metric_snapshots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stageId: uuid("stage_id")
      .notNull()
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    rcProjectId: text("rc_project_id").notNull(),
    /** O DIA da coleta (local do servidor). Um ponto por dia, por etapa. */
    snapshotDate: text("snapshot_date").notNull(),
    /** `{ [id]: { value, unit } }` — o que a API devolveu, sem transformação. */
    metrics: jsonb("metrics").notNull(),
    /** Instante exato da coleta: `active_subscriptions` é snapshot, e coletar
     *  às 3h ou às 23h dá números diferentes para o mesmo "dia". */
    collectedAt: timestamp("collected_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    // AC3: rodar duas vezes no mesmo dia atualiza, não duplica.
    uniqueIndex("uq_rc_snapshot_stage_date").on(table.stageId, table.snapshotDate),
    index("idx_rc_snapshot_stage_date").on(table.stageId, table.snapshotDate),
  ],
);

export const revenuecatBackfillState = pgTable("revenuecat_backfill_state", {
  stageId: uuid("stage_id")
    .primaryKey()
    .references(() => funnelStages.id, { onDelete: "cascade" }),
  /** idle | running | done | error */
  status: varchar("status", { length: 20 }).notNull().default("idle"),
  /** `starting_after` da paginação de customers na API v2. */
  nextCursor: text("next_cursor"),
  customersProcessed: integer("customers_processed").notNull().default(0),
  subscriptionsUpserted: integer("subscriptions_upserted").notNull().default(0),
  error: text("error"),
  startedAt: timestamp("started_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

// Story 28.7: cache persistente de nomes Meta (ad/adset/campaign) — substitui
// resolução in-memory que estourava rate limit Meta. TTL aplicado no código (24h).
export const metaEntityNamesCache = pgTable(
  "meta_entity_names_cache",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    entityType: varchar("entity_type", { length: 20 }).notNull(),
    entityId: varchar("entity_id", { length: 64 }).notNull(),
    entityName: varchar("entity_name", { length: 500 }).notNull(),
    // Story 18.61: estado ATUAL da entidade na Meta (ACTIVE, PAUSED, ARCHIVED,
    // CAMPAIGN_PAUSED, ADSET_PAUSED, DISAPPROVED, …). Nullable: entradas legadas
    // e entidades sem status resolvido ficam NULL → o dashboard exibe "—", nunca
    // "Pausado" por ausência de dado. Sincronizado pelo backfill de nomes.
    effectiveStatus: varchar("effective_status", { length: 40 }),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.projectId, table.entityType, table.entityId],
    }),
    index("idx_meta_names_cache_lookup").on(
      table.projectId,
      table.entityType,
      table.lastSyncedAt,
    ),
  ],
);

// Story 18.26 Fase 2: cache persistente de creative metadata Meta (imagem,
// video_id, title, body, link_url, cta_type, object_type). Names já cobertos
// pelo meta_entity_names_cache acima — esta tabela complementa com o resto
// dos campos do creative endpoint que mudam raramente. TTL 24h no código.
export const metaAdCreativesCache = pgTable(
  "meta_ad_creatives_cache",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    adId: varchar("ad_id", { length: 64 }).notNull(),
    creative: jsonb("creative").notNull().$type<{
      imageUrl?: string | null;
      thumbnailUrl?: string | null;
      videoId?: string | null;
      title?: string | null;
      body?: string | null;
      linkUrl?: string | null;
      ctaType?: string | null;
      objectType?: string | null;
      /** Story 29.43: versão do resolver que escreveu `linkUrl`. */
      linkUrlResolver?: number;
      /**
       * Story 36.8: permalink do ANÚNCIO (post no Facebook) — não o destino
       * do clique (`linkUrl`) nem o permalink do vídeo.
       */
      adPermalinkUrl?: string | null;
      /** Story 36.8: versão do resolver que escreveu `adPermalinkUrl`. */
      adPermalinkResolver?: number;
      /**
       * Story 29.63: permalink do post no INSTAGRAM (`/p/{shortcode}/`).
       * Preferido sobre o `adPermalinkUrl` (Facebook) na tela: é o link que o
       * anunciante reconhece, e cobre 96–100% dos anúncios com entrega.
       */
      igPermalinkUrl?: string | null;
      /** Story 29.63: versão do resolver que escreveu `igPermalinkUrl`. */
      igPermalinkResolver?: number;
    }>(),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.adId] }),
    index("idx_meta_ad_creatives_lookup").on(
      table.projectId,
      table.lastSyncedAt,
    ),
  ],
);

// Story 18.26 Fase 3: cache persistente de insights diários por campanha.
// Insights de dias passados (>7 dias atrás) NÃO mudam mais pela Meta —
// servem do DB indefinidamente. Dias 1-7 atrás: TTL 24h. Dia atual: TTL 30min
// (Meta ainda processa). Caller aplica TTL no SELECT.

/**
 * Miniatura do criativo, guardada como ARQUIVO — não como link.
 *
 * `meta_ad_creatives_cache` guarda a URL que a Meta devolve, e essa URL é
 * assinada: ela expira. Enquanto vale, a imagem aparece; depois, quebra sozinha
 * na tela sem ninguém ter mexido em nada — e a única saída seria bater na Meta
 * de novo a cada visita, que é justamente o que se quer evitar.
 *
 * Guardando os bytes, a miniatura passa a ser servida por nós: a tela abre sem
 * uma única chamada externa, e o download do CDN acontece UMA vez por criativo.
 *
 * Só a miniatura. O vídeo em si continua vindo da Meta sob demanda: são MBs por
 * peça, e ninguém assiste a 41 vídeos ao abrir uma tabela.
 */
export const metaCreativeThumbnails = pgTable(
  "meta_creative_thumbnails",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    adId: varchar("ad_id", { length: 64 }).notNull(),
    mimeType: varchar("mime_type", { length: 100 }).notNull(),
    byteSize: integer("byte_size").notNull(),
    conteudo: bytea("conteudo").notNull(),
    /** De qual URL veio — para auditar e para saber se o criativo mudou. */
    sourceUrl: text("source_url"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [primaryKey({ columns: [table.projectId, table.adId] })],
);

export const metaCampaignInsightsDaily = pgTable(
  "meta_campaign_insights_daily",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    campaignId: varchar("campaign_id", { length: 64 }).notNull(),
    dateStart: varchar("date_start", { length: 10 }).notNull(), // YYYY-MM-DD
    spend: numeric("spend").notNull().default("0"),
    impressions: numeric("impressions").notNull().default("0"),
    reach: numeric("reach").notNull().default("0"),
    clicks: numeric("clicks").notNull().default("0"),
    actions: jsonb("actions").$type<{ action_type: string; value: string }[]>(),
    actionValues:
      jsonb("action_values").$type<{ action_type: string; value: string }[]>(),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.projectId, table.campaignId, table.dateStart],
    }),
    index("idx_meta_campaign_insights_lookup").on(
      table.projectId,
      table.campaignId,
      table.dateStart,
    ),
  ],
);

// Story 18.26 Fase 3: análogo pra insights por ad.
export const metaAdInsightsDaily = pgTable(
  "meta_ad_insights_daily",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    adId: varchar("ad_id", { length: 64 }).notNull(),
    dateStart: varchar("date_start", { length: 10 }).notNull(),
    adsetId: varchar("adset_id", { length: 64 }),
    adsetName: varchar("adset_name", { length: 500 }),
    campaignId: varchar("campaign_id", { length: 64 }),
    campaignName: varchar("campaign_name", { length: 500 }),
    adName: varchar("ad_name", { length: 500 }),
    spend: numeric("spend").notNull().default("0"),
    impressions: numeric("impressions").notNull().default("0"),
    reach: numeric("reach").notNull().default("0"),
    clicks: numeric("clicks").notNull().default("0"),
    actions: jsonb("actions").$type<{ action_type: string; value: string }[]>(),
    actionValues:
      jsonb("action_values").$type<{ action_type: string; value: string }[]>(),
    videoMetrics: jsonb("video_metrics"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.adId, table.dateStart] }),
    index("idx_meta_ad_insights_campaign").on(
      table.projectId,
      table.campaignId,
      table.dateStart,
    ),
  ],
);

// Epic 35+: breakdown de placement por dia (publisher_platform × platform_position).
// Não é derivável de meta_ad_insights_daily (dimensão própria da Meta), então tem
// tabela própria. Grão DIÁRIO (time_increment=1) pra somar qualquer range. Populado
// só pelo sync; a rota /placements lê e agrega daqui.
export const metaPlacementInsightsDaily = pgTable(
  "meta_placement_insights_daily",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    dateStart: varchar("date_start", { length: 10 }).notNull(), // YYYY-MM-DD
    publisherPlatform: varchar("publisher_platform", { length: 64 }).notNull(),
    platformPosition: varchar("platform_position", { length: 64 }).notNull(),
    spend: numeric("spend").notNull().default("0"),
    impressions: numeric("impressions").notNull().default("0"),
    clicks: numeric("clicks").notNull().default("0"),
    actions: jsonb("actions").$type<{ action_type: string; value: string }[]>(),
    actionValues:
      jsonb("action_values").$type<{ action_type: string; value: string }[]>(),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      columns: [
        table.projectId,
        table.dateStart,
        table.publisherPlatform,
        table.platformPosition,
      ],
    }),
    index("idx_meta_placement_insights_lookup").on(
      table.projectId,
      table.dateStart,
    ),
  ],
);

/**
 * Story 29.69 — investimento por HORA, do breakdown
 * `hourly_stats_aggregated_by_advertiser_time_zone`.
 *
 * Por que uma tabela, e não uma consulta ao vivo: o breakdown multiplica por 24
 * o número de linhas que a Meta devolve por dia. Ler isso a cada abertura de
 * painel estoura o rate limit da conta — foi o que aconteceu em 2026-07-16 e
 * virou regra: consultar em lote, guardar no banco, ler do banco.
 *
 * Mesma forma de `meta_placement_insights_daily`: chave composta por projeto +
 * dia + dimensão, e um índice de lookup por (projeto, dia).
 *
 * `hour` é `0..23` **no fuso da conta de anúncios** (o breakdown é
 * "advertiser time zone"). Na conta verificada na Task 0b esse fuso é
 * America/Sao_Paulo, o mesmo do negócio — mas o campo `accountTimezone` fica
 * registrado para que o painel possa declarar o desencontro em vez de sobrepor
 * duas séries em relógios diferentes.
 */
export const metaHourlyInsightsDaily = pgTable(
  "meta_hourly_insights_daily",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    dateStart: varchar("date_start", { length: 10 }).notNull(), // YYYY-MM-DD
    /**
     * Story 29.69 (continuação) — a campanha entrou na CHAVE.
     *
     * A primeira versão desta tabela era `(projeto, dia, hora)`, e isso não
     * sobrevive ao dado real: o BBE tem TRÊS funis perpétuos no mesmo projeto
     * (`bbe-fc1-a1`, `bbe-fc1-a2`, `bbe-fh`), cada um com suas campanhas. O
     * sync de um sobrescreveria o do outro na mesma linha, e o gráfico "por
     * hora" de um funil mostraria o investimento do outro — sem erro, sem
     * aviso.
     *
     * Verificado contra a API antes de mudar: `level=campaign` com o breakdown
     * horário devolve HTTP 200 e a soma bate exatamente com `level=account`
     * (R$ 1.470,67 em 3 dias do BBE, nos dois níveis). Guardar por campanha não
     * perde nem duplica gasto — só permite recortar depois.
     */
    campaignId: varchar("campaign_id", { length: 64 }).notNull(),
    hour: integer("hour").notNull(), // 0..23 no fuso da conta
    spend: numeric("spend").notNull().default("0"),
    impressions: numeric("impressions").notNull().default("0"),
    clicks: numeric("clicks").notNull().default("0"),
    /** Fuso da conta no momento da coleta (ex.: `America/Sao_Paulo`). */
    accountTimezone: varchar("account_timezone", { length: 64 }),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.projectId, table.dateStart, table.campaignId, table.hour],
    }),
    index("idx_meta_hourly_insights_lookup").on(
      table.projectId,
      table.dateStart,
    ),
  ],
);

// Epic 35+: estado do sync Meta por (projeto, conta, tipo). Fonte do selo
// "atualizado há X" nos painéis (max(last_success_at) do projeto) e da
// observabilidade do producer. kind ∈ ad-daily | campaign-daily | placements |
// creatives | names. status ∈ ok | error | running.
export const metaSyncState = pgTable(
  "meta_sync_state",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    accountId: varchar("account_id", { length: 64 }).notNull(), // metaAccountId (act_<id>)
    kind: varchar("kind", { length: 32 }).notNull(),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    rowsUpserted: integer("rows_upserted").notNull().default(0),
    status: varchar("status", { length: 16 }),
    error: text("error"),
    durationMs: integer("duration_ms"),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.accountId, table.kind] }),
    index("idx_meta_sync_state_project").on(table.projectId),
  ],
);

export const funnelStageZoomMeetings = pgTable(
  "funnel_stage_zoom_meetings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stageId: uuid("stage_id")
      .notNull()
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    meetingId: varchar("meeting_id", { length: 64 }).notNull(),
    meetingUuid: varchar("meeting_uuid", { length: 255 }).notNull(),
    topic: varchar("topic", { length: 500 }),
    label: varchar("label", { length: 255 }),
    startTime: timestamp("start_time", { withTimezone: true }),
    durationMinutes: integer("duration_minutes"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    cachedData: jsonb("cached_data"),
    syncError: text("sync_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("uq_zoom_meetings_stage_uuid").on(
      table.stageId,
      table.meetingUuid,
    ),
    index("idx_zoom_meetings_stage").on(table.stageId),
  ],
);

// ============================================================
// SPRINT DASHBOARD (Epic 31 — ClickUp Integration)
// ============================================================
// Singleton: 1 row global na Loyola toda. UNIQUE(singleton=true) garante
// que só pode existir uma config (qualquer tentativa de insert duplica
// dá conflict).
export const sprintDashboardConfig = pgTable(
  "sprint_dashboard_config",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    singleton: boolean("singleton").notNull().default(true),
    blocks: jsonb("blocks").notNull().default([]).$type<
      Array<{
        id: string;
        title: string;
        subtitle?: string;
        color: string;
        clickupListIds: string[];
        filters: {
          statuses?: string[];
          tags?: string[];
          assigneeIds?: string[];
        };
        groupBy?: "status" | "tag" | "assignee" | null;
        sortOrder: number;
        campaignPhases?: Array<{
          id: string;
          label: string;
          startDate: string;
          endDate?: string;
          color?: string;
        }>;
      }>
    >(),
    updatedBy: uuid("updated_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("sprint_dashboard_config_singleton_uniq").on(table.singleton),
  ],
);

// ============================================================
// Epic 33 — Switchy Link Generator
// Settings por projeto (pixels + defaults de UTM), presets de canal editáveis
// e histórico de shortlinks gerados. Token Switchy é GLOBAL (SWITCHY_API_TOKEN),
// não há credencial por projeto. Tudo com FK cascade para projects.
// ============================================================
export const projectSwitchySettings = pgTable(
  "project_switchy_settings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .unique()
      .references(() => projects.id, { onDelete: "cascade" }),
    pixels: jsonb("pixels")
      .$type<
        {
          platform: string;
          value: string;
          title?: string;
          id?: string;
          workspaceId?: number | string | null;
        }[]
      >()
      .notNull()
      .default(sql`'[]'::jsonb`),
    showGdpr: boolean("show_gdpr").notNull().default(false),
    defaultUtmTerm: varchar("default_utm_term", { length: 120 }),
    defaultUtmContent: varchar("default_utm_content", { length: 120 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_project_switchy_settings_project").on(table.projectId),
  ],
);

export const switchyChannelPresets = pgTable(
  "switchy_channel_presets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    label: varchar("label", { length: 120 }).notNull(),
    utmMedium: varchar("utm_medium", { length: 120 }).notNull(),
    utmSource: varchar("utm_source", { length: 120 }).notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    enabled: boolean("enabled").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("idx_switchy_presets_project").on(table.projectId)],
);

export const switchyShortenedLinks = pgTable(
  "switchy_shortened_links",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    funnelId: uuid("funnel_id").references(() => funnels.id, {
      onDelete: "set null",
    }),
    folderId: varchar("folder_id", { length: 64 }).notNull(),
    folderName: varchar("folder_name", { length: 500 }),
    /** Domínio do shortlink no Switchy (ex: links.loyoladigital.com). Usado pra
     * reconstruir/exibir a short URL. */
    domain: varchar("domain", { length: 255 }),
    checkoutBaseUrl: text("checkout_base_url").notNull(),
    channelLabel: varchar("channel_label", { length: 120 }),
    utmCampaign: varchar("utm_campaign", { length: 120 }),
    utmMedium: varchar("utm_medium", { length: 120 }),
    utmSource: varchar("utm_source", { length: 120 }),
    utmTerm: varchar("utm_term", { length: 120 }),
    utmContent: varchar("utm_content", { length: 120 }),
    /** Descrição livre do lote ("do que se trata o link", ex: "Checkout produto
     * X"). Preenchida no gerador; replicada como `note` no Switchy. */
    note: varchar("note", { length: 500 }),
    sck: text("sck"),
    vkSource: text("vk_source"),
    fullUrl: text("full_url").notNull(),
    shortUrl: text("short_url"),
    switchyLinkId: varchar("switchy_link_id", { length: 255 }),
    switchyUniq: bigint("switchy_uniq", { mode: "number" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_switchy_links_project").on(table.projectId),
    index("idx_switchy_links_created_at").on(table.createdAt),
    index("idx_switchy_links_funnel").on(table.funnelId),
  ],
);

// ============================================================
// SELLER ALIASES (Merge de Vendedor — escopo por projeto)
// Unifica variações do nome do vendedor que aparecem em fontes distintas
// (ex: utm_source "isabela" na planilha × "ISABELA COMERCIAL" na venda manual)
// num único nome canônico exibido no sellers-breakdown. Aliases guardados já
// normalizados (lowercase + trim) pra match O(1) na agregação.
// ============================================================
export const sellerAliases = pgTable(
  "seller_aliases",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** Nome exibido no breakdown. Capitalização preservada. */
    canonicalName: varchar("canonical_name", { length: 255 }).notNull(),
    /** Variações que colapsam no canônico, já normalizadas (lowercase+trim). */
    aliases: jsonb("aliases")
      .notNull()
      .default(sql`'[]'::jsonb`)
      .$type<string[]>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("idx_seller_aliases_project").on(table.projectId)],
);

// ============================================================
// PUBLIC METRICS CACHE (Story 36.7) — cache generico de agregados pre-computados
// para a API publica. Serve buracos que leem de Google Sheets (leads por origem,
// qualificacao, vendas reais): o job de sync grava o payload AGREGADO (ZERO PII)
// e os endpoints /api/public/* leem direto, sem recalcular ao vivo.
//   scope = tipo de metrica (ex: "leads-origin", "survey", "real-sales")
//   key   = recorte (ex: stageId, funnelId, "stageId:months")
// ============================================================
export const publicMetricsCache = pgTable(
  "public_metrics_cache",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    scope: varchar("scope", { length: 40 }).notNull(),
    key: varchar("key", { length: 200 }).notNull(),
    payload: jsonb("payload").notNull(),
    computedAt: timestamp("computed_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.scope, table.key] }),
  ],
);

// ============================================================
// DEBRIEFINGS (EPIC-37 — Story 37.1)
// ============================================================
// Debriefings globais de campanha (sem projectId por design): o time sobe um
// doc HTML que é renderizado fielmente no web em iframe sandbox. Guests não
// acessam (bloqueio no guest-guard). O HTML fica em coluna text (teto de 5MB
// no upload) — mesmo racional do snapshot do relatório mensal do Instagram.

export const debriefings = pgTable(
  "debriefings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    campaignName: text("campaign_name").notNull(),
    /** Etapa (stageType "debriefing") a que o doc pertence. NULL = sem etapa
     * (legado do menu global). SET NULL: excluir a etapa preserva os docs. */
    stageId: uuid("stage_id").references(() => funnelStages.id, {
      onDelete: "set null",
    }),
    html: text("html").notNull(),
    fileName: text("file_name"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedBy: uuid("updated_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_debriefings_created_at").on(table.createdAt),
    index("idx_debriefings_stage").on(table.stageId),
  ],
);

/**
 * Story 49.6 — payload do Debriefing GERADO (migration 0165). Tabela irmã 1:1
 * de `debriefings`: o PUT do viewer não a toca por construção, as listas não a
 * carregam e o upload manual não tem linha aqui. `stageIdOrigem` sem FK — é a
 * etapa que o payload descreve, mesmo se o documento for movido ou a etapa
 * apagada. Sem PII de comprador (decisão 11).
 */
export const debriefingPayloads = pgTable(
  "debriefing_payloads",
  {
    debriefingId: uuid("debriefing_id")
      .primaryKey()
      .references(() => debriefings.id, { onDelete: "cascade" }),
    /** Discriminador do payload: "lancamento" (49.6) | "perpetuo" (49.10). */
    tipo: text("tipo").notNull().$type<"lancamento" | "perpetuo">(),
    /** `payload.versao` (49.5) — a 49.9 decide como ler por ele. */
    versao: integer("versao").notNull(),
    stageIdOrigem: uuid("stage_id_origem").notNull(),
    payload: jsonb("payload").notNull().$type<Record<string, unknown>>(),
    /** Lançamento de comparação usado no Δ (`{ funnelId, nome, payload }`); null = edição única. */
    comparacao: jsonb("comparacao").$type<Record<string, unknown> | null>(),
    alertas: jsonb("alertas").notNull().default([]).$type<unknown[]>(),
    impostoOrigem: text("imposto_origem").notNull().$type<"stage" | "project" | "default">(),
    /**
     * Story 49.12 (migration 0168, AC10) — o documento é uma PARCIAL (lançamento
     * em andamento). No máximo UMA por etapa (`uq_debriefing_payloads_parcial_por_etapa`,
     * parcial sobre `stage_id_origem`): a próxima parcial e o final ATUALIZAM
     * esta linha. Linha de antes da 0168 = false (só existia o final).
     */
    parcial: boolean("parcial").notNull().default(false),
    /**
     * Quando ESTE payload foi gerado. Na substituição da parcial (49.12 AC10)
     * a geração nova regrava o instante — o "último payload salvo" da
     * comparação (R7-7) ordena por aqui e continua achando o mais recente.
     */
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check("debriefing_payloads_tipo_check", sql`${table.tipo} IN ('lancamento', 'perpetuo')`),
    check(
      "debriefing_payloads_imposto_origem_check",
      sql`${table.impostoOrigem} IN ('stage', 'project', 'default')`,
    ),
    uniqueIndex("uq_debriefing_payloads_parcial_por_etapa")
      .on(table.stageIdOrigem)
      .where(sql`${table.parcial}`),
  ],
);

// ============================================================
// COMERCIAL CRM (EPIC-40 — Story 40.1)
// ============================================================
// Etapa "comercial": kanban de compradores. Config aponta as etapas-fonte;
// cada comprador (dedup por email) vira 1 card com N compras em `products`.

export const stageComercialConfig = pgTable("stage_comercial_config", {
  id: uuid("id").defaultRandom().primaryKey(),
  stageId: uuid("stage_id")
    .notNull()
    .unique("stage_comercial_config_stage_id_key")
    .references(() => funnelStages.id, { onDelete: "cascade" }),
  /** Etapas do funil de onde puxar os compradores/respondentes. */
  sourceStageIds: jsonb("source_stage_ids")
    .$type<string[]>()
    .notNull()
    .default([]),
  /** Fonte dos cards: "buyers" (quem comprou) ou "survey" (quem respondeu a pesquisa). */
  comercialSource: varchar("comercial_source", { length: 20 })
    .$type<"buyers" | "survey">()
    .notNull()
    .default("buyers"),
  createdBy: uuid("created_by")
    .notNull()
    .references(() => users.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const stageCrmColumns = pgTable(
  "stage_crm_columns",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stageId: uuid("stage_id")
      .notNull()
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 80 }).notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    /** Coluna terminal (Ganhou/Perdeu) — semântica de fechamento. */
    isTerminal: boolean("is_terminal").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_crm_columns_stage_sort").on(table.stageId, table.sortOrder),
  ],
);

export const stageCrmCards = pgTable(
  "stage_crm_cards",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stageId: uuid("stage_id")
      .notNull()
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    // RESTRICT: coluna com card não pode ser excluída.
    columnId: uuid("column_id")
      .notNull()
      .references(() => stageCrmColumns.id, { onDelete: "restrict" }),
    /** Nullable desde a 0087: lead lançado à mão pode não ter e-mail (igual
     * `manual_sales`). Card importado sempre tem — é a chave do dedup. */
    customerEmail: varchar("customer_email", { length: 255 }),
    customerName: varchar("customer_name", { length: 255 }),
    customerPhone: varchar("customer_phone", { length: 50 }),
    /** Compras do comprador: [{produto, valor, dataVenda, fonte}]. */
    products: jsonb("products")
      .$type<
        {
          produto: string;
          valor: number;
          dataVenda: string | null;
          fonte: string;
        }[]
      >()
      .notNull()
      .default([]),
    totalValue: numeric("total_value", { precision: 12, scale: 2 })
      .notNull()
      .default("0"),
    firstPurchaseAt: timestamp("first_purchase_at", { withTimezone: true }),
    notes: text("notes"),
    /** Responsável (texto livre — como o Closer do evento). */
    assigneeName: varchar("assignee_name", { length: 255 }),
    /** Rastreio de ligação: 'atendeu' | 'nao_atendeu' | null (sem tentativa registrada). */
    callStatus: varchar("call_status", { length: 12 }),
    /** "Liguei X vezes". */
    callCount: integer("call_count").notNull().default(0),
    /** Temperatura do lead (perfil hot/cold pela utm_term da venda). null = sem track. */
    temperature: varchar("temperature", { length: 10 }),
    /** Última AÇÃO manual (mover no kanban / editar card). Não é bumpado pelo
     * sync — reflete só o que a pessoa fez. null = nenhuma ação ainda. */
    lastActivityAt: timestamp("last_activity_at", { withTimezone: true }),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    // Parcial (0087): unicidade vale só pra quem TEM e-mail — assim o sync
    // segue fazendo merge em vez de duplicar, e N cards manuais sem e-mail
    // coexistem (NULL não colide em índice parcial).
    uniqueIndex("uq_crm_cards_stage_email")
      .on(table.stageId, table.customerEmail)
      .where(sql`${table.customerEmail} IS NOT NULL`),
    index("idx_crm_cards_stage_column_sort").on(
      table.stageId,
      table.columnId,
      table.sortOrder,
    ),
  ],
);

// ============================================================
// EVENT PAYMENT ALERTS (Story 38.3 — Evento Presencial)
// ============================================================
// Alerta diário no chat do ClickUp: quem deve pagar parcela HOJE (calendário
// de pagamento da etapa de evento), mencionando colaboradores configurados.

export const stageEventPaymentAlerts = pgTable("stage_event_payment_alerts", {
  id: uuid("id").defaultRandom().primaryKey(),
  stageId: uuid("stage_id")
    .notNull()
    .unique("stage_event_payment_alerts_stage_id_key")
    .references(() => funnelStages.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(true),
  /** Canal de chat do ClickUp (v3) que recebe o aviso. */
  channelId: text("channel_id").notNull(),
  channelName: text("channel_name"),
  /** Colaboradores mencionados: [{ id, username }]. */
  mentionUsers: jsonb("mention_users")
    .$type<{ id: string; username: string }[]>()
    .notNull()
    .default([]),
  /** Última data (local SP) em que o check diário rodou — dedup do envio. */
  lastSentDate: date("last_sent_date"),
  createdBy: uuid("created_by")
    .notNull()
    .references(() => users.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

// ============================================================
// SPRINT REPORTS (relatórios HTML gerados por IA — ex.: skill da Agatha)
// ============================================================
// O Claude da gestora POSTa o dashboard HTML autocontido via API key
// (scope reports:write); a aba Sprint lista e renderiza em iframe sandbox.

export const sprintReports = pgTable("sprint_reports", {
  id: uuid("id").defaultRandom().primaryKey(),
  title: varchar("title", { length: 255 }).notNull(),
  /** Quem gerou (texto livre — ex.: "Agatha"). */
  author: varchar("author", { length: 120 }),
  /** Tipo do relatório (ex.: "dashboard-campanhas"). */
  kind: varchar("kind", { length: 60 }),
  /** HTML autocontido (sem dependências externas). */
  html: text("html").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

// ============================================================
// STAGE OPERATIONAL COSTS (Brief v5 #2 — Evento Presencial)
// ============================================================
// Custos operacionais da etapa (venue, staff, logística, hospedagem...) —
// denominador que faltava pro ROAS REAL do evento (spend Meta ≠ custo total).

export const stageOperationalCosts = pgTable("stage_operational_costs", {
  id: uuid("id").defaultRandom().primaryKey(),
  stageId: uuid("stage_id")
    .notNull()
    .references(() => funnelStages.id, { onDelete: "cascade" }),
  /** venue | staff | logistica | hospedagem | alimentacao | marketing | outros */
  category: varchar("category", { length: 20 }).notNull(),
  description: varchar("description", { length: 255 }),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  /** Data em que o custo ocorreu/ocorrerá (opcional). */
  incurredAt: date("incurred_at"),
  createdBy: uuid("created_by").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

// ============================================================
// CAMPAIGN LOG (EPIC-38 — Story 38.1)
// ============================================================
// Log de Campanha: registro fixo por funil das ações executadas na campanha
// (disparo de e-mail/WhatsApp/SMS, publicações, ações no gerenciador, etc.).
// Substitui a planilha manual (Data/Hora/Evento/Aplicativo/Categoria/
// Responsável/Observações). Vocabulários vivem no web como constantes —
// aqui grava texto livre (adicionar opção nova não exige migration).

export const campaignLogEntries = pgTable(
  "campaign_log_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    funnelId: uuid("funnel_id")
      .notNull()
      .references(() => funnels.id, { onDelete: "cascade" }),
    /** Data+hora da ação (a planilha separava Data e Hora; aqui é um campo só). */
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    evento: varchar("evento", { length: 80 }).notNull(),
    aplicativo: varchar("aplicativo", { length: 80 }),
    categoria: varchar("categoria", { length: 80 }),
    /** Observações / título da mensagem disparada. */
    notes: text("notes"),
    /** Preenchido só quando a ação foi de outra pessoa — default é o autor (createdBy). */
    responsavel: varchar("responsavel", { length: 255 }),
    /** Origem da entrada: 'manual' | 'mautic' (futuros: meta, organic, zoom, webhook). */
    source: varchar("source", { length: 20 }).notNull().default("manual"),
    /** Dedup do sync automático (ex.: 'mautic-email:123'). NULL em entradas manuais. */
    sourceId: varchar("source_id", { length: 120 }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_campaign_log_funnel_occurred").on(
      table.funnelId,
      table.occurredAt,
    ),
    uniqueIndex("uq_campaign_log_source")
      .on(table.funnelId, table.sourceId)
      .where(sql`${table.sourceId} IS NOT NULL`),
  ],
);

export const debriefingComments = pgTable(
  "debriefing_comments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    debriefingId: uuid("debriefing_id")
      .notNull()
      .references(() => debriefings.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    text: text("text").notNull(),
    // Story 37.3 — âncora do comentário no doc (estilo Figma): posição em %
    // da largura/altura total do documento renderizado. NULL = comentário
    // geral (sem pin).
    anchorX: doublePrecision("anchor_x"),
    anchorY: doublePrecision("anchor_y"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_debriefing_comments_debriefing_created").on(
      table.debriefingId,
      table.createdAt,
    ),
  ],
);

// ============================================================
// LAUNCH REPORT CONFIGS (Story 41.1 — gerador de Resumão/Comparativo)
// ============================================================
// Config por ETAPA do gerador. O campo `validado` é o gate do §12 da spec:
// a metodologia foi conferida casa a casa APENAS para pago/vendas-captacao;
// qualquer outra combinação só gera relatório depois de conferência manual.
// Nasce sempre `false` e é resetado quando tipo/etapa/entidade mudam.

/** Tipo de lançamento — define quais seções do Resumão se aplicam. */
export const LAUNCH_REPORT_TIPOS = ["pago", "gratuito", "perpetuo"] as const;
export type LaunchReportTipo = (typeof LAUNCH_REPORT_TIPOS)[number];

/** Prefixos de campanha do §2.2 da spec (classificação de etapa). */
export const LAUNCH_REPORT_ETAPAS = [
  "leads-captacao",
  "vendas-captacao",
  "vendas-principal",
  "leads-downsell",
  "vendas-downsell",
] as const;
export type LaunchReportEtapa = (typeof LAUNCH_REPORT_ETAPAS)[number];

/** O que conta como conversão nesta etapa: transações ou cadastros. */
export const LAUNCH_REPORT_ENTIDADES = ["vendas", "leads"] as const;
export type LaunchReportEntidade = (typeof LAUNCH_REPORT_ENTIDADES)[number];

export const launchReportConfigs = pgTable(
  "launch_report_configs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stageId: uuid("stage_id")
      .notNull()
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    tipo: varchar("tipo", { length: 20 }).notNull().$type<LaunchReportTipo>(),
    etapa: varchar("etapa", { length: 30 })
      .notNull()
      .$type<LaunchReportEtapa>(),
    entidadeCaptura: varchar("entidade_captura", { length: 10 })
      .notNull()
      .$type<LaunchReportEntidade>(),
    /** Nulo = derivar no motor (§2.8): início = 1ª conversão, fim = último dia com spend. */
    dataInicio: date("data_inicio"),
    dataFim: date("data_fim"),
    /** Override da alíquota do stage. Nulo = cai no override do projeto, depois no META_TAX_RATE. */
    impostoPct: numeric("imposto_pct", { precision: 6, scale: 4 }),
    /** Gate do §12. Default false — só o time marca true, após conferir contra o painel. */
    validado: boolean("validado").notNull().default(false),
    validadoEm: timestamp("validado_em", { withTimezone: true }),
    validadoPor: uuid("validado_por").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("launch_report_configs_stage_uniq").on(table.stageId),
  ],
);

// Config por PROJETO (= "expert" na spec). Cada expert tem pesquisa própria,
// com perguntas diferentes — o mapa `camposPesquisa` liga o campo canônico que
// o Resumão espera à chave da pergunta real daquele formulário (§12.4).

/** Campos canônicos do bloco de qualificação (§4). `faixa` é o único obrigatório. */
export const SURVEY_CANONICAL_FIELDS = [
  "faixa",
  "idade",
  "sexo",
  "estado_civil",
  "escolaridade",
  "renda",
  "profissao",
  "setor",
  "funcionarios",
  "religiao",
] as const;
export type SurveyCanonicalField = (typeof SURVEY_CANONICAL_FIELDS)[number];

export const expertReportConfigs = pgTable(
  "expert_report_configs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    impostoPct: numeric("imposto_pct", { precision: 6, scale: 4 }),
    /** `{ campoCanônico: chaveDaPerguntaNoSurvey }` — chaves vindas de `SurveyPayload.questions`. */
    camposPesquisa: jsonb("campos_pesquisa")
      .notNull()
      .default({})
      .$type<Partial<Record<SurveyCanonicalField, string>>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("expert_report_configs_project_uniq").on(table.projectId),
  ],
);

// ============================================================
// Story 49.1 — Config do GERADOR DE DEBRIEFING (Epic 49) + gates
// ============================================================
// 1 linha por ETAPA DE DEBRIEFING (`stageType = "debriefing"`). Tabela própria
// — não colunas em `launchReportConfigs` — para o gate do Resumão (41.1) ficar
// intocado por construção. Nulo = "sem resposta": o gate lista o campo como
// faltante (CONFIG_INCOMPLETA) em vez de presumir. Os vocabulários
// (`DEBRIEFING_PAPEIS`, `DIMENSOES_DE_CRIATIVO`) moram no service
// `services/debriefing-config.ts`; aqui só o tipo (import type, sem ciclo em
// runtime). Migration 0161 (+ 0162, Story 49.11: lista de comparação).

export const debriefingConfigs = pgTable(
  "debriefing_configs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stageId: uuid("stage_id")
      .notNull()
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    /** Datas-chave (gate `datas-chave` da skill, Fase 0). Só funil `launch`. */
    inicioCaptacao: date("inicio_captacao"),
    aberturaCarrinho: date("abertura_carrinho"),
    fimCarrinho: date("fim_carrinho"),
    /**
     * `{houve:false}` | `{houve:true, abertura, fim}`. Nulo = sem resposta (≠ não houve).
     * 49.14 (REQ-002): no modo em andamento, `fim: null` = "fim ainda não aconteceu"
     * (com `fimReabertura`/`fimDownsell` em `ainda_nao_aconteceu`). jsonb: sem migration.
     */
    reabertura: jsonb("reabertura").$type<RespostaEtapaExtraEmAndamento>(),
    downsell: jsonb("downsell").$type<RespostaEtapaExtraEmAndamento>(),
    /**
     * Opcional; funil do MESMO projeto. SEM FK de propósito: um ON DELETE SET
     * NULL apagaria a premissa sem rastro; o carregador confere se o funil
     * ainda é do projeto e, se não for, gera como edição única com o aviso
     * COMPARACAO_REMOVIDA (49.1 QA REL-002 + decisão do dono R4-14).
     */
    lancamentoComparacaoFunnelId: uuid("lancamento_comparacao_funnel_id"),
    /**
     * Story 49.11 (migration 0162) — lista ORDENADA de funis de comparação do
     * mesmo projeto; o 1º é a comparação principal (R6-5). Sem FK, como a
     * coluna acima. A coluna antiga fica (API antiga/rollback): a leitura usa a
     * lista quando o 1º item é igual a ela; se divergirem, vale a antiga
     * (`valoresDaLinha`). O PUT grava as duas coerentes.
     */
    lancamentosComparacao: jsonb("lancamentos_comparacao")
      .notNull()
      .default([])
      .$type<string[]>(),
    /**
     * Story 49.11 (R6-7) — `{ stageId: funnel_surveys.id }`: em etapa com 2+
     * pesquisas, a pesquisa de captação cuja resposta vence o desempate sem data.
     */
    pesquisaDeCaptacaoPorEtapa: jsonb("pesquisa_de_captacao_por_etapa")
      .notNull()
      .default({})
      .$type<Record<string, string>>(),
    /** Etapas do funil que compõem o lançamento, com o papel de cada uma. */
    etapas: jsonb("etapas")
      .notNull()
      .default([])
      .$type<EtapaDoLancamento[]>(),
    /** Por etapa com pesquisa: `{ faixa: chave | null, [campo]?: chave }` (gate da Fase 8). */
    perguntasConfirmadas: jsonb("perguntas_confirmadas")
      .notNull()
      .default({})
      .$type<PerguntasConfirmadasGravadas>(),
    /** `utm_medium` que indicam closer (49.2). Nulo = sem resposta; `[]` = resposta explícita. */
    closerMediums: jsonb("closer_mediums").$type<string[]>(),
    closerPorSellerName: boolean("closer_por_seller_name"),
    /**
     * `utm_source` de ferramentas de atendimento (ex.: `letalk`, `chatwoot`) que
     * o classificador lê junto do medium de closer (49.2, R4-12). Como
     * `closerMediums`: nulo = sem resposta; `[]` = resposta explícita.
     */
    ferramentasDeAtendimento: jsonb("ferramentas_de_atendimento").$type<string[]>(),
    dimensaoDeCriativo: varchar("dimensao_de_criativo", {
      length: 20,
    }).$type<DimensaoDeCriativo>(),
    /**
     * Story 49.12 (migration 0168, AC1) — "O lançamento terminou?". Linha de
     * antes da 0168 = DEFAULT `encerrado` (o PUT antigo só aceitava as três
     * datas, então toda config gravada descreve um lançamento encerrado).
     */
    situacaoDoLancamento: text("situacao_do_lancamento")
      .notNull()
      .default("encerrado")
      .$type<SituacaoDoLancamento>(),
    /**
     * Story 49.12 (AC2) — fases respondidas "ainda não aconteceu" (só no modo
     * em andamento): a coluna da data (ou o jsonb da reabertura/downsell) fica
     * nula e a fase entra aqui — "ainda não aconteceu" ≠ "não houve".
     */
    aindaNaoAconteceu: jsonb("ainda_nao_aconteceu")
      .notNull()
      .default([])
      .$type<FaseQuePodeNaoTerAcontecido[]>(),
    /** Default false — só o time marca true; o PUT reseta quando muda premissa. */
    validado: boolean("validado").notNull().default(false),
    validadoEm: timestamp("validado_em", { withTimezone: true }),
    validadoPor: uuid("validado_por").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("debriefing_configs_stage_uniq").on(table.stageId),
    check(
      "ck_debriefing_configs_dimensao_de_criativo",
      sql`${table.dimensaoDeCriativo} IS NULL OR ${table.dimensaoDeCriativo} IN ('ia-humano', 'video-estatico', 'nenhuma')`,
    ),
    check(
      "ck_debriefing_configs_situacao_do_lancamento",
      sql`${table.situacaoDoLancamento} IN ('encerrado', 'em-andamento')`,
    ),
  ],
);

// ============================================================
// Story 41.7 — Config do relatório de funil PERPÉTUO (botão 3, complemento §C.2)
// ============================================================
// 1 linha por FUNIL. Perpétuo não tem etapas (Story 29.6), então nada disso
// cabia em `launchReportConfigs`, que é UNIQUE por stage.
//
// Deliberadamente AUSENTES (já existem no funil — correções @po 2026-07-28):
//   ad_account_id → `funnels.metaAccountId`
//   expert        → `funnels.projectId`
//   campanhas     → `funnels.campaigns` (vínculo por ID via picker)

export const perpetualReportConfigs = pgTable(
  "perpetual_report_configs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    funnelId: uuid("funnel_id")
      .notNull()
      .references(() => funnels.id, { onDelete: "cascade" }),
    /**
     * Auxiliar de DESCOBERTA, não fonte das campanhas: serve para apontar
     * campanha da conta que casa com o prefixo e ainda não foi vinculada ao
     * funil — o sinal de "coleta incompleta" do §C.3.1. A fonte de verdade é
     * `funnels.campaigns`.
     */
    prefixoCampanha: varchar("prefixo_campanha", { length: 120 }),
    produto: varchar("produto", { length: 255 }),
    /** Nomes de produto que são order bump. Contam no faturamento, não criam comprador (§C.3.2). */
    produtosOrderBump: jsonb("produtos_order_bump")
      .notNull()
      .default([])
      .$type<string[]>(),
    /** Override do gross-up de mídia. Nulo = META_TAX_RATE. */
    impostoPct: numeric("imposto_pct", { precision: 6, scale: 4 }),
    /** Overrides das taxas da §C.3.4. Nulo = default da plataforma (kiwify/hotmart). */
    taxaPlataformaPct: numeric("taxa_plataforma_pct", {
      precision: 6,
      scale: 4,
    }),
    taxaImpostoPct: numeric("taxa_imposto_pct", { precision: 6, scale: 4 }),
    taxaOutrosPct: numeric("taxa_outros_pct", { precision: 6, scale: 4 }),
    /**
     * Story 29.35 — inputs do CAC alvo (teto de mídia por cliente).
     *
     * `margemDesejadaPct` é sobre o ticket BRUTO e precisa embutir equipe,
     * ferramentas e comissão: nenhum dos três aparece em outra linha da conta,
     * então a margem realizada sai abaixo da planejada se ficarem de fora.
     */
    margemDesejadaPct: numeric("margem_desejada_pct", {
      precision: 6,
      scale: 4,
    }),
    /** CMV por unidade (frete e embalagem inclusos). Tipicamente 0 em digital. */
    cmv: numeric("cmv", { precision: 12, scale: 2 }),
    /**
     * Story 29.39 — taxa do GATEWAY DE PAGAMENTO como fração do faturamento.
     *
     * Custo distinto de `taxaPlataformaPct` (taxa da plataforma de vendas): os
     * dois incidem sobre o mesmo ticket e SOMAM. Ficam separados para o memorial
     * do CAC alvo manter rastreável de onde cada dedução saiu.
     *
     * Era `gatewayFixo` em R$/transação até a 29.39. O gateway desta operação
     * não tem parcela fixa — o custo inteiro varia com o faturamento.
     */
    gatewayPctVar: numeric("gateway_pct_var", { precision: 6, scale: 5 }),
    /**
     * Story 29.36 — taxas digitadas por etapa, com proveniência.
     * A janela de medição vem junto do valor: cadeia que mistura janelas não
     * tem significado, e o protocolo manda abortar (AGG-01/ST-07).
     */
    manualRates: jsonb("manual_rates")
      .$type<
        Record<
          string,
          {
            value: number;
            source: string;
            windowStart: string;
            windowEnd: string;
            measuredAt: string;
          }
        >
      >()
      .notNull()
      .default({}),
    /** Qual dos 7 templates descreve o funil. NULL = cadeia não calculada. */
    funnelArchitecture: varchar("funnel_architecture", { length: 40 }),
    /** Só para `sales_page`, que tem defeito de cadeia declarado no protocolo. */
    chainDefectReading: varchar("chain_defect_reading", { length: 120 }),
    /**
     * Story 29.37 — teto por variável, com procedência. Sem `source` a
     * variável não entra no ranking (CEIL-01).
     */
    ceilings: jsonb("ceilings")
      .$type<Record<string, { value: number; source: string; note?: string }>>()
      .notNull()
      .default({}),
    /** Se os nomes de campanha trazem `videos`/`estaticos` (§C.9). False = seção some, não zera. */
    temSplitFormato: boolean("tem_split_formato").notNull().default(false),
    /** `utm_source` que contam como pago. Fora disso é orgânico e fica fora de CAC/ROAS/margem. */
    origensPagas: jsonb("origens_pagas")
      .notNull()
      .default(["meta"])
      .$type<string[]>(),
    inicioTrafego: date("inicio_trafego"),
    /** Gate do §C.8. Default false — só o time marca true, após o checklist §C.11. */
    validado: boolean("validado").notNull().default(false),
    validadoEm: timestamp("validado_em", { withTimezone: true }),
    validadoPor: uuid("validado_por").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("perpetual_report_configs_funnel_uniq").on(table.funnelId),
  ],
);

// Story 41.9 — relatórios perpétuos gerados. O HTML é um retrato do período:
// regerar depois pode dar número diferente (a planilha muda), e o antigo
// continua sendo o que foi conferido na época.
export const perpetualReports = pgTable(
  "perpetual_reports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    funnelId: uuid("funnel_id")
      .notNull()
      .references(() => funnels.id, { onDelete: "cascade" }),
    dataInicio: date("data_inicio").notNull(),
    dataFim: date("data_fim").notNull(),
    html: text("html").notNull(),
    /** Métricas do momento — lista sem precisar reprocessar o HTML. */
    metricas: jsonb("metricas")
      .notNull()
      .default({})
      .$type<Record<string, unknown>>(),
    alertas: jsonb("alertas")
      .notNull()
      .default([])
      .$type<{ codigo: string; mensagem: string }[]>(),
    geradoPor: uuid("gerado_por").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("perpetual_reports_funnel_idx").on(table.funnelId, table.createdAt),
  ],
);

// ============================================================
// LAUNCH REPORTS (Story 41.5 — Resumão e Comparativo de lançamento)
// ============================================================
// Tabela própria em vez de reusar `sprint_reports`: aquela não tem vínculo com
// projeto/funil/etapa/período e é alimentada por API key externa. Cada geração
// é uma linha NOVA — regenerar não sobrescreve, e é isso que dá auditabilidade.

export const launchReports = pgTable(
  "launch_reports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** Nulo no Comparativo entre funis diferentes — as duas refs vão em `metricas`. */
    funnelId: uuid("funnel_id").references(() => funnels.id, {
      onDelete: "set null",
    }),
    stageId: uuid("stage_id").references(() => funnelStages.id, {
      onDelete: "set null",
    }),
    /** `resumao` | `comparativo` */
    kind: varchar("kind", { length: 20 }).notNull().default("resumao"),
    title: varchar("title", { length: 255 }).notNull(),
    dataInicio: date("data_inicio"),
    dataFim: date("data_fim"),
    /** HTML autocontido. Teto de 5MB aplicado na rota. */
    html: text("html").notNull(),
    metricas: jsonb("metricas").$type<Record<string, unknown>>(),
    alertas: jsonb("alertas").$type<{ codigo: string; mensagem: string }[]>(),
    geradoPor: uuid("gerado_por").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("launch_reports_stage_idx").on(table.stageId, table.createdAt),
    index("launch_reports_project_idx").on(table.projectId, table.createdAt),
  ],
);

// ============================================================
// INSTAGRAM SCANNER (área Global) — fila + resultado
// ============================================================
// Scan de um perfil de terceiro via Apify + análise Claude. Leva ~5min, então a
// rota só enfileira e um worker in-process consome — a pessoa não espera na
// página. Guarda o JSON estruturado (não HTML): o front renderiza em React e o
// JSON permite comparar perfis depois sem re-scrapar (cada scan custa crédito).

export const instagramScans = pgTable(
  "instagram_scans",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    username: varchar("username", { length: 30 }).notNull(),
    /** queued | running | done | failed */
    status: varchar("status", { length: 12 })
      .$type<"queued" | "running" | "done" | "failed">()
      .notNull()
      .default("queued"),
    /** Parâmetros do scan — o worker não depende do request original. */
    params: jsonb("params")
      .$type<{ limit: number; since: string | null; tzOffset: number }>()
      .notNull()
      .default({ limit: 120, since: null, tzOffset: -3 }),
    /** Pergunta específica da pessoa sobre o perfil. null = análise padrão. */
    focus: text("focus"),
    profile: jsonb("profile").$type<Record<string, unknown>>(),
    metrics: jsonb("metrics").$type<Record<string, unknown>>(),
    analysis: jsonb("analysis").$type<Record<string, unknown>>(),
    /** Tokens + modelo — visibilidade de custo por scan. */
    usage: jsonb("usage").$type<{
      model: string;
      inputTokens: number;
      outputTokens: number;
    }>(),
    error: text("error"),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    /** Lease do worker — permite re-claim de job órfão sem travar a fila. */
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_insta_scans_queue").on(table.status, table.createdAt),
    index("idx_insta_scans_username").on(table.username, table.createdAt),
  ],
);

// ============================================================
// SWIPE FILES (área Global) — biblioteca de referências de anúncios
// ============================================================
// O time sobe imagem/vídeo/print OU cola um link (post, Biblioteca de Anúncios
// do Meta, LP) e o sistema busca o preview. Acervo COMPARTILHADO: referência boa
// serve pra qualquer cliente, então não é escopada por projeto — o recorte vem
// dos filtros. O binário vive no bucket (o disco do container é efêmero); aqui
// fica só a URL + a chave, pra conseguir apagar o objeto depois.

/**
 * Coleções do Swipe Files — o agrupamento feito à mão.
 *
 * Chamada de "coleção" e não de "pasta" porque uma peça pertence a mais de
 * uma: o mesmo criativo serve à coleção do lançamento e à de referências de
 * escassez. Pasta cria a expectativa de que o arquivo está num lugar só.
 *
 * Existe para o critério que NÃO está nos campos que a IA preenche — marca,
 * nicho e formato já agrupam o acervo sozinhos, e a tela agrupa por eles sem
 * tabela nenhuma.
 */
/**
 * Uso do produto, por usuário / área / hora — para medir adesão.
 *
 * Agregado de propósito: uma tela faz dezenas de chamadas, e gravar cada uma
 * daria milhões de linhas por ano para responder "o time está usando isto?".
 *
 * E só a ÁREA, nunca o caminho completo: guardar a URL responderia "fulano
 * abriu o funil do cliente X às 14h32", que é vigiar pessoa em vez de medir
 * produto. Ver `services/adesao.ts`.
 */
export const userActivity = pgTable(
  "user_activity",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    area: varchar("area", { length: 24 }).notNull(),
    /** Hora cheia em UTC. */
    hora: timestamp("hora", { withTimezone: true }).notNull(),
    requisicoes: integer("requisicoes").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.area, t.hora] }),
    index("idx_user_activity_hora").on(t.hora),
  ],
);

export const swipeCollections = pgTable(
  "swipe_collections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    nome: varchar("nome", { length: 120 }).notNull(),
    descricao: text("descricao"),
    /**
     * A coleção onde esta mora — subir uma pasta preserva a estrutura dela.
     *
     * `CASCADE`: apagar a mãe apaga as filhas, que é o que "pasta" promete.
     * As referências continuam na biblioteca de qualquer forma; só o
     * agrupamento cai.
     */
    parentId: uuid("parent_id").references(
      (): AnyPgColumn => swipeCollections.id,
      {
        onDelete: "cascade",
      },
    ),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // O nome é único DENTRO da mãe: duas pastas podem ter uma "anúncios" cada,
    // e recusar a segunda faria a segunda pasta falhar inteira. Na raiz segue
    // único — é a lista que se vê primeiro.
    uniqueIndex("idx_swipe_collections_nome_raiz")
      .on(sql`lower(${t.nome})`)
      .where(sql`${t.parentId} is null`),
    uniqueIndex("idx_swipe_collections_nome_filha")
      .on(t.parentId, sql`lower(${t.nome})`)
      .where(sql`${t.parentId} is not null`),
    index("idx_swipe_collections_parent").on(t.parentId),
  ],
);

export const swipeCollectionItems = pgTable(
  "swipe_collection_items",
  {
    collectionId: uuid("collection_id")
      .notNull()
      .references(() => swipeCollections.id, { onDelete: "cascade" }),
    swipeId: uuid("swipe_id")
      .notNull()
      .references(() => swipeFiles.id, { onDelete: "cascade" }),
    addedBy: uuid("added_by").references(() => users.id, {
      onDelete: "set null",
    }),
    addedAt: timestamp("added_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.collectionId, t.swipeId] }),
    index("idx_swipe_collection_items_peca").on(t.swipeId),
  ],
);

export const swipeFiles = pgTable(
  "swipe_files",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    title: varchar("title", { length: 200 }).notNull(),
    notes: text("notes"),
    /** image | video | pdf | link — define o que renderizar no card e no lightbox. */
    assetKind: varchar("asset_kind", { length: 10 })
      .$type<"image" | "video" | "pdf" | "link" | "html" | "doc">()
      .notNull(),

    fileUrl: text("file_url"),
    /** Caminho no bucket. Guardado separado da URL pra permitir o delete. */
    fileKey: text("file_key"),
    fileMime: varchar("file_mime", { length: 100 }),
    fileSizeBytes: integer("file_size_bytes"),
    /** Dimensões: o card reserva a proporção e o grid não salta ao carregar. */
    width: integer("width"),
    height: integer("height"),

    /** Vale pros três tipos — um upload também aponta pro anúncio original. */
    sourceUrl: text("source_url"),

    ogTitle: text("og_title"),
    ogDescription: text("og_description"),
    ogImage: text("og_image"),
    ogSiteName: varchar("og_site_name", { length: 120 }),
    ogFetchedAt: timestamp("og_fetched_at", { withTimezone: true }),

    brand: varchar("brand", { length: 120 }),
    niche: varchar("niche", { length: 120 }),
    platform: varchar("platform", { length: 40 }),
    format: varchar("format", { length: 40 }),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),

    isFavorite: boolean("is_favorite").notNull().default(false),

    /**
     * De onde este item veio, quando veio de importação.
     *
     * Único (índice parcial) para que retomar uma importação interrompida não
     * duplique o que já entrou. Vazio em tudo que foi subido à mão.
     */
    importKey: text("import_key"),

    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_swipe_files_created").on(table.createdAt),
    index("idx_swipe_files_facets").on(
      table.platform,
      table.format,
      table.niche,
    ),
  ],
);

// ============================================================
// VTURB ANALYTICS (VSL)
// ============================================================
// Token por PROJETO — uma conta VTurb serve todos os funis do cliente.
// O vínculo player↔etapa guarda `duration` e `pitchTime` porque a API do VTurb
// EXIGE os dois como parâmetro na maioria dos endpoints de stats; vêm de
// /players/list e ficam cacheados aqui pra não listar tudo a cada consulta.

export const vturbConnections = pgTable(
  "vturb_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .unique("vturb_connections_project_id_key")
      .references(() => projects.id, { onDelete: "cascade" }),
    apiTokenEncrypted: text("api_token_encrypted").notNull(),
    apiTokenIv: text("api_token_iv").notNull(),
    /** O VTurb assume UTC quando omitido — o corte de dia sairia errado no BR. */
    timezone: varchar("timezone", { length: 60 })
      .notNull()
      .default("America/Sao_Paulo"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("idx_vturb_connections_project").on(table.projectId)],
);

export const vturbPlayers = pgTable(
  "vturb_players",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    stageId: uuid("stage_id")
      .notNull()
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    /** UUID do player no VTurb. */
    playerId: varchar("player_id", { length: 64 }).notNull(),
    playerName: text("player_name").notNull(),
    /** Segundos. Obrigatórios nos endpoints de stats do VTurb. */
    duration: integer("duration"),
    pitchTime: integer("pitch_time"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("uq_vturb_players_stage_player").on(
      table.stageId,
      table.playerId,
    ),
    index("idx_vturb_players_stage").on(table.stageId),
  ],
);

// ============================================================
// PDI — Plano de Desenvolvimento Individual
// ============================================================
// Documento HTML autocontido, escrito fora do app e atribuído a uma pessoa por
// um admin. Guardamos o HTML inteiro (não um caminho de arquivo) porque o PDI é
// um snapshot: precisa continuar exibindo exatamente o que foi combinado
// naquele momento, mesmo que o arquivo original suma ou seja editado.
//
// Sem UNIQUE em userId de propósito: cada atribuição nova é uma versão. A
// pessoa vê a mais recente; o histórico serve pra comparar com o ciclo anterior.
export const pdiDocuments = pgTable(
  "pdi_documents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** Dono do PDI — é ele, e só ele, que enxerga o documento. */
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 255 }).notNull(),
    /** HTML completo do documento (<!DOCTYPE html>…). Renderizado em iframe sandbox. */
    html: text("html").notNull(),
    /** Admin que atribuiu. `restrict` porque apagar quem atribuiu não pode apagar o PDI. */
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    // A consulta quente é "o PDI mais recente desta pessoa", em todo boot do app.
    index("idx_pdi_documents_user_created").on(table.userId, table.createdAt),
  ],
);

// ============================================================
// PLAUSIBLE ANALYTICS (self-hosted)
// ============================================================
// A instância é UMA só, compartilhada por todos os experts — daí a config ser
// singleton em vez de por projeto, ao contrário do GA4 (que exige um OAuth por
// cliente). O que muda por projeto é só QUAL site daquela instância ler.
//
// `singleton` com UNIQUE garante uma linha só: qualquer tentativa de inserir a
// segunda dá conflito em vez de criar config duplicada silenciosamente.
export const plausibleConfig = pgTable(
  "plausible_config",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    singleton: boolean("singleton").notNull().default(true),
    /** Raiz da instância self-hosted, sem barra no fim (ex.: https://analytics.exemplo.com). */
    baseUrl: text("base_url").notNull(),
    apiKeyEncrypted: text("api_key_encrypted").notNull(),
    apiKeyIv: text("api_key_iv").notNull(),
    /**
     * Login opcional — usado SÓ para listar os sites da instância.
     *
     * A Sites API (/api/v1/sites) não existe no Community Edition: a rota dá
     * 404 HTML, porque o Plausible a restringiu à Enterprise. O endpoint do
     * próprio painel (/api/sites) existe, mas só aceita sessão. Sem isto, o
     * seletor de site vira campo de digitação livre.
     */
    loginEmail: text("login_email"),
    loginPasswordEncrypted: text("login_password_encrypted"),
    loginPasswordIv: text("login_password_iv"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [uniqueIndex("uq_plausible_config_singleton").on(table.singleton)],
);

// Qual site da instância cada projeto lê. A presença desta linha é o que
// DESLIGA o GA4 do projeto: a rota de analytics escolhe a fonte por aqui, e não
// por uma flag separada que poderia divergir do que está configurado.
export const plausibleProjectSites = pgTable(
  "plausible_project_sites",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .unique("plausible_project_sites_project_id_key")
      .references(() => projects.id, { onDelete: "cascade" }),
    /** `site_id` do Plausible — que é o domínio cadastrado lá (ex.: "loja.exemplo.com"). */
    siteId: varchar("site_id", { length: 255 }).notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("idx_plausible_sites_project").on(table.projectId)],
);

// ============================================================
// SENDFLOW (WhatsApp) — conexão por projeto
// ============================================================
// O MCP do SendFlow só tem authorization_code + refresh_token (não há
// client_credentials), então guardamos o refresh e renovamos o access sozinhos.
// client_id/secret ficam junto porque o refresh exige os dois.
/**
 * A chave da API do Tally, por projeto.
 *
 * Existe para o modelo de Lead Scoring nascer do formulário de verdade, em vez
 * de ser transcrito à mão num fluxo do n8n e colado na aba. `projectId` é único:
 * um projeto, uma conta do Tally.
 *
 * O token é guardado cifrado, como o do SendFlow — e nunca volta para a tela:
 * as rotas devolvem só se existe conexão e quando foi salva.
 */
export const tallyConnections = pgTable("tally_connections", {
  id: uuid("id").defaultRandom().primaryKey(),
  projectId: uuid("project_id")
    .notNull()
    .unique("tally_connections_project_id_key")
    .references(() => projects.id, { onDelete: "cascade" }),
  tokenEncrypted: text("token_encrypted").notNull(),
  tokenIv: varchar("token_iv", { length: 64 }).notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const sendflowConnections = pgTable("sendflow_connections", {
  id: uuid("id").defaultRandom().primaryKey(),
  /** NULL = conexão GLOBAL, vale pra todos os projetos. O SendFlow é uma conta
   *  só para todos os experts; um projeto pode ter linha própria como override. */
  projectId: uuid("project_id").references(() => projects.id, {
    onDelete: "cascade",
  }),
  clientId: varchar("client_id", { length: 255 }).notNull(),
  /**
   * A `redirect_uri` com que ESTE cliente foi registrado.
   *
   * O cliente é reusado entre conexões, mas a URI é montada a cada pedido. Se
   * divergirem, o SendFlow recusa com `redirect_uri not registered` — e a tela
   * segue dizendo "Conectado", porque a linha continua aqui. Guardar permite
   * comparar e registrar um cliente novo quando muda.
   *
   * `null` = conexão anterior a esta coluna.
   */
  redirectUri: text("redirect_uri"),
  clientSecretEncrypted: text("client_secret_encrypted").notNull(),
  clientSecretIv: varchar("client_secret_iv", { length: 64 }).notNull(),
  refreshTokenEncrypted: text("refresh_token_encrypted").notNull(),
  refreshTokenIv: varchar("refresh_token_iv", { length: 64 }).notNull(),
  /** Cache do access_token (1h) — renovar a cada request queimaria rate limit. */
  accessTokenEncrypted: text("access_token_encrypted"),
  accessTokenIv: varchar("access_token_iv", { length: 64 }),
  accessTokenExpiresAt: timestamp("access_token_expires_at", {
    withTimezone: true,
  }),
  createdBy: uuid("created_by")
    .notNull()
    .references(() => users.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

// ============================================================
// PESSOAL (RH) — ficha da pessoa, férias e ausências
// ============================================================
// A ficha é 1:1 com `users`: quem trabalha aqui já tem conta, e uma segunda
// tabela de pessoas criaria dois cadastros para o mesmo ser humano — com dois
// nomes divergindo no dia em que alguém corrigir só um.
//
// Só o que NÃO cabe em `users` mora aqui. Nome de exibição e e-mail de login
// continuam lá; `nome_completo` existe porque documento de RH pede o nome
// inteiro, e ninguém quer "Maria Aparecida da Silva Santos" no topo do menu.

export const absenceKindEnum = pgEnum("absence_kind", [
  "ferias",
  "folga",
  "ausencia",
  "licenca",
]);

export const absenceStatusEnum = pgEnum("absence_status", [
  "programada",
  "aprovada",
  "concluida",
  "cancelada",
]);

export const peopleRecords = pgTable("people_records", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .unique("people_records_user_id_key")
    .references(() => users.id, { onDelete: "cascade" }),
  nomeCompleto: text("nome_completo"),
  /**
   * Retrato como data: URI.
   *
   * Sem bucket de arquivos configurado neste ambiente, e a alternativa seria
   * travar a ficha esperando infra. O front reduz para 256px antes de enviar,
   * então são dezenas de KB — a mesma ordem das fotos que já vêm dentro dos
   * PDIs. O CHECK de tamanho está na migration.
   */
  foto: text("foto"),
  nascimento: date("nascimento"),
  telefone: varchar("telefone", { length: 40 }),
  /** E-mail de contato, quando difere do de login (que fica em `users`). */
  emailContato: varchar("email_contato", { length: 255 }),
  emergenciaNome: varchar("emergencia_nome", { length: 255 }),
  emergenciaTelefone: varchar("emergencia_telefone", { length: 40 }),
  /** "Mãe", "Cônjuge" — quem atende do outro lado. */
  emergenciaParentesco: varchar("emergencia_parentesco", { length: 80 }),
  cargo: varchar("cargo", { length: 120 }),
  entradaEm: date("entrada_em"),
  /**
   * Dados de pagamento — a própria pessoa preenche, admin lê para pagar.
   *
   * CPF e CNPJ guardam SÓ OS DÍGITOS (há CHECK na migration 0141): a máscara é
   * da tela, e aceitar as duas formas deixaria o mesmo documento conviver
   * escrito de dois jeitos.
   *
   * Nada disto entra em `/api/pessoal/time` — o diretório é aberto ao time
   * inteiro e tem query própria com as colunas nomeadas.
   */
  cpf: varchar("cpf", { length: 11 }),
  cnpj: varchar("cnpj", { length: 14 }),
  chavePix: varchar("chave_pix", { length: 140 }),
  endereco: text("endereco"),
  /**
   * Correção manual do saldo de férias, em dias.
   *
   * O saldo é calculado a partir da entrada e do histórico, mas nenhum cálculo
   * automático cobre acordo, venda de dias ou período anterior ao sistema. Sem
   * uma válvula, o número apareceria errado e sem como consertar.
   */
  ajusteSaldoDias: integer("ajuste_saldo_dias").notNull().default(0),
  observacoes: text("observacoes"),
  updatedBy: uuid("updated_by").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const peopleAbsences = pgTable(
  "people_absences",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: absenceKindEnum("kind").notNull().default("ferias"),
    status: absenceStatusEnum("status").notNull().default("programada"),
    inicio: date("inicio").notNull(),
    fim: date("fim").notNull(),
    /**
     * Quem segura as demandas durante a ausência.
     *
     * `set null`: se essa pessoa sai da empresa, o registro de férias de quem
     * viajou não pode sumir junto.
     */
    coberturaUserId: uuid("cobertura_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    observacao: text("observacao"),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    // A consulta quente é "as ausências desta pessoa, da mais recente pra trás".
    index("idx_people_absences_user").on(table.userId, table.inicio),
    // E a do painel: "quem está fora nesta janela".
    index("idx_people_absences_periodo").on(table.inicio, table.fim),
  ],
);

// ============================================================
// ORIGEM DOS LEADS — regras de atribuição (match de source)
// ============================================================
// O problema: parte das aplicações chega sem `utm_source`. Sem ele, o lead não
// entra em nenhuma leitura de canal — e hoje ninguém sabe sequer QUANTOS são.
//
// A diferença desta implementação para a ferramenta que inspirou o desenho: lá
// os leads moram no banco e a recuperação GRAVA a origem em cada um. Aqui os
// leads são lidos ao vivo da planilha a cada request — não há linha para
// gravar, e escrever na planilha do cliente seria invasivo e frágil.
//
// Então a atribuição é uma REGRA, aplicada na leitura. Sai melhor em dois
// pontos: vale para o passado e para o lead novo que cair no mesmo padrão
// (sem ninguém rodar nada de novo), e a planilha nunca é alterada — apagar a
// regra devolve o dado ao estado original.

export const sourceRuleOperatorEnum = pgEnum("source_rule_operator", [
  "igual",
  "contem",
  "comeca_com",
  "vazio",
]);

/**
 * As regras que atribuem origem a uma aplicação.
 *
 * Escopo de **PROJETO**, não de etapa. O `utm_source` "instagram" significa a
 * mesma coisa em qualquer funil e em qualquer etapa do mesmo projeto —
 * classificar de novo a cada etapa era pedir para as respostas divergirem: a
 * captação diria orgânico e a venda diria pago, sobre a MESMA linha da MESMA
 * planilha.
 */
/**
 * Planner de campanhas — o calendário do time, por campanha e fase.
 *
 * As fases moram em JSONB porque a unidade de edição é a CAMPANHA: quem mexe
 * arrasta uma fase, renomeia outra e apaga uma terceira esperando que isso seja
 * uma alteração só. Nenhuma consulta filtra fase isoladamente — todas leem a
 * campanha inteira para desenhar a barra.
 */
export const plannerCampaigns = pgTable(
  "planner_campaigns",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: varchar("name", { length: 200 }).notNull(),
    /** Hex com `#`. Identifica a campanha nas três visões. */
    color: varchar("color", { length: 9 }).notNull().default("#6D5BD0"),
    /**
     * Ordem manual. Não é o índice de um array: a linha sobrevive à
     * reordenação, e duas pessoas mexendo não embaralham a lista uma da outra.
     */
    sortOrder: integer("sort_order").notNull().default(0),
    /**
     * Opcional: o planner é do TIME e nasce ANTES do projeto existir no app.
     * "FZ — BLACK" é planejado meses antes de virar funil.
     */
    projectId: uuid("project_id").references(() => projects.id, {
      onDelete: "set null",
    }),
    /**
     * Datas como texto ISO (`YYYY-MM-DD`) ou `""`.
     *
     * Texto e não `date`: "fim em aberto" é um estado de verdade no
     * planejamento — a fase começou e ninguém sabe quando acaba.
     */
    /**
     * A agenda do Google que espelha esta campanha.
     *
     * Preenchida na importação (a agenda de origem vira a de destino) ou
     * escolhida na tela. Vazia = a campanha vive só aqui, e salvar não escreve
     * em agenda nenhuma.
     */
    googleCalendarId: text("google_calendar_id"),
    phases: jsonb("phases")
      .$type<
        {
          id: string;
          name: string;
          start: string;
          end: string;
          /**
           * De qual evento do Google esta fase veio.
           *
           * Reimportar ATUALIZA quem tem este campo e não toca em quem não tem
           * — o Google manda nas fases dele, o Planner manda nas próprias.
           */
          googleEventId?: string;
          /** A edição desta fase não chegou ao Google. Ver `FaseDoPlanner`. */
          googleSyncPendente?: boolean;
        }[]
      >()
      .notNull()
      .default([]),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("planner_campaigns_ordem_idx").on(t.sortOrder, t.createdAt),
    index("planner_campaigns_project_idx").on(t.projectId),
  ],
);

/**
 * As agendas do Google que o Planner conhece.
 *
 * Existe porque a service account NÃO enxerga `calendarList`: ela não tem
 * caixa de entrada para aceitar o convite de compartilhamento, então a lista
 * dela fica sempre vazia. A permissão vale desde que o e-mail é adicionado —
 * o que falta é saber QUAL agenda ler, e isso quem diz é quem configura.
 */
// ============================================================
// Calendário anual — matriz de esteiras x meses (migration 0133)
// ============================================================
//
// Outra escala do Planner. A campanha é um evento com fases datadas; a esteira
// é uma máquina que roda todo mês ("Webinar diário", "Reunião secreta 3x").
// Uma não descreve a outra, e por isso não há referência entre as duas.
//
// Em teste: se sair, são estas duas tabelas e nada mais.

/**
 * Comentários no mapa de funil (migration 0135).
 *
 * Fora do JSONB do desenho de propósito: o mapa é gravado inteiro a cada save,
 * e um comentário guardado ali seria apagado por quem só arrastou um bloco.
 */
export const funnelMapComments = pgTable(
  "funnel_map_comments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    mapId: uuid("map_id")
      .notNull()
      .references(() => funnelMaps.id, { onDelete: "cascade" }),
    /** Qual aba. Texto porque o id da aba vive no JSONB, não numa tabela. */
    tabId: varchar("tab_id", { length: 64 }).notNull(),
    /** Resposta dentro de uma conversa. Vazio = o comentário que a abre. */
    parentId: uuid("parent_id"),
    /** Bloco a que se refere. Vazio = alfinete solto no fundo. */
    boxId: varchar("box_id", { length: 64 }),
    x: integer("x").notNull().default(0),
    y: integer("y").notNull().default(0),
    texto: text("texto").notNull(),
    resolvido: boolean("resolvido").notNull().default(false),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("idx_funnel_map_comments_mapa").on(t.mapId, t.createdAt)],
);

export const plannerAnnualTracks = pgTable(
  "planner_annual_tracks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** A faixa colorida da lateral: `organico` | `trafego` | `ascensao`. */
    grupo: varchar("grupo", { length: 20 }).notNull(),
    nome: varchar("nome", { length: 120 }).notNull().default(""),
    sortOrder: integer("sort_order").notNull().default(0),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("idx_planner_annual_tracks_projeto").on(t.projectId, t.sortOrder),
  ],
);

/**
 * O que a empresa mudou na faixa colorida (nome e cor).
 *
 * Tabela de personalização, não de grupos: as três chaves seguem fixas no
 * código. Só existe linha para o que alguém mexeu — semear três por empresa
 * faria toda empresa nova nascer com cópias do padrão, e mudar o padrão depois
 * não alcançaria nenhuma delas.
 */
export const plannerAnnualGroups = pgTable(
  "planner_annual_groups",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** `organico` | `trafego` | `ascensao`. */
    grupo: varchar("grupo", { length: 20 }).notNull(),
    /** Vazio = o rótulo padrão do código. */
    rotulo: varchar("rotulo", { length: 40 }),
    /** `#rrggbb` minúsculo. Vazio = a cor padrão do código. */
    cor: varchar("cor", { length: 7 }),
    updatedBy: uuid("updated_by").references(() => users.id, {
      onDelete: "set null",
    }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("idx_planner_annual_groups_projeto").on(t.projectId, t.grupo),
  ],
);

export const plannerAnnualCells = pgTable(
  "planner_annual_cells",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    trackId: uuid("track_id")
      .notNull()
      .references(() => plannerAnnualTracks.id, { onDelete: "cascade" }),
    ano: integer("ano").notNull(),
    /** 1 a 12. */
    mes: integer("mes").notNull(),
    /**
     * Texto livre, e não lista.
     *
     * Na planilha do time isso varia entre "Diário", "3x por mês" e
     * "19, 20 e 21" — nenhuma lista fechada cobre os três.
     */
    frequencia: varchar("frequencia", { length: 120 }),
    produto: varchar("produto", { length: 160 }),
    /** Back-End | Front-End */
    categoria: varchar("categoria", { length: 20 }),
    /** Lançamento | DR - VSL | Grupo de Conteúdo | ... */
    funil: varchar("funil", { length: 60 }),
    updatedBy: uuid("updated_by").references(() => users.id, {
      onDelete: "set null",
    }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("idx_planner_annual_cells_celula").on(t.trackId, t.ano, t.mes),
  ],
);

export const plannerGoogleCalendars = pgTable("planner_google_calendars", {
  id: uuid("id").defaultRandom().primaryKey(),
  /** O "ID da agenda" que aparece em Configurações → Integrar agenda. */
  calendarId: text("calendar_id").notNull().unique("planner_google_calendars_calendar_id_key"),
  label: varchar("label", { length: 200 }).notNull(),
  createdBy: uuid("created_by").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  lastImportedAt: timestamp("last_imported_at", { withTimezone: true }),
});

/**
 * O que cada chave de API gravou no Planner (migration 0151).
 *
 * A escrita pela API pública não tem usuário — quem grava é a chave. `detalhe`
 * guarda o diff da operação, para responder "quem mudou isso?" e desfazer à
 * mão uma chamada errada.
 */
export const plannerApiAudit = pgTable(
  "planner_api_audit",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    apiKeyId: uuid("api_key_id").references(() => apiKeys.id, { onDelete: "set null" }),
    acao: varchar("acao", { length: 60 }).notNull(),
    projectId: uuid("project_id"),
    detalhe: jsonb("detalhe").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_planner_api_audit_criado").on(table.createdAt),
    index("idx_planner_api_audit_chave").on(table.apiKeyId),
  ],
);

export const projectSourceRules = pgTable(
  "project_source_rules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /**
     * NULL = a regra vale para TODOS os projetos.
     *
     * O caso que motivou: um link mal montado entrega `{whatsapp}` — a macro
     * com as chaves literais. Isso não é problema de um projeto, é do formato
     * do link, e cadastrar a mesma correção projeto a projeto seria trabalho
     * repetido e fatalmente desatualizado num deles.
     */
    projectId: uuid("project_id").references(() => projects.id, {
      onDelete: "cascade",
    }),
    /**
     * Coluna da planilha que a regra observa (`utm_medium`, `utm_term`, …).
     *
     * Guardado como NOME e não como índice: a ordem das colunas muda quando
     * alguém edita o formulário, e um índice gravado passaria a apontar para
     * outra coluna em silêncio.
     */
    campo: varchar("campo", { length: 120 }).notNull(),
    operador: sourceRuleOperatorEnum("operador").notNull().default("igual"),
    /** Vazio quando o operador é `vazio`. */
    valor: text("valor").notNull().default(""),
    /**
     * A origem atribuída. Segue a convenção `paid_*` / `organic_*` — é o
     * prefixo que separa pago de orgânico no resto do sistema.
     */
    origem: varchar("origem", { length: 120 }).notNull(),
    /** Menor primeiro. Duas regras que casam a mesma linha: vence a de menor ordem. */
    ordem: integer("ordem").notNull().default(0),
    ativa: boolean("ativa").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_project_source_rules_project").on(table.projectId, table.ordem),
  ],
);

// ============================================================
// Construtor de BI (Epic 45)
// ============================================================

/**
 * Um dashboard montável.
 *
 * `widgets` guarda DEFINIÇÃO e GEOMETRIA — nunca resultado. Persistir o
 * resultado criaria a pior classe de bug: número velho com cara de atual. Cada
 * widget é recalculado a partir do `querySpec` que carrega consigo.
 */
export const biDashboards = pgTable(
  "bi_dashboards",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    nome: varchar("nome", { length: 200 }).notNull(),
    /** `Widget[]` — ver `services/bi/dashboard.ts` para a forma validada. */
    widgets: jsonb("widgets").notNull().default([]),
    /** `{preset}` ou `{start,end}` — o período que vale para o canvas inteiro. */
    dateRange: jsonb("date_range").notNull().default({ preset: "last_30d" }),
    /**
     * `Slicer[]` — o recorte que vale para o canvas inteiro.
     *
     * Estado do dashboard, e não da tela: quem abre o link precisa ver o mesmo
     * recorte que quem salvou.
     */
    slicers: jsonb("slicers").notNull().default([]),
    /**
     * `projeto` = só o projeto onde o dashboard mora; `todos` = todos os
     * projetos que quem está olhando enxerga.
     *
     * A lista de projetos sai da SESSÃO, nunca deste documento — senão um
     * dashboard salvo viraria uma forma de ver projeto alheio.
     */
    escopo: varchar("escopo", { length: 20 }).notNull().default("projeto"),
    /**
     * As perguntas já feitas à IA neste dashboard, da mais antiga para a mais
     * nova.
     *
     * Existe porque a pergunta sumia assim que a resposta chegava: quem montou
     * um widget bom na terça não tinha como lembrar o que digitou, e quem pegou
     * o dashboard depois não tinha ideia do que já havia sido tentado. É também
     * o registro de quem pediu o quê.
     *
     * No documento do dashboard, e não em tabela própria, porque a tela já
     * carrega esse documento inteiro — o histórico chega junto, sem query nova.
     */
    perguntas: jsonb("perguntas")
      .$type<
        {
          texto: string;
          em: string;
          por: string;
          /** Quantos widgets nasceram. 0 também é resposta — e é a que interessa. */
          widgets: number;
          /** Preenchido quando a pergunta falhou, em vez de só não render nada. */
          erro?: string;
        }[]
      >()
      .notNull()
      .default([]),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("idx_bi_dashboards_project").on(table.projectId)],
);

/**
 * Aviso no ClickUp quando entra referência nova no Swipe Files.
 *
 * Configuração ÚNICA, sem `projectId`: o Swipe Files é acervo do time e não é
 * escopado por projeto — referência boa serve qualquer cliente. A unicidade
 * é garantida por índice parcial (migration 0125).
 */
export const swipeClickupAlerts = pgTable("swipe_clickup_alerts", {
  id: uuid("id").defaultRandom().primaryKey(),
  enabled: boolean("enabled").notNull().default(true),
  /** Canal padrão — recebe tudo que não cair numa regra específica. */
  channelId: text("channel_id").notNull(),
  channelName: text("channel_name"),
  /**
   * Vídeo tem canal próprio no ClickUp (`referências-videos`).
   *
   * Opcional: sem ele, vídeo vai para o canal padrão como o resto. É melhor um
   * aviso no canal errado que aviso nenhum.
   */
  videoChannelId: text("video_channel_id"),
  videoChannelName: text("video_channel_name"),
  /** Colaboradores mencionados: `[{ id, username }]`. */
  mentionUsers: jsonb("mention_users")
    .$type<{ id: string; username: string }[]>()
    .notNull()
    .default([]),
  createdBy: uuid("created_by").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

// ─────────────────────────────────────────────────────────────
// Epic 47 — Nomenclatura de campanhas do perpétuo (Story 47.1)
// ─────────────────────────────────────────────────────────────
//
// O nome de cada campanha de perpétuo no Meta segue nove campos separados por
// `_` (`bbe_churrasco_a01_of01_2026_hot_cbo_videos_lpa`). O nome viaja na URL,
// chega na planilha de vendas e é quebrado em nove colunas para cruzar
// investimento com faturamento. Estas tabelas são o DICIONÁRIO de onde cada
// campo sai — e a razão de o nome não poder mais ser digitado à mão.
//
// ## Por que `naming_` na frente
//
// `funnels` e `projects` já existem neste arquivo (Epic 10) e são outra coisa:
// o funil-etapa do Loyola X. `campaigns` é coluna jsonb de `funnels`. O prefixo
// segue a convenção do próprio arquivo (`swipe_*`, `planner_*`, `stage_*`).
//
// ## Por que os UNIQUE não têm `WHERE active`
//
// Regra 4 da spec: código nunca muda de significado nem é reaproveitado —
// `of02` desativada continua sendo "a oferta de R$ 297" para sempre. A
// unicidade inclui inativos de propósito; reaproveitar o código faria a
// planilha somar duas ofertas diferentes na mesma coluna.
//
// ## Por que `ON DELETE RESTRICT` nos filhos
//
// Quem decide se pode apagar é o serviço (`services/nomenclatura/`), que
// precisa listar O QUE referencia para a tela oferecer "Desativar" no lugar.
// Cascata no banco apagaria em silêncio exatamente o que a regra manda mostrar.
//
// ## Por que `naming_campaigns` guarda texto além das FKs
//
// `year`, `temperature`, `auction`, `format`, `offer_value` e `lp_value` são o
// texto que entrou no nome. Se um valor do dicionário for desativado depois, o
// nome continua reconstruível — e `ofmix`, `lpmix` e `na` nem são registros.

export const namingDictionaryTypeEnum = pgEnum("naming_dictionary_type", [
  "year",
  "temperature",
  "auction",
  "format",
  /** Story 47.10: tipo de criativo (ad · adv · carr) e sigla de lançamento (pg · l · m · pr) do nome de anúncio. */
  "creative_type",
  "launch_type",
  /** Story 47.12: origem do vídeo — `ia` (feito por inteligência artificial) · `h` (feito por humano). Entra no nome do `adv` na 47.13. */
  "creative_origin",
]);

/** Story 47.5: de onde a campanha veio — do gerador ou classificada a partir do Meta. */
export const namingCampaignOriginEnum = pgEnum("naming_campaign_origin", [
  "gerador",
  "legado",
]);
export const namingLegacyDecisionEnum = pgEnum("naming_legacy_decision", [
  "classificada",
  "ignorada",
]);

export const namingChangelogActionEnum = pgEnum("naming_changelog_action", [
  "create",
  "update",
  "delete",
  "deactivate",
  "reactivate",
  "publish",
]);

export const namingExperts = pgTable(
  "naming_experts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** Sigla: 2–4 letras. Imutável desde a criação (spec § 4.1). */
    code: varchar("code", { length: 4 }).notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    /**
     * Story 47.5 — o projeto do Loyola X que este expert representa.
     *
     * Opcional e único: um projeto tem no máximo um expert. É o que deduz o
     * expert das campanhas legadas (que pertencem a projetos) sem ninguém
     * escolher à mão — escolher à mão faria o cruzamento por projeto divergir.
     */
    projectId: uuid("project_id").references(() => projects.id, {
      onDelete: "set null",
    }),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("uq_naming_experts_code").on(t.code),
    uniqueIndex("uq_naming_experts_project").on(t.projectId),
  ],
);

export const namingProducts = pgTable(
  "naming_products",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    expertId: uuid("expert_id")
      .notNull()
      .references(() => namingExperts.id, { onDelete: "restrict" }),
    /** `[a-z0-9-]`, até 20. Único por expert. Imutável depois de usado. */
    slug: varchar("slug", { length: 20 }).notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    description: text("description"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("uq_naming_products_expert_slug").on(t.expertId, t.slug),
    index("idx_naming_products_expert").on(t.expertId),
  ],
);

export const namingFunnels = pgTable(
  "naming_funnels",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    expertId: uuid("expert_id")
      .notNull()
      .references(() => namingExperts.id, { onDelete: "restrict" }),
    /** `a01`…`a99`. Numeração POR EXPERT: `a01` do bbe e `a01` do fz coexistem. */
    code: varchar("code", { length: 3 }).notNull(),
    /** Obrigatória: é o que a pessoa lê no select (`a01 — VSL direto para checkout`). */
    description: text("description").notNull(),
    startedAt: date("started_at").notNull().defaultNow(),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("uq_naming_funnels_expert_code").on(t.expertId, t.code),
    index("idx_naming_funnels_expert").on(t.expertId),
  ],
);

export const namingOffers = pgTable(
  "naming_offers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    expertId: uuid("expert_id")
      .notNull()
      .references(() => namingExperts.id, { onDelete: "restrict" }),
    /** `of01`…`of99`, por expert. `ofmix` NÃO é registro — é valor especial do gerador. */
    code: varchar("code", { length: 4 }).notNull(),
    /** Obrigatória: preço, parcelamento, bump, upsell, garantia, checkout. */
    description: text("description").notNull(),
    startedAt: date("started_at").notNull().defaultNow(),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("uq_naming_offers_expert_code").on(t.expertId, t.code),
    index("idx_naming_offers_expert").on(t.expertId),
  ],
);

export const namingLandingPages = pgTable(
  "naming_landing_pages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    expertId: uuid("expert_id")
      .notNull()
      .references(() => namingExperts.id, { onDelete: "restrict" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => namingProducts.id, { onDelete: "restrict" }),
    funnelId: uuid("funnel_id")
      .notNull()
      .references(() => namingFunnels.id, { onDelete: "restrict" }),
    offerId: uuid("offer_id")
      .notNull()
      .references(() => namingOffers.id, { onDelete: "restrict" }),
    /** `lpa`, `lpb`… Único dentro da combinação expert+produto+funil+oferta. */
    code: varchar("code", { length: 3 }).notNull(),
    /** GERADO pelo serviço: `bbe-churrasco-a01-of01-lpa`. Nunca aceito do cliente. */
    slug: varchar("slug", { length: 80 }).notNull(),
    url: text("url"),
    description: text("description"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("uq_naming_lps_combinacao_code").on(
      t.expertId,
      t.productId,
      t.funnelId,
      t.offerId,
      t.code,
    ),
    uniqueIndex("uq_naming_lps_slug").on(t.slug),
    index("idx_naming_lps_expert").on(t.expertId),
  ],
);

export const namingDictionaryValues = pgTable(
  "naming_dictionary_values",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    type: namingDictionaryTypeEnum("type").notNull(),
    /** `[a-z0-9]`, único por tipo. Imutável depois de usado. */
    value: varchar("value", { length: 20 }).notNull(),
    description: text("description"),
    sortOrder: integer("sort_order").notNull().default(0),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [uniqueIndex("uq_naming_dictionary_type_value").on(t.type, t.value)],
);

export const namingCampaigns = pgTable(
  "naming_campaigns",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    expertId: uuid("expert_id")
      .notNull()
      .references(() => namingExperts.id, { onDelete: "restrict" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => namingProducts.id, { onDelete: "restrict" }),
    funnelId: uuid("funnel_id")
      .notNull()
      .references(() => namingFunnels.id, { onDelete: "restrict" }),
    /** `null` quando `offer_value = 'ofmix'`. */
    offerId: uuid("offer_id").references(() => namingOffers.id, {
      onDelete: "restrict",
    }),
    offerValue: varchar("offer_value", { length: 8 }).notNull(),
    year: varchar("year", { length: 20 }).notNull(),
    temperature: varchar("temperature", { length: 20 }).notNull(),
    auction: varchar("auction", { length: 20 }).notNull(),
    format: varchar("format", { length: 20 }).notNull(),
    /** `null` quando `lp_value` é `lpmix` ou `na`. */
    landingPageId: uuid("landing_page_id").references(
      () => namingLandingPages.id,
      {
        onDelete: "restrict",
      },
    ),
    lpValue: varchar("lp_value", { length: 8 }).notNull(),
    /** `vNN`, só para distinguir campanhas idênticas no mesmo ano. Entra no fim. */
    suffix: varchar("suffix", { length: 3 }),
    /** GERADO e armazenado. Recalculado a cada gravação enquanto não publicada. */
    name: varchar("name", { length: 160 }).notNull(),
    /** Preenchido = nome congelado na Meta. Só "Duplicar" a partir daí. */
    publishedAt: timestamp("published_at", { withTimezone: true }),
    metaCampaignId: varchar("meta_campaign_id", { length: 40 }),
    /** Story 47.5: `legado` = classificada a partir de uma campanha que já rodava no Meta. */
    origin: namingCampaignOriginEnum("origin").notNull().default("gerador"),
    /** Story 47.5: o nome ANTIGO no Meta, que não muda. `name` é o rótulo novo. */
    metaCampaignName: varchar("meta_campaign_name", { length: 500 }),
    notes: text("notes"),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("idx_naming_campaigns_expert").on(t.expertId),
    index("idx_naming_campaigns_name").on(t.name),
    index("idx_naming_campaigns_meta").on(t.metaCampaignId),
  ],
);

/**
 * Story 47.5 — o que tira uma campanha legada da fila de classificação.
 *
 * `classificada` aponta para a linha em `naming_campaigns`; `ignorada` é "não é
 * perpétuo", reversível. Chave = a campanha do Meta dentro do projeto — é a
 * mesma chave do gasto (`meta_campaign_insights_daily`).
 */
export const namingLegacyDecisions = pgTable(
  "naming_legacy_decisions",
  {
    /** PK própria (o changelog exige `entity_id uuid`); a unicidade é (projeto, campanha). */
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    campaignId: varchar("campaign_id", { length: 64 }).notNull(),
    decision: namingLegacyDecisionEnum("decision").notNull(),
    namingCampaignId: uuid("naming_campaign_id").references(
      () => namingCampaigns.id,
      { onDelete: "set null" },
    ),
    reason: text("reason"),
    author: uuid("author").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("uq_naming_legacy_decisions_campanha").on(
      t.projectId,
      t.campaignId,
    ),
  ],
);

/**
 * Toda escrita em qualquer tabela `naming_*` deixa uma linha aqui (regra 7 da
 * spec). Escrita por UMA função (`services/nomenclatura/changelog.ts`), nunca
 * pelos handlers — senão o primeiro handler novo esquece, e o histórico deixa
 * de ser confiável sem que nada acuse.
 */
export const namingChangelog = pgTable(
  "naming_changelog",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** Nome da tabela (`naming_offers`, …). */
    entity: varchar("entity", { length: 40 }).notNull(),
    entityId: uuid("entity_id").notNull(),
    action: namingChangelogActionEnum("action").notNull(),
    before: jsonb("before").$type<Record<string, unknown> | null>(),
    after: jsonb("after").$type<Record<string, unknown> | null>(),
    author: uuid("author").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("idx_naming_changelog_entity").on(t.entity, t.entityId)],
);

/**
 * Testes A/B de página.
 *
 * As variações moram em JSONB: não existem sem o teste, nunca são consultadas
 * sozinhas e nunca passam de meia dúzia — tabela filha daria join em toda
 * leitura para ordenar duas linhas.
 *
 * Visitas e conversões NÃO ficam aqui. Vêm do Plausible por URL e período na
 * hora da leitura; guardar contador criaria um segundo lugar onde o número
 * mora, e os dois divergiriam no primeiro reprocessamento do analytics.
 */
export const abTests = pgTable(
  "ab_tests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    nome: text("nome").notNull(),
    /** rascunho | ativo | encerrado — CHECK na migration 0144. */
    status: varchar("status", { length: 12 }).notNull().default("rascunho"),
    /** Goal do Plausible que conta como conversão. `null` = qualquer um. */
    metaConversao: text("meta_conversao"),
    variacoes: jsonb("variacoes")
      .$type<{ id: string; nome: string; url: string }[]>()
      .notNull()
      .default([]),
    iniciadoEm: timestamp("iniciado_em", { withTimezone: true }),
    /** Congela a janela de leitura — sem isso o vencedor de um teste antigo mudaria sozinho. */
    encerradoEm: timestamp("encerrado_em", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("idx_ab_tests_projeto").on(t.projectId, t.createdAt)],
);

// ─────────────────────── Story 47.9 — Nome de VSL ───────────────────────
//
// `vsl_expert_produto_lead_problema_solucao_oferta`. As três variáveis
// próprias (lead · mecanismo do problema · mecanismo da solução) são por
// expert e vivem numa tabela só com `type` — o mesmo desenho de
// `naming_dictionary_values` com `expert_id` a mais (D17). Expert, produto e
// oferta são os do dicionário de campanhas (a oferta é o pitch — D19).

export const namingVslVariableTypeEnum = pgEnum("naming_vsl_variable_type", [
  "lead",
  "problem",
  "solution",
]);

export const namingVslVariables = pgTable(
  "naming_vsl_variables",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    expertId: uuid("expert_id")
      .notNull()
      .references(() => namingExperts.id, { onDelete: "restrict" }),
    type: namingVslVariableTypeEnum("type").notNull(),
    /** `[a-z0-9-]`, até 20. Único por (expert, tipo), inativos inclusos. Imutável depois de usado. */
    code: varchar("code", { length: 20 }).notNull(),
    /** Obrigatória: é o que se lê no select do gerador. */
    description: text("description").notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("uq_naming_vsl_variables_expert_type_code").on(
      t.expertId,
      t.type,
      t.code,
    ),
    index("idx_naming_vsl_variables_expert").on(t.expertId),
  ],
);

export const namingVsls = pgTable(
  "naming_vsls",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    expertId: uuid("expert_id")
      .notNull()
      .references(() => namingExperts.id, { onDelete: "restrict" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => namingProducts.id, { onDelete: "restrict" }),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => namingVslVariables.id, { onDelete: "restrict" }),
    problemId: uuid("problem_id")
      .notNull()
      .references(() => namingVslVariables.id, { onDelete: "restrict" }),
    solutionId: uuid("solution_id")
      .notNull()
      .references(() => namingVslVariables.id, { onDelete: "restrict" }),
    offerId: uuid("offer_id")
      .notNull()
      .references(() => namingOffers.id, { onDelete: "restrict" }),
    /** Os TEXTOS que entraram no nome — reconstruível mesmo se uma variável for desativada (spec § 4.7). */
    leadValue: varchar("lead_value", { length: 20 }).notNull(),
    problemValue: varchar("problem_value", { length: 20 }).notNull(),
    solutionValue: varchar("solution_value", { length: 20 }).notNull(),
    offerValue: varchar("offer_value", { length: 8 }).notNull(),
    /** GERADO e armazenado. Único: duas VSLs com a mesma combinação são a mesma VSL (D18). */
    name: varchar("name", { length: 160 }).notNull(),
    /** Pedido do dono (2026-09-10): o link do vídeo/roteiro no Drive, pedido na criação. Opcional. */
    url: text("url"),
    notes: text("notes"),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("uq_naming_vsls_name").on(t.name),
    index("idx_naming_vsls_expert").on(t.expertId),
  ],
);

// ─────────────────────── Story 47.10 — Nome de anúncio ───────────────────────
//
// `{tipo}{NN}_{expert}_{sigla}{NN}_{mm-aaaa}--{descricao}`. Tipo de criativo e
// sigla de lançamento vivem em `naming_dictionary_values` (types novos). O NN
// do criativo é uma sequência ÚNICA por expert (unique `(expert_id,
// creative_seq)`), reservada NA GRAVAÇÃO (D22) — o servidor recalcula e o
// UNIQUE é a garantia contra corrida. `structure` (até o `--`) é o que o
// designer recebe; `name` é estrutura + descrição.

/** Story 47.12: hook e body do vídeo — cadastrados por expert, com descrição obrigatória. */
export const namingAdPartTypeEnum = pgEnum("naming_ad_part_type", ["hook", "body"]);

/**
 * Story 47.12 — hooks e bodies do vídeo, por expert (pedido do gestor, 15/09/2026).
 * Mesmo desenho de `naming_vsl_variables`: `h01` é o 1º hook DO EXPERT, `b01` o 1º
 * body; descrição obrigatória (é o que se lê no select e "para verificarmos
 * depois"); código imutável depois de usado em anúncio (a 47.13 passa a gravar
 * `hook_id`/`body_id` em `naming_ads`).
 */
export const namingAdParts = pgTable(
  "naming_ad_parts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    expertId: uuid("expert_id")
      .notNull()
      .references(() => namingExperts.id, { onDelete: "restrict" }),
    type: namingAdPartTypeEnum("type").notNull(),
    /** `h` ou `b` + dois dígitos. Único por (expert, tipo), inativos inclusos. */
    code: varchar("code", { length: 20 }).notNull(),
    /** Obrigatória: é o que se lê no select do gerador. */
    description: text("description").notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("uq_naming_ad_parts_expert_type_code").on(t.expertId, t.type, t.code),
    index("idx_naming_ad_parts_expert").on(t.expertId),
  ],
);

export const namingAds = pgTable(
  "naming_ads",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    expertId: uuid("expert_id")
      .notNull()
      .references(() => namingExperts.id, { onDelete: "restrict" }),
    /** Valor de `creative_type` (texto, reconstruível). */
    creativeType: varchar("creative_type", { length: 20 }).notNull(),
    creativeSeq: integer("creative_seq").notNull(),
    /** Valor de `launch_type`. */
    launchType: varchar("launch_type", { length: 20 }).notNull(),
    /**
     * Story 47.16: nullable (migration 0157) — `perpetuo` não tem número do
     * lançamento (AC1); toda outra sigla tem, e quem garante é o serviço
     * (`montarAnuncio`, 400 no campo). Sem `$type`: o inferido é `number | null`.
     */
    launchSeq: integer("launch_seq"),
    /** Story 47.13: valor de `creative_origin` (`ia` · `h`). Só em `adv`; null = ad/carr ou vídeo do padrão antigo. */
    origin: varchar("origin", { length: 20 }),
    /** Story 47.13: hook do vídeo (`naming_ad_parts`, type hook). Null = ad/carr ou padrão antigo. */
    hookId: uuid("hook_id").references(() => namingAdParts.id, { onDelete: "restrict" }),
    /** Story 47.13: body do vídeo (`naming_ad_parts`, type body). Null = ad/carr ou padrão antigo. */
    bodyId: uuid("body_id").references(() => namingAdParts.id, { onDelete: "restrict" }),
    /** Primeiro dia do mês; o nome mostra `mm-aaaa`. */
    adDate: date("ad_date").notNull(),
    /** A parte depois do `--`, normalizada. Opcional: o designer pode personalizar fora. */
    description: text("description"),
    /** GERADA: até o `--` inclusive. */
    structure: varchar("structure", { length: 80 }).notNull(),
    /** GERADA: estrutura + descrição. Story 47.16 (AC4, opção B): sem descrição, termina na data — a estrutura sem o `--`. */
    name: varchar("name", { length: 160 }).notNull(),
    notes: text("notes"),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    /**
     * Story 47.18: o NN do criativo é único no escopo (expert, sigla, nº do
     * lançamento, tipo) — era (expert, NN) na 47.10. No banco o índice tem
     * `NULLS NOT DISTINCT` (migration 0159: `launch_seq` NULL do `perpetuo`
     * conta como UM valor); aqui NÃO — o `uniqueIndex` do drizzle-orm 0.45.1
     * não expressa a cláusula e a introspecção do drizzle-kit 0.31.9 não a lê,
     * então o `push --force` do boot vê os dois como iguais e não mexe. Trocar
     * por `unique().nullsNotDistinct()` faria o push derrubar e recriar a cada
     * subida (PO-01; prova no Dev Agent Record da 47.18).
     */
    uniqueIndex("uq_naming_ads_escopo_seq").on(t.expertId, t.launchType, t.launchSeq, t.creativeType, t.creativeSeq),
    index("idx_naming_ads_expert").on(t.expertId),
    index("idx_naming_ads_hook").on(t.hookId),
    index("idx_naming_ads_body").on(t.bodyId),
  ],
);

// ============================================================
// PLANEJAMENTO (Epic 48) — simulador de cenários do lançamento
// ============================================================

/**
 * Story 48.1 — Inputs Financeiros (aba 1 da planilha "Painel de Controle ·
 * Planejamento"). UMA linha por funil de lançamento (A1: `uniqueIndex` em
 * `funnel_id` declarado AQUI, e não só no SQL — o boot roda `drizzle-kit push`
 * a partir deste arquivo; o precedente `perpetual_report_configs` tem o UNIQUE
 * só na migration 0087, que o boot não aplica).
 *
 * Persistem SÓ as 20 entradas manuais (as células ✏️ da planilha), com os
 * nomes normalizados do mapa de campos da spec (`docs/specs/epic-48/…` §1.1),
 * todas nullable: vazio = `null`; na derivação, vazio vale zero (V0). Nenhum
 * derivado é gravado (E5) — a conta vive em
 * `shared/src/planejamento-inputs-financeiros.ts` e roda na tela.
 *
 * Tipos (E6): frações como `numeric(12,6)` (0.25 = 25 %), moeda `numeric(18,2)`
 * em reais, bases (tamanho de audiência) `integer`. Faixas validadas na rota
 * (zod); os CHECKs da migration 0152 são cinto.
 *
 * Parâmetros por canal/fonte e as combinações NÃO entram aqui (A3): são
 * tabelas-filhas das stories 48.3/48.4.
 */
export const planSimulators = pgTable(
  "plan_simulators",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    funnelId: uuid("funnel_id")
      .notNull()
      .references(() => funnels.id, { onDelete: "cascade" }),

    // ---- Custos variáveis (G3:G8), frações da receita bruta ----
    pctReembolso: numeric("pct_reembolso", { precision: 12, scale: 6 }),
    pctMarketplace: numeric("pct_marketplace", { precision: 12, scale: 6 }),
    pctImposto: numeric("pct_imposto", { precision: 12, scale: 6 }),
    pctCustoProduto: numeric("pct_custo_produto", { precision: 12, scale: 6 }),
    pctComissoes: numeric("pct_comissoes", { precision: 12, scale: 6 }),
    pctOutrosCustos: numeric("pct_outros_custos", { precision: 12, scale: 6 }),

    // ---- Metas (F13, E14, F16, F18) ----
    metaMargemTotal: numeric("meta_margem_total", { precision: 18, scale: 2 }),
    pctMargemPagos: numeric("pct_margem_pagos", { precision: 12, scale: 6 }),
    ticketMedio: numeric("ticket_medio", { precision: 18, scale: 2 }),
    mcAlvoPagos: numeric("mc_alvo_pagos", { precision: 12, scale: 6 }),

    // ---- Investimento (G23, E24, E25, E28) ----
    investimentoAnuncios: numeric("investimento_anuncios", { precision: 18, scale: 2 }),
    pctInvestMeta: numeric("pct_invest_meta", { precision: 12, scale: 6 }),
    pctMetaQuente: numeric("pct_meta_quente", { precision: 12, scale: 6 }),
    pctGoogleQuente: numeric("pct_google_quente", { precision: 12, scale: 6 }),

    // ---- Metas por canal orgânico (E42:E47), frações da meta de margem dos orgânicos ----
    pctOrgWhatsapp: numeric("pct_org_whatsapp", { precision: 12, scale: 6 }),
    pctOrgEmail: numeric("pct_org_email", { precision: 12, scale: 6 }),
    pctOrgInstagram: numeric("pct_org_instagram", { precision: 12, scale: 6 }),
    pctOrgManychat: numeric("pct_org_manychat", { precision: 12, scale: 6 }),
    pctOrgYoutube: numeric("pct_org_youtube", { precision: 12, scale: 6 }),
    pctOrgAreaMembros: numeric("pct_org_area_membros", { precision: 12, scale: 6 }),

    // ---- Bases (G49:G54), contagens ----
    baseWhatsapp: integer("base_whatsapp"),
    baseEmail: integer("base_email"),
    baseInstagram: integer("base_instagram"),
    baseManychat: integer("base_manychat"),
    baseYoutube: integer("base_youtube"),
    baseAreaMembros: integer("base_area_membros"),

    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("uq_plan_simulators_funnel_id").on(t.funnelId)],
);

/**
 * Story 48.3 — parâmetros por CANAL ORGÂNICO do simulador (aba 2 da planilha).
 *
 * Tabela-filha de `plan_simulators` (A3 da 48.1): uma linha por (simulador,
 * canal), canal no domínio `CANAIS_ORGANICOS` do shared (`whatsapp`, `email`,
 * `instagram`, `manychat`, `youtube`, `area_membros` — a taxonomia canônica,
 * PO-01). Persistem SÓ as sete entradas manuais do bloco (E5): a grade de
 * cenários × níveis é recalculada na tela pelo `gradeOrganica` da 48.2.
 *
 * `fracao_cenario_1` vazio = 0,70 (D1); `nivel_assumido` é o radio do nível de
 * conversão assumido, 1…8 ou vazio (D12 — sem nível, leads e conversão do
 * canal são "—", não erro em cascata como a planilha, DV-008). Frações como
 * `numeric(12,6)`; CHECKs na migration 0153 (domínio do canal, nível 1…8,
 * frações em [0,1]); a rota valida com zod antes.
 *
 * Separada de `plan_paid_blocks` (48.4) de propósito: as duas stories da wave 2
 * rodam em paralelo e não dividem arquivo de migration.
 */
export const planOrganicBlocks = pgTable(
  "plan_organic_blocks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    simulatorId: uuid("simulator_id")
      .notNull()
      .references(() => planSimulators.id, { onDelete: "cascade" }),
    /** `CANAIS_ORGANICOS` do shared; CHECK na migration. */
    canal: text("canal").notNull(),

    // ---- Parâmetros manuais do bloco (F{r0+2}…F{r0+5}, F{r0+7}), frações ----
    conversaoMedia: numeric("conversao_media", { precision: 12, scale: 6 }),
    /** Exibida como %, mas o passo da escada é `÷ 100` (DV-004, reproduzido). */
    variacaoConversao: numeric("variacao_conversao", { precision: 12, scale: 6 }),
    variacaoReceita: numeric("variacao_receita", { precision: 12, scale: 6 }),
    taxaCaptacao: numeric("taxa_captacao", { precision: 12, scale: 6 }),
    faixaVariacao: numeric("faixa_variacao", { precision: 12, scale: 6 }),
    /** D1 — fração do cenário 1 sobre a receita necessária; vazio = 0,70. */
    fracaoCenario1: numeric("fracao_cenario_1", { precision: 12, scale: 6 }),
    /** D12 — nível da escada assumido (radio), 1…8 ou vazio. */
    nivelAssumido: integer("nivel_assumido"),

    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("uq_plan_organic_blocks_simulator_canal").on(t.simulatorId, t.canal)],
);

/**
 * Story 48.3 — as cinco COMBINAÇÕES de cenários dos canais orgânicos (colunas
 * X, Z, AB, AD, AF da aba 2). Uma linha por (simulador, índice 1…5); em cada
 * uma, o cenário escolhido por canal — inteiro 1…10 ou vazio (RN-038; vazio
 * = receita zero, RN-016). Só entradas: receita, cadeia de deduções, MC,
 * atingimento e vendas/leads/conversão são recalculados na tela
 * (`planejamento-combinacoes.ts` do shared).
 */
export const planOrganicCombinations = pgTable(
  "plan_organic_combinations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    simulatorId: uuid("simulator_id")
      .notNull()
      .references(() => planSimulators.id, { onDelete: "cascade" }),
    /** 1…5, fixo (a planilha tem cinco colunas; a tela também). */
    indice: integer("indice").notNull(),

    // ---- Cenário escolhido por canal, 1…10 ou vazio ----
    selWhatsapp: integer("sel_whatsapp"),
    selEmail: integer("sel_email"),
    selInstagram: integer("sel_instagram"),
    selManychat: integer("sel_manychat"),
    selYoutube: integer("sel_youtube"),
    selAreaMembros: integer("sel_area_membros"),

    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("uq_plan_organic_combinations_simulator_indice").on(t.simulatorId, t.indice)],
);

/**
 * Story 48.4 — parâmetros por FONTE PAGA do simulador (aba 3 da planilha).
 *
 * Tabela-filha de `plan_simulators` (A3 da 48.1): uma linha por (simulador,
 * fonte), fonte no domínio `FONTES_PAGAS` do shared (`meta_quente`,
 * `meta_frio`, `google_quente`, `google_frio` — a taxonomia canônica, PO-01).
 * Persistem SÓ as oito entradas manuais do bloco (E5): a verba e a meta de
 * receita vêm da 48.1; a grade de CPL máximo × leads é recalculada na tela
 * pelo `gradePaga` da 48.2.
 *
 * `pct_captacao` é a parte da verba que vai para captação (o resto é
 * remarketing, só informativo — D14). `cpl_medio_historico` é a referência das
 * faixas de CPL (moeda). `nivel_assumido` é o radio, 1…10 ou vazio (D12).
 * CHECKs na migration 0154; a rota valida com zod antes.
 *
 * Separada de `plan_organic_blocks` (48.3) de propósito: as duas stories da
 * wave 2 rodam em paralelo e não dividem arquivo de migration.
 */
export const planPaidBlocks = pgTable(
  "plan_paid_blocks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    simulatorId: uuid("simulator_id")
      .notNull()
      .references(() => planSimulators.id, { onDelete: "cascade" }),
    /** `FONTES_PAGAS` do shared; CHECK na migration. */
    fonte: text("fonte").notNull(),

    // ---- Parâmetros manuais do bloco (E{r0+3}, F{r0+5}…F{r0+9}) ----
    /** Parte da verba para captação (RN-024); remarketing = 1 − isto. */
    pctCaptacao: numeric("pct_captacao", { precision: 12, scale: 6 }),
    conversaoMedia: numeric("conversao_media", { precision: 12, scale: 6 }),
    /** Exibida como %, mas o passo da escada é `÷ 100` (DV-004, reproduzido). */
    variacaoConversao: numeric("variacao_conversao", { precision: 12, scale: 6 }),
    variacaoReceita: numeric("variacao_receita", { precision: 12, scale: 6 }),
    /** Referência das faixas de CPL (RN-026), em reais. */
    cplMedioHistorico: numeric("cpl_medio_historico", { precision: 18, scale: 2 }),
    faixaVariacao: numeric("faixa_variacao", { precision: 12, scale: 6 }),
    /** D1 — fração do cenário 1 sobre a receita necessária; vazio = 0,70. */
    fracaoCenario1: numeric("fracao_cenario_1", { precision: 12, scale: 6 }),
    /** D12 — nível da escada assumido (radio), 1…10 ou vazio. */
    nivelAssumido: integer("nivel_assumido"),

    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("uq_plan_paid_blocks_simulator_fonte").on(t.simulatorId, t.fonte)],
);

/**
 * Story 48.4 — as cinco COMBINAÇÕES de cenários das fontes pagas (colunas X,
 * Z, AB, AD, AF da aba 3). Uma linha por (simulador, índice 1…5); em cada
 * uma, o cenário escolhido por fonte — inteiro 1…10 ou vazio (RN-038). Só
 * entradas: receita, deduções, tráfego, MC por plataforma, atingimento e o
 * resumo de marketing são recalculados na tela.
 */
export const planPaidCombinations = pgTable(
  "plan_paid_combinations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    simulatorId: uuid("simulator_id")
      .notNull()
      .references(() => planSimulators.id, { onDelete: "cascade" }),
    /** 1…5, fixo. */
    indice: integer("indice").notNull(),

    // ---- Cenário escolhido por fonte, 1…10 ou vazio ----
    selMetaQuente: integer("sel_meta_quente"),
    selMetaFrio: integer("sel_meta_frio"),
    selGoogleQuente: integer("sel_google_quente"),
    selGoogleFrio: integer("sel_google_frio"),

    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("uq_plan_paid_combinations_simulator_indice").on(t.simulatorId, t.indice)],
);

/**
 * Story 48.5 — rótulo de cada CENÁRIO do Resumo Final (aba 4 da planilha).
 *
 * Tabela-filha de `plan_simulators`: uma linha por (simulador, índice 1…5)
 * com o rótulo escolhido em lista — `META PISO`, `META BOA`, `META SUPER` —
 * ou vazio. É a ÚNICA entrada manual da aba 4 (DV-017 = A, decidido pelo
 * Danilo em 2026-09-22): anotação por cenário, persistida, sem regra ligada
 * — nenhuma conta, cor ou filtro a lê. Todo o resto da aba 4 é consolidação
 * das abas 1–3 e roda na tela (`resumoFinal` do shared).
 *
 * CHECKs na migration 0155 (domínio do rótulo, índice 1…5); a rota valida
 * com zod antes.
 */
export const planFinalScenarios = pgTable(
  "plan_final_scenarios",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    simulatorId: uuid("simulator_id")
      .notNull()
      .references(() => planSimulators.id, { onDelete: "cascade" }),
    /** 1…5, fixo (Cenário k = Combinação k das abas 2 e 3). */
    indice: integer("indice").notNull(),
    /** `ROTULOS_DO_CENARIO` do shared ou vazio; CHECK na migration. */
    rotulo: text("rotulo"),

    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("uq_plan_final_scenarios_simulator_indice").on(t.simulatorId, t.indice)],
);

/**
 * Um aparelho inscrito para receber notificação push (Web Push / VAPID).
 *
 * Uma linha por (usuário, aparelho): o mesmo usuário no celular e no desktop
 * são duas, e o navegador pode trocar o `endpoint` sozinho — por isso a chave
 * única é o endpoint, não o usuário.
 *
 * Inscrição morre em silêncio (app desinstalado, permissão revogada, aparelho
 * trocado) e o serviço de push responde 404/410 no envio seguinte. É ali que a
 * linha é apagada: não existe evento de "desinscreveu" que chegue até aqui.
 */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** URL que o navegador deu; é ela que identifica o aparelho. */
    endpoint: text("endpoint").notNull(),
    /** Chave pública do aparelho — criptografa o conteúdo da notificação. */
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    /** Só para a pessoa reconhecer o aparelho na lista ("iPhone", "Chrome no PC"). */
    userAgent: text("user_agent"),
    /** Último envio que o serviço de push aceitou — mostra aparelho zumbi. */
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("uq_push_subscriptions_endpoint").on(t.endpoint),
    index("idx_push_subscriptions_user").on(t.userId),
  ],
);

/**
 * Uma regra de alerta de funil: "me avise quando X passar de Y neste projeto".
 *
 * O escopo é o PROJETO, não o funil, e isso não é escolha de interface: o gasto
 * de mídia não é registrado por funil nem por etapa (o catálogo do BI diz isso
 * no próprio ROAS). Uma regra por funil mostraria um número que o dado não
 * sustenta.
 *
 * A métrica não vira SQL aqui — vira uma `QuerySpec` do BI e roda no
 * `executarQuery`. Assim connect rate e ROAS são exatamente os mesmos números
 * do painel, e não uma segunda conta que diverge com o tempo.
 */
export const alertRules = pgTable(
  "alert_rules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /**
     * Nulo = vale para TODOS os projetos (0176).
     *
     * Uma regra só — "ROAS abaixo de 1" — valendo em qualquer projeto que
     * alguém siga, em vez de ser recriada projeto a projeto.
     */
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    /** `connect_rate` | `roas` | `investiu_sem_vender` — CHECK na migration. */
    metrica: text("metrica").notNull(),
    /** `menor` dispara abaixo do valor (ROAS, connect rate); `maior`, acima. */
    comparador: text("comparador").notNull().default("menor"),
    /** O limiar. Em `investiu_sem_vender` é o gasto mínimo que torna o silêncio grave. */
    valor: numeric("valor", { precision: 14, scale: 4 }).notNull(),
    /**
     * Quanto precisa ter gasto na janela para a regra valer.
     *
     * Sem isto, campanha com R$ 12 de gasto e nenhuma venda dispara "ROAS
     * zero" todo dia — e é o alarme falso que faz a pessoa desligar tudo.
     */
    gastoMinimo: numeric("gasto_minimo", { precision: 14, scale: 2 }),
    /**
     * 1 = o dia de hoje; 7 = os últimos 7 dias.
     *
     * ROAS de hoje às 9h é quase sempre ruim — o gasto entra antes da venda.
     * Janela maior troca pressa por sossego, e quem decide é quem criou a regra.
     */
    janelaDias: integer("janela_dias").notNull().default(1),
    ativo: boolean("ativo").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_alert_rules_project").on(t.projectId)],
);

/**
 * Os projetos de que a pessoa quer receber notificação.
 *
 * Separado de `project_members`: ser membro é permissão, seguir é vontade. Quem
 * cuida de seis projetos não quer push dos seis, e misturar as duas coisas é
 * como notificação vira spam e acaba desligada inteira.
 */
export const notificationFollows = pgTable(
  "notification_follows",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.projectId] }),
    index("idx_notification_follows_project").on(t.projectId),
  ],
);

/**
 * Preferências de notificação de uma pessoa.
 *
 * Separado de `alert_rules` de propósito: a regra é do projeto e vale para todo
 * mundo que o segue; isto é de cada um. Poder desligar SÓ o resumo e manter os
 * alertas é o que impede alguém de desligar tudo quando o resumo incomoda.
 *
 * Linha ausente = tudo no padrão. Não criamos linha para quem nunca abriu a
 * tela — o resumo das 8h vale para quem segue algum projeto, não para quem
 * configurou algo.
 */
export const notificationPrefs = pgTable("notification_prefs", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  resumoAtivo: boolean("resumo_ativo").notNull().default(true),
  /** Hora local de São Paulo. O resumo é sempre do dia ANTERIOR, fechado. */
  horaDoResumo: integer("hora_do_resumo").notNull().default(8),
  /** Dia (São Paulo) do último resumo enviado — segura em 1 por dia. */
  lastDigestDate: text("last_digest_date"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

/**
 * O "já avisei hoje" de uma regra, POR PROJETO.
 *
 * A mesma regra global dispara em projetos diferentes no mesmo dia; um
 * `last_sent_date` guardado na regra calaria todos os outros depois do
 * primeiro aviso.
 */
export const alertRuleState = pgTable(
  "alert_rule_state",
  {
    ruleId: uuid("rule_id")
      .notNull()
      .references(() => alertRules.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /**
     * O funil julgado (0177). `text` e não `uuid` porque string vazia é o item
     * "sem funil" — o gasto que nenhuma etapa reivindica, que também é julgado
     * — e chave primária não aceita nulo.
     *
     * Sem esta coluna, o primeiro funil a estourar calaria todos os outros do
     * projeto até o dia seguinte.
     */
    funnelId: text("funnel_id").notNull().default(""),
    /** Dia de São Paulo (aaaa-mm-dd) do último disparo. */
    lastSentDate: text("last_sent_date"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.ruleId, t.projectId, t.funnelId] })],
);

// ============================================================
// LEADS POR WEBHOOK (Mautic, n8n, LP)
// ============================================================

/**
 * A fonte de leads por webhook de uma etapa: uma URL com token.
 *
 * Mora numa tabela à parte, e não em `funnel_spreadsheets`, por causa do token:
 * a listagem de planilhas é lida também por convidado, e o token é o que
 * autoriza escrever lead na etapa. A ligação é pelo `spreadsheetId` — a linha
 * de `funnel_spreadsheets` guarda `webhook:<id desta fonte>` e o
 * `readSheetData` desvia para o Postgres (ver `services/webhook-leads.ts`).
 */
export const webhookLeadSources = pgTable(
  "webhook_lead_sources",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** A planilha virtual que representa esta fonte no funil. */
    spreadsheetId: uuid("spreadsheet_id")
      .notNull()
      .references(() => funnelSpreadsheets.id, { onDelete: "cascade" }),
    stageId: uuid("stage_id").references(() => funnelStages.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** Segredo da URL. Rotacionável: trocar aqui invalida o que já foi colado. */
    token: varchar("token", { length: 64 }).notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("uq_webhook_lead_source_spreadsheet").on(t.spreadsheetId),
    uniqueIndex("uq_webhook_lead_source_token").on(t.token),
  ],
);

/**
 * Um lead recebido. Append-only, como a planilha seria.
 *
 * Deduplicar por e-mail na entrada faria o total da etapa ficar menor que o da
 * planilha e esconderia a segunda inscrição do mesmo e-mail; o dedup de
 * "únicos" continua acontecendo na leitura, onde sempre aconteceu.
 */
export const webhookLeads = pgTable(
  "webhook_leads",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => webhookLeadSources.id, { onDelete: "cascade" }),
    nome: text("nome"),
    email: text("email"),
    telefone: text("telefone"),
    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmCampaign: text("utm_campaign"),
    utmContent: text("utm_content"),
    utmTerm: text("utm_term"),
    /** O corpo cru, para o campo que ninguém previu e para depurar o envio. */
    payload: jsonb("payload"),
    recebidoEm: timestamp("recebido_em", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_webhook_leads_source").on(t.sourceId, t.recebidoEm)],
);

/**
 * Uma resposta de pesquisa recebida. Append-only, como a planilha seria.
 *
 * Guarda só o corpo cru: as colunas são as perguntas de quem envia, e elas
 * mudam a cada lançamento — uma coluna por pergunta viraria uma migration por
 * formulário. Quem transforma isto em `{headers, rows}` é
 * `services/webhook-pesquisa.ts`.
 */
export const webhookSurveyResponses = pgTable(
  "webhook_survey_responses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    surveyId: uuid("survey_id")
      .notNull()
      .references(() => funnelSurveys.id, { onDelete: "cascade" }),
    payload: jsonb("payload").notNull().$type<Record<string, unknown>>(),
    recebidoEm: timestamp("recebido_em", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_webhook_survey_responses_survey").on(t.surveyId, t.recebidoEm)],
);

// ============================================================
// AVISO DE VENDA NOVA (push por venda que cai na planilha)
// ============================================================

/**
 * A venda que já foi avisada por push.
 *
 * É a marca d'água do aviso, e precisa existir porque a planilha não tem
 * gatilho: o ciclo relê a aba inteira a cada rodada e o que distingue "venda
 * nova" de "venda que eu já vi" é só esta tabela.
 *
 * A chave é a MESMA do dedup do dashboard (`txId|produto`), com recuo para
 * `email|data|valor` quando a planilha não tem coluna de transação — assim uma
 * venda não é avisada duas vezes por ser contada de dois jeitos. Por etapa, e
 * não global: a mesma transação pode aparecer na planilha de duas etapas
 * (upsell herdando a do perpétuo), e cada etapa é um funil diferente na
 * notificação.
 *
 * `avisadoEm` nulo = conhecida mas nunca avisada: é como a etapa estreia — todo
 * o histórico entra marcado de uma vez, sem disparar nada.
 */
export const salePushSent = pgTable(
  "sale_push_sent",
  {
    stageId: uuid("stage_id")
      .notNull()
      .references(() => funnelStages.id, { onDelete: "cascade" }),
    chave: text("chave").notNull(),
    avisadoEm: timestamp("avisado_em", { withTimezone: true }),
    vistoEm: timestamp("visto_em", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.stageId, t.chave] }),
    // Sobrou do teto diário (retirado em 25/11/2026), que consultava "quantos
    // avisei hoje neste projeto". Fica porque separa avisada de calada.
    index("idx_sale_push_sent_avisado").on(t.avisadoEm),
  ],
);

// ============================================================
// TRACKING PRÓPRIO (script nosso no GTM → nosso banco)
// ============================================================

export const trackingEventoEnum = pgEnum("tracking_evento", [
  "pageview",
  "engajamento",
  "scroll",
  "clique",
  "lead",
]);

export const trackingAparelhoEnum = pgEnum("tracking_aparelho", [
  "mobile",
  "tablet",
  "desktop",
]);

/**
 * Um evento de página. Append-only, migration 0187.
 *
 * **Não tem dado pessoal — nenhum.** Sem e-mail, telefone, nome ou IP. O evento
 * `lead` entra só como MARCA ("aqui alguém se inscreveu"), para a conversão
 * visitante→lead fechar; a identidade continua em `webhook_leads`, onde lead já
 * mora. É isso que sustenta first-party sem banner de consentimento.
 *
 * As colunas específicas de cada tipo ficam NULAS fora do seu tipo, em vez de
 * num `jsonb`: `x`, `y` e `valor` são exatamente o que as agregações somam, e
 * extrair de jsonb em milhões de linhas é o caminho curto para a tela lenta.
 *
 * O clique é guardado como FRAÇÃO do documento (0..1) mais o seletor CSS do
 * elemento, nunca em pixel: o mesmo botão está em x=300 no notebook e x=120 no
 * celular. Ver o cabeçalho da migration.
 */
export const trackingEvents = pgTable(
  "tracking_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    funnelId: uuid("funnel_id")
      .notNull()
      .references(() => funnels.id, { onDelete: "cascade" }),
    /**
     * Resolvida pelo caminho da página contra os links já cadastrados na etapa.
     * NULL = página que nenhuma etapa reclamou (aparece como "sem etapa").
     */
    stageId: uuid("stage_id").references(() => funnelStages.id, {
      onDelete: "set null",
    }),
    tipo: trackingEventoEnum("tipo").notNull(),
    /** Sorteado no navegador, sem cookie. Anônimo de primeira parte. */
    visitorId: varchar("visitor_id", { length: 36 }).notNull(),
    sessionId: varchar("session_id", { length: 36 }).notNull(),
    /** Só o caminho — query string inteira traria PII de formulário em GET. */
    path: text("path").notNull(),
    aparelho: trackingAparelhoEnum("aparelho").notNull(),
    largura: integer("largura"),
    /**
     * Altura do documento em px (migration 0189). É o DENOMINADOR do `y`: sem
     * ela a fração não volta a ser posição, e o mapa de calor não desenha. Por
     * evento, porque a mesma página tem altura diferente em cada largura de
     * tela e muda quando a página muda.
     */
    altura: integer("altura"),
    /**
     * Domínio da página (migration 0189). O `path` sozinho não dá para carregar
     * como fundo do mapa, e guardar o host evita cadastrar domínio por
     * campanha. Site público do expert — não é dado pessoal.
     */
    host: text("host"),
    /** clique: fração 0..1 do documento. */
    x: real("x"),
    y: real("y"),
    seletor: text("seletor"),
    rotulo: text("rotulo"),
    /**
     * Clique MORTO = `false`: caiu fora de elemento interativo. É o sinal mais
     * barato que existe de "a pessoa achou que aquilo era botão".
     */
    interativo: boolean("interativo"),
    /** 3+ cliques no mesmo ponto em 1s — marcado no navegador. */
    raiva: boolean("raiva"),
    /** scroll: 25/50/75/100 · engajamento: segundos de aba visível. */
    valor: integer("valor"),
    referrer: text("referrer"),
    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmCampaign: text("utm_campaign"),
    utmContent: text("utm_content"),
    utmTerm: text("utm_term"),
    criadoEm: timestamp("criado_em", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_tracking_funnel_tempo").on(t.funnelId, t.criadoEm),
    index("idx_tracking_funnel_tipo").on(t.funnelId, t.tipo, t.criadoEm),
    // Parciais (`WHERE tipo = 'clique'`) e composto de sessão vivem na
    // migration: o Drizzle não declara índice parcial, e o `db:push` não os
    // apaga porque saiu do boot (ver memória `drizzle-push-apaga-o-banco`).
    index("idx_tracking_sessao").on(t.funnelId, t.sessionId),
  ],
);

/**
 * O lead que o coletor viu o visitante digitar (migration 0190).
 *
 * À parte de `tracking_events` porque é outro bicho: evento é comportamento,
 * descartável e em volume de centenas de milhares; lead é identidade, é o ativo
 * da campanha e tem de sobreviver a qualquer purga de evento. O evento `lead`
 * continua na outra tabela como MARCA — é dele que sai a taxa visitante→lead,
 * e ele existe mesmo quando nenhum contato veio.
 *
 * APPEND-ONLY, como `webhook_leads`. A mesma pessoa reenviando o formulário é
 * informação, não duplicata a corrigir: quem desduplica é a leitura, com
 * `DISTINCT ON`. O CHECK "tem e-mail ou telefone" mora na migration.
 */
export const trackingLeads = pgTable(
  "tracking_leads",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    funnelId: uuid("funnel_id")
      .notNull()
      .references(() => funnels.id, { onDelete: "cascade" }),
    stageId: uuid("stage_id").references(() => funnelStages.id, {
      onDelete: "set null",
    }),
    visitorId: varchar("visitor_id", { length: 36 }).notNull(),
    sessionId: varchar("session_id", { length: 36 }).notNull(),
    path: text("path").notNull(),
    host: text("host"),
    aparelho: trackingAparelhoEnum("aparelho").notNull(),
    nome: text("nome"),
    email: text("email"),
    /** Só dígitos — máscara da LP não casa com a planilha de vendas. */
    telefone: text("telefone"),
    /** Os outros campos do formulário, pela chave que o HTML deu a eles. */
    campos: jsonb("campos").$type<Record<string, string>>().notNull().default({}),
    referrer: text("referrer"),
    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmCampaign: text("utm_campaign"),
    utmContent: text("utm_content"),
    utmTerm: text("utm_term"),
    criadoEm: timestamp("criado_em", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_tracking_leads_funnel").on(t.funnelId, t.criadoEm),
    // O índice de e-mail é PARCIAL (`WHERE email IS NOT NULL`) e vive só na
    // migration: o Drizzle não declara parcial.
  ],
);
