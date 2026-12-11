"use client";

import { useState } from "react";
import { ChevronDown, Info } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

/** AC10 — "Como esta seção conta", recolhível, com os números dos avisos. */
export function MetodologiaDosCriativos({ textos }: { textos: readonly string[] }) {
  const [aberta, setAberta] = useState(false);
  return (
    <Collapsible open={aberta} onOpenChange={setAberta} className="rounded-xl border border-border">
      <CollapsibleTrigger className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <Info className="h-4 w-4 text-muted-foreground" />
        Como esta seção conta
        <ChevronDown className={cn("ml-auto h-4 w-4 transition-transform", aberta && "rotate-180")} aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="list-disc space-y-1.5 px-8 pb-4 text-xs text-muted-foreground">
          {textos.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}
