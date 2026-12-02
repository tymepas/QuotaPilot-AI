import type { Portfolio } from "@/lib/schemas";
import { RISK_STYLES } from "./status";

/**
 * Risk distribution across all projects: one segmented bar (a part-to-whole of project
 * counts) plus a legend that always carries icon, label and count, so the colour is
 * never the only cue. Counts come from the backend; only segment widths are derived.
 */
export function RiskDistribution({ distribution, total }: { distribution: Portfolio["riskDistribution"]; total: number }) {
  const present = distribution.filter((item) => item.count > 0);
  const summary = distribution.map((item) => `${item.label}: ${item.count}`).join(", ");
  return (
    <div data-testid="risk-distribution">
      <div role="img" aria-label={`Risk distribution of ${total} projects. ${summary}.`} className="flex h-3 w-full gap-0.5">
        {present.map((item, index) => (
          <div
            key={item.level}
            title={`${item.label}: ${item.count}`}
            className={`h-full ${RISK_STYLES[item.level].fill} ${index === 0 ? "rounded-l-full" : ""} ${index === present.length - 1 ? "rounded-r-full" : ""}`}
            style={{ flexGrow: item.count, flexBasis: 0 }}
          />
        ))}
      </div>
      <ul className="mt-4 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
        {distribution.map((item) => {
          const style = RISK_STYLES[item.level];
          const Icon = style.icon;
          return (
            <li key={item.level} className={`flex items-center gap-2 text-sm ${item.count === 0 ? "text-slate-400" : "text-slate-700"}`}>
              <span aria-hidden className={`size-2.5 shrink-0 rounded-sm ${style.fill}`} />
              <Icon aria-hidden className="size-4 shrink-0 text-slate-500" />
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              <span data-testid={`risk-count-${item.level}`} className="font-semibold tabular-nums text-slate-900">{item.count}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
