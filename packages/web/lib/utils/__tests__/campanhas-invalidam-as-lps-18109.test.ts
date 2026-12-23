// @vitest-environment jsdom
/**
 * Story 18.109 (AC3) — salvar campanhas relê as tabelas de LPs e de Criativos;
 * salvar outra coisa, não. Os hooks reais, com o `apiClient` espião.
 */
import { createElement, type ReactNode } from "react";
import { renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useUpdateStage } from "@/lib/hooks/use-funnel-stages";
import { useUpdateFunnel } from "@/lib/hooks/use-funnels";
import { opcoesDaQueryCreativePerformance } from "@/lib/hooks/useStageCreativePerformance";

vi.mock("@/lib/hooks/use-api-client", () => ({ useApiClient: () => async () => ({}) }));

const CAMPANHAS = { campaigns: [{ id: "1", name: "c" }] };
const chave = (etapa: string, venda?: "produto_principal") =>
  opcoesDaQueryCreativePerformance(async () => ({}) as never, "f", etapa, 90, venda).queryKey;

let qc: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: qc }, children);
const invalidada = (k: readonly unknown[]) => qc.getQueryState(k)?.isInvalidated;

beforeEach(() => {
  qc = new QueryClient();
  for (const k of [chave("s"), chave("s", "produto_principal"), chave("outra")]) qc.setQueryData(k, {});
});

describe("Story 18.109 — useUpdateStage", () => {
  // Mutação: não invalidar → a tabela fica até 5 min (staleTime) com as campanhas antigas.
  it("com `campaigns`: relê as duas vendas da etapa, e só dela", async () => {
    const { result } = renderHook(() => useUpdateStage("p", "f", "s"), { wrapper });
    await result.current.mutateAsync(CAMPANHAS);
    expect(invalidada(chave("s"))).toBe(true);
    expect(invalidada(chave("s", "produto_principal"))).toBe(true);
    expect(invalidada(chave("outra"))).toBe(false);
  });

  // Mutação: invalidar sempre → cada nota do dia releria a Meta.
  it("sem `campaigns`: não relê", async () => {
    const { result } = renderHook(() => useUpdateStage("p", "f", "s"), { wrapper });
    await result.current.mutateAsync({ dayNotes: { "2026-12-23": "nota" } });
    expect(invalidada(chave("s"))).toBe(false);
  });
});

describe("Story 18.109 — useUpdateFunnel", () => {
  it("com `campaigns`: relê todas as etapas do funil; sem, nenhuma", async () => {
    const { result } = renderHook(() => useUpdateFunnel("p", "f"), { wrapper });
    await result.current.mutateAsync({ name: "novo" });
    expect(invalidada(chave("s"))).toBe(false);
    await result.current.mutateAsync(CAMPANHAS);
    expect(invalidada(chave("s"))).toBe(true);
    expect(invalidada(chave("outra"))).toBe(true);
  });
});
