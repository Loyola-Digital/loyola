/**
 * Tracking próprio: a lógica do coletor e o script que vai no GTM.
 *
 * Tudo aqui é função pura — quem fala com o banco é `routes/tracking*.ts`. O
 * motivo é o de sempre: o que decide se um evento entra ou é descartado precisa
 * estar alcançável pelo teste sem subir Postgres.
 *
 * ## Por que um tracking nosso, tendo GA4 e Plausible
 *
 * Duas coisas que aquilo não dá:
 *
 * 1. **O que o bloqueador come.** `googletagmanager.com` e `google-analytics.com`
 *    estão em toda lista de bloqueio padrão. `api.loyoladigital.com` não está em
 *    nenhuma, porque é domínio nosso. A diferença é visita que o GA4 nunca vê.
 * 2. **Ligar no funil sem depender de digitação.** No GA4 a campanha é uma
 *    string de UTM que alguém escreveu certo. Aqui o evento nasce com
 *    `funnelId` porque a CHAVE do script é do funil.
 *
 * ## Onde entra dado pessoal, e onde NÃO entra
 *
 * `tracking_events` continua sem e-mail, telefone, nome ou IP: um evento é
 * comportamento, e a tabela que leva 150 mil linhas num dia de pico não é lugar
 * de identidade. O evento `lead` ali é só uma MARCA ("aqui alguém se
 * inscreveu"), que é o que fecha a conversão visitante→lead.
 *
 * O que a pessoa DIGITOU no formulário vai para `tracking_leads`, tabela
 * separada: outra retenção, outro volume, e o cruzamento com vendas depois é
 * por e-mail. Senha e cartão nunca saem do navegador — `normalizarLead` e o
 * coletor recusam os dois, nos dois lados.
 */

import { randomBytes } from "node:crypto";

// ─────────────────────────────────────────────────────────────
// Tipos
// ─────────────────────────────────────────────────────────────

export type TipoDeEvento = "pageview" | "engajamento" | "scroll" | "clique" | "lead";
export type Aparelho = "mobile" | "tablet" | "desktop";

/**
 * O que a pessoa digitou no formulário, já peneirado.
 *
 * Vive à parte do `EventoLimpo` porque vai para outra tabela: evento é
 * comportamento, isto é identidade.
 */
export interface LeadLimpo {
  nome: string | null;
  email: string | null;
  /** Só dígitos — o que o visitante digitou com máscara não casa com nada. */
  telefone: string | null;
  /** Os outros campos do formulário, pela chave que o HTML deu a eles. */
  campos: Record<string, string>;
}

/** Um evento já validado e pronto para gravar. */
export interface EventoLimpo {
  tipo: TipoDeEvento;
  visitorId: string;
  sessionId: string;
  path: string;
  aparelho: Aparelho;
  largura: number | null;
  /** Altura do documento em px — o denominador do `y` no mapa de calor. */
  altura: number | null;
  /** Domínio da página — o que o mapa de calor carrega como fundo. */
  host: string | null;
  x: number | null;
  y: number | null;
  seletor: string | null;
  rotulo: string | null;
  interativo: boolean | null;
  raiva: boolean | null;
  valor: number | null;
  referrer: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmContent: string | null;
  utmTerm: string | null;
  /** Só no tipo `lead`, e só quando veio contato aproveitável. */
  lead: LeadLimpo | null;
}

const TIPOS: ReadonlySet<string> = new Set([
  "pageview",
  "engajamento",
  "scroll",
  "clique",
  "lead",
]);

// ─────────────────────────────────────────────────────────────
// Chave pública
// ─────────────────────────────────────────────────────────────

/**
 * A chave que identifica o funil no script colado no GTM.
 *
 * Só `[a-z0-9]` porque ela viaja na query string do `src` e é lida por regex no
 * próprio navegador — um `+` ou `/` de base64 viraria dor de cabeça de escape
 * em troca de nada. 24 hex = 96 bits: não é segredo de autenticação (quem abre
 * a página vê), é identificador não-adivinhável.
 */
export function novaChaveDeTracking(): string {
  return randomBytes(12).toString("hex");
}

export function chaveValida(chave: unknown): chave is string {
  return typeof chave === "string" && /^[a-f0-9]{24}$/.test(chave);
}

// ─────────────────────────────────────────────────────────────
// Normalização
// ─────────────────────────────────────────────────────────────

/**
 * A faixa de aparelho a partir da LARGURA DA JANELA, não do User-Agent.
 *
 * A largura é o que decide o layout que a pessoa viu — e é o que o mapa de
 * calor precisa para não misturar o botão de celular com o de desktop. O UA
 * mente (modo desktop no celular), muda de formato a cada versão do Chrome e é
 * dado a mais guardado sem precisar.
 */
export function aparelhoDaLargura(largura: number | null | undefined): Aparelho {
  if (typeof largura !== "number" || !Number.isFinite(largura) || largura <= 0) {
    // Sem largura não há como saber. "desktop" seria um palpite que entorta o
    // mapa de calor; o padrão é o mais comum no tráfego pago brasileiro.
    return "mobile";
  }
  if (largura < 768) return "mobile";
  if (largura < 1024) return "tablet";
  return "desktop";
}

/**
 * Só o caminho da URL, sem query e sem hash.
 *
 * A query string inteira é descartada de propósito: formulário em GET põe
 * e-mail e telefone ali, e esta tabela não guarda dado pessoal. Os UTMs que
 * interessam vêm em campos próprios, já extraídos pelo script.
 *
 * Barra final cai (`/obrigado/` e `/obrigado` são a mesma página) exceto na
 * raiz, que é só `/`.
 */
export function caminhoLimpo(url: unknown): string | null {
  if (typeof url !== "string" || url.length === 0) return null;
  let p = url;
  // Aceita URL completa ou caminho — o script manda `location.pathname`, mas um
  // GTM mal configurado pode mandar a URL inteira.
  if (/^https?:\/\//i.test(p)) {
    try {
      p = new URL(p).pathname;
    } catch {
      return null;
    }
  }
  p = p.split("?")[0].split("#")[0];
  if (!p.startsWith("/")) p = `/${p}`;
  p = p.toLowerCase();
  if (p.length > 1) p = p.replace(/\/+$/, "") || "/";
  return p.slice(0, 500);
}

/**
 * O domínio da página, para o mapa de calor conseguir carregar o fundo.
 *
 * Só nome de host: sem porta, sem credencial de URL, sem caminho. A lista de
 * caracteres permitidos é estreita de propósito — este valor volta para a tela
 * como `src` de um iframe, e aceitar qualquer texto aqui seria deixar o
 * navegador do visitante escolher o que o painel carrega.
 */
export function hostLimpo(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const h = v.trim().toLowerCase().replace(/:\d+$/, "");
  if (!h || h.length > 253) return null;
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(h) ? h : null;
}

function texto(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (!t) return null;
  return t.slice(0, max);
}

function id(v: unknown): string | null {
  // O id é sorteado no navegador: aceita só o formato que nós mesmos geramos,
  // para um valor forjado não poder carregar nada além de caracteres inertes.
  if (typeof v !== "string") return null;
  if (!/^[A-Za-z0-9._-]{8,36}$/.test(v)) return null;
  return v;
}

/** Fração 0..1, presa nos limites — clique fora da página não existe. */
function fracao(v: unknown): number | null {
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  return Math.min(1, Math.max(0, v));
}

function inteiro(v: unknown, min: number, max: number): number | null {
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  const n = Math.round(v);
  if (n < min || n > max) return null;
  return n;
}

function booleano(v: unknown): boolean | null {
  return typeof v === "boolean" ? v : null;
}

/** O limite de eventos num envio. Acima disso é bug ou abuso, não visita. */
export const MAX_EVENTOS_POR_ENVIO = 60;

/**
 * O corpo cru de `POST /api/t` virando eventos graváveis.
 *
 * Evento ruim é DESCARTADO em silêncio, não rejeita o lote: o navegador de um
 * visitante não tem como corrigir nada, e devolver erro só faria o script
 * reenviar em laço. O que sobra é o que presta.
 */
export function normalizarEnvio(corpo: unknown): { chave: string; eventos: EventoLimpo[] } | null {
  if (!corpo || typeof corpo !== "object") return null;
  const c = corpo as Record<string, unknown>;
  if (!chaveValida(c.k)) return null;
  if (!Array.isArray(c.e)) return null;

  const eventos: EventoLimpo[] = [];
  for (const cru of c.e.slice(0, MAX_EVENTOS_POR_ENVIO)) {
    const ev = normalizarEvento(cru);
    if (ev) eventos.push(ev);
  }
  return { chave: c.k, eventos };
}

export function normalizarEvento(cru: unknown): EventoLimpo | null {
  if (!cru || typeof cru !== "object") return null;
  const e = cru as Record<string, unknown>;

  const tipo = typeof e.t === "string" && TIPOS.has(e.t) ? (e.t as TipoDeEvento) : null;
  const visitorId = id(e.v);
  const sessionId = id(e.s);
  const path = caminhoLimpo(e.p);
  if (!tipo || !visitorId || !sessionId || !path) return null;

  const largura = inteiro(e.w, 1, 20000);

  return {
    tipo,
    visitorId,
    sessionId,
    path,
    aparelho: aparelhoDaLargura(largura),
    largura,
    // Altura do documento: o denominador do `y`. Teto de 200 mil px porque
    // acima disso é bug de layout (rolagem infinita), não página.
    altura: inteiro(e.h, 1, 200000),
    host: hostLimpo(e.hs),
    x: tipo === "clique" ? fracao(e.x) : null,
    y: tipo === "clique" ? fracao(e.y) : null,
    seletor: tipo === "clique" ? texto(e.sel, 200) : null,
    rotulo: tipo === "clique" ? texto(e.r, 80) : null,
    interativo: tipo === "clique" ? booleano(e.i) : null,
    raiva: tipo === "clique" ? booleano(e.g) : null,
    // scroll: 25/50/75/100 · engajamento: segundos (teto de 2h — aba esquecida
    // aberta a noite inteira não é engajamento).
    valor:
      tipo === "scroll"
        ? inteiro(e.n, 0, 100)
        : tipo === "engajamento"
          ? inteiro(e.n, 0, 7200)
          : null,
    referrer: texto(e.ref, 500),
    utmSource: texto(e.us, 200),
    utmMedium: texto(e.um, 200),
    utmCampaign: texto(e.uc, 200),
    utmContent: texto(e.uo, 200),
    utmTerm: texto(e.ut, 200),
    lead: tipo === "lead" ? normalizarLead(e.ld) : null,
  };
}

// ─────────────────────────────────────────────────────────────
// O lead que o formulário entregou
// ─────────────────────────────────────────────────────────────

/**
 * Formato de e-mail, não existência de e-mail.
 *
 * Serve para duas coisas, e a segunda é a que importa: o coletor ouve o
 * `submit` na fase de CAPTURA, ou seja, antes de a página poder cancelar o
 * envio. Um formulário que a própria validação vai recusar chega aqui igual, e
 * sem este teste cada tentativa errada viraria um lead.
 */
const RE_EMAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

export function emailLimpo(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const e = v.trim().toLowerCase();
  // 254 é o teto do envelope SMTP; abaixo de 6 não cabe `a@b.co`.
  if (e.length < 6 || e.length > 254) return null;
  return RE_EMAIL.test(e) ? e : null;
}

/**
 * Telefone reduzido a dígitos.
 *
 * A máscara é decoração da LP: `(11) 99999-9999` e `+5511999999999` são a mesma
 * pessoa, e guardar os dois jeitos é como o cruzamento com a planilha de vendas
 * deixa de casar. 8 dígitos = fixo sem DDD, 15 = teto do E.164.
 */
export function telefoneLimpo(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const d = v.replace(/\D/g, "");
  return d.length >= 8 && d.length <= 15 ? d : null;
}

/** Teto de campos extras. Formulário de captura com mais que isso é cadastro. */
export const MAX_CAMPOS_DO_LEAD = 20;

/**
 * O que NUNCA é guardado, mesmo que o formulário mande.
 *
 * Senha e cartão não têm uso nenhum aqui e são o tipo de dado que transforma um
 * vazamento em incidente. O coletor já recusa os dois no navegador; esta é a
 * segunda barreira, porque quem cola `_lx.lead({...})` na mão passa por fora
 * dele. CPF é permitido de propósito: existe campanha cujo campo de captura é
 * exatamente ele (`/cpf-lista-de-espera`), e descartar calado seria o mesmo
 * defeito que o snippet em http.
 */
const CAMPO_PROIBIDO = /senha|pass|pwd|cart|card|cvv|cvc|credit|secret|token/i;

/**
 * O corpo `ld` de um evento `lead` virando `LeadLimpo`.
 *
 * Devolve `null` sem e-mail válido NEM telefone: sem contato não é lead, é
 * formulário de busca, cupom, ou uma tentativa que a validação da página vai
 * recusar. O evento `lead` continua gravado nesse caso — a marca da conversão
 * não depende de a identidade ter vindo.
 */
export function normalizarLead(cru: unknown): LeadLimpo | null {
  if (!cru || typeof cru !== "object") return null;
  const l = cru as Record<string, unknown>;

  const email = emailLimpo(l.e);
  const telefone = telefoneLimpo(l.f);
  if (!email && !telefone) return null;

  const campos: Record<string, string> = {};
  if (l.x && typeof l.x === "object" && !Array.isArray(l.x)) {
    for (const [chaveCrua, valorCru] of Object.entries(l.x as Record<string, unknown>)) {
      if (Object.keys(campos).length >= MAX_CAMPOS_DO_LEAD) break;
      const chave = texto(chaveCrua, 60);
      const valor = texto(valorCru, 300);
      if (!chave || !valor || CAMPO_PROIBIDO.test(chave)) continue;
      campos[chave] = valor;
    }
  }

  return { nome: texto(l.n, 120), email, telefone, campos };
}

// ─────────────────────────────────────────────────────────────
// Etapa da página
// ─────────────────────────────────────────────────────────────

export interface EtapaRastreada {
  id: string;
  /**
   * O filtro de página que a etapa JÁ tem para o GA4 (`ga4_page_filter`) —
   * substring do caminho. Reusado de propósito: quem usa a aba Analytics já
   * preencheu isso, e manter dois cadastros do mesmo fato é como eles
   * divergem.
   */
  filtro: string | null;
  /** Os links de LP da etapa (`lp_links`) — a segunda fonte do mesmo fato. */
  links: string[];
}

/**
 * De qual etapa é esta página.
 *
 * Casa por substring, e o filtro MAIS LONGO ganha: `/obrigado` e `/obrigado-vip`
 * são duas etapas, e o mais específico tem de vencer senão a página de uma cai
 * na outra. Nada casou = `null`, que a tela mostra como "sem etapa" em vez de
 * chutar a primeira.
 */
export function resolverEtapa(path: string, etapas: EtapaRastreada[]): string | null {
  let melhor: { id: string; tamanho: number } | null = null;

  for (const etapa of etapas) {
    for (const bruto of [etapa.filtro, ...etapa.links]) {
      const alvo = caminhoDoFiltro(bruto);
      if (!alvo || alvo === "/") continue;
      if (!path.includes(alvo)) continue;
      if (!melhor || alvo.length > melhor.tamanho) {
        melhor = { id: etapa.id, tamanho: alvo.length };
      }
    }
  }

  return melhor?.id ?? null;
}

// ─────────────────────────────────────────────────────────────
// Quais caminhos são desta campanha
// ─────────────────────────────────────────────────────────────

/** Teto de pedaços por campanha. Acima disso é filtro, não seleção. */
export const MAX_CAMINHOS = 50;

/**
 * Limpa a lista de caminhos vinda da tela.
 *
 * Passa pelo mesmo `caminhoDoFiltro` da resolução de etapa, então aceita URL
 * inteira colada do navegador, caminho, ou só o pedaço do slug — e qualquer um
 * dos três vira a mesma coisa guardada. Query e hash caem: `?utm_source=x` na
 * URL colada não pode virar parte do que se compara.
 */
export function normalizarCaminhos(cru: unknown): string[] {
  if (!Array.isArray(cru)) return [];
  const vistos = new Set<string>();
  for (const item of cru) {
    const limpo = caminhoDoFiltro(typeof item === "string" ? item : null);
    // "/" sozinho casaria com tudo — selecionar isso é o mesmo que não
    // selecionar nada, e ainda esconderia o aviso de modo descoberta.
    if (!limpo || limpo === "/") continue;
    vistos.add(limpo);
    if (vistos.size >= MAX_CAMINHOS) break;
  }
  return [...vistos];
}

/**
 * Este caminho é desta campanha?
 *
 * Lista vazia responde `true` para tudo, de propósito: é o modo descoberta.
 * Casa por substring (não por prefixo) pelo mesmo motivo de `resolverEtapa` —
 * assim `dg-pg06` casa com `/dg-pg06-captura-a` sem o operador ter que acertar
 * a barra inicial nem o sufixo da variação.
 */
export function daCampanha(path: string, caminhos: string[]): boolean {
  if (caminhos.length === 0) return true;
  const p = path.toLowerCase();
  return caminhos.some((c) => p.includes(c));
}

/** O filtro pode ser URL inteira, caminho ou pedaço de caminho. */
function caminhoDoFiltro(bruto: string | null | undefined): string | null {
  if (typeof bruto !== "string") return null;
  const t = bruto.trim().toLowerCase();
  if (!t) return null;
  if (/^https?:\/\//.test(t)) {
    try {
      const p = new URL(t).pathname.replace(/\/+$/, "");
      return p || null;
    } catch {
      return null;
    }
  }
  return t.split("?")[0].split("#")[0].replace(/\/+$/, "") || null;
}

// ─────────────────────────────────────────────────────────────
// O que vai no GTM
// ─────────────────────────────────────────────────────────────

/** Hosts onde http é legítimo — o resto do mundo é https. */
function ehLocal(hostname: string): boolean {
  const h = hostname.replace(/:\d+$/, "").toLowerCase();
  return (
    h === "localhost" ||
    h === "127.0.0.1" ||
    h === "::1" ||
    h === "[::1]" ||
    h.endsWith(".localhost") ||
    h.endsWith(".test")
  );
}

/**
 * A base pública desta API — é dela que sai o `src` do script.
 *
 * NÃO use `request.protocol` aqui. Atrás do Traefik ele lê o socket interno,
 * que é http puro, e o snippet sai `http://api.loyoladigital.com/t.js`. Colado
 * numa LP https, o navegador bloqueia como *active mixed content*: o script
 * nunca carrega, nenhum evento sai, e o painel fica vazio sem nenhum erro em
 * lugar algum. Foi exatamente o que aconteceu na primeira instalação real.
 *
 * O snippet é um artefato de copiar e colar: ele sobrevive à requisição que o
 * gerou e vai parar no GTM de outra pessoa. Protocolo errado ali não é um bug
 * que aparece no próximo deploy — é um bug que aparece dias depois, na forma de
 * "instalei e não acontece nada". Por isso https é forçado em vez de deduzido
 * de cabeçalho (`x-forwarded-proto` falta quando falta, e aí a falha volta
 * calada): host público só é servido por https.
 */
export function baseUrlPublica(hostname: string, configurada?: string | null): string {
  if (configurada) return configurada.replace(/\/+$/, "");
  return `${ehLocal(hostname) ? "http" : "https"}://${hostname}`;
}

/** A tag de HTML personalizado do GTM — uma linha, nada para configurar. */
export function snippetDoGtm(chave: string, baseUrl: string): string {
  return `<script src="${baseUrl.replace(/\/+$/, "")}/t.js?k=${chave}" defer></script>`;
}

/**
 * O coletor, como texto. Servido por `GET /t.js`.
 *
 * Escrito em ES5 à mão, sem build: ele roda na página do expert, em navegador
 * que não escolhemos, e um passo de build entre a edição e o que vai ao ar é
 * exatamente onde o tracking apodrece sem ninguém ver. Compacto porque é
 * carregado antes de tudo na LP.
 *
 * ## Transporte: `fetch(keepalive)` com `sendBeacon` de RESERVA
 *
 * Parece invertido — `sendBeacon` existe para o descarregamento da página. O
 * problema é que o beacon sai como requisição de tipo `ping`, que as listas de
 * privacidade bloqueiam, e `sendBeacon` devolve `true` ao ENFILEIRAR, mesmo
 * quando a extensão cancela em seguida. Falha em silêncio e o fallback nunca
 * roda. Com `fetch` o erro aparece e a reserva entra.
 *
 * `mode:'no-cors'` + `text/plain` fazem disto uma requisição simples: sem
 * preflight, sem precisar de CORS no servidor, de qualquer domínio. Não lemos a
 * resposta — é envio, não conversa.
 *
 * ## Respeita "Não me rastreie"
 *
 * `doNotTrack === '1'` e o script não faz nada. O GA4 ignora esse sinal; nós
 * não, e é o que torna o legítimo interesse defensável sem banner. Custa ~5% do
 * tráfego e é a razão de os números não baterem com o GA4 ao centavo.
 */
export function scriptDoColetor(): string {
  return `/* Loyola X — tracking de campanha. Sem cookie, sem dado pessoal. */
(function(){
"use strict";
try{
var D=document,W=window,N=navigator;
if(N.doNotTrack==="1"||W.doNotTrack==="1"||N.msDoNotTrack==="1")return;
/* Dentro de iframe NUNCA coleta. O mapa de calor do painel carrega a LP de
   verdade como fundo; sem esta linha, cada abertura do mapa viraria visita no
   numero do expert. Vale para qualquer embed, nao so o nosso. */
if(W.top!==W.self)return;
var S=D.currentScript;
if(!S){var L=D.getElementsByTagName("script");for(var i=L.length-1;i>=0;i--){if(L[i].src&&L[i].src.indexOf("/t.js?k=")>-1){S=L[i];break;}}}
if(!S||!S.src)return;
var M=/[?&]k=([a-f0-9]{24})/.exec(S.src);if(!M)return;
var K=M[1],EP=S.src.split("/t.js")[0]+"/api/t";
if(W.__lxOn)return;W.__lxOn=1;

function uid(){try{if(N.userAgent&&W.crypto&&W.crypto.randomUUID)return W.crypto.randomUUID();}catch(e){}
return "x"+Math.random().toString(36).slice(2,11)+Date.now().toString(36);}
function get(o,k){try{return o.getItem(k);}catch(e){return null;}}
function set(o,k,v){try{o.setItem(k,v);}catch(e){}}

/* Visitante: id sorteado, guardado em localStorage. Sem cookie — nada vai no
   cabeçalho de requisição nenhuma, e domínio de terceiro não alcança. */
var V=get(localStorage,"_lxv");if(!V){V=uid();set(localStorage,"_lxv",V);}
/* Sessão: 30min de inatividade encerra, como todo mundo conta. */
var SS=get(sessionStorage,"_lxs"),TT=parseInt(get(sessionStorage,"_lxt")||"0",10);
if(!SS||!TT||Date.now()-TT>18e5)SS=uid();
set(sessionStorage,"_lxs",SS);set(sessionStorage,"_lxt",""+Date.now());

function q(n){try{var m=new RegExp("[?&]"+n+"=([^&#]*)").exec(W.location.search);
return m?decodeURIComponent(m[1].replace(/\\+/g," ")).slice(0,200):null;}catch(e){return null;}}
var US=q("utm_source"),UM=q("utm_medium"),UC=q("utm_campaign"),UO=q("utm_content"),UT=q("utm_term");
var REF=null;try{REF=D.referrer&&D.referrer.indexOf(W.location.host)<0?D.referrer.slice(0,500):null;}catch(e){}

var Q=[],TMR=null;
function w(){return W.innerWidth||D.documentElement.clientWidth||0;}
function base(t){return {t:t,v:V,s:SS,p:W.location.pathname,hs:W.location.hostname,w:w(),h:H,ref:REF,us:US,um:UM,uc:UC,uo:UO,ut:UT};}
function env(){if(!Q.length)return;var b=JSON.stringify({k:K,e:Q});Q=[];
if(TMR){clearTimeout(TMR);TMR=null;}
try{var p=fetch(EP,{method:"POST",body:b,keepalive:true,mode:"no-cors",headers:{"Content-Type":"text/plain"}});
if(p&&p["catch"])p["catch"](function(){bea(b);});}catch(e){bea(b);}}
function bea(b){try{if(N.sendBeacon)N.sendBeacon(EP,b);}catch(e){}}
function add(o,agora){Q.push(o);set(sessionStorage,"_lxt",""+Date.now());
if(agora||Q.length>=20){env();return;}
if(!TMR)TMR=setTimeout(env,3000);}

/* ── Altura do documento ──
   Fica em cache e só é relida no resize: ler scrollHeight a cada quadro de
   rolagem força recálculo de layout e trava a página. Medida ANTES do
   primeiro evento porque \`base()\` a manda em todos — é o denominador do \`y\`,
   e sem ela o mapa de calor não tem contra o que desenhar. */
var H=0;
function altura(){H=Math.max(D.body?D.body.scrollHeight:0,D.documentElement?D.documentElement.scrollHeight:0,1);}
altura();
W.addEventListener("resize",function(){altura();},{passive:true});

/* ── Página ── */
add(base("pageview"),true);

/* ── Tempo de aba VISÍVEL, não tempo de aba aberta ──
   Aba em segundo plano não é leitura. Acumula e manda no fim. */
var vis=D.visibilityState==="visible",t0=Date.now(),seg=0;
/* Fecha o trecho que acabou. Usa o \`vis\` ANTIGO de propósito: o tempo decorrido
   pertence ao estado anterior, não ao que está começando agora. */
function conta(){if(vis){seg+=Math.round((Date.now()-t0)/1000);}t0=Date.now();}
function manda(){conta();if(seg>0){var o=base("engajamento");o.n=seg;seg=0;Q.push(o);}env();}
D.addEventListener("visibilitychange",function(){
conta();vis=D.visibilityState==="visible";
if(!vis)manda();},false);
/* Fechar a aba depois de escondê-la manda um \`seg\` zerado, e aí \`manda()\` não
   enfileira nada e \`env()\` sai na primeira linha. Não precisa de guarda. */
W.addEventListener("pagehide",manda,false);

/* ── Rolagem: cada marco uma vez ──
   A altura do documento fica em cache e só é relida no resize: ler scrollHeight
   a cada quadro de rolagem força recálculo de layout e trava a página. */
var marcos=[25,50,75,100],mi=0,rAF=0;
W.addEventListener("scroll",function(){if(rAF)return;
rAF=W.requestAnimationFrame?W.requestAnimationFrame(rola):setTimeout(rola,100);},{passive:true});
function rola(){rAF=0;if(mi>=marcos.length)return;
var y=W.pageYOffset||D.documentElement.scrollTop||0;
var pct=Math.min(100,Math.round(((y+(W.innerHeight||0))/H)*100));
while(mi<marcos.length&&pct>=marcos[mi]){var o=base("scroll");o.n=marcos[mi];add(o);mi++;}}

/* ── Cliques ──
   Fração do documento (0..1) + seletor do elemento, nunca pixel: o mesmo botão
   está em x=300 no notebook e x=120 no celular. Separar por aparelho acontece
   na leitura. */
var CLIQUES=0,ultX=0,ultY=0,ultT=0,seq=0;
var INTER="a,button,input,select,textarea,label,summary,[role=button],[role=link],[onclick],[type=submit]";
function sel(el){var p=[],n=0;
while(el&&el.nodeType===1&&n<4){
  if(el.id){p.unshift("#"+el.id);break;}
  var s=el.tagName.toLowerCase();
  var c=(typeof el.className==="string")?el.className.trim().split(/\\s+/).slice(0,2).join("."):"";
  if(c)s+="."+c;
  p.unshift(s);el=el.parentElement;n++;}
return p.join(">").slice(0,200);}
D.addEventListener("click",function(e){
try{
if(CLIQUES>=80)return;CLIQUES++;
var el=e.target;if(!el||el.nodeType!==1)return;
altura();
var dw=Math.max(D.documentElement?D.documentElement.scrollWidth:0,1);
var o=base("clique");
o.x=Math.min(1,Math.max(0,(e.pageX||0)/dw));
o.y=Math.min(1,Math.max(0,(e.pageY||0)/H));
o.sel=sel(el);
var it=el.closest?el.closest(INTER):null;
o.i=!!it;
var r="";try{r=(it||el).innerText||(it||el).value||(it||el).getAttribute("aria-label")||"";}catch(x){}
o.r=r?r.replace(/\\s+/g," ").trim().slice(0,80):null;
/* Raiva: 3+ cliques em 1s dentro de 30px. Marcado aqui porque o tempo entre
   cliques é conhecido no navegador, sem janela de SQL depois. */
var now=Date.now();
if(now-ultT<1000&&Math.abs((e.clientX||0)-ultX)<30&&Math.abs((e.clientY||0)-ultY)<30){seq++;}else{seq=1;}
ultX=e.clientX||0;ultY=e.clientY||0;ultT=now;
o.g=seq>=3;
add(o);
}catch(x){}
},true);

/* ── Lead: o formulário preenchido, sem configurar nada ──
   Ouve \`submit\` em QUALQUER formulário da página, na fase de captura. Captura
   e não borbulha porque quase toda LP faz \`preventDefault()\` para enviar por
   JS — na fase de borbulha o evento já teria sido cancelado e nunca chegaria
   aqui. O preço é ouvir também a tentativa que a validação da página vai
   recusar, e é por isso que só conta quem trouxe e-mail ou telefone de
   verdade.
   Os campos saem por heurística de \`type\`/\`name\`/\`id\`/\`autocomplete\`/
   \`placeholder\`, porque o HTML da LP é de outra pessoa e muda a cada variação.
   Senha e cartão são recusados aqui e de novo no servidor. */
var LEADS=0,RE_MAIL=/^[^\\s@]+@[^\\s@]+\\.[a-z]{2,}$/i;
function dig(v){return v?((""+v).replace(/\\D/g,"")).length:0;}
function campos(f){
var o={n:null,e:null,f:null,x:{}},n=0,els=f.querySelectorAll("input,select,textarea");
for(var i=0;i<els.length&&i<80;i++){
var el=els[i],tp=((el.type||el.tagName||"")+"").toLowerCase();
if(tp==="password"||tp==="hidden"||tp==="submit"||tp==="button"||tp==="reset"||tp==="file")continue;
if((tp==="checkbox"||tp==="radio")&&!el.checked)continue;
var v=(el.value==null?"":""+el.value).replace(/\\s+/g," ").trim();
if(!v)continue;v=v.slice(0,300);
var k=((el.name||"")+" "+(el.id||"")+" "+(el.getAttribute("autocomplete")||"")+" "+(el.getAttribute("placeholder")||"")).toLowerCase();
if(/senha|pass|pwd|cart|card|cvv|cvc|credit/.test(k))continue;
if(!o.e&&(tp==="email"||/mail/.test(k))){o.e=v;continue;}
if(!o.f&&(tp==="tel"||/phone|tel|whats|celular|fone|mobile/.test(k))){o.f=v;continue;}
if(!o.n&&/nome|name|given|fname/.test(k)&&!/user|login|last|sobre/.test(k)){o.n=v;continue;}
if(n<20){o.x[((el.name||el.id||("campo"+i))+"").slice(0,60)]=v;n++;}}
/* Campo sem nome, id nem placeholder existe, e aí só o formato acha o e-mail. */
if(!o.e){for(var c in o.x){if(RE_MAIL.test(o.x[c])){o.e=o.x[c];delete o.x[c];break;}}}
return o;}
function envia(d){if(LEADS>=3)return;LEADS++;var o=base("lead");if(d)o.ld=d;add(o,true);}
D.addEventListener("submit",function(e){
try{
var f=e.target;if(!f||f.nodeName!=="FORM")return;
var d=campos(f);
if(!RE_MAIL.test(d.e||"")&&dig(d.f)<8)return;
envia(d);
}catch(x){}
},true);

/* ── Gancho manual ──
   Para o popup que não usa \`<form>\` nenhum, ou que monta o envio em JS puro.
   Aceita os mesmos campos em nome curto ou longo:
   \`_lx.lead({email:"...",telefone:"...",nome:"..."})\`. Sem argumento conta só a
   conversão, sem identidade. */
W._lx={lead:function(d){
envia(d&&typeof d==="object"?{n:d.n||d.nome||null,e:d.e||d.email||null,f:d.f||d.telefone||d.tel||null,x:d.x||null}:null);
},versao:2};
}catch(e){}
})();
`;
}
