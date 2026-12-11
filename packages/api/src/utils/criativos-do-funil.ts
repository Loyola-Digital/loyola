/**
 * Story 18.113 — a conta da seção "Criativos do funil" (AC2–AC5, AC8).
 *
 * Junta, para o MESMO criativo e no funil inteiro, o gasto da Meta de todas as
 * etapas, os leads de todas as planilhas, a faixa e a venda da mesma pessoa.
 *
 * ## As regras, na ordem em que a conta as aplica
 *
 * 1. **Criativo** = `chaveDoCriativo(nome do anúncio)` (AC2). O nome do anúncio é
 *    o `ad_name` não nulo mais recente; sem nome, o próprio `ad_id`. O gasto é a
 *    soma de `applyMetaTax(spend, dia)` linha a linha (o imposto depende do dia,
 *    PO-05), arredondado só na saída.
 * 2. **Cadastro → criativo**: pelo `ad_id`; senão pelo NOME, só quando a chave do
 *    nome identifica um criativo só (`nomesQueIdentificamUmCriativo` +
 *    `chaveDoNomeSeUnico` aplicados sobre a `chaveDoCriativo`, regra da 18.102).
 *    Senão, o cadastro é "não identificado".
 * 3. **Vendas**: valor ≤ 0 sai; retry-guard (`tx|{tx}|{produto}`) no funil
 *    inteiro, na ordem das etapas (A-5: a mesma venda da Kiwify em duas etapas
 *    conta uma vez). Venda sem e-mail sai e é contada.
 * 4. **Ingresso da Captação Paga é cadastro** (AC2) quando o `co=` leva a um
 *    criativo do funil, ou é um id de anúncio da Meta fora do funil (cadastro não
 *    identificado). Ingresso sem anúncio (orgânico, bio) não é cadastro: o
 *    comprador entra só pela venda.
 * 5. **Pessoa**: e-mail em minúsculas; sem e-mail, os 8 últimos dígitos do
 *    telefone — e, se esse telefone aparece num cadastro com e-mail, é a mesma
 *    pessoa. Sem nenhum dos dois, a linha é uma pessoa só.
 * 6. **Primeiro cadastro**: o dia mais antigo; no mesmo dia, a ordem das etapas e
 *    depois a da planilha. Se a pessoa tem um cadastro identificado, vale o
 *    primeiro identificado (AC2, último item).
 * 7. **Faixa** (AC4, decisão 6): `faixaPorLead` por etapa com Lead Scoring; vale a
 *    resposta da etapa do primeiro cadastro, senão a primeira das outras etapas
 *    na ordem do funil. Pesquisa que falhou → nenhuma faixa conta (A-3).
 * 8. **Venda → criativo** (decisão 9): o comprador vai para o criativo do primeiro
 *    cadastro dele (o `co=` da venda não decide); sem cadastro, "não identificado".
 *    Vendas = compradores únicos; faturamento = todas as vendas válidas dele.
 * 9. **Lead pago de outra origem** (Q1 do @po): o lead pago que não é da Meta
 *    (ex.: `google-ads`) não entra em `cadastros` e não disputa o primeiro
 *    cadastro. A conta só diz quantas dessas pessoas ficaram fora da seção (as
 *    que não têm cadastro Meta na janela), pelo mesmo casamento de pessoa.
 *
 * Função pura: sem banco, sem planilha, sem relógio. Recebe as linhas JÁ na
 * janela. Nenhum dado pessoal sai daqui.
 */
import {
  ID_DE_ANUNCIO,
  chaveDoCriativo,
  chaveDoNomeDoCriativo,
  chaveDoNomeSeUnico,
  nomesQueIdentificamUmCriativo,
  type LinhaDoCriativo,
  type SomasDoCriativo,
} from "@loyola-x/shared";
import type { LinhaDeGastoDoAnuncio } from "../services/meta-ad-daily.js";
import { faixaPorLead, type ColunaDaFaixa, type RespostaComFaixa } from "./faixas-por-dia.js";
import { phoneTail } from "./lead-origin.js";
import { applyMetaTax } from "./meta-tax.js";
import { normalizeNumericId } from "./utm-value.js";

/** Um lead pago de uma planilha `leads` (etapas `free`/`application`), compactado. */
export interface CadastroDoFunil {
  etapaId: string;
  /** Posição da etapa na grade do funil. */
  ordemDaEtapa: number;
  /** Posição da linha na etapa (planilhas na ordem da união, depois a linha). */
  ordemNaEtapa: number;
  /** `YYYY-MM-DD`; `null` quando a planilha não tem coluna de data (vai para o fim). */
  dia: string | null;
  email: string;
  telefone: string;
  /** `utmContentEfetivo` do `utm_content` (id ou nome do anúncio), ou `""`. */
  conteudo: string;
}

/** Uma linha de venda (`capture`/`main_product`, planilha ou Kiwify), compactada. */
export interface VendaDoFunil {
  etapaId: string;
  ordemDaEtapa: number;
  ordemNaEtapa: number;
  dia: string | null;
  email: string;
  /** Bruto, com reserva no líquido (`valorDaLinhaDeVenda`). */
  valor: number;
  /** Retry-guard: `tx|{tx}|{produto}` (vale no funil inteiro), ou uma chave da linha. */
  chaveDeRetry: string;
  /** `utmContentEfetivo` do `co=` da venda. Só decide o criativo do INGRESSO da Paga. */
  conteudo: string;
  /** Linha de papel `capture` de etapa `paid`/`event_capture`: é também um cadastro. */
  ehIngressoDaPaga: boolean;
}

/** As respostas classificadas do Lead Scoring de uma etapa. */
export interface PesquisaDaEtapa {
  etapaId: string;
  ordemDaEtapa: number;
  respostas: readonly RespostaComFaixa[];
}

export interface EntradaDosCriativosDoFunil {
  /** Gasto LÍQUIDO por anúncio e dia, das campanhas do funil, na janela. */
  gasto: readonly LinhaDeGastoDoAnuncio[];
  /** Gasto LÍQUIDO por dia das mesmas campanhas (nível campanha), na janela. */
  gastoDasCampanhasPorDia: readonly { dia: string; spend: number }[];
  cadastros: readonly CadastroDoFunil[];
  vendas: readonly VendaDoFunil[];
  /** O funil tem fonte de vendas `capture`/`main_product`. Sem ela, faturamento `null`. */
  temVendas: boolean;
  pesquisas: readonly PesquisaDaEtapa[];
  /** Alguma pesquisa falhou: nenhuma faixa conta. */
  pesquisaFalhou: boolean;
  /**
   * Q1 do @po: os contatos dos leads pagos de origem que não é a Meta. Não são
   * cadastros; servem só para contar quantas pessoas ficaram fora da seção.
   */
  leadsDeOutrasOrigens?: readonly { email: string; telefone: string }[];
}

export interface ContaDosCriativosDoFunil {
  linhas: LinhaDoCriativo[];
  naoIdentificado: Omit<SomasDoCriativo, "investimento">;
  total: SomasDoCriativo;
  conciliacao: { gastoDasCampanhas: number; gastoDosAnuncios: number; diferenca: number; fecha: boolean };
  vendasSemEmail: number;
  /** Pessoas distintas com cadastro (AC8: a soma dos Leads de todas as linhas). */
  pessoas: number;
  /** Q1: pessoas distintas com lead pago de outra origem e sem cadastro Meta. */
  leadsDeOutrasOrigensPagas: number;
}

/** Tolerância da conciliação do gasto (AC8). */
export const TOLERANCIA_DA_CONCILIACAO = 1;

const centavos = (v: number): number => Math.round(v * 100) / 100;
const normalizarEmail = (email: string): string => (email ?? "").trim().toLowerCase();

interface Contador {
  leads: number;
  leadsComFaixa: number;
  leadsAB: number;
  vendas: number;
  faturamento: number;
}

interface GrupoDoCriativo extends Contador {
  chave: string;
  investimento: number;
  gastoPorAnuncio: Map<string, number>;
  campanhas: Set<string>;
}

type Cadastro = CadastroDoFunil & { chave: string | null };

interface Pessoa {
  email: string;
  telefone: string;
  primeiro: Cadastro;
  primeiroIdentificado: Cadastro | null;
}

function ordemDoCadastro(a: Cadastro, b: Cadastro): number {
  if (a.dia !== b.dia) {
    if (a.dia === null) return 1;
    if (b.dia === null) return -1;
    return a.dia < b.dia ? -1 : 1;
  }
  if (a.ordemDaEtapa !== b.ordemDaEtapa) return a.ordemDaEtapa - b.ordemDaEtapa;
  return a.ordemNaEtapa - b.ordemNaEtapa;
}

const cadastroEscolhido = (p: Pessoa): Cadastro => p.primeiroIdentificado ?? p.primeiro;

export function contarCriativosDoFunil(e: EntradaDosCriativosDoFunil): ContaDosCriativosDoFunil {
  // ── 1. Criativos pelo gasto ─────────────────────────────────
  const nomeDoAnuncio = new Map<string, { nome: string; dia: string }>();
  for (const g of e.gasto) {
    const adId = normalizeNumericId(g.adId);
    if (!adId || !g.adName) continue;
    const atual = nomeDoAnuncio.get(adId);
    if (!atual || g.dia >= atual.dia) nomeDoAnuncio.set(adId, { nome: g.adName, dia: g.dia });
  }
  const chaveDoAnuncio = new Map<string, string>();
  const grupos = new Map<string, GrupoDoCriativo>();
  let gastoDosAnuncios = 0;
  for (const g of e.gasto) {
    const adId = normalizeNumericId(g.adId);
    if (!adId) continue;
    const chave = chaveDoCriativo(nomeDoAnuncio.get(adId)?.nome ?? adId) || adId;
    chaveDoAnuncio.set(adId, chave);
    let grupo = grupos.get(chave);
    if (!grupo) {
      grupo = {
        chave,
        investimento: 0,
        gastoPorAnuncio: new Map(),
        campanhas: new Set(),
        leads: 0,
        leadsComFaixa: 0,
        leadsAB: 0,
        vendas: 0,
        faturamento: 0,
      };
      grupos.set(chave, grupo);
    }
    const comImposto = applyMetaTax(Number(g.spend) || 0, g.dia);
    grupo.investimento += comImposto;
    grupo.gastoPorAnuncio.set(adId, (grupo.gastoPorAnuncio.get(adId) ?? 0) + comImposto);
    if (g.campaignId) grupo.campanhas.add(g.campaignId);
    gastoDosAnuncios += comImposto;
  }

  // ── 2. O conteúdo (id ou nome) → o criativo ─────────────────
  const unicos = nomesQueIdentificamUmCriativo(grupos.keys());
  const chavePorNome = new Map<string, string>();
  for (const chave of grupos.keys()) {
    const nome = chaveDoNomeDoCriativo(chave);
    if (unicos.has(nome)) chavePorNome.set(nome, chave);
  }
  const criativoDoConteudo = (conteudo: string): string | null => {
    if (!conteudo) return null;
    const porId = chaveDoAnuncio.get(normalizeNumericId(conteudo));
    if (porId) return porId;
    const nome = chaveDoNomeSeUnico(chaveDoCriativo(conteudo), unicos);
    return nome ? (chavePorNome.get(nome) ?? null) : null;
  };

  // ── 3 e 4. Vendas válidas; o ingresso da Paga vira cadastro ──
  const retryVisto = new Set<string>();
  const vendasValidas: { email: string; valor: number }[] = [];
  const cadastros: Cadastro[] = e.cadastros.map((c) => ({ ...c, chave: criativoDoConteudo(c.conteudo) }));
  let vendasSemEmail = 0;
  const vendasNaOrdem = [...e.vendas].sort(
    (a, b) => a.ordemDaEtapa - b.ordemDaEtapa || a.ordemNaEtapa - b.ordemNaEtapa,
  );
  for (const v of vendasNaOrdem) {
    if (!(v.valor > 0)) continue;
    if (retryVisto.has(v.chaveDeRetry)) continue;
    retryVisto.add(v.chaveDeRetry);
    const email = normalizarEmail(v.email);
    if (!email) {
      vendasSemEmail++;
      continue;
    }
    vendasValidas.push({ email, valor: v.valor });
    if (!v.ehIngressoDaPaga) continue;
    const chave = criativoDoConteudo(v.conteudo);
    if (!chave && !ID_DE_ANUNCIO.test(v.conteudo)) continue;
    cadastros.push({
      etapaId: v.etapaId,
      ordemDaEtapa: v.ordemDaEtapa,
      ordemNaEtapa: v.ordemNaEtapa,
      dia: v.dia,
      email,
      telefone: "",
      conteudo: v.conteudo,
      chave,
    });
  }

  // ── 5 e 6. Pessoas e o primeiro cadastro ────────────────────
  cadastros.sort(ordemDoCadastro);
  const emailDoTelefone = new Map<string, string>();
  for (const c of cadastros) {
    const email = normalizarEmail(c.email);
    const tel = phoneTail(c.telefone);
    if (email && tel && !emailDoTelefone.has(tel)) emailDoTelefone.set(tel, email);
  }
  const pessoas: Pessoa[] = [];
  const pessoaPorChave = new Map<string, number>();
  for (const c of cadastros) {
    const tel = phoneTail(c.telefone);
    const email = normalizarEmail(c.email) || (tel ? (emailDoTelefone.get(tel) ?? "") : "");
    const chaveDaPessoa = email ? `e:${email}` : tel ? `t:${tel}` : `l:${c.etapaId}:${c.ordemNaEtapa}`;
    let i = pessoaPorChave.get(chaveDaPessoa);
    if (i === undefined) {
      i = pessoas.length;
      pessoaPorChave.set(chaveDaPessoa, i);
      pessoas.push({ email, telefone: tel, primeiro: c, primeiroIdentificado: null });
    }
    const p = pessoas[i];
    if (!p.telefone && tel) p.telefone = tel;
    if (!p.primeiroIdentificado && c.chave) p.primeiroIdentificado = c;
  }

  // ── 9. Lead pago de outra origem: só a contagem de quem ficou fora ──
  const outros = e.leadsDeOutrasOrigens ?? [];
  const emailDoTelefoneComOutros = new Map(emailDoTelefone);
  for (const o of outros) {
    const email = normalizarEmail(o.email);
    const tel = phoneTail(o.telefone);
    if (email && tel && !emailDoTelefoneComOutros.has(tel)) emailDoTelefoneComOutros.set(tel, email);
  }
  const foraDaSecao = new Set<string>();
  outros.forEach((o, j) => {
    const tel = phoneTail(o.telefone);
    const email = normalizarEmail(o.email) || (tel ? (emailDoTelefoneComOutros.get(tel) ?? "") : "");
    if (email ? pessoaPorChave.has(`e:${email}`) : tel ? pessoaPorChave.has(`t:${tel}`) : false) return;
    foraDaSecao.add(email ? `e:${email}` : tel ? `t:${tel}` : `l:${j}`);
  });

  // ── 7. Faixa ────────────────────────────────────────────────
  const faixaDaPessoa: (ColunaDaFaixa | null)[] = pessoas.map(() => null);
  if (!e.pesquisaFalhou && e.pesquisas.length > 0) {
    const listaDeLeads = pessoas.map((p) => ({ email: p.email, telefone: p.telefone }));
    const porEtapa = [...e.pesquisas]
      .sort((a, b) => a.ordemDaEtapa - b.ordemDaEtapa)
      .map((pesq) => ({ etapaId: pesq.etapaId, mapa: faixaPorLead(pesq.respostas, listaDeLeads).faixaDoLead }));
    pessoas.forEach((p, i) => {
      const daEtapa = porEtapa.find((x) => x.etapaId === cadastroEscolhido(p).etapaId);
      const fonte = daEtapa?.mapa.has(i) ? daEtapa : porEtapa.find((x) => x.mapa.has(i));
      faixaDaPessoa[i] = fonte ? (fonte.mapa.get(i) ?? null) : null;
    });
  }

  // ── Leads e faixas por linha ────────────────────────────────
  const naoIdentificado: Contador = { leads: 0, leadsComFaixa: 0, leadsAB: 0, vendas: 0, faturamento: 0 };
  const destino = (chave: string | null): Contador => (chave ? (grupos.get(chave) ?? naoIdentificado) : naoIdentificado);
  pessoas.forEach((p, i) => {
    const alvo = destino(cadastroEscolhido(p).chave);
    alvo.leads++;
    const faixa = faixaDaPessoa[i];
    if (faixa) {
      alvo.leadsComFaixa++;
      if (faixa === "ab") alvo.leadsAB++;
    }
  });

  // ── 8. Venda → criativo do primeiro cadastro do comprador ───
  const faturamentoPorComprador = new Map<string, number>();
  for (const v of vendasValidas) {
    faturamentoPorComprador.set(v.email, (faturamentoPorComprador.get(v.email) ?? 0) + v.valor);
  }
  for (const [email, faturamento] of faturamentoPorComprador) {
    const i = pessoaPorChave.get(`e:${email}`);
    const alvo = i === undefined ? naoIdentificado : destino(cadastroEscolhido(pessoas[i]).chave);
    alvo.vendas++;
    alvo.faturamento += faturamento;
  }

  // ── Saída: só somas ─────────────────────────────────────────
  const faturamentoDaSaida = (v: number): number | null => (e.temVendas ? centavos(v) : null);
  const linhas: LinhaDoCriativo[] = [...grupos.values()].map((g) => {
    let representante = "";
    let maior = -Infinity;
    for (const [adId, gasto] of g.gastoPorAnuncio) {
      if (gasto > maior || (gasto === maior && adId < representante)) {
        representante = adId;
        maior = gasto;
      }
    }
    return {
      chave: g.chave,
      nome: g.chave,
      adIdRepresentante: representante,
      anuncios: g.gastoPorAnuncio.size,
      campanhas: g.campanhas.size,
      investimento: centavos(g.investimento),
      leads: g.leads,
      leadsComFaixa: g.leadsComFaixa,
      leadsAB: g.leadsAB,
      vendas: g.vendas,
      faturamento: faturamentoDaSaida(g.faturamento),
    };
  });
  linhas.sort((a, b) => b.investimento - a.investimento || (a.chave < b.chave ? -1 : a.chave > b.chave ? 1 : 0));

  const somar = (campo: keyof Contador): number =>
    [...grupos.values()].reduce((s, g) => s + g[campo], 0) + naoIdentificado[campo];

  const gastoDasCampanhas = e.gastoDasCampanhasPorDia.reduce(
    (s, d) => s + applyMetaTax(Number(d.spend) || 0, d.dia),
    0,
  );
  const diferenca = centavos(gastoDasCampanhas - gastoDosAnuncios);

  return {
    linhas,
    naoIdentificado: {
      leads: naoIdentificado.leads,
      leadsComFaixa: naoIdentificado.leadsComFaixa,
      leadsAB: naoIdentificado.leadsAB,
      vendas: naoIdentificado.vendas,
      faturamento: faturamentoDaSaida(naoIdentificado.faturamento),
    },
    total: {
      investimento: centavos(gastoDosAnuncios),
      leads: somar("leads"),
      leadsComFaixa: somar("leadsComFaixa"),
      leadsAB: somar("leadsAB"),
      vendas: somar("vendas"),
      faturamento: faturamentoDaSaida(somar("faturamento")),
    },
    conciliacao: {
      gastoDasCampanhas: centavos(gastoDasCampanhas),
      gastoDosAnuncios: centavos(gastoDosAnuncios),
      diferenca,
      fecha: Math.abs(diferenca) <= TOLERANCIA_DA_CONCILIACAO,
    },
    vendasSemEmail,
    pessoas: pessoas.length,
    leadsDeOutrasOrigensPagas: foraDaSecao.size,
  };
}
