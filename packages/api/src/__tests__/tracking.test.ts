/**
 * O que o coletor aceita, o que descarta e de qual etapa é a página.
 *
 * O foco é o lado hostil: tudo que chega em `POST /api/t` vem do navegador de
 * um desconhecido, numa página que não é nossa. O teste existe para garantir
 * que um corpo malformado não derruba o lote inteiro e que nada fora do
 * esperado entra no banco.
 */

import { describe, expect, it } from "vitest";
import {
  aparelhoDaLargura,
  caminhoLimpo,
  chaveValida,
  novaChaveDeTracking,
  emailLimpo,
  MAX_CAMPOS_DO_LEAD,
  normalizarEnvio,
  normalizarEvento,
  normalizarLead,
  telefoneLimpo,
  resolverEtapa,
  scriptDoColetor,
  baseUrlPublica,
  daCampanha,
  MAX_CAMINHOS,
  normalizarCaminhos,
  snippetDoGtm,
} from "../services/tracking.js";

const base = {
  t: "pageview",
  v: "visitante-1",
  s: "sessao-1",
  p: "/inscricao",
  w: 390,
};

describe("chave", () => {
  it("gera 24 hex e se reconhece", () => {
    const chave = novaChaveDeTracking();
    expect(chave).toMatch(/^[a-f0-9]{24}$/);
    expect(chaveValida(chave)).toBe(true);
  });

  it("recusa o que não é do nosso formato", () => {
    for (const ruim of ["", "abc", "A".repeat(24), null, 42, `${"a".repeat(25)}`]) {
      expect(chaveValida(ruim)).toBe(false);
    }
  });
});

describe("aparelho", () => {
  it("separa pelas faixas de largura", () => {
    expect(aparelhoDaLargura(390)).toBe("mobile");
    expect(aparelhoDaLargura(767)).toBe("mobile");
    expect(aparelhoDaLargura(768)).toBe("tablet");
    expect(aparelhoDaLargura(1023)).toBe("tablet");
    expect(aparelhoDaLargura(1440)).toBe("desktop");
  });

  it("sem largura cai em mobile, não em desktop", () => {
    // Chutar desktop entortaria o mapa de calor: a maioria do tráfego pago
    // brasileiro é celular.
    expect(aparelhoDaLargura(null)).toBe("mobile");
    expect(aparelhoDaLargura(undefined)).toBe("mobile");
    expect(aparelhoDaLargura(0)).toBe("mobile");
    expect(aparelhoDaLargura(Number.NaN)).toBe("mobile");
  });
});

describe("caminho", () => {
  it("joga fora query e hash — é por onde PII entraria", () => {
    expect(caminhoLimpo("/obrigado?email=joao@x.com&telefone=11999")).toBe("/obrigado");
    expect(caminhoLimpo("/aula#parte-2")).toBe("/aula");
  });

  it("aceita URL inteira e guarda só o caminho", () => {
    expect(caminhoLimpo("https://expert.com.br/inscricao?utm_source=ig")).toBe("/inscricao");
  });

  it("barra final não cria duas páginas", () => {
    expect(caminhoLimpo("/obrigado/")).toBe("/obrigado");
    expect(caminhoLimpo("/obrigado")).toBe("/obrigado");
  });

  it("a raiz continua sendo a raiz", () => {
    expect(caminhoLimpo("/")).toBe("/");
    expect(caminhoLimpo("https://expert.com.br/")).toBe("/");
  });

  it("caixa alta não divide a mesma página em duas", () => {
    expect(caminhoLimpo("/Obrigado")).toBe("/obrigado");
  });

  it("recusa o que não é caminho", () => {
    expect(caminhoLimpo("")).toBeNull();
    expect(caminhoLimpo(null)).toBeNull();
    expect(caminhoLimpo(123)).toBeNull();
  });
});

describe("evento", () => {
  it("aceita um pageview inteiro", () => {
    const e = normalizarEvento({ ...base, ref: "https://instagram.com/", us: "ig", um: "cpc" });
    expect(e).toMatchObject({
      tipo: "pageview",
      path: "/inscricao",
      aparelho: "mobile",
      largura: 390,
      utmSource: "ig",
      utmMedium: "cpc",
      referrer: "https://instagram.com/",
    });
  });

  it("sem tipo, visitante, sessão ou caminho é descartado", () => {
    expect(normalizarEvento({ ...base, t: "inventado" })).toBeNull();
    expect(normalizarEvento({ ...base, t: undefined })).toBeNull();
    expect(normalizarEvento({ ...base, v: undefined })).toBeNull();
    expect(normalizarEvento({ ...base, s: "" })).toBeNull();
    expect(normalizarEvento({ ...base, p: undefined })).toBeNull();
    expect(normalizarEvento(null)).toBeNull();
    expect(normalizarEvento("texto")).toBeNull();
  });

  it("id forjado com caractere estranho não passa", () => {
    expect(normalizarEvento({ ...base, v: "<script>alert(1)</script>" })).toBeNull();
    expect(normalizarEvento({ ...base, v: "a".repeat(37) })).toBeNull();
  });

  it("clique: fração fora de 0..1 é presa no limite", () => {
    const e = normalizarEvento({ ...base, t: "clique", x: 5, y: -2, sel: "button.cta", i: true });
    expect(e?.x).toBe(1);
    expect(e?.y).toBe(0);
    expect(e?.seletor).toBe("button.cta");
    expect(e?.interativo).toBe(true);
  });

  it("campo de clique só vale em clique", () => {
    // Um pageview carregando x/y seria evento inventado entrando como clique na
    // hora de desenhar o mapa.
    const e = normalizarEvento({ ...base, x: 0.5, y: 0.5, sel: "div", i: true, g: true });
    expect(e?.x).toBeNull();
    expect(e?.seletor).toBeNull();
    expect(e?.interativo).toBeNull();
    expect(e?.raiva).toBeNull();
  });

  it("scroll só aceita 0..100", () => {
    expect(normalizarEvento({ ...base, t: "scroll", n: 75 })?.valor).toBe(75);
    expect(normalizarEvento({ ...base, t: "scroll", n: 140 })?.valor).toBeNull();
    expect(normalizarEvento({ ...base, t: "scroll", n: -1 })?.valor).toBeNull();
  });

  it("engajamento tem teto de 2h — aba esquecida aberta não é leitura", () => {
    expect(normalizarEvento({ ...base, t: "engajamento", n: 95 })?.valor).toBe(95);
    expect(normalizarEvento({ ...base, t: "engajamento", n: 86_400 })?.valor).toBeNull();
  });

  it("texto gigante é cortado, não rejeitado", () => {
    const e = normalizarEvento({ ...base, t: "clique", sel: "a".repeat(500), r: "b".repeat(500) });
    expect(e?.seletor).toHaveLength(200);
    expect(e?.rotulo).toHaveLength(80);
  });
});

describe("envio", () => {
  it("evento ruim não derruba o lote", () => {
    // É o comportamento central: o navegador do visitante não tem como
    // corrigir nada, e erro aqui faria o script reenviar em laço.
    const r = normalizarEnvio({
      k: "a".repeat(24),
      e: [base, { lixo: true }, { ...base, t: "scroll", n: 50 }, null],
    });
    expect(r?.eventos).toHaveLength(2);
    expect(r?.eventos.map((e) => e.tipo)).toEqual(["pageview", "scroll"]);
  });

  it("sem chave válida não há envio", () => {
    expect(normalizarEnvio({ k: "curta", e: [base] })).toBeNull();
    expect(normalizarEnvio({ e: [base] })).toBeNull();
    expect(normalizarEnvio({ k: "a".repeat(24) })).toBeNull();
    expect(normalizarEnvio(null)).toBeNull();
  });

  it("lote gigante é cortado no teto", () => {
    const r = normalizarEnvio({ k: "a".repeat(24), e: Array(500).fill(base) });
    expect(r?.eventos).toHaveLength(60);
  });
});

describe("etapa da página", () => {
  const etapas = [
    { id: "capt", filtro: "/inscricao", links: [] },
    { id: "obr", filtro: "/obrigado", links: [] },
    { id: "obr-vip", filtro: "/obrigado-vip", links: [] },
    { id: "vendas", filtro: null, links: ["https://expert.com.br/carrinho"] },
  ];

  it("casa pelo filtro que a etapa já tem para o GA4", () => {
    expect(resolverEtapa("/inscricao", etapas)).toBe("capt");
  });

  it("o filtro mais longo ganha", () => {
    // Sem isto, a página da etapa VIP cairia na etapa de obrigado comum.
    expect(resolverEtapa("/obrigado-vip", etapas)).toBe("obr-vip");
    expect(resolverEtapa("/obrigado", etapas)).toBe("obr");
  });

  it("usa também o link de LP da etapa", () => {
    expect(resolverEtapa("/carrinho", etapas)).toBe("vendas");
  });

  it("página que ninguém reclamou fica sem etapa, e não na primeira", () => {
    expect(resolverEtapa("/politica-de-privacidade", etapas)).toBeNull();
  });

  it("filtro vazio ou raiz não captura tudo", () => {
    // Uma etapa com link "https://expert.com.br/" casaria com qualquer página.
    const frouxas = [{ id: "x", filtro: "/", links: ["https://expert.com.br/"] }];
    expect(resolverEtapa("/qualquer-coisa", frouxas)).toBeNull();
  });
});

// O GTM é do domínio inteiro. Na primeira instalação real, o funil
// dg-pg06-dez-26 recebeu /dg-pg-l01-bf26-downsell-a, /cpf-lista-de-espera e
// /render — três páginas de OUTRAS campanhas do mesmo expert.
describe("quais caminhos são da campanha", () => {
  const alheios = ["/dg-pg-l01-bf26-downsell-a", "/cpf-lista-de-espera", "/render"];

  it("sem seleção, tudo passa — é o modo descoberta", () => {
    for (const p of [...alheios, "/dg-pg06-captura-a"]) {
      expect(daCampanha(p, [])).toBe(true);
    }
  });

  it("com a seleção, o alheio fica de fora e a variação entra", () => {
    const sel = normalizarCaminhos(["dg-pg06"]);
    expect(daCampanha("/dg-pg06-captura-a", sel)).toBe(true);
    expect(daCampanha("/dg-pg06-captura-b", sel)).toBe(true);
    expect(daCampanha("/dg-pg06-obrigado", sel)).toBe(true);
    for (const p of alheios) expect(daCampanha(p, sel)).toBe(false);
  });

  it("casa por substring: não exige acertar a barra inicial", () => {
    expect(daCampanha("/dg-pg06-captura-a", ["dg-pg06"])).toBe(true);
    expect(daCampanha("/DG-PG06-Captura-A", ["dg-pg06"])).toBe(true);
  });

  it("aceita URL inteira colada do navegador e joga a query fora", () => {
    expect(
      normalizarCaminhos(["https://lps.danilogato.com.br/dg-pg06-captura-a/?utm_source=ig"]),
    ).toEqual(["/dg-pg06-captura-a"]);
  });

  it("'/' não vira seleção: casaria com tudo e esconderia o modo descoberta", () => {
    expect(normalizarCaminhos(["/", "  ", "dg-pg06"])).toEqual(["dg-pg06"]);
  });

  it("não duplica, respeita o teto e ignora o que não é lista", () => {
    // Caixa diferente é o mesmo caminho; barra inicial é outro texto e fica
    // (redundante por substring, mas inofensivo — não vale código para unificar).
    expect(normalizarCaminhos(["dg-pg06", "DG-PG06", "/dg-pg06"])).toEqual([
      "dg-pg06",
      "/dg-pg06",
    ]);
    expect(normalizarCaminhos(Array.from({ length: 300 }, (_, i) => `/p${i}`))).toHaveLength(
      MAX_CAMINHOS,
    );
    expect(normalizarCaminhos("dg-pg06")).toEqual([]);
    expect(normalizarCaminhos(null)).toEqual([]);
  });
});

describe("o que vai no GTM", () => {
  it("o snippet é uma linha com a chave e sem barra dobrada", () => {
    const chave = "a".repeat(24);
    expect(snippetDoGtm(chave, "https://api.loyoladigital.com/")).toBe(
      `<script src="https://api.loyoladigital.com/t.js?k=${chave}" defer></script>`,
    );
  });

  // A primeira instalação real (dg-pg06, GTM do Danilo) não coletou NADA porque
  // o painel entregou `http://api.loyoladigital.com/t.js`: atrás do Traefik o
  // `request.protocol` lê o socket interno. Numa LP https o navegador bloqueia
  // como mixed content, em silêncio. Estes três testes existem para isso.
  it("host público sai sempre em https, nunca no protocolo do socket", () => {
    expect(baseUrlPublica("api.loyoladigital.com")).toBe("https://api.loyoladigital.com");
    expect(snippetDoGtm("b".repeat(24), baseUrlPublica("api.loyoladigital.com"))).toContain(
      'src="https://',
    );
  });

  it("host local continua http, senão não se desenvolve", () => {
    expect(baseUrlPublica("localhost:3001")).toBe("http://localhost:3001");
    expect(baseUrlPublica("127.0.0.1:3001")).toBe("http://127.0.0.1:3001");
    expect(baseUrlPublica("api.test")).toBe("http://api.test");
  });

  it("API_PUBLIC_URL manda, e sem barra no fim", () => {
    expect(baseUrlPublica("qualquer", "https://api.loyoladigital.com/")).toBe(
      "https://api.loyoladigital.com",
    );
  });

  it("o coletor respeita Não me rastreie e não usa cookie", () => {
    const js = scriptDoColetor();
    expect(js).toContain("doNotTrack");
    // `document.cookie` nunca aparece: é o que torna o legítimo interesse
    // defensável sem banner de consentimento.
    expect(js).not.toContain("document.cookie");
    expect(js).not.toContain(".cookie");
  });

  it("o coletor é JavaScript válido", () => {
    // Escrito à mão, sem passo de build, e servido para o navegador de todo
    // visitante de toda LP: um erro de sintaxe aqui não quebra o deploy, quebra
    // a coleta inteira em silêncio. `new Function` compila sem executar.
    expect(() => new Function(scriptDoColetor())).not.toThrow();
  });

  it("o coletor NÃO coleta dentro de iframe", () => {
    // O mapa de calor carrega a LP de verdade como fundo. Sem este guarda, cada
    // abertura do mapa viraria visita no número do expert.
    expect(scriptDoColetor()).toContain("W.top!==W.self");
  });

  it("o coletor manda a altura do documento, e mede antes do primeiro evento", () => {
    const js = scriptDoColetor();
    // `h` é o denominador do `y`: sem ele a fração não volta a ser posição.
    expect(js).toContain("h:H");
    expect(js).toContain("hs:W.location.hostname");
    // A ordem importa: `base()` manda `H` em TODO evento, e o pageview é o
    // primeiro. Se a medição ficar depois, o pageview sai com altura indefinida.
    const medicao = js.indexOf("var H=0");
    const pageview = js.indexOf('add(base("pageview")');
    expect(medicao).toBeGreaterThan(-1);
    expect(medicao).toBeLessThan(pageview);
  });

  it("o coletor manda por fetch com sendBeacon de reserva, não o contrário", () => {
    // sendBeacon devolve `true` ao enfileirar mesmo quando a extensão cancela
    // depois — se fosse o principal, a falha seria silenciosa e o fallback
    // nunca rodaria.
    const js = scriptDoColetor();
    expect(js.indexOf("fetch(")).toBeGreaterThan(-1);
    expect(js.indexOf("fetch(")).toBeLessThan(js.indexOf("sendBeacon"));
    expect(js).toContain('keepalive:true');
  });
});

describe("lead do formulário", () => {
  it("e-mail vira minúsculo e o formato é exigido", () => {
    expect(emailLimpo("  Vaza@Exemplo.COM.br ")).toBe("vaza@exemplo.com.br");
    expect(emailLimpo("sem-arroba")).toBeNull();
    expect(emailLimpo("a@b")).toBeNull();
    expect(emailLimpo("a@b.c")).toBeNull();
    expect(emailLimpo(123)).toBeNull();
  });

  it("telefone perde a máscara — é o que faz casar com a planilha de vendas", () => {
    expect(telefoneLimpo("(11) 99999-9999")).toBe("11999999999");
    expect(telefoneLimpo("+55 11 99999 9999")).toBe("5511999999999");
    // Abaixo de 8 dígitos não é telefone; acima de 15 estourou o E.164.
    expect(telefoneLimpo("1234")).toBeNull();
    expect(telefoneLimpo("1".repeat(16))).toBeNull();
  });

  it("sem e-mail NEM telefone não é lead", () => {
    // É formulário de busca, cupom, ou tentativa que a validação da página vai
    // recusar — e ouvimos na fase de captura, então ela chega aqui igual.
    expect(normalizarLead({ n: "João" })).toBeNull();
    expect(normalizarLead({ e: "não-é-email", f: "123" })).toBeNull();
    expect(normalizarLead(null)).toBeNull();
  });

  it("telefone sozinho já é lead", () => {
    // Muita LP brasileira captura só WhatsApp.
    expect(normalizarLead({ f: "(11) 98888-7777" })).toEqual({
      nome: null,
      email: null,
      telefone: "11988887777",
      campos: {},
    });
  });

  it("senha e cartão são recusados mesmo mandados na mão", () => {
    // O coletor já recusa no navegador por nome de campo. Esta é a segunda
    // barreira, porque `_lx.lead({...})` colado na mão passa por fora dele.
    const lead = normalizarLead({
      e: "ok@exemplo.com",
      x: { senha: "123456", card_number: "4111", cvv: "999", cidade: "Recife" },
    });
    expect(lead?.campos).toEqual({ cidade: "Recife" });
  });

  it("CPF é aceito de propósito", () => {
    // Existe campanha cujo campo de captura é exatamente ele
    // (`/cpf-lista-de-espera`); descartar calado repetiria o defeito do
    // snippet em http.
    const lead = normalizarLead({ e: "ok@exemplo.com", x: { cpf: "000.000.000-00" } });
    expect(lead?.campos.cpf).toBe("000.000.000-00");
  });

  it("os campos extras têm teto", () => {
    const x: Record<string, string> = {};
    for (let i = 0; i < MAX_CAMPOS_DO_LEAD + 10; i++) x[`c${i}`] = "v";
    const lead = normalizarLead({ e: "ok@exemplo.com", x });
    expect(Object.keys(lead?.campos ?? {})).toHaveLength(MAX_CAMPOS_DO_LEAD);
  });

  it("evento lead sem identidade continua sendo a marca da conversão", () => {
    // `_lx.lead()` sem argumento: a taxa visitante→lead não pode depender de o
    // formulário ter entregado contato.
    const ev = normalizarEvento({ ...base, t: "lead" });
    expect(ev?.tipo).toBe("lead");
    expect(ev?.lead).toBeNull();
  });

  it("só o tipo lead carrega identidade", () => {
    // Um pageview com `ld` no corpo é corpo forjado — não pode virar lead.
    const ev = normalizarEvento({ ...base, ld: { e: "vaza@exemplo.com" } });
    expect(ev?.tipo).toBe("pageview");
    expect(ev?.lead).toBeNull();
  });

  it("o lead chega pelo lote normal", () => {
    const envio = normalizarEnvio({
      k: "a".repeat(24),
      e: [{ ...base, t: "lead", ld: { n: "Ana", e: "ANA@x.com.br", f: "(81) 99999-1234" } }],
    });
    expect(envio?.eventos[0]?.lead).toEqual({
      nome: "Ana",
      email: "ana@x.com.br",
      telefone: "81999991234",
      campos: {},
    });
  });

  it("o coletor ouve submit na fase de CAPTURA", () => {
    // Quase toda LP faz preventDefault para enviar por JS. Na fase de borbulha
    // o evento já teria sido cancelado e nunca chegaria ao coletor.
    const js = scriptDoColetor();
    const i = js.indexOf('D.addEventListener("submit"');
    expect(i).toBeGreaterThan(-1);
    expect(js.slice(i, i + 400)).toContain("},true);");
  });

  it("o coletor não lê campo de senha nem de cartão", () => {
    const js = scriptDoColetor();
    expect(js).toContain('tp==="password"');
    expect(js).toContain("senha|pass|pwd|cart|card|cvv|cvc|credit");
  });
});
