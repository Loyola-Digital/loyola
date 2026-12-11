"use client";

import { useMemo, useState } from "react";
import { AlertTriangle } from "lucide-react";
import type { CriativosDoFunilResposta, LinhaDoCriativo } from "@loyola-x/shared/src/criativos-do-funil";
import { useAdCreatives } from "@/lib/hooks/use-traffic-analytics";
import {
  ORDEM_INICIAL,
  LINHAS_DO_TOPO,
  escolherDestaques,
  motivoSemFaixas,
  ordenarLinhas,
  proximaOrdem,
  type OrdemDaTabela,
} from "@/lib/utils/destaques-de-criativos";
import {
  avisosDosCriativos,
  textosDaMetodologia,
  type EstadoDosCriativosDoFunil,
} from "@/lib/utils/criativos-do-funil";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { CartoesDeDestaque } from "./cartoes-de-destaque";
import { TabelaDosCriativos } from "./tabela-dos-criativos";
import { MetodologiaDosCriativos } from "./metodologia";
import { PreviaDoCriativo, type PreviaAberta } from "./previa-do-criativo";

/** O teto de `ad-creatives` por pedido (`AD_CREATIVES_LIMIT` da API). */
const MINIATURAS_POR_PEDIDO = 50;

/** Enquanto carrega: esqueleto, sem número (AC11). */
export function EsqueletoDosCriativos() {
  return (
    <div className="space-y-4" data-esqueleto>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Skeleton className="h-32" />
        <Skeleton className="h-32" />
        <Skeleton className="h-32" />
      </div>
      <Skeleton className="h-64" />
    </div>
  );
}

function Aviso({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>{children}</span>
    </div>
  );
}

function SecaoComNumeros({ projectId, dados }: { projectId: string; dados: CriativosDoFunilResposta }) {
  const [ordem, setOrdem] = useState<OrdemDaTabela>(ORDEM_INICIAL);
  const [mostrarTodas, setMostrarTodas] = useState(false);
  const [previa, setPrevia] = useState<PreviaAberta | null>(null);

  const motivoDasFaixas = motivoSemFaixas(dados);
  const cartoes = useMemo(() => escolherDestaques(dados), [dados]);
  const linhasOrdenadas = useMemo(
    () => ordenarLinhas(dados.linhas, ordem, motivoDasFaixas),
    [dados.linhas, ordem, motivoDasFaixas],
  );

  // As miniaturas pedidas: os vencedores e as linhas à vista (o pedido tem teto de 50).
  const visiveis = mostrarTodas ? linhasOrdenadas : linhasOrdenadas.slice(0, LINHAS_DO_TOPO);
  const ids = useMemo(() => {
    const todos = [
      ...cartoes.flatMap((c) => (c.vencedor ? [c.vencedor.adIdRepresentante] : [])),
      ...visiveis.map((l) => l.adIdRepresentante),
    ].filter(Boolean);
    return [...new Set(todos)].slice(0, MINIATURAS_POR_PEDIDO).sort();
  }, [cartoes, visiveis]);
  const { data: midia } = useAdCreatives(projectId, ids);
  const porAnuncio = useMemo(() => new Map((midia?.creatives ?? []).map((c) => [c.adId, c])), [midia]);
  const criativoDe = (adId: string) => porAnuncio.get(adId);
  const abrir = (linha: LinhaDoCriativo) => setPrevia({ linha, creative: criativoDe(linha.adIdRepresentante) });

  const avisos = avisosDosCriativos(dados);

  return (
    <div className="space-y-6">
      <CartoesDeDestaque cartoes={cartoes} criativoDe={criativoDe} onAbrir={abrir} />

      {avisos.length > 0 && (
        <div className="space-y-2" data-avisos>
          {avisos.map((a) => (
            <Aviso key={a}>{a}</Aviso>
          ))}
        </div>
      )}

      {dados.linhas.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhum anúncio das campanhas do funil gastou no período.</p>
      ) : null}
      <TabelaDosCriativos
        linhasOrdenadas={linhasOrdenadas}
        ordem={ordem}
        onOrdenar={(coluna) => setOrdem((atual) => proximaOrdem(atual, coluna))}
        mostrarTodas={mostrarTodas}
        onMostrarTodas={setMostrarTodas}
        naoIdentificado={dados.naoIdentificado}
        total={dados.total}
        motivoDasFaixas={motivoDasFaixas}
        criativoDe={criativoDe}
        onAbrir={abrir}
      />

      <MetodologiaDosCriativos textos={textosDaMetodologia(dados)} />

      <PreviaDoCriativo
        projectId={projectId}
        previa={previa}
        motivoDasFaixas={motivoDasFaixas}
        onFechar={() => setPrevia(null)}
      />
    </div>
  );
}

/** A seção inteira, a partir do estado do hook (AC6–AC11). */
export function SecaoDosCriativos({
  projectId,
  estado,
  onRecarregar,
}: {
  projectId: string;
  estado: EstadoDosCriativosDoFunil;
  onRecarregar: () => void;
}) {
  if (estado.tipo === "carregando") return <EsqueletoDosCriativos />;
  if (estado.tipo === "convidado") {
    return <p className="text-sm text-muted-foreground">A seção Criativos não está disponível para convidados.</p>;
  }
  if (estado.tipo === "sem") {
    return (
      <div className="space-y-3 rounded-xl border border-border p-6 text-center" data-secao-sem-numero>
        <p className="text-3xl font-bold text-muted-foreground">—</p>
        <p className="text-sm text-muted-foreground">{estado.motivo}</p>
        <Button variant="outline" size="sm" onClick={onRecarregar}>
          Tentar de novo
        </Button>
      </div>
    );
  }
  return <SecaoComNumeros projectId={projectId} dados={estado.dados} />;
}
