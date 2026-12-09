/**
 * Story 18.107 — Faixa A+B, Faixa C e Faixa D por LP na tabela "Desempenho de
 * Testes de LPs" (Captação Paga).
 *
 * ## A regra que segura o número (AC1, AC4)
 *
 * As pessoas da faixa são as MESMAS que a linha já conta em "Ing. Únicos": o
 * e-mail do único de `computeCreativeSalesMetrics` (a captura mais recente com
 * `co=`, sem order bump) vai ao anúncio do `co=` dessa captura
 * (`adIdDoUnicoPorEmail`), e do anúncio à linha pela mesma cadeia do "Ing.
 * Únicos" (por anúncio no modo URL; anúncio → campanha → LP×temperatura no modo
 * rótulo). Por isso, em cada linha, `A+B + C + D ≤ Ing. Únicos`: cada pessoa
 * contada numa faixa é um único da mesma linha, uma vez só.
 *
 * Não é a regra de `atribuirVendasAosAnuncios` (vendas por LP, 18.104): lá a
 * recompra vai ao último anúncio e o valor ≤ 0 sai — outra base (C1 do PO).
 *
 * ## A faixa (AC2)
 *
 * A classificação do Lead Scoring da etapa (`respostasComFaixa`), a mesma da
 * Dados diários (18.103/18.105/18.106): casada por e-mail (na Paga a fonte de
 * vendas não tem telefone), a primeira resposta da pessoa vence, A/B → A+B, C,
 * D; o resto fica fora (`colunaDaFaixa`).
 *
 * Só contagens saem daqui — nenhum e-mail, telefone ou nome (AC7).
 *
 * Função pura: sem banco, sem planilha, sem relógio.
 */
import { colunaDaFaixa, type ColunaDaFaixa, type RespostaComFaixa } from "./faixas-por-dia.js";
import { phoneTail } from "./lead-origin.js";

export { COLUNAS_DAS_FAIXAS } from "./faixas-por-dia.js";

/** As três contagens de uma linha (ou de um anúncio). */
export interface FaixasDaLinha {
  ab: number;
  c: number;
  d: number;
}

/**
 * O estado da conta, no topo da resposta (AC5). A web mostra "—" com o motivo
 * fora de `ok`; a AUSÊNCIA do campo inteiro é a API antiga.
 *
 * - `sem_lead_scoring` — a etapa não tem pesquisa conectada no Lead Scoring;
 * - `sem_atribuicao` — a venda não chegou aos anúncios (`vendasPorLp.estado`
 *   fora de `ok`): a web mostra o motivo da 18.104;
 * - `falha_pesquisa` — a leitura da pesquisa falhou;
 * - `nao_se_aplica` — etapa que não é a Captação Paga (a Gratuita é a fatia
 *   seguinte; a tabela não mostra as colunas).
 */
export type EstadoDasFaixasPorLp = "ok" | "sem_lead_scoring" | "sem_atribuicao" | "falha_pesquisa" | "nao_se_aplica";

/** O campo `faixasPorLp` de `GET …/creative-performance` (contrato 70). */
export interface FaixasPorLpDaEtapa {
  /** Sempre `["ab", "c", "d"]` — é por ele que a web separa a API antiga (padrão da 18.106). */
  colunas: readonly ColunaDaFaixa[];
  estado: EstadoDasFaixasPorLp;
  /** Respostas da pesquisa com e-mail ou telefone (as que podem casar). */
  respostas: number;
  /** Respostas que casaram com um único de alguma linha. */
  casadas: number;
  /**
   * Respostas com e-mail ou telefone que não caíram em linha nenhuma: a pessoa
   * não tem ingresso único com `co=` de anúncio da etapa (orgânico, sem
   * rastreio, outra etapa) — AC6, no padrão do `semLead` da 18.103.
   */
  semLinha: number;
}

export interface ContagemDeFaixasPorAnuncio {
  /** `ad_id → contagens`, só os anúncios com alguma pessoa em A+B, C ou D. */
  porAnuncio: Map<string, FaixasDaLinha>;
  respostas: number;
  casadas: number;
  semLinha: number;
}

const normalizarEmail = (email: string): string => email.trim().toLowerCase();

/**
 * AC1/AC2 — as faixas por anúncio dos únicos da Captação Paga.
 *
 * `adIdDoUnicoPorEmail` vem de `computeCreativeSalesMetrics` (e-mails já em
 * minúsculas, sem espaços). `anuncioTemLinha` diz se o anúncio entra em alguma
 * linha da tabela — o MESMO universo do "Ing. Únicos" por LP (anúncios das
 * campanhas da etapa). Único de anúncio sem linha não é pessoa de linha
 * nenhuma: a resposta dele vai para `semLinha`.
 */
export function contarFaixasDosUnicos(
  respostas: readonly RespostaComFaixa[],
  adIdDoUnicoPorEmail: ReadonlyMap<string, string>,
  anuncioTemLinha: (adId: string) => boolean,
): ContagemDeFaixasPorAnuncio {
  const faixaDaPessoa = new Map<string, ColunaDaFaixa | null>();
  let comIdentificador = 0;
  let semLinha = 0;

  for (const resposta of respostas) {
    const email = normalizarEmail(resposta.email);
    // Mesmo critério de "resposta que pode casar" da Dados diários: e-mail ou
    // telefone com 8+ dígitos. Na Paga só o e-mail casa (a venda não tem telefone).
    if (!email && !phoneTail(resposta.telefone)) continue;
    comIdentificador++;

    const adId = email ? adIdDoUnicoPorEmail.get(email) : undefined;
    if (adId === undefined || !anuncioTemLinha(adId)) {
      semLinha++;
      continue;
    }
    // A primeira resposta da pessoa vence (AC2).
    if (!faixaDaPessoa.has(email)) faixaDaPessoa.set(email, colunaDaFaixa(resposta.faixa));
  }

  const porAnuncio = new Map<string, FaixasDaLinha>();
  for (const [email, coluna] of faixaDaPessoa) {
    if (!coluna) continue;
    const adId = adIdDoUnicoPorEmail.get(email)!;
    const atual = porAnuncio.get(adId) ?? { ab: 0, c: 0, d: 0 };
    atual[coluna]++;
    porAnuncio.set(adId, atual);
  }

  return { porAnuncio, respostas: comIdentificador, casadas: comIdentificador - semLinha, semLinha };
}

/**
 * Modo rótulo — soma as faixas por anúncio na chave da linha
 * (`${lpName}__${temperature}`), pela MESMA cadeia de `addUniqueToLp`.
 * `chaveDaLinha` devolve `null` para anúncio sem campanha conhecida.
 */
export function somarFaixasPorChave(
  porAnuncio: ReadonlyMap<string, FaixasDaLinha>,
  chaveDaLinha: (adId: string) => string | null,
): Map<string, FaixasDaLinha> {
  const porChave = new Map<string, FaixasDaLinha>();
  for (const [adId, f] of porAnuncio) {
    const chave = chaveDaLinha(adId);
    if (!chave) continue;
    const atual = porChave.get(chave) ?? { ab: 0, c: 0, d: 0 };
    atual.ab += f.ab;
    atual.c += f.c;
    atual.d += f.d;
    porChave.set(chave, atual);
  }
  return porChave;
}

/**
 * AC5 — o estado, na ordem do critério: sem Lead Scoring → sem atribuição →
 * leitura da pesquisa falhando → ok. Fora da Paga, `nao_se_aplica`.
 */
export function estadoDasFaixasPorLp(entrada: {
  ehPaga: boolean;
  leadScoringConectado: boolean;
  atribuicaoRodou: boolean;
  pesquisaLida: boolean;
}): EstadoDasFaixasPorLp {
  if (!entrada.ehPaga) return "nao_se_aplica";
  if (!entrada.leadScoringConectado) return "sem_lead_scoring";
  if (!entrada.atribuicaoRodou) return "sem_atribuicao";
  if (!entrada.pesquisaLida) return "falha_pesquisa";
  return "ok";
}
