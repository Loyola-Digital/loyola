import { describe, expect, it } from "vitest";
import { hostDePosthogValido, literal } from "../services/posthog.js";

/**
 * O host é digitado na tela. Sem esta trava, a credencial do PostHog viraria um
 * proxy para qualquer endereço que a VPS alcança (SSRF) — inclusive o metadata
 * da nuvem e o Postgres interno.
 */
describe("hostDePosthogValido", () => {
  it("aceita as duas nuvens do PostHog", () => {
    expect(hostDePosthogValido("https://us.posthog.com")).toBe(true);
    expect(hostDePosthogValido("https://eu.posthog.com")).toBe(true);
    expect(hostDePosthogValido("https://posthog.com")).toBe(true);
  });

  it("recusa http sem TLS", () => {
    expect(hostDePosthogValido("http://us.posthog.com")).toBe(false);
  });

  it("recusa endereço interno", () => {
    expect(hostDePosthogValido("https://127.0.0.1")).toBe(false);
    expect(hostDePosthogValido("https://localhost")).toBe(false);
    expect(hostDePosthogValido("https://169.254.169.254")).toBe(false);
    expect(hostDePosthogValido("https://10.0.1.22:8080")).toBe(false);
  });

  // O truque clássico: um domínio que só TERMINA parecido.
  it("recusa domínio que apenas imita o nome", () => {
    expect(hostDePosthogValido("https://posthog.com.atacante.net")).toBe(false);
    expect(hostDePosthogValido("https://naoposthog.com")).toBe(false);
    expect(hostDePosthogValido("https://evil-posthog.com")).toBe(false);
  });

  it("recusa lixo", () => {
    expect(hostDePosthogValido("")).toBe(false);
    expect(hostDePosthogValido("us.posthog.com")).toBe(false);
    expect(hostDePosthogValido("file:///etc/passwd")).toBe(false);
  });
});

/**
 * Regressão 07/12/2026: a consulta saiu com `JSON.stringify`, que usa aspas
 * DUPLAS — e no HogQL aspas duplas são identificador, não texto. O PostHog
 * respondeu `Unable to resolve field: 2026-11-08 00:00:00` e o bloco não abria.
 */
describe("literal (HogQL)", () => {
  it("usa aspas simples, não duplas", () => {
    expect(literal("onboarding_quiz_started")).toBe("'onboarding_quiz_started'");
    expect(literal("2026-11-08 00:00:00")).toBe("'2026-11-08 00:00:00'");
    expect(literal("x")).not.toContain('"');
  });

  it("escapa aspa simples com barra invertida, do jeito do ClickHouse", () => {
    // literal("d'agua") tem de render  'd\'agua'  no HogQL.
    expect(literal("d'agua")).toBe("'d\\'agua'");
  });

  it("escapa a própria barra invertida antes", () => {
    // Uma barra na entrada vira duas no literal, senão ela escaparia a aspa final.
    expect(literal("a\\b")).toBe("'a\\\\b'");
  });
});
