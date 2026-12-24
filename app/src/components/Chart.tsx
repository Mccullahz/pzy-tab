// live roast graph (3f). plots the drum-temperature time-series against the
// active program's planned curve, with temperature and time axes. by default it
// shows the WHOLE roast (0 .. the longer of elapsed and the program), because
// the operator reads the roast's shape; "Last 2 min" zooms to a scrolling window
// for fine control. overlaid: elapsed time, rate of rise and estimated stage
// (upper-left) plus a completion progress bar (upper-right).
//
// tick labels are HTML positioned over the SVG (not SVG text), because the plot
// stretches non-uniformly (preserveAspectRatio="none") and text would distort.

import { useId, useMemo, useState } from 'react';
import type { Status } from '../lib/api';
import type { Sample } from '../hooks/useRoaster';
import type { PlanPoint } from '../lib/profile';
import { useSettings } from '../lib/settings';
import type { TempUnit } from '../lib/settings';
import { formatClock, formatRor } from '../lib/format';

// graph coordinate space (stretched to the container via preserveAspectRatio).
const VW = 1000;
const VH = 300;
const PAD_Y = 12;

const WINDOW_SEC = 120; // "Last 2 min" span
const ANCHOR = 0.85; // newest sample rides here once the window is full
const MIN_FULL_SEC = 300; // full view never shows less than 5 min
const TEMP_MIN = 0;
const TEMP_MAX = 240; // full-scale for the vertical axis, degrees C

type Mode = 'full' | 'window';

// gridlines at round numbers in the operator's unit, positioned in °C.
function gridTemps(unit: TempUnit): { c: number; label: string }[] {
	if (unit === 'F') return [100, 200, 300, 400].map((f) => ({ c: (f - 32) / 1.8, label: `${f}°` }));
	return [50, 100, 150, 200].map((c) => ({ c, label: `${c}°` }));
}

function yFor(temp: number) {
	const frac = Math.min(Math.max((temp - TEMP_MIN) / (TEMP_MAX - TEMP_MIN), 0), 1);
	return PAD_Y + (1 - frac) * (VH - 2 * PAD_Y);
}

// the card chrome lives on the surrounding console, so this renders bare and
// takes its height from `className` (flex-filled in the stage, fixed otherwise).
export default function Chart({
	status,
	samples,
	connected = true,
	plan = [],
	className = '',
}: {
	status: Status | null;
	samples: Sample[];
	connected?: boolean | null;
	plan?: PlanPoint[];
	className?: string;
}) {
	const { settings } = useSettings();
	const [mode, setMode] = useState<Mode>('full');
	// unique per instance: the inline and full-screen charts coexist in the DOM.
	const fillId = `roast-fill-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

	const live = status !== null && connected === true;
	const elapsed = status?.elapsed_seconds ?? 0;
	const progress = live ? status.progress : 0;

	const { line, area, target, leftT, span } = useMemo(
		() => buildPaths(samples, elapsed, plan, mode),
		[samples, elapsed, plan, mode],
	);
	const hasCurve = line !== '';
	const temps = gridTemps(settings.tempUnit);
	const timeTicks = ticksFor(leftT, span);

	return (
		<div className={['relative flex flex-col', className].join(' ')}>
			{/* overlay: readouts + progress */}
			<div className="z-10 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
				<div className="flex flex-wrap gap-x-8 gap-y-2">
					<Readout label="Elapsed" value={live ? formatClock(elapsed) : '--'} />
					<Readout label="ROR" value={live ? formatRor(status.ror, settings.tempUnit) : '--'} />
					<Readout label="Stage" value={live ? status.stage : '--'} />
				</div>
				<div className="flex items-center gap-4">
					<div className="flex flex-col items-end gap-1">
						<span className="text-sm tabular-nums text-theme-muted">{live ? `${progress}% complete` : '--'}</span>
						<div className="h-2 w-32 overflow-hidden rounded-full bg-theme-border/60">
							<div
								className="h-full rounded-full bg-theme-accent transition-all duration-comfortable ease-quiet"
								style={{ width: `${progress}%` }}
							/>
						</div>
					</div>
					<div role="group" aria-label="Time range" className="flex shrink-0 gap-1 rounded-full border border-theme-border">
						{(
							[
								['full', 'Whole'],
								['window', '2 min'],
							] as const
						).map(([m, text]) => (
							<button
								key={m}
								type="button"
								aria-pressed={mode === m}
								onClick={() => setMode(m)}
								className={[
									'inline-flex h-touch items-center rounded-full px-4 text-xs uppercase tracking-[0.12em] transition-colors active:bg-theme-elevated',
									mode === m ? 'bg-theme-elevated text-theme-foreground' : 'text-theme-muted',
								].join(' ')}
							>
								{text}
							</button>
						))}
					</div>
				</div>
			</div>

			{/* graph + axes */}
			<div className="relative mt-3 flex min-h-0 flex-1 flex-col">
				<div className="relative min-h-0 flex-1 pl-10">
					{/* temperature axis */}
					<div aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 w-9">
						{temps.map((t) => (
							<span
								key={t.c}
								className="absolute right-1 -translate-y-1/2 text-xs tabular-nums text-theme-muted"
								style={{ top: `${(yFor(t.c) / VH) * 100}%` }}
							>
								{t.label}
							</span>
						))}
					</div>

					<div className="relative h-full w-full">
						<svg
							viewBox={`0 0 ${VW} ${VH}`}
							preserveAspectRatio="none"
							className="absolute inset-0 h-full w-full overflow-visible"
							role="img"
							aria-label="Drum temperature over time"
						>
							<defs>
								{/* stop colours reference the theme var directly: currentColor on
								    <defs> resolves against the defs element, not the path. */}
								<linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
									<stop offset="0%" stopColor="var(--theme-accent)" stopOpacity="0.28" />
									<stop offset="100%" stopColor="var(--theme-accent)" stopOpacity="0" />
								</linearGradient>
							</defs>

							{/* horizontal gridlines */}
							{temps.map((t) => (
								<line
									key={t.c}
									x1="0"
									x2={VW}
									y1={yFor(t.c)}
									y2={yFor(t.c)}
									stroke="var(--theme-border)"
									strokeWidth="1"
									vectorEffect="non-scaling-stroke"
								/>
							))}
							{/* vertical time gridlines */}
							{timeTicks.map((t) => (
								<line
									key={t}
									x1={((t - leftT) / span) * VW}
									x2={((t - leftT) / span) * VW}
									y1="0"
									y2={VH}
									stroke="var(--theme-border)"
									strokeOpacity="0.5"
									strokeWidth="1"
									vectorEffect="non-scaling-stroke"
								/>
							))}
							{/* baseline */}
							<line
								x1="0"
								x2={VW}
								y1={VH}
								y2={VH}
								stroke="var(--theme-border)"
								strokeWidth="1"
								vectorEffect="non-scaling-stroke"
							/>

							{/* the profile's planned curve, behind the live trace */}
							{target && (
								<path
									d={target}
									fill="none"
									stroke="var(--theme-text-muted)"
									strokeWidth="1.5"
									strokeDasharray="6 5"
									strokeLinejoin="round"
									vectorEffect="non-scaling-stroke"
								/>
							)}

							{hasCurve && (
								<>
									<path d={area} fill={`url(#${fillId})`} stroke="none" />
									<path
										d={line}
										fill="none"
										stroke="var(--theme-accent)"
										strokeWidth="2.5"
										strokeLinejoin="round"
										strokeLinecap="round"
										vectorEffect="non-scaling-stroke"
									/>
								</>
							)}
						</svg>

						{!hasCurve && (
							<div className="absolute inset-0 flex items-center justify-center">
								<span className="rounded-full bg-theme-subtle px-4 py-1 font-serif text-xl text-theme-muted">
									{!live ? 'No live data' : status.running ? 'Warming up…' : 'Start a roast to plot the curve'}
								</span>
							</div>
						)}
					</div>
				</div>

				{/* time axis */}
				<div aria-hidden="true" className="relative ml-10 mt-1 h-5 shrink-0">
					{timeTicks.map((t) => (
						<span
							key={t}
							className="absolute -translate-x-1/2 text-xs tabular-nums text-theme-muted"
							style={{ left: `${((t - leftT) / span) * 100}%` }}
						>
							{tickLabel(t)}
						</span>
					))}
				</div>

				{/* two series share this axis, so identity is carried by the dash
				    pattern as well as the hue -- never by colour alone. */}
				{target && (
					<div className="mt-1 flex items-center justify-end gap-4 text-xs uppercase tracking-[0.1em] text-theme-muted">
						<LegendKey label="Actual" color="var(--theme-accent)" />
						<LegendKey label="Program" color="var(--theme-text-muted)" dashed />
					</div>
				)}
			</div>
		</div>
	);
}

function Readout({ label, value }: { label: string; value: string }) {
	return (
		<div>
			<div className="text-xs uppercase tracking-[0.18em] text-theme-muted">{label}</div>
			<div className="mt-0.5 font-serif text-xl tabular-nums text-theme-accent">{value}</div>
		</div>
	);
}

function LegendKey({ label, color, dashed }: { label: string; color: string; dashed?: boolean }) {
	return (
		<span className="flex items-center gap-1.5">
			<svg width="18" height="2" aria-hidden="true">
				<line
					x1="0"
					y1="1"
					x2="18"
					y2="1"
					stroke={color}
					strokeWidth="2"
					strokeDasharray={dashed ? '4 3' : undefined}
				/>
			</svg>
			{label}
		</span>
	);
}

// compact m:ss for axis ticks ("2:00", not "02:00") so labels never collide.
function tickLabel(t: number): string {
	return `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}`;
}

// time ticks at a readable interval for the visible span (~4-8 labels).
function ticksFor(leftT: number, span: number): number[] {
	const steps = [15, 30, 60, 120, 180, 300, 600];
	const every = steps.find((s) => span / s <= 6) ?? 600;
	const out: number[] = [];
	// skip a tick hugging the right edge: its label would hang off the plot.
	for (let t = Math.ceil(leftT / every) * every; t <= leftT + span * 0.96; t += every) out.push(t);
	return out;
}

// buildPaths maps the live samples (and the profile's planned curve) into SVG
// paths over the visible time domain. both series share one time+temp scale.
function buildPaths(
	samples: Sample[],
	elapsed: number,
	plan: PlanPoint[],
	mode: Mode,
): { line: string; area: string; target: string; leftT: number; span: number } {
	const lastT = samples.length ? samples[samples.length - 1].t : 0;
	const tNow = Math.max(elapsed, lastT);

	let leftT: number;
	let span: number;
	if (mode === 'window') {
		leftT = Math.max(0, tNow - WINDOW_SEC * ANCHOR);
		span = WINDOW_SEC;
	} else {
		const planEnd = plan.length ? plan[plan.length - 1].t : 0;
		leftT = 0;
		// a little headroom past "now" so the trace never rides the right edge.
		span = Math.max(MIN_FULL_SEC, planEnd, tNow + 30);
	}
	const rightT = leftT + span;

	const x = (t: number) => ((t - leftT) / span) * VW;
	const project = (pts: { t: number; temp: number }[]) =>
		pts.filter((p) => p.t >= leftT - 2 && p.t <= rightT + 2).map((p) => ({ x: x(p.t), y: yFor(p.temp) }));
	const toPath = (pts: { x: number; y: number }[]) =>
		pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');

	const targetPts = project(plan);
	const target = targetPts.length >= 2 ? toPath(targetPts) : '';

	const pts = project(samples);
	if (pts.length < 2) return { line: '', area: '', target, leftT, span };

	const line = toPath(pts);
	const area = `${line} L ${pts[pts.length - 1].x.toFixed(1)} ${VH} L ${pts[0].x.toFixed(1)} ${VH} Z`;
	return { line, area, target, leftT, span };
}
