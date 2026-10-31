import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export function StatCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}): React.JSX.Element {
  return (
    <Card className="border-border/70 bg-card/80">
      <CardHeader className="p-3.5 pb-1">
        <CardDescription className="text-xs">{label}</CardDescription>
        <CardTitle className="font-heading text-xl tabular-nums">
          {value}
        </CardTitle>
      </CardHeader>
      {hint ? (
        <CardContent className="p-3.5 pt-1">
          <p className="text-[11px] text-muted-foreground">{hint}</p>
        </CardContent>
      ) : null}
    </Card>
  );
}
