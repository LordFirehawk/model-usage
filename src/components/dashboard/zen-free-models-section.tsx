import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatZenStamp } from "@/lib/opencode-zen/stamp";
import type { ZenFreeModel, ZenFreeModelSnapshot } from "@/lib/opencode-zen/types";

export function ZenFreeModelsSection({
  snapshot,
}: {
  snapshot?: ZenFreeModelSnapshot;
}): React.JSX.Element {
  return (
    <Card className="border-border/70 bg-card/80">
      <CardHeader>
        <CardTitle className="font-heading text-lg tracking-tight">
          OpenCode Zen free models
        </CardTitle>
        <CardDescription>
          {snapshot
            ? `As of this refresh · ${formatZenStamp(snapshot.recordedAt, snapshot.timeZone)}`
            : "Catalog snapshot is collected on each dashboard refresh."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {snapshot?.error ? (
          <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
            {snapshot.error}
          </p>
        ) : null}

        {!snapshot ? (
          <p className="text-sm text-muted-foreground">
            Waiting for the first refresh…
          </p>
        ) : null}

        {snapshot && snapshot.available && snapshot.models.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No models were listed as free in the Zen pricing table at this refresh.
          </p>
        ) : null}

        {snapshot && snapshot.models.length > 0 ? (
          <div className="space-y-2">
            {snapshot.models.map((model) => (
              <ZenFreeModelRow
                key={`${model.id}-${model.displayName}`}
                model={model}
              />
            ))}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function ZenFreeModelRow({ model }: { model: ZenFreeModel }): React.JSX.Element {
  return (
    <div className="rounded-md border border-border/60 px-3 py-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-medium">{model.displayName}</p>
        <p className="font-mono text-xs text-muted-foreground">{model.id}</p>
      </div>
      <div className="mt-1.5 flex flex-wrap gap-2 text-xs text-muted-foreground">
        {model.idStatus === "guessed" ? (
          <Badge variant="outline">ID unverified</Badge>
        ) : null}
        {model.fromStatus === "published" && model.from ? (
          <Badge variant="outline">From {model.from}</Badge>
        ) : null}
        {model.toStatus === "published" && model.to ? (
          <Badge variant="outline">To {model.to}</Badge>
        ) : null}
        {model.note ? <span>{model.note}</span> : null}
      </div>
    </div>
  );
}
