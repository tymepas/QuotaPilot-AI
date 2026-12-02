"use client";

import {
  CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { formatCount, formatDateTime, formatDay } from "@/lib/format";

export interface TrendPoint {
  snapshotId: string;
  snapshotAt: string;
  netValidCompletes: number;
  grossCompletes: number;
  rejectedCompletes: number;
  netChangeSincePrevious: number | null;
}

const NET = "#0d9488";
const GROSS = "#1e4f8f";
const GRID = "#e2e8f0";
const AXIS_TEXT = "#64748b";

interface TooltipProps {
  active?: boolean;
  payload?: Array<{ payload: TrendPoint & { time: number } }>;
}

function TrendTooltip({ active, payload }: TooltipProps) {
  const point = active ? payload?.[0]?.payload : undefined;
  if (!point) return null;
  const change = point.netChangeSincePrevious;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg">
      <p className="font-semibold text-slate-900">{formatDateTime(point.snapshotAt)}</p>
      <dl className="mt-1.5 grid grid-cols-[auto_auto] gap-x-4 gap-y-1">
        <dt className="flex items-center gap-1.5 text-slate-600">
          <span aria-hidden className="h-0.5 w-3 rounded" style={{ background: NET }} />Net valid
        </dt>
        <dd className="text-right font-semibold text-slate-900">{formatCount(point.netValidCompletes)}</dd>
        <dt className="flex items-center gap-1.5 text-slate-600">
          <span aria-hidden className="h-0.5 w-3 rounded" style={{ background: GROSS }} />Gross
        </dt>
        <dd className="text-right font-semibold text-slate-900">{formatCount(point.grossCompletes)}</dd>
        <dt className="text-slate-600">Rejected</dt>
        <dd className="text-right font-semibold text-slate-900">{formatCount(point.rejectedCompletes)}</dd>
        <dt className="text-slate-600">Net change</dt>
        <dd className="text-right font-semibold text-slate-900">
          {change === null ? "—" : `${change > 0 ? "+" : ""}${formatCount(change)}`}
        </dd>
      </dl>
    </div>
  );
}

/**
 * Cumulative delivery over the project's snapshots: net valid completes against gross
 * completes, with the target as a reference line. One y-axis; values are plotted exactly
 * as the backend returned them. The snapshot table under the chart is its table view.
 */
export function DeliveryTrendChart({ points, target }: { points: TrendPoint[]; target: number }) {
  const data = points.map((point) => ({ ...point, time: Date.parse(point.snapshotAt) }));
  const last = data[data.length - 1];
  const yMax = Math.max(target, ...data.map((point) => point.grossCompletes));

  const endLabel = (series: "netValidCompletes" | "grossCompletes", dy: number) =>
    function EndLabel(props: { x?: number | string; y?: number | string; index?: number }) {
      if (props.index !== data.length - 1 || !last) return null;
      return (
        <text x={Number(props.x) + 8} y={Number(props.y) + dy} fontSize={11} fontWeight={600} fill="#0f172a">
          {formatCount(last[series])}
        </text>
      );
    };

  return (
    <figure data-testid="delivery-trend" className="m-0">
      <ul className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-700" aria-label="Legend">
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="h-0.5 w-4 rounded" style={{ background: NET }} />Net valid completes
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="h-0.5 w-4 rounded" style={{ background: GROSS }} />Gross completes
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="w-4 border-t border-dashed border-slate-500" />Target ({formatCount(target)})
        </li>
      </ul>
      <div className="h-64 w-full sm:h-72" role="img" aria-label={`Cumulative delivery trend over ${data.length} snapshots against a target of ${target}.`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 12, right: 44, bottom: 4, left: 0 }}>
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis
              dataKey="time"
              type="number"
              scale="time"
              domain={["dataMin", "dataMax"]}
              tickFormatter={(value: number) => formatDay(new Date(value).toISOString())}
              tick={{ fontSize: 11, fill: AXIS_TEXT }}
              tickLine={false}
              axisLine={{ stroke: GRID }}
              minTickGap={28}
            />
            <YAxis
              domain={[0, Math.ceil((yMax * 1.08) / 50) * 50]}
              tick={{ fontSize: 11, fill: AXIS_TEXT }}
              tickLine={false}
              axisLine={false}
              width={44}
              allowDecimals={false}
            />
            <ReferenceLine y={target} stroke="#64748b" strokeDasharray="4 4" strokeWidth={1} />
            <Tooltip content={<TrendTooltip />} cursor={{ stroke: "#94a3b8", strokeWidth: 1 }} isAnimationActive={false} />
            <Line
              type="linear"
              dataKey="grossCompletes"
              name="Gross completes"
              stroke={GROSS}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              dot={{ r: 3, fill: GROSS, stroke: "#ffffff", strokeWidth: 1.5 }}
              activeDot={{ r: 5, stroke: "#ffffff", strokeWidth: 2 }}
              isAnimationActive={false}
              label={endLabel("grossCompletes", -6)}
            />
            <Line
              type="linear"
              dataKey="netValidCompletes"
              name="Net valid completes"
              stroke={NET}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              dot={{ r: 4, fill: NET, stroke: "#ffffff", strokeWidth: 2 }}
              activeDot={{ r: 6, stroke: "#ffffff", strokeWidth: 2 }}
              isAnimationActive={false}
              label={endLabel("netValidCompletes", 14)}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="mt-2 text-xs text-slate-500">
        Observed cumulative figures from fieldwork snapshots. Net valid = gross completes minus confirmed rejections, so it can fall between snapshots.
      </figcaption>
    </figure>
  );
}
