"use client";

import { useEffect, useState } from "react";
import { ImageOff, Play } from "lucide-react";
import type { MetaAdCreative } from "@/lib/hooks/use-traffic-analytics";

/** O tipo da peça na linha cinza da tabela e na prévia (AC7). */
export function tipoDoCriativo(creative: MetaAdCreative | null | undefined): string | null {
  if (!creative) return null;
  if (creative.objectType === "VIDEO") return "vídeo";
  if (creative.objectType === "CAROUSEL") return "carrossel";
  return "imagem";
}

/** A imagem da miniatura: a mesma ordem da galeria (miniatura, depois a imagem). */
export function imagemDoCriativo(creative: MetaAdCreative | null | undefined): string | null {
  return creative?.thumbnailUrl || creative?.imageUrl || null;
}

/**
 * A miniatura clicável (abre a prévia, AC9). Sem imagem — ou com a imagem da
 * Meta expirada —, o ícone "sem prévia" da galeria (item 6 do Fora do escopo).
 */
export function MiniaturaDoCriativo({
  nome,
  creative,
  tamanho,
  onAbrir,
}: {
  nome: string;
  creative: MetaAdCreative | null | undefined;
  /** Lado em px: 52 na tabela (AC7), maior nos cartões. */
  tamanho: number;
  onAbrir: () => void;
}) {
  const [falhou, setFalhou] = useState(false);
  const src = imagemDoCriativo(creative);
  // A falha é da imagem: outra imagem tenta de novo (como `CreativeThumbnail` da galeria).
  useEffect(() => setFalhou(false), [src]);
  return (
    <button
      type="button"
      onClick={onAbrir}
      aria-label={`Abrir a prévia de ${nome}`}
      title={`Abrir a prévia de ${nome}`}
      className="relative shrink-0 overflow-hidden rounded-md border border-border bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      style={{ width: tamanho, height: tamanho }}
    >
      {src && !falhou ? (
        <img src={src} alt="" className="h-full w-full object-cover" onError={() => setFalhou(true)} />
      ) : (
        <span className="flex h-full w-full items-center justify-center text-muted-foreground" title="Sem prévia">
          <ImageOff className="h-4 w-4" />
        </span>
      )}
      {creative?.objectType === "VIDEO" && (
        <span className="absolute inset-0 flex items-center justify-center bg-black/20 text-white">
          <Play className="h-4 w-4" />
        </span>
      )}
    </button>
  );
}
