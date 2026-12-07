# EPIC 50 — Disparos de X1: o WhatsApp pago dentro do funil

**Status:** Entregue em 07/12/2026 (PR #1115, migration 0192 aplicada). Falta só
cadastrar a credencial em Ajustes → Tráfego — ver Pré-condições.
**Origem:** pedido do Lucas em 2026-12-03: "levar pro Loyola X todos os disparos de X1 que saí, com quantos foi enviado, custo, quantos clicou, até quantos comprou por ele, o nome do disparo — vai bater com o utm_term na compra".
**Owner:** @sm (stories) → @po (validação) → @dev (implementação) → @qa (gate)
**Onde na UI:** aba nova **X1** dentro de cada etapa do funil, ao lado de Criativos (decisão do Lucas em 2026-12-03).

---

## Objetivo

O disparo de X1 é hoje o único canal pago que não existe no Loyola X. Ele sai pelo
WhatsApp, custa dinheiro de verdade (US$ 117,79 num único disparo medido em
14/10/2026) e ninguém consegue dizer no painel quanto ele vendeu. Este epic põe o
disparo na mesma mesa do criativo pago: nome, enviadas, custo, cliques e vendas,
na etapa do funil a que ele pertence.

## O que é

Uma aba por etapa, uma linha por disparo no período escolhido:

| Coluna | De onde vem |
|---|---|
| Disparo | nome do modelo de mensagem (`dgpg05_imersao_anteriores`) |
| Enviadas / Entregues / Lidas | `template_analytics` da conta de WhatsApp |
| Cliques (e cliques únicos) | `template_analytics`, por botão, com o texto do botão |
| Custo (US$) | `template_analytics` → `cost.amount_spent` |
| Custo por clique | `cost.cost_per_url_button_click` (o Meta já devolve pronto) |
| Vendas / Faturamento | linhas da planilha de vendas cujo `utm_term` é o do link do disparo |

Derivados que saem de graça e entram: taxa de entrega, taxa de leitura, CTR sobre
entregues, custo por venda.

## As três fontes — medidas em produção em 2026-12-03

**1. Conta de WhatsApp (Meta Graph API).** `Awsales <> Danilo Gato`, id
`2048137009373688`, número +55 31 93618-2511, moeda **USD**, 98 modelos
aprovados. Token do usuário do sistema **DG** (app "Danilo Gato - APIOFICIAL"),
escopos `whatsapp_business_management` + `whatsapp_business_messaging`, sem
expiração.

`GET /{waba}/template_analytics?granularity=DAILY&metric_types=["SENT","DELIVERED","READ","CLICKED","COST"]&template_ids=[…]`
devolve, por modelo e por dia, exatamente o que a tabela precisa. Resposta real de
14/10/2026 para `dgpg05_imersao_anteriores`: 1.957 enviadas, 1.888 entregues, 672
lidas, 72 cliques (68 únicos) no botão "GARANTIR AGORA", US$ 117,79 gastos, US$
0,06 por entrega, US$ 1,64 por clique.

Medido: 10 `template_ids` por chamada e janela de 60 dias respondem. O limite
exato de ids e de janela não foi medido — a story 50.1 mede antes de fixar o lote.
`conversation_analytics` **não existe mais** (o Meta responde "no longer
available"); custo agregado por categoria, se um dia for preciso, vem de
`pricing_analytics`.

**2. O link do botão (Switchy).** O utm **não** está no modelo: o botão aponta
para o encurtador. Dos 98 modelos, **35 têm botão de URL** e **nenhum** carrega
utm na URL visível. O destino está no Switchy, cuja integração já existe
read-only no repo (`fetchSwitchyLinks`, token global `SWITCHY_API_TOKEN`), e o
domínio `links.danilogato.com.br` está na conta. Consulta real:

```
links(where: { id: { _eq: "11olL" } }) →
  url: https://lps.danilogato.com.br/dg-pg05-vendas-a/?utm_campaign=dgpg05
       &utm_medium=x1&utm_source=whatsapp&utm_term=alunos-antigos&utm_content=org
```

Daí saem as três chaves do disparo: `utm_campaign` (o funil), `utm_term` (o
público) e `utm_medium=x1` (a marca do canal, que o `classifyCanal` já lê como
WhatsApp).

**3. A venda.** A planilha de vendas já é lida com `utm_term` — o
`stage_sales_spreadsheets.column_mapping` aceita o campo e o `sales-daily-sync`
ainda detecta o cabeçalho sozinho (`utm_term`, `utm term`, `t=`, `termo`). Nada
de novo é preciso aqui.

## Regras de casamento

**Disparo ↔ etapa.** Pelo `match_code` da etapa (o mesmo mecanismo que já recorta
campanhas da Meta, migration 0169), aplicado como substring minúscula ao
`utm_campaign` do link resolvido e, quando o modelo não tem botão, ao nome do
modelo. Etapa sem `match_code` mostra a aba vazia com o aviso de que falta o
código — nunca o acervo inteiro da conta.

**Disparo ↔ venda.** Pelo `utm_term` do link resolvido, comparado ao `utm_term` da
linha de venda, dentro da janela da etapa.

**O furo que fica explícito.** `utm_term` é o **público** (`alunos-antigos`), não o
disparo. Dois disparos para o mesmo público dividem o termo, e a venda não
distingue qual dos dois a trouxe. A tabela repete o número nas duas linhas e marca
"termo compartilhado com N disparos" — porque dividir no chute é inventar dado, e
somar a coluna sem o aviso seria contar a mesma venda duas vezes. O total da
tabela conta cada venda **uma vez** (distinta por chave de venda), não a soma das
linhas.

## O que este epic NÃO é

- Não dispara nada. O token tem `whatsapp_business_messaging`, e o sistema não vai
  usar: o envio continua onde está.
- Não cria nem edita modelo de mensagem.
- Não resolve os 63 modelos sem botão de URL (eles aparecem com enviadas, custo e
  cliques, e sem venda — a coluna fica "—", não zero).
- Não converte moeda por conta própria (ver pré-condição P2).
- Não toca na aba Criativos nem no cálculo de faturamento da etapa.

## Pré-condições

| # | O que | Quem | Estado |
|---|---|---|---|
| P1 | Token de WhatsApp guardado no Loyola X como credencial própria (ele não tem `ads_read`; não substitui o token de anúncios do DG) | @dev na 50.1 | **feita** — tabela `whatsapp_accounts` + tela; a conta ainda precisa ser cadastrada pelo Lucas |
| P2 | Câmbio USD→BRL: campo único nos Ajustes do projeto | decisão do Lucas | **não feita, por decisão** — a tabela saiu em US$, com custo por venda em US$ e faturamento em R$, rotulados e sem soma entre moedas |
| P3 | O token atual passou pelo chat em 2026-12-03 — gerar outro e aposentar esse depois que a 50.1 estiver no ar | Lucas | aberta |

## Stories

**50.1 — A credencial e a leitura da conta de WhatsApp.** Tabela
`whatsapp_accounts` (nome, waba_id, token cifrado + iv, moeda, ativo) com vínculo
por projeto no mesmo molde de `meta_ads_accounts`; tela em Ajustes; serviço
`whatsapp-templates.ts` com `listarModelos` e `analiticoDeModelos` (lote medido,
retry e backoff iguais aos do `meta-ads.ts`); cache no `public_metrics_cache` com
chave versionada.

**50.2 — Do botão ao utm.** Resolver o botão de URL de cada modelo em
`{utm_campaign, utm_term, utm_medium}` via Switchy, por id e domínio do shortlink;
cache próprio (o destino muda pouco e a conta tem milhares de links); modelo sem
botão, link fora do Switchy ou destino sem `utm_term` são três estados distintos
na resposta, não um `null` só.

**50.3 — A aba X1 na etapa.** Endpoint
`GET /api/funnels/:funnelId/stages/:stageId/x1` juntando as três fontes, e a aba
na etapa com a tabela, o aviso de termo compartilhado e o estado vazio que explica
o que falta (código da etapa, credencial ou modelo sem botão).

## Riscos conhecidos

1. **Um disparo, vários dias.** O modelo é reenviado; a linha soma o período. Quem
   quiser o dia do envio precisa do recorte da janela — não há abertura por dia
   nesta versão (decisão do Lucas: uma linha por disparo no período).
2. **Cliques do Meta ≠ cliques do Switchy.** O Meta conta clique no botão; o
   Switchy conta clique no link. Medi `11olL` com 1 clique no Switchy enquanto o
   Meta reportava 72 no modelo equivalente. A tabela usa **o número do Meta** e
   ignora o do Switchy, para não exibir duas verdades na mesma linha.
3. **`/me/assigned_whatsapp_business_accounts` volta vazio** mesmo com o ativo
   atribuído: a conta está em outra BM (`372302800255461`, "Finanças em Desenho")
   e o acesso funciona batendo no id direto. Logo, o `waba_id` é **digitado** na
   credencial, não descoberto — a 50.1 não pode depender de listagem.
