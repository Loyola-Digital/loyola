/**
 * Story 50.2 — do botão do modelo de mensagem até o utm da venda.
 *
 * O utm **não** está no modelo. O botão de URL aponta para o encurtador
 * (`links.danilogato.com.br/11olL`), e só o DESTINO guardado no Switchy carrega
 * `utm_campaign`, `utm_medium=x1`, `utm_source=whatsapp` e `utm_term`. Medido em
 * 03/12/2026: dos 98 modelos aprovados da conta, 35 têm botão de URL e NENHUM
 * traz utm na URL visível.
 *
 * As três funções são puras e defensivas — a entrada vem da Graph API e do
 * Switchy, onde qualquer campo pode faltar ou não ser URL.
 */

/** Hosts que são encurtador (o id do shortlink está no path). */
const HOSTS_DE_ENCURTADOR = ["hi.switchy.io"];

export interface BotaoDoModelo {
  texto: string;
  url: string;
}

export interface UtmDoDestino {
  campaign: string | null;
  medium: string | null;
  source: string | null;
  term: string | null;
}

/**
 * O que se sabe do utm de um disparo. Os três estados de falha são distintos de
 * propósito: a tabela diz ao operador o que fazer em cada um, e um `null` só
 * não distinguiria "modelo sem botão" (normal) de "link fora do Switchy"
 * (precisa cadastrar) de "destino sem termo" (precisa arrumar o link).
 */
export type UtmDoDisparo =
  | { estado: "ok"; campaign: string | null; term: string | null }
  | { estado: "sem-botao" | "fora-do-switchy" | "destino-sem-term" };

function lista(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function objeto(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
}

function texto(v: unknown): string | null {
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : null;
}

/** O primeiro botão de URL do modelo, ou `null` quando ele não tem nenhum. */
export function botaoDeUrlDoModelo(components: unknown): BotaoDoModelo | null {
  for (const c of lista(components)) {
    for (const b of lista(objeto(c).buttons)) {
      const botao = objeto(b);
      if (botao.type !== "URL") continue;
      const url = texto(botao.url);
      if (!url) continue;
      return { texto: texto(botao.text) ?? "", url };
    }
  }
  return null;
}

/**
 * O id do shortlink, quando a URL é de encurtador. `null` para link direto —
 * esse caso é o estado `fora-do-switchy`, não um erro.
 */
export function idDoShortlink(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  const ehEncurtador = host.startsWith("links.") || HOSTS_DE_ENCURTADOR.includes(host);
  if (!ehEncurtador) return null;

  const segmentos = parsed.pathname.split("/").filter((s) => s.length > 0);
  return segmentos.length > 0 ? segmentos[segmentos.length - 1] : null;
}

/** Os quatro utm do destino. Campo ausente ou vazio vira `null`. */
export function utmDoDestino(url: string): UtmDoDestino {
  const nada: UtmDoDestino = { campaign: null, medium: null, source: null, term: null };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return nada;
  }
  const q = parsed.searchParams;
  return {
    campaign: texto(q.get("utm_campaign")),
    medium: texto(q.get("utm_medium")),
    source: texto(q.get("utm_source")),
    term: texto(q.get("utm_term")),
  };
}
