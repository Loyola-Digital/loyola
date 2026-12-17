/**
 * Story 50.3 — as linhas da aba X1: um disparo por modelo de mensagem, com o
 * que ele custou e o que ele vendeu.
 *
 * Puro de propósito. Aqui moram as cinco regras que quebram em silêncio se
 * ninguém olhar, e todas têm teste:
 *
 * 1. **Etapa sem código não lista nada.** A conta tem 98 modelos de várias
 *    campanhas; sem chave, mostrar "todos" seria pior que mostrar nada.
 * 2. **`utm_term` é o PÚBLICO, não o disparo.** Dois disparos para
 *    `alunos-antigos` dividem o termo, e a venda não diz qual dos dois a
 *    trouxe. A linha repete o número e se marca como compartilhada — dividir no
 *    chute seria inventar dado. O TOTAL conta cada venda uma vez.
 * 3. **Modelo sem botão de URL** (63 dos 98) não tem como casar venda: `null`,
 *    que a tela mostra como "—". Zero diria que o disparo não vendeu.
 * 4. **Sem planilha de vendas** (ou sem coluna de termo) toda linha fica `null`
 *    com o motivo, em vez de uma tabela de zeros.
 * 5. **Modelo sem envio no período sai da tabela** — o acervo inteiro da conta
 *    com zeros não é informação.
 * 6. **Hífen não existe em nome de modelo.** A chave da etapa é `dg-pg06` e o
 *    modelo é `dgpg06_...`; o casamento por nome apaga os separadores dos dois
 *    lados (`modeloCasaComAEtapa`), senão nada casa nunca. E o sufixo de fase
 *    (`vendas-principal`) não entra nesse casamento: é rótulo de campanha da
 *    Meta, não de modelo de WhatsApp. Ver `modeloCasaComAEtapa`.
 */

import { campanhaCasaComAEtapa, type ChaveDaEtapa } from "../services/funnel-match-code.js";
import type { AnaliticoDoModelo } from "./analitico-de-modelos.js";
import type { UtmDoDisparo } from "./utm-do-disparo.js";

/** Uma linha de venda já recortada pela janela, com o termo que ela carrega. */
export interface VendaComTermo {
  /** `chaveDaVenda` — é por ela que o total não conta a mesma venda duas vezes. */
  chave: string;
  termo: string | null;
  bruto: number;
}

/** Por que a linha não tem venda. `null` = tem. */
export type MotivoSemVenda =
  | "sem-botao"
  | "fora-do-switchy"
  | "destino-sem-term"
  | "sem-planilha"
  | "sem-coluna-de-termo";

export interface LinhaDeDisparo {
  templateId: string;
  nome: string;
  /** Texto do botão de URL, quando há. */
  botao: string | null;
  enviadas: number;
  entregues: number;
  lidas: number;
  cliques: number;
  cliquesUnicos: number;
  custo: number;
  custoPorClique: number | null;
  utmCampaign: string | null;
  utmTerm: string | null;
  semVenda: MotivoSemVenda | null;
  vendas: number | null;
  faturamento: number | null;
  custoPorVenda: number | null;
  /** Quantos disparos desta tabela dividem o mesmo `utmTerm`. 1 = só este. */
  termoCompartilhadoCom: number;
}

export interface DisparosDaEtapa {
  linhas: LinhaDeDisparo[];
  totais: {
    enviadas: number;
    custo: number;
    /** Vendas DISTINTAS — não a soma da coluna (ver regra 2). */
    vendas: number | null;
    faturamento: number | null;
  };
  vazio: "sem-codigo" | "sem-credencial" | "sem-disparo" | null;
}

export interface EntradaDeDisparos {
  modelos: { id: string; name: string; botao: { texto: string; url: string } | null }[];
  analitico: Map<string, AnaliticoDoModelo>;
  utmPorModelo: Map<string, UtmDoDisparo>;
  /** `null` = a etapa não tem planilha de vendas (ou a leitura falhou). */
  vendas: VendaComTermo[] | null;
  faltaColunaDeTermo: boolean;
  chave: ChaveDaEtapa;
}

/**
 * O nome do modelo sem separador, para casar com a chave da etapa.
 *
 * A Meta só aceita `[a-z0-9_]` em nome de modelo de mensagem — hífen é
 * recusado no cadastro. A chave da etapa vem do código do funil, que é escrito
 * com hífen (`dg-pg06`) porque é assim que a campanha da Meta se chama. Logo
 * `dgpg06_x1alu01_alunos`.includes("dg-pg06") é sempre falso: sem apagar os
 * separadores dos dois lados, NENHUM disparo casaria com NENHUMA etapa.
 */
function semSeparadores(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * O modelo casa com a etapa? Só o código do funil, cego a hífen e underscore.
 *
 * **O sufixo de fase é ignorado de propósito.** `leads`, `vendas-captacao` e
 * `vendas-principal` saem de `resolveStagePhaseSuffix`, que os deriva do NOME DA
 * ETAPA para recortar campanha da Meta — não são convenção de nome de modelo de
 * WhatsApp, e nenhum dos 106 modelos da conta carrega um. Exigi-los aqui
 * garantia de tabela vazia em toda etapa de lançamento sem código próprio: era
 * por isso que a Vendas do `dg-pg06-dez-26` ficava em branco com 1.602 envios na
 * conta, enquanto a Captação Paga (que tem `match_code` cadastrado, logo
 * `sufixo: null`) listava os 6 disparos.
 *
 * Então a etapa lista os disparos do FUNIL e quem configurou escolhe: para
 * recortar, basta um `match_code` mais específico na etapa (`dgpg06_x1rc`), que
 * vira a chave completa. O caminho por `utm_campaign` continua em
 * `campanhaCasaComAEtapa`, com o sufixo valendo — lá o nome é de campanha da
 * Meta, e é lá que o sufixo existe.
 *
 * Pura.
 */
export function modeloCasaComAEtapa(nome: string, chave: ChaveDaEtapa): boolean {
  if (!chave.codigo) return false;
  return semSeparadores(nome).includes(semSeparadores(chave.codigo));
}

function normalizar(termo: string | null | undefined): string | null {
  const t = (termo ?? "").trim().toLowerCase();
  return t.length > 0 ? t : null;
}

export function montarDisparos(p: EntradaDeDisparos): DisparosDaEtapa {
  const vazio = (motivo: DisparosDaEtapa["vazio"]): DisparosDaEtapa => ({
    linhas: [],
    totais: { enviadas: 0, custo: 0, vendas: null, faturamento: null },
    vazio: motivo,
  });

  // Regra 1.
  if (!p.chave.codigo) return vazio("sem-codigo");

  const motivoGlobal: MotivoSemVenda | null =
    p.vendas === null ? "sem-planilha" : p.faltaColunaDeTermo ? "sem-coluna-de-termo" : null;

  // termo → vendas daquele termo. Montado uma vez, consultado por linha.
  const porTermo = new Map<string, VendaComTermo[]>();
  for (const v of p.vendas ?? []) {
    const termo = normalizar(v.termo);
    if (!termo) continue;
    const lista = porTermo.get(termo) ?? [];
    lista.push(v);
    porTermo.set(termo, lista);
  }

  const linhas: LinhaDeDisparo[] = [];

  for (const modelo of p.modelos) {
    const analitico = p.analitico.get(modelo.id);
    // Regra 5.
    if (!analitico || analitico.enviadas <= 0) continue;

    const utm = p.utmPorModelo.get(modelo.id) ?? { estado: "sem-botao" as const };
    const campaign = utm.estado === "ok" ? utm.campaign : null;
    const term = utm.estado === "ok" ? normalizar(utm.term) : null;

    // Com campanha resolvida, ela manda. Sem ela (modelo sem botão, link fora do
    // Switchy, destino sem utm_campaign), o nome do modelo é o que sobra — e é
    // melhor que o disparo desaparecer da etapa sem dizer nada.
    const casa = campaign
      ? campanhaCasaComAEtapa(campaign, p.chave)
      : modeloCasaComAEtapa(modelo.name, p.chave);
    if (!casa) continue;

    const semVenda: MotivoSemVenda | null =
      utm.estado !== "ok" ? utm.estado : !term ? "destino-sem-term" : motivoGlobal;

    const vendasDoTermo = semVenda === null && term ? (porTermo.get(term) ?? []) : null;
    const faturamento = vendasDoTermo
      ? vendasDoTermo.reduce((s, v) => s + v.bruto, 0)
      : null;

    linhas.push({
      templateId: modelo.id,
      nome: modelo.name,
      botao: modelo.botao?.texto ?? analitico.botoes[0] ?? null,
      enviadas: analitico.enviadas,
      entregues: analitico.entregues,
      lidas: analitico.lidas,
      cliques: analitico.cliques,
      cliquesUnicos: analitico.cliquesUnicos,
      custo: analitico.custo,
      custoPorClique: analitico.custoPorClique,
      utmCampaign: campaign,
      utmTerm: term,
      semVenda,
      vendas: vendasDoTermo ? vendasDoTermo.length : null,
      faturamento,
      custoPorVenda:
        vendasDoTermo && vendasDoTermo.length > 0
          ? analitico.custo / vendasDoTermo.length
          : null,
      termoCompartilhadoCom: 1,
    });
  }

  if (linhas.length === 0) return vazio("sem-disparo");

  // Regra 2 — quantos disparos DESTA tabela dividem cada termo.
  const disparosPorTermo = new Map<string, number>();
  for (const l of linhas) {
    if (!l.utmTerm) continue;
    disparosPorTermo.set(l.utmTerm, (disparosPorTermo.get(l.utmTerm) ?? 0) + 1);
  }
  for (const l of linhas) {
    if (l.utmTerm) l.termoCompartilhadoCom = disparosPorTermo.get(l.utmTerm) ?? 1;
  }

  // Total de venda: chave DISTINTA entre as linhas. Somar a coluna contaria duas
  // vezes a venda de um termo compartilhado.
  const vendasDistintas = new Map<string, number>();
  let algumaLinhaTemVenda = false;
  for (const l of linhas) {
    if (l.semVenda !== null || !l.utmTerm) continue;
    algumaLinhaTemVenda = true;
    for (const v of porTermo.get(l.utmTerm) ?? []) vendasDistintas.set(v.chave, v.bruto);
  }

  return {
    linhas: linhas.sort((a, b) => b.custo - a.custo || b.enviadas - a.enviadas),
    totais: {
      enviadas: linhas.reduce((s, l) => s + l.enviadas, 0),
      custo: linhas.reduce((s, l) => s + l.custo, 0),
      vendas: algumaLinhaTemVenda ? vendasDistintas.size : null,
      faturamento: algumaLinhaTemVenda
        ? Array.from(vendasDistintas.values()).reduce((s, v) => s + v, 0)
        : null,
    },
    vazio: null,
  };
}
