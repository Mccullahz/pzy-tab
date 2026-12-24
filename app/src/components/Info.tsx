// drum "gauge cluster": an arc gauge for live drum temperature plus a row of
// secondary readouts (fan speed, drum rpm, heat level). fed by /status (3a).
//
// unknown is never shown as zero: with no status yet, or the roaster
// unreachable, every readout is "--" and the card dims, so a stale or missing
// reading can't be mistaken for a cold drum.

import type { Status } from '../lib/api';
import { useSettings } from '../lib/settings';
import { formatTemp } from '../lib/format';

const TEMP_MIN = 0;
const TEMP_MAX = 250; // full-scale for the gauge arc

// 270-degree arc with the gap at the bottom.
const R = 86;
const CIRC = 2 * Math.PI * R;
const ARC_FRACTION = 0.75; // portion of the ring the gauge spans

type StatItem = { label: string; value: string };

export default function Info({ status, connected }: { status: Status | null; connected: boolean | null }) {
	const { settings } = useSettings();
	const live = status !== null && connected === true;
	const temp = live ? status.temperature : null;
	const fraction =
		temp === null ? 0 : Math.min(Math.max((temp - TEMP_MIN) / (TEMP_MAX - TEMP_MIN), 0), 1);

	const stats: StatItem[] = [
		{ label: 'Fan', value: live ? `${status.fan_speed}%` : '--' },
		{ label: 'Drum RPM', value: live ? `${status.drum_rpm}` : '--' },
		{ label: 'Heat', value: live ? status.heat_level || '--' : '--' },
	];

	return (
		<section
			aria-busy={!live}
			className={[
				'flex h-full min-h-0 flex-col rounded-design-lg border border-theme-border bg-theme-subtle p-5 shadow-xl shadow-black/10 transition-opacity duration-comfortable ease-quiet',
				live ? '' : 'opacity-60',
			].join(' ')}
		>
			<h2 className="text-xs uppercase tracking-[0.2em] text-theme-muted">Drum Temperature</h2>

			{/* gauge: sized by the space it's given (height-driven in the landscape
			    stage), capped so it never dominates a tall portrait column. */}
			<div className="flex min-h-0 flex-1 items-center justify-center py-3">
				<div className="relative aspect-square h-44 max-w-full [container-type:size] sm:h-48 lg:landscape:h-full lg:landscape:max-h-[13rem] lg:landscape:min-h-[8rem]">
					<svg viewBox="0 0 200 200" className="h-full w-full rotate-[135deg]">
						{/* track */}
						<circle
							cx="100"
							cy="100"
							r={R}
							fill="none"
							stroke="currentColor"
							className="text-theme-border"
							strokeWidth="7"
							strokeLinecap="round"
							strokeDasharray={`${ARC_FRACTION * CIRC} ${CIRC}`}
						/>
						{/* value -- omitted entirely when unknown, so no "0" dot */}
						{temp !== null && (
							<circle
								cx="100"
								cy="100"
								r={R}
								fill="none"
								stroke="currentColor"
								className="text-theme-foreground transition-all duration-comfortable ease-quiet"
								strokeWidth="7"
								strokeLinecap="round"
								strokeDasharray={`${fraction * ARC_FRACTION * CIRC} ${CIRC}`}
							/>
						)}
					</svg>

					{/* centered readout */}
					<div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
						<div className="font-serif text-[clamp(1.75rem,22cqmin,3rem)] leading-none tabular-nums text-theme-foreground">
							{temp === null ? '--' : formatTemp(temp, settings.tempUnit)}
						</div>
						<StatusPill status={status} connected={connected} />
					</div>
				</div>
			</div>

			{/* secondary readouts */}
			<div className="grid grid-cols-3 divide-x divide-theme-border">
				{stats.map((s) => (
					<div key={s.label} className="px-2 text-center">
						<div className="text-xs uppercase tracking-[0.15em] text-theme-muted">{s.label}</div>
						<div className="mt-1 text-lg font-medium tabular-nums text-theme-foreground">{s.value}</div>
					</div>
				))}
			</div>
		</section>
	);
}

function StatusPill({ status, connected }: { status: Status | null; connected: boolean | null }) {
	const running = status?.running ?? false;
	const label =
		connected === false
			? 'Offline'
			: !status
				? 'Connecting…'
				: running
					? status.stage
					: status.stage === 'Cooling'
						? 'Cooling'
						: 'Idle';
	return (
		<span className="inline-flex items-center gap-2 rounded-full border border-theme-border bg-theme-page/40 px-3 py-1 text-sm text-theme-foreground">
			<span
				className={[
					'h-2 w-2 rounded-full',
					connected === false ? 'bg-theme-stop' : running ? 'animate-pulse bg-theme-accent' : 'bg-theme-muted',
				].join(' ')}
			/>
			{label}
		</span>
	);
}
