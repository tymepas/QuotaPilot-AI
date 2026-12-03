"use client";

import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

/**
 * A time-scaled line chart of backend figures. The x axis is real time, so irregular intervals
 * between observations are drawn as they are; every observation has a dot; an unknown value is
 * a gap in its line, never a zero. Nothing is calculated here.
 */
export interface SeriesSpec {
  key: string;
  label: string;
  color: string;
  dashed?: boolean;
}

export interface ChartPoint {
  at: string;
  [key: string]: number | string | null;
}

const GRID = "#e2e8f0";
const AXIS_TEXT = "#64748b";
const dayFormat = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });
const fullFormat = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC", hourCycle: "h23" });

export function TimeSeriesChart({
  points, series, unit, references = [], testId, height = 240, yDomain,
}: {
  points: ChartPoint[];
  series: SeriesSpec[];
  unit: string;
  references?: Array<{ y: number; label: string; color?: string }>;
  testId: string;
  height?: number;
  yDomain?: [number | "auto", number | "auto"];
}) {
  const data = points.map((p) => ({ ...p, t: Date.parse(p.at) }));
  const summary = series.map((s) => `${s.label}: ${points.filter((p) => p[s.key] !== null && p[s.key] !== undefined).length} observed values`).join("; ");
  return (
    <figure data-testid={testId} className="w-full">
      <div role="img" aria-label={`Chart over time (${unit}). ${summary}.`} style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 16, bottom: 4, left: 0 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis
              dataKey="t"
              type="number"
              scale="time"
              domain={["dataMin", "dataMax"]}
              tickFormatter={(v: number) => dayFormat.format(v)}
              tick={{ fill: AXIS_TEXT, fontSize: 11 }}
              stroke={GRID}
            />
            <YAxis tick={{ fill: AXIS_TEXT, fontSize: 11 }} stroke={GRID} width={44} domain={yDomain ?? ["auto", "auto"]} />
            <Tooltip
              labelFormatter={(v) => `${fullFormat.format(Number(v))} UTC`}
              formatter={(value, name) => [value === null || value === undefined ? "Not reported" : `${value} ${unit}`, String(name)]}
              contentStyle={{ fontSize: 12, borderRadius: 8, borderColor: GRID }}
            />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            {references.map((r) => (
              <ReferenceLine key={r.label} y={r.y} stroke={r.color ?? "#94a3b8"} strokeDasharray="4 4" label={{ value: r.label, position: "insideTopRight", fill: AXIS_TEXT, fontSize: 11 }} />
            ))}
            {series.map((s) => (
              <Line key={s.key} type="linear" dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2} strokeDasharray={s.dashed ? "5 4" : undefined}
                dot={{ r: 3, fill: s.color }} connectNulls={false} isAnimationActive={false} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="mt-1 text-[11px] text-slate-500">Dots are observations (UTC). Lines join consecutive observations; values between them were not observed. A gap means not reported.</figcaption>
    </figure>
  );
}
