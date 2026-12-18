/**
 * Story 18.104 — a venda da Captação chega ao anúncio (e daí à LP) pelo `co=`
 * (utm_content) da própria venda. A regra é a da 18.49/18.50/18.83, tirada da
 * rota `stage-creative-performance.ts` para ser testada e para rodar com ou
 * sem planilha de leads (AC8). O que esta story acrescenta:
 *
 * - **O estado da atribuição (AC3):** a tabela de LPs mostrava 0 tanto para
 *   "a LP não vendeu" quanto para "a atribuição nem rodou". O estado diz qual.
 * - **Quantas ficaram de fora (AC4, AC5):** vendas sem valor positivo (a regra
 *   da 18.49 segue: não contam) e vendas sem anúncio da etapa (sem `co=`,
 *   orgânico, recuperação). Só aparecem no tooltip do Total.
 */
import { parseValorPlanilha } from "@loyola-x/shared";
import { utmContentEfetivo } from "./utm-value.js";

/**
 * Por que a atribuição por LP rodou ou não. `ok` = rodou: um 0 na LP é zero.
 * Os outros três fazem a tabela mostrar "—" com o motivo.
 */
export type EstadoDasVendasPorLp =
  | "ok"
  | "sem_planilha"
  | "sem_coluna_utm_content"
  | "falha_leitura";

/** O campo `vendasPorLp` da resposta (contrato 65). */
export interface VendasPorLpDaEtapa {
  estado: EstadoDasVendasPorLp;
  /** Vendas da janela com valor vazio, zero ou ilegível (regra da 18.49: fora). */
  semValor: number;
  /** Vendas da janela com valor que não chegam a anúncio da etapa. */
  semAnuncio: number;
}

export interface IndicesDaVenda {
  utmContent: number;
  email: number;
  bruto: number;
  liquido: number;
  tx: number;
}

export interface VendasAtribuidas {
  /** `ad_id` → vendas (dedupadas) e faturamento, só anúncios da etapa. */
  porAnuncio: Map<string, { vendas: number; faturamento: number }>;
  semValor: number;
  semAnuncio: number;
}

/** O estado antes de olhar as linhas: planilha, leitura e coluna `utm_content`. */
export function estadoDaAtribuicao(entrada: {
  temPlanilha: boolean;
  leu: boolean;
  indiceUtmContent: number;
}): EstadoDasVendasPorLp {
  if (!entrada.temPlanilha) return "sem_planilha";
  if (!entrada.leu) return "falha_leitura";
  if (entrada.indiceUtmContent === -1) return "sem_coluna_utm_content";
  return "ok";
}

/**
 * A venda vai para o anúncio do seu `co=`, se ele for da etapa.
 *
 * Igual à rota antes desta story: dedup por `transactionId` (preferido) ou
 * e-mail; recompra acumula valor e fica no ÚLTIMO anúncio (18.48); venda sem
 * chave de dedup entra direto; valor = bruto, senão líquido; valor ≤ 0 fica
 * fora. As contagens de fora são por chave de dedup (a mesma pessoa/pedido
 * conta uma vez) e não contam quem também teve venda atribuída.
 */
export function atribuirVendasAosAnuncios(
  linhas: readonly (readonly string[])[],
  idx: IndicesDaVenda,
  anuncioDaEtapa: (adId: string) => boolean,
): VendasAtribuidas {
  const porAnuncio = new Map<string, { vendas: number; faturamento: number }>();
  const dedup = new Map<string, { adId: string; value: number }>();
  const atribuir = (adId: string, value: number): boolean => {
    if (!anuncioDaEtapa(adId)) return false;
    const atual = porAnuncio.get(adId) ?? { vendas: 0, faturamento: 0 };
    atual.vendas += 1;
    atual.faturamento += value;
    porAnuncio.set(adId, atual);
    return true;
  };

  const chavesSemValor = new Set<string>();
  const chavesSemAnuncio = new Set<string>();
  const chavesAtribuidas = new Set<string>();
  const celula = (row: readonly string[], i: number) => (i !== -1 ? (row[i] ?? "") : "");

  linhas.forEach((row, n) => {
    const bruto = idx.bruto !== -1 ? parseValorPlanilha(row[idx.bruto]) : 0;
    const liquido = idx.liquido !== -1 ? parseValorPlanilha(row[idx.liquido]) : 0;
    const value = bruto > 0 ? bruto : liquido;
    const email = celula(row, idx.email).trim().toLowerCase();
    const txId = celula(row, idx.tx).trim();
    const chave = txId ? `tx|${txId}` : email ? `email|${email}` : null;
    const chaveDaContagem = chave ?? `linha|${n}`;

    const adId = utmContentEfetivo(celula(row, idx.utmContent));
    if (value <= 0) {
      chavesSemValor.add(chaveDaContagem);
      return;
    }
    if (!adId) {
      chavesSemAnuncio.add(chaveDaContagem);
      return;
    }
    if (!chave) {
      // sem chave de dedup → atribui direto (não há como deduplicar)
      if (atribuir(adId, value)) chavesAtribuidas.add(chaveDaContagem);
      else chavesSemAnuncio.add(chaveDaContagem);
      return;
    }
    const existente = dedup.get(chave);
    if (existente) {
      existente.value += value; // recompra: acumula no mesmo registro
      existente.adId = adId; // last-write do anúncio (18.48)
    } else {
      dedup.set(chave, { adId, value });
    }
  });

  for (const [chave, { adId, value }] of dedup) {
    if (atribuir(adId, value)) chavesAtribuidas.add(chave);
    else chavesSemAnuncio.add(chave);
  }

  const fora = (chaves: Set<string>) => [...chaves].filter((c) => !chavesAtribuidas.has(c)).length;
  return { porAnuncio, semValor: fora(chavesSemValor), semAnuncio: fora(chavesSemAnuncio) };
}

/**
 * Story 18.115 — qual venda a tela pediu. `captacao` (o padrão, o de sempre) =
 * o ingresso, planilha `capture`. `produto_principal` = a tabela de LPs da
 * etapa de Vendas, planilha `main_product`. É a TELA que pede, não o tipo da
 * etapa: a tabela de Criativos da etapa de Vendas ("Produto de Captação") lê a
 * mesma rota e segue no ingresso. O TMB fica de fora (outra planilha, outro
 * layout) — com TMB, o total da tabela de LPs fica abaixo do card "Produto
 * Principal", que soma `main_product,tmb`.
 */
export type VendaPedida = "captacao" | "produto_principal";

export function subtiposDaVendaPorLp(venda: VendaPedida): readonly string[] {
  return venda === "produto_principal" ? ["main_product"] : ["capture"];
}

/** A primeira planilha da etapa na ordem de `subtiposDaVendaPorLp`. */
export function escolherPlanilhaDaVendaPorLp<T extends { subtype: string }>(
  planilhas: readonly T[],
  venda: VendaPedida,
): T | undefined {
  for (const subtipo of subtiposDaVendaPorLp(venda)) {
    const achada = planilhas.find((p) => p.subtype === subtipo);
    if (achada) return achada;
  }
  return undefined;
}
