// persistent "roast in progress" bar: elapsed, stage, drum temperature and a
// Stop button, on EVERY route while the heater is on. it lives in the shell
// outside the scrolling <main>, so it can never scroll away or slide under the
// header -- below the top bar in landscape, above the tab bar (thumb reach) in
// portrait. Layout orders it; this component only renders the strip.

import { useRoaster } from '../hooks/useRoaster';
import { useSettings } from '../lib/settings';
import { formatClock, formatTemp } from '../lib/format';
import RoastButton from './RoastButton';

export default function RunningBar() {
	const { status, connected } = useRoaster();
	const { settings } = useSettings();
	if (!status?.running) return null;

	const live = connected === true;

	return (
		<div
			role="region"
			aria-label="Roast in progress"
			className="relative shrink-0 border-theme-border bg-theme-elevated portrait:border-t landscape:border-b"
		>
			{/* progress along the top edge */}
			<div
				aria-hidden="true"
				className="absolute inset-x-0 top-0 h-1 origin-left bg-theme-accent transition-transform duration-comfortable ease-quiet"
				style={{ transform: `scaleX(${Math.min(Math.max(status.progress, 0), 100) / 100})` }}
			/>
			<div className="px-shell mx-auto flex h-[var(--runbar-h)] max-w-shell items-center justify-between gap-3">
				<div className="flex min-w-0 items-center gap-3 sm:gap-8">
					<Readout label="Elapsed" value={formatClock(status.elapsed_seconds)} />
					<Readout label="Drum" value={live ? formatTemp(status.temperature, settings.tempUnit) : '--'} />
					<div className="min-w-0">
						<div className="flex items-center gap-2 text-xs uppercase tracking-[0.15em] text-theme-muted">
							<span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-theme-accent" />
							Stage
						</div>
						<div className="truncate font-serif text-xl text-theme-foreground">{status.stage}</div>
					</div>
					{status.active_profile && (
						<div className="hidden min-w-0 lg:block">
							<div className="text-xs uppercase tracking-[0.15em] text-theme-muted">Program</div>
							<div className="truncate text-base text-theme-foreground">{status.active_profile.name}</div>
						</div>
					)}
				</div>
				<RoastButton size="bar" />
			</div>
		</div>
	);
}

function Readout({ label, value }: { label: string; value: string }) {
	return (
		<div className="shrink-0">
			<div className="text-xs uppercase tracking-[0.15em] text-theme-muted">{label}</div>
			<div className="font-serif text-xl tabular-nums text-theme-foreground">{value}</div>
		</div>
	);
}
