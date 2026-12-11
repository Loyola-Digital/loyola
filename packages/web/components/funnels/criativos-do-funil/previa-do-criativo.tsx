"use client";

import { useEffect, useRef } from "react";
import { Instagram, Play } from "lucide-react";
import type { LinhaDoCriativo } from "@loyola-x/shared/src/criativos-do-funil";
import { useVideoSource, type MetaAdCreative } from "@/lib/hooks/use-traffic-analytics";
import { creativePermalink, rotuloDoPermalink } from "@/lib/utils/creative-permalink";
import { metricasDaLinha, type MetricasDaLinha } from "@/lib/utils/destaques-de-criativos";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MiniaturaDoCriativo, imagemDoCriativo, tipoDoCriativo } from "./miniatura";
import { ValorDaMetrica, type FormatoDaMetrica } from "./celula";

/**
 * Story 18.113 (AC9) — a prévia do criativo.
 *
 * O `CreativeLightbox` da galeria (`top-creatives-gallery.tsx`) é privado e tem
 * a grade fixa da etapa (impressões, cliques, CTR, CPL Pago), que esta API não
 * manda. Exportá-lo não basta: trocar a grade mudaria a galeria. Por isso esta
 * janela é própria (Dialog do shadcn), com os mesmos hooks de mídia da galeria
 * (`useVideoSource`, `creativePermalink`) e a grade do AC3 ao lado. Fecha no ✕,
 * no clique fora e no Esc (Radix); ao fechar, o vídeo sai da tela e para.
 */
export interface PreviaAberta {
  linha: LinhaDoCriativo;
  creative: MetaAdCreative | undefined;
}

const GRADE: { id: keyof MetricasDaLinha; rotulo: string; formato: FormatoDaMetrica }[] = [
  { id: "investimento", rotulo: "Investimento", formato: "moeda" },
  { id: "leads", rotulo: "Leads", formato: "inteiro" },
  { id: "cpl", rotulo: "CPL", formato: "moeda" },
  { id: "leadsComFaixa", rotulo: "Leads com faixa", formato: "inteiro" },
  { id: "pctAB", rotulo: "% Faixa A+B", formato: "pct" },
  { id: "vendas", rotulo: "Vendas", formato: "inteiro" },
  { id: "faturamento", rotulo: "Faturamento", formato: "moeda" },
  { id: "roas", rotulo: "ROAS", formato: "roas" },
];

function MidiaDoCriativo({ projectId, previa }: { projectId: string; previa: PreviaAberta }) {
  const { creative, linha } = previa;
  const ehVideo = creative?.objectType === "VIDEO";
  const { data: video } = useVideoSource(ehVideo ? projectId : null, ehVideo ? (creative?.videoId ?? null) : null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  // Ao fechar (desmontar), o vídeo para — mesmo que o navegador demore a soltar o elemento.
  useEffect(() => {
    const el = videoRef.current;
    return () => el?.pause();
  }, [video?.sourceUrl]);

  const imagem = imagemDoCriativo(creative);
  const permalink = creativePermalink(creative ?? null);

  if (ehVideo && video?.sourceUrl) {
    return (
      <video
        ref={videoRef}
        key={video.sourceUrl}
        src={video.sourceUrl}
        controls
        autoPlay
        poster={imagem ?? undefined}
        className="max-h-[60vh] w-full rounded-lg bg-black object-contain"
        data-previa="video"
      />
    );
  }
  if (ehVideo && video?.embedHtml) {
    const src = video.embedHtml.match(/src="([^"]+)"/)?.[1]?.replace(/&amp;/g, "&");
    if (src) {
      return (
        <iframe
          src={`${src}&autoplay=1`}
          title={linha.nome}
          className="h-[60vh] w-full rounded-lg border-0 bg-black"
          allow="autoplay; encrypted-media; fullscreen"
          allowFullScreen
          data-previa="video"
        />
      );
    }
  }
  return (
    <div className="flex flex-col items-center gap-3">
      {imagem ? (
        <img src={imagem} alt={linha.nome} className="max-h-[60vh] w-full rounded-lg object-contain" data-previa="imagem" />
      ) : (
        <MiniaturaDoCriativo nome={linha.nome} creative={creative} tamanho={160} onAbrir={() => undefined} />
      )}
      {ehVideo && !video && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Play className="h-3.5 w-3.5" /> Carregando o vídeo…
        </p>
      )}
      {permalink && (
        <a
          href={permalink}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
        >
          <Instagram className="h-3 w-3" /> {rotuloDoPermalink(permalink)}
        </a>
      )}
    </div>
  );
}

export function PreviaDoCriativo({
  projectId,
  previa,
  motivoDasFaixas,
  onFechar,
}: {
  projectId: string;
  previa: PreviaAberta | null;
  motivoDasFaixas: string | null;
  onFechar: () => void;
}) {
  const m = previa ? metricasDaLinha(previa.linha, motivoDasFaixas) : null;
  const tipo = previa ? tipoDoCriativo(previa.creative) : null;
  return (
    <Dialog open={previa !== null} onOpenChange={(aberta) => !aberta && onFechar()}>
      <DialogContent className="sm:max-w-4xl">
        {previa && m && (
          <>
            <DialogHeader>
              <DialogTitle className="truncate pr-6">{previa.linha.nome}</DialogTitle>
              <DialogDescription>
                {tipo ? `${tipo} · ` : ""}
                {previa.linha.anuncios} {previa.linha.anuncios === 1 ? "anúncio" : "anúncios"} em {previa.linha.campanhas}{" "}
                {previa.linha.campanhas === 1 ? "campanha" : "campanhas"} · métricas no período
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 md:grid-cols-[1fr_260px]">
              <MidiaDoCriativo projectId={projectId} previa={previa} />
              <dl className="grid grid-cols-2 content-start gap-3" data-previa="metricas">
                {GRADE.map((g) => (
                  <div key={g.id} className="rounded-lg border border-border p-2">
                    <dt className="text-[10px] text-muted-foreground">{g.rotulo}</dt>
                    <dd className="text-sm font-semibold tabular-nums">
                      <ValorDaMetrica metrica={m[g.id]} formato={g.formato} />
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
