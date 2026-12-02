"use client";

/**
 * O mapa de calor desenhado: os cliques por cima da página de verdade.
 *
 * ## Por que a página vai num iframe TRAVADO, e não num print
 *
 * O fundo precisa ser a página. As três formas de consegui-lo:
 *
 *   print no servidor   exige Chromium no container da API (+400MB numa
 *                       imagem que serve todas as rotas) e envelhece.
 *   serviço externo     dependência de terceiro no caminho de uma tela interna.
 *   iframe ao vivo      zero infra, nunca envelhece — e é o que está aqui.
 *
 * O iframe vai com `sandbox=""`, que é a restrição TOTAL: sem scripts, sem
 * mesma origem, sem formulário. Isso não é só segurança do painel — é o que
 * impede o GTM do expert de rodar aqui dentro. Sem essa restrição, cada
 * abertura deste mapa dispararia o GA4, o pixel do Meta e o Plausible DELE, e
 * nós estaríamos sujando em silêncio o dado de um cliente para olhar um
 * gráfico. CSS, imagens e fontes continuam carregando, então o layout aparece
 * fiel; o que não aparece é o que depende de JavaScript.
 *
 * (O coletor também recusa rodar dentro de iframe — `W.top!==W.self` —, então
 * nem num embed com scripts o painel entraria na conta do expert.)
 *
 * ## Por que a largura é nominal e a altura é medida
 *
 * `x` é fração da largura do documento e `y` fração da altura. A largura aqui é
 * a nominal da faixa (390 no celular, 1440 no computador): é a largura em que o
 * layout decide o que mostrar, e renderizar nela reproduz o que o visitante
 * viu. A altura NÃO pode ser nominal — ela depende do conteúdo —, então vem
 * medida do navegador do visitante (mediana por aparelho) e fica ajustável,
 * porque dado coletado antes da migration 0189 não tem altura nenhuma.
 *
 * ## O calor
 *
 * Dois passes num canvas de resolução reduzida (o calor é difuso, resolução
 * cheia num documento de 8000px seria 46MB de pixels sem nada a mais para ver):
 * primeiro soma gradientes radiais em preto, depois troca cada pixel pela cor
 * correspondente à sua opacidade acumulada. É o algoritmo clássico, ~40 linhas,
 * sem biblioteca.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Flame, Loader2, MousePointerClick } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { TrackingCliques } from "@/lib/hooks/use-tracking";

/**
 * A largura em que cada faixa é renderizada.
 *
 * São os mesmos cortes do `aparelhoDaLargura` no servidor (<768 celular, <1024
 * tablet, resto computador), pegando um valor representativo de dentro de cada
 * faixa — não o limite, que é justamente onde o layout troca.
 */
const LARGURA: Record<string, number> = { mobile: 390, tablet: 820, desktop: 1440 };

/** Enquanto não houver altura coletada. Ajustável na tela. */
const ALTURA_PADRAO = 6000;

/** Divisor da resolução do canvas de calor. 4 = um quarto em cada eixo. */
const GRAO = 4;

/**
 * A rampa de cor do calor, pré-computada uma vez: 256 cores indexadas pela
 * opacidade acumulada. Azul = um clique perdido, vermelho = todo mundo clica
 * ali.
 */
function rampa(): Uint8ClampedArray {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 1;
  const ctx = c.getContext("2d");
  if (!ctx) return new Uint8ClampedArray(256 * 4);
  const g = ctx.createLinearGradient(0, 0, 256, 0);
  g.addColorStop(0.0, "rgba(37,99,235,0)");
  g.addColorStop(0.25, "rgba(37,99,235,1)");
  g.addColorStop(0.45, "rgba(6,182,212,1)");
  g.addColorStop(0.62, "rgba(34,197,94,1)");
  g.addColorStop(0.8, "rgba(250,204,21,1)");
  g.addColorStop(1.0, "rgba(239,68,68,1)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 1);
  return ctx.getImageData(0, 0, 256, 1).data;
}

export function MapaDeCalor({
  cliques,
  path,
  aparelho,
}: {
  cliques: TrackingCliques;
  path: string;
  aparelho: string;
}) {
  const largura = LARGURA[aparelho] ?? 1440;
  const medida = cliques.pagina.find((p) => p.aparelho === aparelho);
  const coletada = medida?.comAltura ? medida.altura : null;

  const [altura, setAltura] = useState<number | null>(null);
  // Em px do DOCUMENTO. A página é reduzida para caber no painel (1440 → ~450),
  // então uma mancha de 26px virava 8px na tela: granulada e ilegível. 55 é o
  // menor valor que sobreviveu a essa redução no navegador.
  const [raio, setRaio] = useState(55);
  const [fundo, setFundo] = useState(true);
  const [carregando, setCarregando] = useState(true);
  const [escala, setEscala] = useState(1);

  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  // A altura em uso: o que o operador ajustou, senão a mediana coletada, senão
  // o padrão. Trocar de página ou de aparelho volta para a medida daquela
  // combinação — por isso o ajuste manual mora em `altura` e não substitui a
  // medição.
  const alturaEmUso = altura ?? coletada ?? ALTURA_PADRAO;

  useEffect(() => setAltura(null), [path, aparelho]);

  const pontos = useMemo(
    () => cliques.pontos.filter((p) => p.aparelho === aparelho && p.path === path),
    [cliques.pontos, aparelho, path],
  );

  // A página é renderizada na largura nominal da faixa e reduzida para caber no
  // painel. Sem isso, um mapa de computador (1440) estouraria a coluna.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const medir = () => setEscala(Math.min(1, el.clientWidth / largura));
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => ro.disconnect();
  }, [largura]);

  const desenhar = useCallback(() => {
    const c = canvas.current;
    if (!c) return;
    const w = Math.max(1, Math.round(largura / GRAO));
    const h = Math.max(1, Math.round(alturaEmUso / GRAO));
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;

    ctx.clearRect(0, 0, w, h);
    if (pontos.length === 0) return;

    // Passe 1: soma de gradientes radiais em preto. O alpha de cada pixel passa
    // a ser "quantos cliques caíram perto daqui".
    const r = Math.max(2, raio / GRAO);
    for (const p of pontos) {
      const x = p.x * w;
      const y = p.y * h;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, "rgba(0,0,0,0.30)");
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Passe 2: troca cada pixel pela cor da sua opacidade acumulada.
    //
    // NORMALIZADO pelo pico, e não pelo alpha absoluto: o alpha bruto depende
    // de quantos cliques se sobrepuseram, então sem isto uma página com 20
    // cliques sai inteira azul-transparente (quase invisível) e uma com 5.000
    // sai inteira vermelha. Dividindo pelo máximo, o ponto mais clicado é
    // sempre vermelho e o mapa é legível com qualquer volume — o custo é que a
    // cor diz "onde clicam MAIS nesta página", não um número absoluto, que é
    // exatamente a pergunta de um mapa de calor.
    const cor = rampa();
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    let pico = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i]! > pico) pico = d[i]!;
    if (pico === 0) return;
    for (let i = 0; i < d.length; i += 4) {
      const v = d[i + 3]! / pico;
      const i4 = Math.min(255, Math.round(v * 255)) * 4;
      d[i] = cor[i4]!;
      d[i + 1] = cor[i4 + 1]!;
      d[i + 2] = cor[i4 + 2]!;
      d[i + 3] = Math.round(Math.min(1, v * 1.2) * 230);
    }
    ctx.putImageData(img, 0, 0);
  }, [pontos, largura, alturaEmUso, raio]);

  useEffect(desenhar, [desenhar]);

  const url = medida?.host ? `https://${medida.host}${path}` : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium">
          <Flame className="h-3.5 w-3.5 text-orange-500" />
          {pontos.length === 0
            ? "Nenhum clique nesta página nesta faixa de tela"
            : `${pontos.length} cliques · ${largura}px de largura`}
        </span>

        <label className="inline-flex items-center gap-1.5 text-muted-foreground">
          Mancha
          <input
            type="range"
            min={15}
            max={140}
            value={raio}
            onChange={(e) => setRaio(Number(e.target.value))}
            className="h-1 w-24 accent-orange-500"
          />
        </label>

        <label className="inline-flex items-center gap-1.5 text-muted-foreground">
          Altura
          <input
            type="range"
            min={800}
            max={25000}
            step={100}
            value={alturaEmUso}
            onChange={(e) => setAltura(Number(e.target.value))}
            className="h-1 w-28 accent-emerald-500"
          />
          <span className="tabular-nums w-14">{alturaEmUso}px</span>
          {altura !== null && coletada !== null && (
            <button
              type="button"
              className="underline hover:text-foreground"
              onClick={() => setAltura(null)}
            >
              medida
            </button>
          )}
        </label>

        <Button variant="outline" size="sm" className="h-6 px-2" onClick={() => setFundo(!fundo)}>
          {fundo ? "Esconder a página" : "Mostrar a página"}
        </Button>
      </div>

      {/* A altura é o denominador do y. Se ela estiver errada, o mapa inteiro
          desliza — então é preciso dizer de onde ela veio. */}
      <p className="text-xs text-muted-foreground">
        {coletada !== null ? (
          <>
            Altura medida no navegador de quem visitou ({medida?.comAltura} eventos). A página vai
            num iframe travado, sem JavaScript: nada do GTM do expert dispara daqui.
          </>
        ) : (
          <>
            Estes cliques são anteriores à coleta de altura, então a régua é um palpite — ajuste
            até o mapa encaixar na página. Os cliques novos já vêm com a altura medida.
          </>
        )}
      </p>

      <div ref={wrap} className="overflow-hidden rounded-lg border bg-muted/30">
        <div
          style={{ height: alturaEmUso * escala }}
          className="relative w-full overflow-hidden"
        >
          <div
            style={{
              width: largura,
              height: alturaEmUso,
              transform: `scale(${escala})`,
              transformOrigin: "top left",
            }}
            className="relative"
          >
            {fundo && url && (
              <>
                {carregando && (
                  <div className="absolute inset-x-0 top-0 flex items-center gap-2 p-4 text-xs text-muted-foreground">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> carregando a página…
                  </div>
                )}
                <iframe
                  key={`${url}-${largura}`}
                  src={url}
                  title={`Fundo do mapa de calor: ${path}`}
                  width={largura}
                  height={alturaEmUso}
                  // `allow-same-origin` e NADA mais. Scripts continuam
                  // bloqueados — o GTM do expert não roda e nenhum pixel dele
                  // dispara por causa desta tela.
                  //
                  // Sem `allow-same-origin` o documento ganha origem OPACA, e
                  // aí todo `<link rel=stylesheet crossorigin>` manda
                  // `Origin: null`, toma CORS e a página renderiza CRUA, sem
                  // folha de estilo nenhuma. Foi o que aconteceu em
                  // dg-pg06-captura-a. A combinação perigosa é
                  // `allow-scripts allow-same-origin` JUNTOS (o conteúdo
                  // consegue remover o próprio sandbox); sozinho, não há código
                  // rodando lá dentro para explorar coisa alguma.
                  sandbox="allow-same-origin"
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  scrolling="no"
                  onLoad={() => setCarregando(false)}
                  className="absolute inset-0 border-0 bg-white"
                />
              </>
            )}
            {/* Sem `mix-blend-mode`: multiply apagava o calor por completo
                sobre hero escuro, que é justamente onde fica o primeiro
                clique. Normal, com o alpha vindo da intensidade. */}
            <canvas
              ref={canvas}
              style={{ width: largura, height: alturaEmUso }}
              className="absolute inset-0 pointer-events-none"
            />
          </div>
        </div>
      </div>

      {/* Uma LP que revela conteúdo ao rolar (`[data-reveal]{opacity:0}` ligado
          por JavaScript) nasce invisível da dobra para baixo, e sem scripts ela
          continua invisível — o fundo fica cortado e os cliques de baixo caem
          no vazio. A saída é uma linha no CSS da própria LP, que não muda nada
          para quem visita. */}
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer hover:text-foreground">
          A página aparece cortada da dobra para baixo?
        </summary>
        <p className="mt-1.5 leading-relaxed">
          É uma LP que revela o conteúdo ao rolar: ele nasce com{" "}
          <code className="font-mono">opacity:0</code> e só aparece quando o JavaScript roda — e
          aqui o JavaScript não roda, de propósito. Resolve com uma linha no CSS da LP, que não
          muda nada para quem visita:
          <code className="mt-1.5 block rounded bg-muted p-2 font-mono text-[11px]">
            @media (scripting: none) &#123; [data-reveal] &#123; opacity: 1; transform: none; &#125;
            &#125;
          </code>
        </p>
      </details>

      {!url && (
        <p className="inline-flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-500">
          <MousePointerClick className="h-3.5 w-3.5" />
          Os cliques estão aqui, mas o domínio desta página só passou a ser guardado agora — o
          fundo aparece nos acessos novos.
        </p>
      )}
    </div>
  );
}
