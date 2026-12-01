-- ============================================================================
-- 0188 — quais caminhos do domínio pertencem a ESTA campanha
-- ============================================================================
--
-- O GTM é do domínio inteiro, não da campanha. A tag entra numa conta de GTM
-- que já serve todas as LPs do expert, e o acionador é "todas as páginas" —
-- porque pedir pro expert configurar um acionador por campanha é pedir pra dar
-- errado. Resultado da primeira instalação real: o funil `dg-pg06-dez-26`
-- recebeu `/dg-pg-l01-bf26-downsell-a`, `/cpf-lista-de-espera` e `/render`, que
-- são de outras campanhas do mesmo domínio.
--
-- Esta coluna é a resposta: a lista de pedaços de caminho que são desta
-- campanha. Lista VAZIA é modo descoberta — mostra tudo que chega, que é como
-- se descobre quais caminhos existem (foi exatamente assim que os três acima
-- apareceram). Com a lista preenchida, a tela passa a mostrar só o que casa.
--
-- ## Por que não reusei `funnel_stages.ga4_page_filter`
--
-- Ele responde outra pergunta: "qual página é DESTA ETAPA", e é consumido pela
-- aba Analytics para montar o filtro do GA4. São granularidades diferentes (a
-- etapa, não a campanha) e mexer nele aqui mudaria calado o que a aba Analytics
-- mostra. Os dois convivem: esta coluna decide o que entra na conta, o
-- `ga4_page_filter` continua decidindo de qual etapa é cada página.
--
-- ## Por que filtrar na LEITURA e não descartar na entrada
--
-- Descartar é irreversível: um pedaço de caminho mal digitado jogaria fora
-- tráfego real sem deixar rastro, e o sintoma seria painel vazio — o mesmo modo
-- de falha calado que o snippet em http acabou de causar. Filtrando na leitura,
-- errar a seleção não custa dado nenhum. Se um dia o volume de páginas alheias
-- doer no armazenamento, descartar na entrada entra depois, de forma aditiva.
-- ============================================================================

ALTER TABLE "funnels"
  ADD COLUMN IF NOT EXISTS "tracking_paths" jsonb NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN "funnels"."tracking_paths" IS
  'Pedaços de caminho desta campanha, para o tracking próprio. Vazio = mostra tudo que chega (modo descoberta). Casa por substring, igual à resolução de etapa.';
