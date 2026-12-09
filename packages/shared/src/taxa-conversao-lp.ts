/**
 * Taxa de conversão da LP — Story 18.91.
 *
 * Duas taxas, uma definição para todas as telas (Dados diários, Funil de
 * Conversão, Testes de LPs e o Perpétuo). Nenhuma tela calcula a sua: todas
 * chamam estas funções, e a regra só muda aqui.
 *
 * - **Mídia Paga** = resultado pago ÷ LP View do Meta × 100. O resultado é o
 *   lead pago (Gratuita), o ingresso único pago (Captação Paga) ou a venda
 *   atribuída a anúncio (Perpétuo).
 * - **Consolidada** = resultado total ÷ usuários únicos na LP × 100. Os usuários
 *   vêm do GA4 (`totalUsers`) ou do Plausible (visitantes), recortados pelo
 *   filtro de página da etapa.
 *
 * Módulo folha (sem imports): o web importa `@loyola-x/shared/src/taxa-conversao-lp`
 * sem puxar o resto do pacote para o bundle.
 */

/** Mídia Paga: resultado pago ÷ LP View × 100. Sem LP View não há taxa (`null` → "—"). */
export function txConvMidiaPaga(resultadoPago: number, lpViews: number): number | null {
  if (!(lpViews > 0)) return null;
  return (resultadoPago / lpViews) * 100;
}

/**
 * Por que a Consolidada não tem número.
 *
 * - `sem_fonte`: o projeto não tem GA4 nem Plausible.
 * - `erro`: a consulta à fonte falhou.
 * - `sem_filtro`: a etapa não tem a página configurada (P16: não usa o site inteiro).
 * - `pendente`: a leitura de visitas por dia e por LP ainda não está ligada
 *   (Story 18.91, fatia A: as fontes estavam fora em 20/10/2026). Desde a
 *   Story 18.108 só vale para as telas que ainda não leem as visitas
 *   (Testes de LPs e Perpétuo).
 * - `ga4_pendente` (Story 18.108): o projeto só tem GA4, e a Consolidada do
 *   lançamento por enquanto lê só o Plausible.
 * - `api_atras` (Story 18.108): a API não tem a rota das visitas (deploy em
 *   ciclo diferente do painel).
 * - `fora_do_site` (Story 18.110): a LP está num domínio que o Plausible do
 *   projeto não mede.
 * - `sem_url` (Story 18.110): a linha não é uma página (modo rótulo, LP ×
 *   temperatura, ou a linha "Sem link resolvido").
 * - `filtro_sem_visitas` (Story 18.110): Hot/Cold ou Vídeo/Estático ligado — as
 *   visitas do Plausible não se separam assim, e o número misturaria a base
 *   filtrada com o denominador inteiro.
 */
export type MotivoSemConsolidada =
  | "sem_fonte"
  | "erro"
  | "sem_filtro"
  | "pendente"
  | "ga4_pendente"
  | "api_atras"
  | "sem_vendas"
  | "fora_do_site"
  | "sem_url"
  | "filtro_sem_visitas";

export const MENSAGEM_SEM_CONSOLIDADA: Record<MotivoSemConsolidada, string> = {
  sem_fonte: "Sem GA4 nem Plausible neste projeto — não há como contar as visitas da LP.",
  erro: "A consulta das visitas da LP falhou. Veja a aba Analytics da etapa.",
  sem_filtro: "Configure a página da etapa na aba Analytics para contar as visitas da LP.",
  pendente:
    "Ainda sem as visitas da LP: a leitura por dia e por LP (GA4/Plausible) entra na próxima etapa da Story 18.91.",
  ga4_pendente: "Este projeto usa o GA4, e a Consolidada por enquanto lê só o Plausible.",
  api_atras:
    "A API ainda não lê as visitas da LP — provavelmente está atrás do painel. Veja o aviso de versão no topo.",
  // Story 18.108 (gate REQ-001): na Captação Paga o resultado são os ingressos
  // únicos, que vêm da planilha de vendas da etapa. Sem ela não há numerador.
  sem_vendas:
    "Na Captação Paga a Consolidada conta os ingressos únicos, e esta etapa não tem vendas lidas (veja a planilha de vendas da etapa).",
  // Story 18.110 — a Consolidada por LP na tabela "Desempenho de Testes de LPs".
  // O texto com o host e o domínio vem no `detalhe` (ver `mensagemDaConsolidada`).
  fora_do_site: "Esta LP está em outro domínio, e o Plausible do projeto mede só o domínio dele.",
  sem_url: "A linha é LP × temperatura, e as visitas do Plausible são por página. Use o modo URL.",
  filtro_sem_visitas:
    "As visitas da LP não se separam por Hot/Cold nem pelo formato do criativo. Volte para Todos para ver a Consolidada.",
};

/** Consolidada: resultado total ÷ usuários únicos na LP × 100, ou o motivo de não haver. */
export type TxConvConsolidada =
  | { valor: number | null; motivo?: undefined }
  /**
   * `detalhe` (Story 18.108) substitui o texto fixo do motivo quando há mais a
   * dizer: a mensagem do Plausible no `erro`, as datas quando a janela não bate.
   */
  | { valor: null; motivo: MotivoSemConsolidada; detalhe?: string };

/** O texto do tooltip de uma Consolidada sem número (`undefined` quando há número). */
export function mensagemDaConsolidada(taxa: TxConvConsolidada): string | undefined {
  if (!taxa.motivo) return undefined;
  return taxa.detalhe ?? MENSAGEM_SEM_CONSOLIDADA[taxa.motivo];
}

/**
 * Consolidada a partir dos usuários únicos — ou do motivo de não haver.
 *
 * Os usuários únicos de um período NÃO são a soma dos dias (a mesma pessoa em
 * dois dias conta uma vez): quem chama passa o número consultado para o
 * período inteiro, nunca a soma das linhas.
 */
export function txConvConsolidada(
  resultadoTotal: number,
  usuarios: number | { motivo: MotivoSemConsolidada; detalhe?: string },
): TxConvConsolidada {
  if (typeof usuarios !== "number") {
    return usuarios.detalhe
      ? { valor: null, motivo: usuarios.motivo, detalhe: usuarios.detalhe }
      : { valor: null, motivo: usuarios.motivo };
  }
  if (!(usuarios > 0)) return { valor: null };
  return { valor: (resultadoTotal / usuarios) * 100 };
}

/** Texto das fórmulas, para os tooltips das telas. */
export const FORMULA_TX_CONV = {
  midiaPagaLeads: "Tx Conv. Mídia Paga = leads pagos ÷ LP View do Meta × 100.",
  midiaPagaIngressos: "Tx Conv. Mídia Paga = ingressos únicos pagos ÷ LP View do Meta × 100.",
  midiaPagaVendas: "Tx Conv. Mídia Paga = vendas atribuídas a anúncio ÷ LP View do Meta × 100.",
  // Story 18.108 (AC7): na Dados diários do lançamento o denominador é o Plausible.
  consolidadaLeads:
    "Tx Conv. Consolidada = leads totais (pagos + orgânicos + sem rastreio, e-mail único) ÷ visitantes únicos que viram a página da LP (Plausible) × 100. O dia das visitas é o do fuso do site no Plausible; o Total usa os visitantes do período, não a soma dos dias.",
  consolidadaIngressos:
    "Tx Conv. Consolidada = ingressos únicos (todas as origens) ÷ visitantes únicos que viram a página da LP (Plausible) × 100. O dia das visitas é o do fuso do site no Plausible; o Total usa os visitantes do período, não a soma dos dias.",
  consolidadaVendas:
    "Tx Conv. Consolidada = compradores únicos ÷ usuários únicos na LP (GA4/Plausible) × 100.",
} as const;
