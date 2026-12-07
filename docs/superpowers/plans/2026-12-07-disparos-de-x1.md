# Disparos de X1 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pôr cada disparo de WhatsApp (modelo de mensagem da Meta) numa aba da etapa do funil, com enviadas, entregues, lidas, cliques, custo e as vendas que ele trouxe.

**Architecture:** Três fontes se encontram num endpoint só. O `template_analytics` da conta de WhatsApp dá volume, clique e custo por modelo e por dia; o botão de URL de cada modelo é resolvido no Switchy até o destino, de onde saem `utm_campaign` e `utm_term`; a planilha de vendas da etapa casa a venda pelo `utm_term`. O casamento disparo↔etapa reusa `codigoDaEtapa`/`campanhaCasaComAEtapa` (migration 0169), os mesmos que recortam campanha da Meta. A resposta inteira é guardada 2 h em `public_metrics_cache`, como a de `creative-performance`.

**Tech Stack:** Fastify + Drizzle (`packages/api`), Next 15 + React Query + shadcn (`packages/web`), vitest nos dois. Graph API v21.0, GraphQL do Switchy.

**Spec:** `docs/stories/epics/epic-50-disparos-x1.md`

## Global Constraints

- Moeda **USD**. A conta `Awsales <> Danilo Gato` fatura em dólar e não há câmbio configurado (P2 em aberto): a coluna é "Custo (US$)", e nenhuma coluna mistura moeda.
- `waba_id` é **digitado** na credencial, nunca descoberto: `/me/assigned_whatsapp_business_accounts` devolve `{"data":[]}` para esta conta (ela vive na BM `372302800255461`).
- O token de WhatsApp é credencial **própria**, separada do token de anúncios do DG. Nenhuma linha de `meta_ads_accounts` é tocada — apagar uma delas anula `funnels.meta_account_id`, `funnel_stages.meta_account_id` e `stage_lead_capi.meta_account_id`.
- Nada de envio. O token tem `whatsapp_business_messaging` e o sistema não usa: não existe rota que mande mensagem.
- Migration **não se aplica antes do merge**. O `DATABASE_URL` local aponta para produção.
- Toda contagem de venda é distinta por chave de venda — somar linha com termo compartilhado conta a mesma venda duas vezes.
- Zero ≠ ausência: o que não veio é `null` e aparece "—", nunca 0.

## Review Focus

1. **Etapa sem `match_code`** → aba vazia dizendo que falta o código, nunca o acervo inteiro da conta (98 modelos). Coberto na Task 5.
2. **`cost` sem `value`** → a Meta omite o campo quando o valor é zero; `Number(undefined)` é `NaN` e contamina o total. Coberto na Task 1.
3. **Modelo sem botão de URL** (63 dos 98) → vendas e custo-por-venda em `null`, não 0. Coberto na Task 5.
4. **Dois modelos com o mesmo `utm_term`** → a venda aparece nas duas linhas, marcada, e o total conta uma vez. Coberto na Task 5.
5. **Planilha de vendas ausente ou sem coluna de termo** → todas as linhas com vendas `null` e um motivo legível, não uma tabela de zeros. Coberto na Task 5.

---

### Task 1: Parser do analítico de modelos

A forma crua do `template_analytics`, medida em produção em 03/12/2026. É o pedaço mais arriscado e é puro.

**Files:**
- Create: `packages/api/src/utils/analitico-de-modelos.ts`
- Test: `packages/api/src/__tests__/analitico-de-modelos.test.ts`

**Interfaces:**
- Consumes: nada.
- Produces: `type AnaliticoDoModelo = { enviadas: number; entregues: number; lidas: number; cliques: number; cliquesUnicos: number; custo: number; custoPorClique: number | null; botoes: string[] }` e `normalizarAnalitico(raw: unknown): Map<string, AnaliticoDoModelo>` (chave = `template_id`).

A resposta crua tem esta forma — `cost[].value` **falta** quando é zero, `clicked` **falta** quando não houve clique, e `url_button` e `unique_url_button` são linhas separadas do mesmo botão:

```json
{"data":[{"granularity":"DAILY","data_points":[
  {"template_id":"1088734640863132","start":1793664000,"end":1793750400,
   "sent":17,"delivered":16,"read":13,
   "clicked":[{"type":"url_button","button_content":"ENTRAR NO GRUPO","count":6},
              {"type":"unique_url_button","button_content":"ENTRAR NO GRUPO","count":5}],
   "cost":[{"type":"amount_spent","value":0.13},
           {"type":"cost_per_delivered","value":0.07},
           {"type":"cost_per_url_button_click","value":0.13}]}]}]}
```

- [ ] **Step 1: Escrever o teste que falha**

```ts
import { describe, expect, it } from "vitest";
import { normalizarAnalitico } from "../utils/analitico-de-modelos.js";

const ponto = (over: Record<string, unknown>) => ({
  template_id: "T1", start: 1793664000, end: 1793750400,
  sent: 17, delivered: 16, read: 13, ...over,
});
const resposta = (pontos: unknown[]) => ({ data: [{ granularity: "DAILY", data_points: pontos }] });

describe("normalizarAnalitico", () => {
  it("soma os dias do mesmo modelo", () => {
    const m = normalizarAnalitico(resposta([ponto({}), ponto({ sent: 3, delivered: 3, read: 1 })]));
    expect(m.get("T1")).toMatchObject({ enviadas: 20, entregues: 19, lidas: 14 });
  });

  it("separa clique de clique único e guarda o texto do botão", () => {
    const m = normalizarAnalitico(resposta([ponto({
      clicked: [
        { type: "url_button", button_content: "ENTRAR NO GRUPO", count: 6 },
        { type: "unique_url_button", button_content: "ENTRAR NO GRUPO", count: 5 },
      ],
    })]));
    expect(m.get("T1")).toMatchObject({ cliques: 6, cliquesUnicos: 5, botoes: ["ENTRAR NO GRUPO"] });
  });

  // A Meta OMITE `value` quando é zero. `Number(undefined)` é NaN e contamina o total.
  it("custo sem value vira 0, não NaN", () => {
    const m = normalizarAnalitico(resposta([
      ponto({ cost: [{ type: "amount_spent" }, { type: "cost_per_delivered" }] }),
      ponto({ cost: [{ type: "amount_spent", value: 1.19 }] }),
    ]));
    expect(m.get("T1")!.custo).toBe(1.19);
  });

  // Custo por clique é derivado, não somado: a Meta manda a média de cada dia.
  it("custo por clique é custo ÷ cliques, e null sem clique", () => {
    const comClique = normalizarAnalitico(resposta([ponto({
      clicked: [{ type: "url_button", button_content: "B", count: 4 }],
      cost: [{ type: "amount_spent", value: 1 }],
    })]));
    expect(comClique.get("T1")!.custoPorClique).toBe(0.25);
    expect(normalizarAnalitico(resposta([ponto({})])).get("T1")!.custoPorClique).toBeNull();
  });

  it("ponto sem clicked não quebra", () => {
    expect(normalizarAnalitico(resposta([ponto({})])).get("T1")).toMatchObject({ cliques: 0, botoes: [] });
  });

  it("resposta vazia devolve mapa vazio", () => {
    expect(normalizarAnalitico({ data: [] }).size).toBe(0);
    expect(normalizarAnalitico(null).size).toBe(0);
  });
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `pnpm --filter @loyola-x/api exec vitest run src/__tests__/analitico-de-modelos.test.ts`
Esperado: FAIL — módulo não encontrado.

- [ ] **Step 3: Implementar `normalizarAnalitico(raw: unknown): Map<string, AnaliticoDoModelo>` em `packages/api/src/utils/analitico-de-modelos.ts`**

Tipagem defensiva (a entrada é `unknown`, vem da rede). Soma `sent`/`delivered`/`read` e `cost[type=amount_spent].value ?? 0` por `template_id`; `cliques` soma `clicked[type=url_button].count`, `cliquesUnicos` soma `type=unique_url_button`; `botoes` são os `button_content` distintos na ordem de aparição; `custoPorClique = cliques > 0 ? custo / cliques : null`.

- [ ] **Step 4: Rodar e ver passar**

Run: `pnpm --filter @loyola-x/api exec vitest run src/__tests__/analitico-de-modelos.test.ts`
Esperado: PASS (6 testes).

- [ ] **Step 5: Commit**

```bash
git add packages/api/src/utils/analitico-de-modelos.ts packages/api/src/__tests__/analitico-de-modelos.test.ts
git commit -m "feat: parser do template_analytics da Meta [Story 50.1]"
```

---

### Task 2: Botão do modelo → utm do destino

Também puro, também medido: o botão aponta para o encurtador, e o utm só existe no destino.

**Files:**
- Create: `packages/api/src/utils/utm-do-disparo.ts`
- Test: `packages/api/src/__tests__/utm-do-disparo.test.ts`

**Interfaces:**
- Consumes: nada.
- Produces:
  - `botaoDeUrlDoModelo(components: unknown): { texto: string; url: string } | null`
  - `idDoShortlink(url: string): string | null` — o último segmento do path, só para host que começa com `links.` ou é `hi.switchy.io`.
  - `utmDoDestino(url: string): { campaign: string | null; medium: string | null; source: string | null; term: string | null }`
  - `type UtmDoDisparo = { estado: "ok"; campaign: string | null; term: string | null } | { estado: "sem-botao" | "fora-do-switchy" | "destino-sem-term" }`

- [ ] **Step 1: Escrever o teste que falha**

```ts
import { describe, expect, it } from "vitest";
import { botaoDeUrlDoModelo, idDoShortlink, utmDoDestino } from "../utils/utm-do-disparo.js";

const DESTINO =
  "https://lps.danilogato.com.br/dg-pg05-vendas-a/?utm_campaign=dgpg05&utm_medium=x1" +
  "&utm_source=whatsapp&utm_term=alunos-antigos&utm_content=org";

describe("botaoDeUrlDoModelo", () => {
  it("acha o botão de URL entre os componentes", () => {
    expect(botaoDeUrlDoModelo([
      { type: "BODY", text: "oi" },
      { type: "BUTTONS", buttons: [
        { type: "QUICK_REPLY", text: "PRECISO DE AJUDA" },
        { type: "URL", text: "GARANTIR AGORA", url: "https://links.danilogato.com.br/11olL" },
      ] },
    ])).toEqual({ texto: "GARANTIR AGORA", url: "https://links.danilogato.com.br/11olL" });
  });

  // 63 dos 98 modelos. Não é erro: é um estado da tabela.
  it("modelo só com quick reply devolve null", () => {
    expect(botaoDeUrlDoModelo([
      { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "X" }] },
    ])).toBeNull();
    expect(botaoDeUrlDoModelo(undefined)).toBeNull();
  });
});

describe("idDoShortlink", () => {
  it("tira o id do encurtador do Danilo", () => {
    expect(idDoShortlink("https://links.danilogato.com.br/11olL")).toBe("11olL");
  });
  it("aceita hi.switchy.io e barra no fim", () => {
    expect(idDoShortlink("https://hi.switchy.io/abc1/")).toBe("abc1");
  });
  it("link que não é do encurtador devolve null", () => {
    expect(idDoShortlink("https://lps.danilogato.com.br/dg-pg05-vendas-a/")).toBeNull();
    expect(idDoShortlink("nem-url")).toBeNull();
  });
});

describe("utmDoDestino", () => {
  it("lê os quatro utm do destino real", () => {
    expect(utmDoDestino(DESTINO)).toEqual({
      campaign: "dgpg05", medium: "x1", source: "whatsapp", term: "alunos-antigos",
    });
  });
  it("destino sem utm devolve tudo null, sem lançar", () => {
    expect(utmDoDestino("https://lps.danilogato.com.br/x/")).toEqual({
      campaign: null, medium: null, source: null, term: null,
    });
    expect(utmDoDestino("")).toEqual({ campaign: null, medium: null, source: null, term: null });
  });
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `pnpm --filter @loyola-x/api exec vitest run src/__tests__/utm-do-disparo.test.ts`
Esperado: FAIL — módulo não encontrado.

- [ ] **Step 3: Implementar as três funções em `packages/api/src/utils/utm-do-disparo.ts`**

`URL` do Node para parsear (dentro de try/catch — a entrada vem da Meta). `botaoDeUrlDoModelo` varre `components[].buttons[]` procurando `type === "URL"` com `url` não vazia e devolve o primeiro. `idDoShortlink` exige host `links.*` ou `hi.switchy.io` e devolve o último segmento não vazio do path. Valor de utm vazio conta como `null`.

- [ ] **Step 4: Rodar e ver passar**

Run: `pnpm --filter @loyola-x/api exec vitest run src/__tests__/utm-do-disparo.test.ts`
Esperado: PASS (7 testes).

- [ ] **Step 5: Commit**

```bash
git add packages/api/src/utils/utm-do-disparo.ts packages/api/src/__tests__/utm-do-disparo.test.ts
git commit -m "feat: botao do modelo de WhatsApp ate o utm do destino [Story 50.2]"
```

---

### Task 3: Cliente da Graph API + resolução no Switchy

O I/O dos dois lados, com o lote medido (10 ids por chamada, janela de 60 dias responde).

**Files:**
- Create: `packages/api/src/services/whatsapp-templates.ts`
- Modify: `packages/api/src/services/switchy.ts` (acrescentar `fetchSwitchyLinksPorIds` ao lado de `fetchSwitchyLinks:102`)
- Test: `packages/api/src/__tests__/whatsapp-templates.test.ts`

**Interfaces:**
- Consumes: `normalizarAnalitico` e `AnaliticoDoModelo` (Task 1); `botaoDeUrlDoModelo` (Task 2).
- Produces:
  - `type ModeloDeMensagem = { id: string; name: string; status: string; botao: { texto: string; url: string } | null }`
  - `listarModelos(wabaId: string, token: string): Promise<ModeloDeMensagem[]>` — `GET /{waba}/message_templates?fields=id,name,status,components&limit=100`, segue `paging.next`.
  - `analiticoDeModelos(wabaId, token, p: { templateIds: string[]; de: Date; ate: Date }): Promise<Map<string, AnaliticoDoModelo>>` — lotes de `LOTE_DE_MODELOS = 10`, `start`/`end` em segundos, `granularity=DAILY`, `metric_types=["SENT","DELIVERED","READ","CLICKED","COST"]`, mescla os lotes num mapa só.
  - `validarContaDeWhatsapp(wabaId, token): Promise<{ nome: string; moeda: string }>` — `GET /{waba}?fields=id,name,currency`; lança com a mensagem da Meta.
  - `contaDeWhatsappDoProjeto(db, projectId): Promise<{ id: string; wabaId: string; token: string; moeda: string } | null>` — no molde de `getMetaAccountForProject` (`services/traffic-analytics.ts:343`), com `decrypt` de `services/encryption.ts`.
  - Em `switchy.ts`: `fetchSwitchyLinksPorIds(token: string, ids: string[]): Promise<SwitchyLink[]>` — `links(where: { id: { _in: [...] } })` pedindo só `id domain url`, numa consulta.

Sem cache próprio para o Switchy: os ~35 links com botão cabem numa consulta, e a resposta inteira do endpoint já vive 2 h no `public_metrics_cache`. Se a conta crescer a ponto de a consulta pesar, aí se mede.

- [ ] **Step 1: Escrever o teste que falha**

`global.fetch` substituído por um espião; o teste prova o lote e a mescla, não a Meta.

```ts
import { afterEach, describe, expect, it, vi } from "vitest";
import { analiticoDeModelos, listarModelos } from "../services/whatsapp-templates.js";

afterEach(() => vi.unstubAllGlobals());

function responder(cargas: unknown[]) {
  const chamadas: string[] = [];
  let i = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    chamadas.push(url);
    return { ok: true, status: 200, headers: new Headers(), json: async () => cargas[i++] };
  }));
  return chamadas;
}
const ponto = (id: string, sent: number) => ({
  template_id: id, start: 1793664000, end: 1793750400, sent, delivered: sent, read: 0,
});

describe("analiticoDeModelos", () => {
  // 10 ids por chamada foi o que a Meta aceitou na medição de 03/12/2026.
  it("quebra em lotes de 10 e mescla os lotes", async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `T${i}`);
    const chamadas = responder([
      { data: [{ data_points: ids.slice(0, 10).map((id) => ponto(id, 1)) }] },
      { data: [{ data_points: ids.slice(10).map((id) => ponto(id, 2)) }] },
    ]);
    const m = await analiticoDeModelos("W1", "tok", {
      templateIds: ids, de: new Date("2026-10-01"), ate: new Date("2026-10-31"),
    });
    expect(chamadas).toHaveLength(2);
    expect(m.size).toBe(12);
    expect(m.get("T11")!.enviadas).toBe(2);
  });

  it("lista vazia não chama a Meta", async () => {
    const chamadas = responder([]);
    const m = await analiticoDeModelos("W1", "tok", {
      templateIds: [], de: new Date(), ate: new Date(),
    });
    expect(chamadas).toHaveLength(0);
    expect(m.size).toBe(0);
  });
});

describe("listarModelos", () => {
  it("segue a paginação e extrai o botão de URL", async () => {
    responder([
      { data: [{ id: "T1", name: "a", status: "APPROVED", components: [
          { type: "BUTTONS", buttons: [{ type: "URL", text: "IR", url: "https://links.danilogato.com.br/11olL" }] }] }],
        paging: { next: "https://graph.facebook.com/v21.0/W1/message_templates?after=x" } },
      { data: [{ id: "T2", name: "b", status: "APPROVED", components: [] }] },
    ]);
    const modelos = await listarModelos("W1", "tok");
    expect(modelos.map((m) => m.id)).toEqual(["T1", "T2"]);
    expect(modelos[0].botao).toEqual({ texto: "IR", url: "https://links.danilogato.com.br/11olL" });
    expect(modelos[1].botao).toBeNull();
  });
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `pnpm --filter @loyola-x/api exec vitest run src/__tests__/whatsapp-templates.test.ts`
Esperado: FAIL — módulo não encontrado.

- [ ] **Step 3: Implementar `packages/api/src/services/whatsapp-templates.ts` e `fetchSwitchyLinksPorIds` em `switchy.ts`**

`GRAPH_API_VERSION = "v21.0"` e base `https://graph.facebook.com/v21.0`, como `services/meta-ads.ts:11`. Um `buscar(url)` interno com retry/backoff exponencial em 429 e nos códigos de throttle, no espírito do `fetchMeta` (`meta-ads.ts:211`) — sem importar o rate limiter de lá, que é global da conta de anúncios. Token vai na query (`access_token=`), nunca em log.

- [ ] **Step 4: Rodar e ver passar**

Run: `pnpm --filter @loyola-x/api exec vitest run src/__tests__/whatsapp-templates.test.ts`
Esperado: PASS (3 testes).

- [ ] **Step 5: Commit**

```bash
git add packages/api/src/services/whatsapp-templates.ts packages/api/src/services/switchy.ts packages/api/src/__tests__/whatsapp-templates.test.ts
git commit -m "feat: cliente de modelos de WhatsApp e resolucao de shortlink por id [Story 50.1]"
```

---

### Task 4: A credencial da conta de WhatsApp

Tabela, CRUD e tela, no molde exato de `meta_ads_accounts`. **A migration não é aplicada nesta task** — o `DATABASE_URL` local é produção; roda depois do merge.

**Files:**
- Create: `packages/api/src/db/migrations/0192_contas_de_whatsapp.sql`
- Create: `packages/api/migrate-0192.ts` (copiar `migrate-0191.ts`, trocar arquivo e nome da tabela nas verificações)
- Modify: `packages/api/src/db/schema.ts` (depois de `metaAdsAccountProjects`, ~`:648`)
- Create: `packages/api/src/routes/whatsapp-accounts.ts`
- Modify: `packages/api/src/app.ts` (registrar ao lado de `metaAdsRoutes`)
- Create: `packages/web/lib/hooks/use-whatsapp-accounts.ts`
- Create: `packages/web/components/settings/contas-de-whatsapp.tsx`
- Modify: `packages/web/app/(app)/settings/traffic/page.tsx` (seção nova no fim)

**Interfaces:**
- Consumes: `validarContaDeWhatsapp` (Task 3), `encrypt` de `services/encryption.ts`.
- Produces: tabelas `whatsapp_accounts` (`id`, `account_name` varchar(100), `waba_id` varchar(50) único, `access_token_encrypted` text, `access_token_iv` text, `currency` varchar(3) default `'USD'`, `is_active` bool default true, `created_by` → `users.id` restrict, `created_at`, `updated_at`) e `whatsapp_account_projects` (`id`, `account_id` → cascade, `project_id` → cascade, único no par); endpoints `POST|GET /api/whatsapp/accounts`, `DELETE /api/whatsapp/accounts/:id`, `POST|DELETE /api/whatsapp/accounts/:id/projects/:projectId`; hooks `useWhatsappAccounts`, `useCreateWhatsappAccount`, `useDeleteWhatsappAccount`, `useLinkWhatsappProject`, `useUnlinkWhatsappProject`.

- [ ] **Step 1: Escrever a migration e o runner**

`CREATE TABLE IF NOT EXISTS` nas duas tabelas, `CREATE UNIQUE INDEX IF NOT EXISTS uq_whatsapp_waba_id`, `uq_whatsapp_account_project`, e índices por `account_id` e `project_id` — espelhando os de `meta_ads_accounts` em `schema.ts:604-648`. Idempotente: o runner pode rodar duas vezes.

- [ ] **Step 2: Declarar as tabelas em `schema.ts`**

`whatsappAccounts` e `whatsappAccountProjects`, idênticas em forma às de Meta Ads mais a coluna `currency`. Nenhuma FK nova em `funnels`/`funnel_stages` — a credencial não é referenciada por etapa.

- [ ] **Step 3: Implementar `packages/api/src/routes/whatsapp-accounts.ts`**

Cópia estrutural de `routes/meta-ads.ts:45-250`: `fp(...)`, 403 para `request.userRole === "guest"` em todo handler, Zod `{ accountName, wabaId, accessToken }`, `validarContaDeWhatsapp` antes de gravar (400 com a mensagem da Meta quando falha), `encrypt` do token, `currency` vindo da validação. O GET devolve `projects: [{projectId, projectName}]` por conta e **nunca** o token. Registrar em `app.ts`.

- [ ] **Step 4: Verificar que a API compila**

Run: `pnpm --filter @loyola-x/api build`
Esperado: sem erro de tipo. (O deploy roda `tsc` no pacote inteiro — erro aqui trava todo deploy de backend.)

- [ ] **Step 5: Implementar o hook e a seção de Ajustes**

`use-whatsapp-accounts.ts` espelha `lib/hooks/use-meta-ads.ts:22-80` com `queryKey: ["whatsapp-accounts"]`. `contas-de-whatsapp.tsx` é a seção: campos Nome / WABA ID / Token, lista com vínculo por projeto e `AlertDialog` de exclusão, nos mesmos componentes de `settings/traffic/page.tsx`. O campo do WABA ID traz o aviso de que ele é digitado (a conta vive na BM "Finanças em Desenho" e não aparece em listagem). A página só importa e renderiza a seção.

- [ ] **Step 6: Verificar lint e build do web**

Run: `pnpm --filter @loyola-x/web lint && pnpm --filter @loyola-x/web build`
Esperado: lint sem erro (é gate do CI, e o deploy do Vercel passa mesmo com erro de lint). No Windows o build pode sair com exit 1 por symlink — vale o "Compiled successfully" no log.

- [ ] **Step 7: Commit**

```bash
git add packages/api/src/db/migrations/0192_contas_de_whatsapp.sql packages/api/migrate-0192.ts packages/api/src/db/schema.ts packages/api/src/routes/whatsapp-accounts.ts packages/api/src/app.ts packages/web/lib/hooks/use-whatsapp-accounts.ts packages/web/components/settings/contas-de-whatsapp.tsx "packages/web/app/(app)/settings/traffic/page.tsx"
git commit -m "feat: credencial da conta de WhatsApp em Ajustes [Story 50.1]"
```

---

### Task 5: A montagem das linhas do disparo

Onde moram as cinco regras do Review Focus. Puro: recebe o que as fontes já devolveram.

**Files:**
- Create: `packages/api/src/utils/disparos-de-x1.ts`
- Test: `packages/api/src/__tests__/disparos-de-x1.test.ts`

**Interfaces:**
- Consumes: `AnaliticoDoModelo` (Task 1), `UtmDoDisparo` (Task 2), `ChaveDaEtapa` e `campanhaCasaComAEtapa` de `services/funnel-match-code.ts`.
- Produces:
  - `type VendaComTermo = { chave: string; termo: string | null; bruto: number }`
  - `type LinhaDeDisparo = { templateId: string; nome: string; botao: string | null; enviadas: number; entregues: number; lidas: number; cliques: number; cliquesUnicos: number; custo: number; custoPorClique: number | null; utmCampaign: string | null; utmTerm: string | null; semVenda: null | "sem-botao" | "fora-do-switchy" | "destino-sem-term" | "sem-planilha" | "sem-coluna-de-termo"; vendas: number | null; faturamento: number | null; custoPorVenda: number | null; termoCompartilhadoCom: number }`
  - `type DisparosDaEtapa = { linhas: LinhaDeDisparo[]; totais: { enviadas: number; custo: number; vendas: number | null; faturamento: number | null }; vazio: null | "sem-codigo" | "sem-credencial" | "sem-disparo" }`
  - `montarDisparos(p: { modelos: { id: string; name: string; botao: { texto: string; url: string } | null }[]; analitico: Map<string, AnaliticoDoModelo>; utmPorModelo: Map<string, UtmDoDisparo>; vendas: VendaComTermo[] | null; faltaColunaDeTermo: boolean; chave: ChaveDaEtapa }): DisparosDaEtapa`

Regras: o modelo entra na etapa quando `campanhaCasaComAEtapa` casa o `utm_campaign` resolvido ou, sem botão, o `name` do modelo. Modelo sem envio no período sai da tabela. A venda casa pelo `utm_term` em minúsculas e sem espaço nas pontas. O total de vendas conta `chave` distinta entre as linhas, não a soma delas.

- [ ] **Step 1: Escrever o teste que falha**

```ts
import { describe, expect, it } from "vitest";
import { montarDisparos } from "../utils/disparos-de-x1.js";
import type { ChaveDaEtapa } from "../services/funnel-match-code.js";

const CHAVE: ChaveDaEtapa = { codigo: "dgpg05", sufixo: null, origem: "etapa" };
const SEM_CODIGO: ChaveDaEtapa = { codigo: null, sufixo: null, origem: "nenhuma" };
const analitico = (over = {}) => ({
  enviadas: 100, entregues: 95, lidas: 50, cliques: 10, cliquesUnicos: 9,
  custo: 6, custoPorClique: 0.6, botoes: ["GARANTIR AGORA"], ...over,
});
const base = {
  modelos: [{ id: "T1", name: "dgpg05_imersao", botao: { texto: "GARANTIR AGORA", url: "https://links.danilogato.com.br/11olL" } }],
  analitico: new Map([["T1", analitico()]]),
  utmPorModelo: new Map([["T1", { estado: "ok" as const, campaign: "dgpg05", term: "alunos-antigos" }]]),
  vendas: [{ chave: "TX1|Curso", termo: "alunos-antigos", bruto: 297 }],
  faltaColunaDeTermo: false,
  chave: CHAVE,
};

describe("montarDisparos", () => {
  it("casa a venda pelo utm_term e deriva custo por venda", () => {
    const r = montarDisparos(base);
    expect(r.linhas[0]).toMatchObject({ vendas: 1, faturamento: 297, custoPorVenda: 6 });
    expect(r.totais).toMatchObject({ enviadas: 100, vendas: 1, faturamento: 297 });
  });

  // Review Focus 1 — sem código, a aba não mostra o acervo da conta.
  it("etapa sem código não devolve linha nenhuma", () => {
    const r = montarDisparos({ ...base, chave: SEM_CODIGO });
    expect(r.linhas).toEqual([]);
    expect(r.vazio).toBe("sem-codigo");
  });

  it("modelo de outra campanha fica fora", () => {
    const r = montarDisparos({
      ...base,
      modelos: [{ id: "T1", name: "bbe_pr2_aviso", botao: null }],
      utmPorModelo: new Map([["T1", { estado: "sem-botao" as const }]]),
    });
    expect(r.linhas).toEqual([]);
    expect(r.vazio).toBe("sem-disparo");
  });

  it("sem botão, casa pelo nome do modelo e não mente venda", () => {
    const r = montarDisparos({
      ...base,
      modelos: [{ id: "T1", name: "dgpg05_aviso", botao: null }],
      utmPorModelo: new Map([["T1", { estado: "sem-botao" as const }]]),
    });
    // Review Focus 3 — "—", não 0.
    expect(r.linhas[0]).toMatchObject({ vendas: null, faturamento: null, custoPorVenda: null, semVenda: "sem-botao" });
    expect(r.linhas[0].custo).toBe(6);
  });

  // Review Focus 4 — termo compartilhado: repete a linha, marca, e o total conta uma vez.
  it("dois disparos no mesmo termo repetem a venda e o total conta uma", () => {
    const r = montarDisparos({
      ...base,
      modelos: [
        { id: "T1", name: "dgpg05_a", botao: { texto: "B", url: "u1" } },
        { id: "T2", name: "dgpg05_b", botao: { texto: "B", url: "u2" } },
      ],
      analitico: new Map([["T1", analitico()], ["T2", analitico({ custo: 4 })]]),
      utmPorModelo: new Map([
        ["T1", { estado: "ok" as const, campaign: "dgpg05", term: "alunos-antigos" }],
        ["T2", { estado: "ok" as const, campaign: "dgpg05", term: "alunos-antigos" }],
      ]),
    });
    expect(r.linhas.map((l) => l.vendas)).toEqual([1, 1]);
    expect(r.linhas.map((l) => l.termoCompartilhadoCom)).toEqual([2, 2]);
    expect(r.totais.vendas).toBe(1);
    expect(r.totais.faturamento).toBe(297);
  });

  // Review Focus 5 — sem planilha não é tabela de zeros.
  it("sem planilha de vendas, toda linha diz por quê", () => {
    const r = montarDisparos({ ...base, vendas: null });
    expect(r.linhas[0]).toMatchObject({ vendas: null, semVenda: "sem-planilha" });
    expect(r.totais.vendas).toBeNull();
  });

  it("planilha sem coluna de termo é outro motivo", () => {
    const r = montarDisparos({ ...base, vendas: [], faltaColunaDeTermo: true });
    expect(r.linhas[0].semVenda).toBe("sem-coluna-de-termo");
  });

  it("modelo sem envio no período sai da tabela", () => {
    const r = montarDisparos({ ...base, analitico: new Map([["T1", analitico({ enviadas: 0 })]]) });
    expect(r.linhas).toEqual([]);
  });

  it("casa o termo ignorando caixa e espaço", () => {
    const r = montarDisparos({ ...base, vendas: [{ chave: "TX1|C", termo: " Alunos-Antigos ", bruto: 10 }] });
    expect(r.linhas[0].vendas).toBe(1);
  });

  it("destino sem utm_term entra na tabela sem venda", () => {
    const r = montarDisparos({
      ...base,
      utmPorModelo: new Map([["T1", { estado: "destino-sem-term" as const }]]),
    });
    expect(r.linhas[0]).toMatchObject({ vendas: null, semVenda: "destino-sem-term" });
  });
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `pnpm --filter @loyola-x/api exec vitest run src/__tests__/disparos-de-x1.test.ts`
Esperado: FAIL — módulo não encontrado.

- [ ] **Step 3: Implementar `montarDisparos` em `packages/api/src/utils/disparos-de-x1.ts`**

Ordena as linhas por `custo` desc, empate por `enviadas` desc. Um modelo cujo `utmPorModelo` não é `ok` e cujo `name` não casa a chave não entra.

- [ ] **Step 4: Rodar e ver passar**

Run: `pnpm --filter @loyola-x/api exec vitest run src/__tests__/disparos-de-x1.test.ts`
Esperado: PASS (10 testes).

- [ ] **Step 5: Commit**

```bash
git add packages/api/src/utils/disparos-de-x1.ts packages/api/src/__tests__/disparos-de-x1.test.ts
git commit -m "feat: montagem das linhas de disparo de X1 [Story 50.3]"
```

---

### Task 6: O endpoint da etapa

Junta as fontes, guarda 2 h, serve o velho quando a Meta cai.

**Files:**
- Create: `packages/api/src/routes/stage-x1.ts`
- Modify: `packages/api/src/app.ts` (registrar)
- Test: `packages/api/src/__tests__/stage-x1.test.ts`

**Interfaces:**
- Consumes: `contaDeWhatsappDoProjeto`, `listarModelos`, `analiticoDeModelos` (Task 3); `idDoShortlink`, `utmDoDestino` (Task 2); `montarDisparos` (Task 5); `fetchSwitchyLinksPorIds` (Task 3); `codigoDaEtapa` e `resolveStagePhaseSuffix`; `readSheetData` de `services/google-sheets.ts`; `recortarLinhasPelaJanela` e `businessToday`; `chaveDaVenda` de `services/vendas-novas.ts`.
- Produces: `GET /api/funnels/:funnelId/stages/:stageId/x1?days=30&refresh=0` devolvendo `DisparosDaEtapa` mais `{ moeda: "USD", computedAt, doCache }`; `X1_SCOPE = "x1"`, `VERSAO_DO_CACHE_X1` e `chaveDoCacheDeX1(stageId, days)`.

Guest não precisa de allowlist: `/api/funnels/` já passa por `algumEscopoPermite` no `middleware/guest-guard.ts:90`.

- [ ] **Step 1: Escrever o teste da chave de cache**

```ts
import { describe, expect, it } from "vitest";
import { VERSAO_DO_CACHE_X1, chaveDoCacheDeX1 } from "../routes/stage-x1.js";

describe("chaveDoCacheDeX1", () => {
  // Mesma forma da chave de creative-performance: a etapa inteira sai por prefixo.
  it("carrega etapa, janela e versão", () => {
    expect(chaveDoCacheDeX1("abc", 30)).toBe(`abc:30:${VERSAO_DO_CACHE_X1}`);
  });
  it("janelas diferentes não se sobrescrevem", () => {
    expect(chaveDoCacheDeX1("abc", 7)).not.toBe(chaveDoCacheDeX1("abc", 30));
  });
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `pnpm --filter @loyola-x/api exec vitest run src/__tests__/stage-x1.test.ts`
Esperado: FAIL — módulo não encontrado.

- [ ] **Step 3: Implementar `packages/api/src/routes/stage-x1.ts`**

Esqueleto de `routes/stage-creative-performance.ts:303-330`: Zod em params e query (`days` 1–60 default 30 — a janela medida; `refresh` opcional), lê o cache antes (TTL 2 h, `VERSAO_DO_CACHE_X1 = "v1"`), e no `catch` serve o cache velho em vez de erro. Dentro:

1. valida a etapa dentro do funil e pega `projectId`, `matchCode`, `stageType`, `name`;
2. `chave = codigoDaEtapa(funnel, { matchCode }, resolveStagePhaseSuffix(...))` — sem código, responde `vazio: "sem-codigo"` sem chamar a Meta;
3. `contaDeWhatsappDoProjeto` — sem conta, `vazio: "sem-credencial"`, também sem chamar nada;
4. `listarModelos`, depois `analiticoDeModelos` só dos modelos que existem;
5. os botões viram ids de shortlink (`idDoShortlink`); uma `fetchSwitchyLinksPorIds` resolve todos; o destino vira `UtmDoDisparo` com os três estados distintos (`fora-do-switchy` quando o botão não é do encurtador, `destino-sem-term` quando o destino não tem `utm_term`);
6. a planilha de vendas da etapa (todas as linhas de `stage_sales_spreadsheets` da etapa, `Promise.allSettled` como em `creative-performance:508`): o termo sai de `columnMapping.utm_term` e, quando não mapeado, do mesmo matcher de cabeçalho do `sales-daily-sync.ts:71` (`utm_term`, `utm term`, `t=`, `termo`); `faltaColunaDeTermo` quando nenhuma das duas acha; linhas recortadas pela janela e chaveadas por `chaveDaVenda`;
7. `montarDisparos`, grava no cache, responde.

`SWITCHY_API_TOKEN` ausente → `utmPorModelo` vazio (todo modelo cai em `fora-do-switchy`), nunca erro 500.

- [ ] **Step 4: Rodar teste e build**

Run: `pnpm --filter @loyola-x/api exec vitest run src/__tests__/stage-x1.test.ts && pnpm --filter @loyola-x/api build`
Esperado: PASS (2 testes) e build sem erro de tipo.

- [ ] **Step 5: Commit**

```bash
git add packages/api/src/routes/stage-x1.ts packages/api/src/app.ts packages/api/src/__tests__/stage-x1.test.ts
git commit -m "feat: endpoint de disparos de X1 da etapa [Story 50.3]"
```

---

### Task 7: A aba X1 na etapa

**Files:**
- Modify: `packages/web/lib/utils/menu-de-abas.ts`
- Modify: `packages/web/lib/utils/menu-de-abas.test.ts`
- Create: `packages/web/lib/hooks/use-disparos-de-x1.ts`
- Create: `packages/web/components/funnels/x1-disparos-table.tsx`
- Modify: `packages/web/app/(app)/projects/[id]/funnels/[funnelId]/stages/[stageId]/page.tsx`

**Interfaces:**
- Consumes: a resposta da Task 6.
- Produces: aba de primeiro nível `value: "x1"`, label "X1", ícone `MessageCircle`; `useDisparosDeX1({ funnelId, stageId, days })`; `<X1DisparosTable funnelId stageId days />`.

Grupo próprio no primeiro nível, depois de YouTube Ads: é um canal pago com dashboard próprio, como os outros dois, e não uma fonte de dados.

- [ ] **Step 1: Escrever o teste que falha**

```ts
// no describe de montarMenuDeAbas que já existe em menu-de-abas.test.ts
it("X1 é aba de primeiro nível em toda etapa", () => {
  const menu = montarMenuDeAbas({ funnelType: "launch", ehCaptacaoPagaStage: true, familiaCadeiaCac: "paga" });
  const x1 = menu.find((g) => g.id === "x1");
  expect(x1?.proprio?.value).toBe("x1");
  expect(x1?.filhos).toEqual([]);
});

it("X1 sobrevive à etapa sem Inácio", () => {
  const menu = montarMenuDeAbas({ funnelType: "perpetual", ehCaptacaoPagaStage: false, familiaCadeiaCac: null });
  expect(menu.some((g) => g.id === "x1")).toBe(true);
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `pnpm --filter @loyola-x/web exec vitest run lib/utils/menu-de-abas.test.ts`
Esperado: FAIL — `x1` não está no menu.

- [ ] **Step 3: Acrescentar o grupo X1 em `menu-de-abas.ts`**

Um `const X1: ItemDeAba` e um grupo `{ id: "x1", proprio: X1, filhos: [] }` logo depois do de `youtube-ads`.

- [ ] **Step 4: Rodar e ver passar**

Run: `pnpm --filter @loyola-x/web exec vitest run lib/utils/menu-de-abas.test.ts`
Esperado: PASS.

- [ ] **Step 5: Implementar o hook e a tabela**

`use-disparos-de-x1.ts` no padrão de `useStageCreativePerformance`: `useApiClient` (nunca `fetch` cru — a Vercel bloqueia), `queryKey: ["disparos-x1", funnelId, stageId, days]`. Tipos inline, sem importar valor de `@loyola-x/shared` (quebra o build do web).

`x1-disparos-table.tsx`: uma linha por disparo, colunas Disparo · Enviadas · Entregues · Lidas · Cliques (únicos entre parênteses) · Custo (US$) · Custo/clique · Vendas · Faturamento, com entrega/leitura/CTR sobre entregues como derivados. `vendas: null` renderiza "—" com o motivo no `title`, nunca 0. `termoCompartilhadoCom > 1` põe o selo "termo compartilhado com N disparos" na linha. Rodapé com os totais, avisando que a venda é contada uma vez. Os quatro `vazio` têm texto próprio dizendo o que falta.

- [ ] **Step 6: Pendurar a aba na página**

`<TabsContent value="x1" className="mt-6">` com a tabela, ao lado dos outros em `page.tsx:920-960`.

- [ ] **Step 7: Verificar lint e build**

Run: `pnpm --filter @loyola-x/web lint && pnpm --filter @loyola-x/web build`
Esperado: lint sem erro; "Compiled successfully" no log.

- [ ] **Step 8: Commit**

```bash
git add packages/web/lib/utils/menu-de-abas.ts packages/web/lib/utils/menu-de-abas.test.ts packages/web/lib/hooks/use-disparos-de-x1.ts packages/web/components/funnels/x1-disparos-table.tsx "packages/web/app/(app)/projects/[id]/funnels/[funnelId]/stages/[stageId]/page.tsx"
git commit -m "feat: aba X1 na etapa do funil [Story 50.3]"
```

---

## Depois do merge

1. `pnpm --filter @loyola-x/api exec tsx migrate-0192.ts` — guardar o antes→depois que o runner imprime.
2. Cadastrar a conta em Ajustes → Tráfego: nome `Awsales <> Danilo Gato`, WABA `2048137009373688`, token do usuário do sistema DG. Vincular ao projeto do Danilo.
3. Conferir a aba numa etapa com código `dgpg05` contra o número medido: 14/10/2026, `dgpg05_imersao_anteriores`, 1.957 enviadas, 1.888 entregues, 672 lidas, 72 cliques (68 únicos), US$ 117,79.
4. P3 — gerar um token novo e aposentar o que passou pelo chat em 03/12/2026.
