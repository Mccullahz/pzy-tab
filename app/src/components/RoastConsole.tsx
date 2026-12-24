// roast console: the manual overrides and the graph in one surface, controls
// above the plot. it pops out to a full-screen dialog so the curve can be read
// from across the room mid-roast -- the same body renders inline and expanded.
//
// inline, the graph flexes to fill whatever the Control page's stage gives it
// (landscape) or takes a fixed height (portrait). expanded, the console also
// carries its own Start/Stop, so it stays self-sufficient while it covers the
// page (inline, the Control column's hero button and the running bar cover it).

import { useState } from 'react';
import { Dialog, DialogBackdrop, DialogPanel } from '@headlessui/react';
import type { OverrideParam, OverridePatch, Status } from '../lib/api';
import type { Sample } from '../hooks/useRoaster';
import type { PlanPoint } from '../lib/profile';
import { anyManual } from '../lib/status';
import Chart from './Chart';
import OverrideControls from './OverrideControls';
import RoastButton from './RoastButton';
import { ExpandIcon, CollapseIcon } from './icons';

type Props = {
	status: Status | null;
	connected: boolean | null;
	samples: Sample[];
	plan: PlanPoint[];
	onSet: (patch: OverridePatch) => Promise<void> | void;
	onClear: (param: OverrideParam) => Promise<void> | void;
};

export default function RoastConsole({ className = '', ...props }: Props & { className?: string }) {
	const [expanded, setExpanded] = useState(false);

	return (
		<>
			<section
				className={[
					'flex flex-col rounded-design-lg border border-theme-border bg-theme-subtle p-4 shadow-xl shadow-black/10',
					className,
				].join(' ')}
			>
				<ConsoleBody {...props} expanded={false} onToggleExpand={() => setExpanded(true)} />
			</section>

			<Dialog open={expanded} onClose={() => setExpanded(false)} transition className="relative z-50">
				<DialogBackdrop
					transition
					className="fixed inset-0 bg-black/70 transition-opacity duration-sheet ease-sheet data-[closed]:opacity-0"
				/>
				<div className="p-safe fixed inset-0">
					<DialogPanel
						transition
						className="flex h-full w-full flex-col overflow-y-auto rounded-design-lg border border-theme-border bg-theme-subtle p-4 shadow-2xl shadow-black/40 transition duration-sheet ease-sheet data-[closed]:scale-95 data-[closed]:opacity-0"
					>
						<ConsoleBody {...props} expanded onToggleExpand={() => setExpanded(false)} />
					</DialogPanel>
				</div>
			</Dialog>
		</>
	);
}

function ConsoleBody({
	status,
	connected,
	samples,
	plan,
	onSet,
	onClear,
	expanded,
	onToggleExpand,
}: Props & { expanded: boolean; onToggleExpand: () => void }) {
	const running = status?.running ?? false;
	const manual = anyManual(status);

	return (
		<>
			{/* header */}
			<div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
				<div className="flex items-center gap-3">
					{expanded && <RoastButton size="compact" />}
					<h2 className="text-xs uppercase tracking-[0.2em] text-theme-muted">Manual Override</h2>
				</div>

				<div className="flex items-center gap-3">
					{running ? (
						manual && (
							<button
								type="button"
								onClick={() => {
									Promise.resolve(onClear('all')).catch(() => {});
								}}
								className="inline-flex h-touch items-center rounded-full border border-theme-accent px-4 text-xs uppercase tracking-[0.15em] text-theme-accent transition-colors hover:bg-theme-accent/10 active:bg-theme-accent/20"
							>
								Resume Profile
							</button>
						)
					) : (
						<span className="text-sm text-theme-muted">Adjust during a roast</span>
					)}
					<button
						type="button"
						onClick={onToggleExpand}
						aria-label={expanded ? 'Exit full screen' : 'View full screen'}
						className="inline-flex h-touch w-touch items-center justify-center rounded-full border border-theme-border text-theme-muted transition-colors hover:border-theme-accent hover:text-theme-foreground active:bg-theme-elevated"
					>
						{expanded ? <CollapseIcon className="h-5 w-5" /> : <ExpandIcon className="h-5 w-5" />}
					</button>
				</div>
			</div>

			{/* controls */}
			<div className="mt-3 shrink-0">
				<OverrideControls status={status} connected={connected} onSet={onSet} onClear={onClear} />
			</div>

			{/* graph: fills the stage; clamped so it never collapses to a sliver */}
			<Chart
				status={status}
				connected={connected}
				samples={samples}
				plan={plan}
				className={
					expanded
						? 'mt-4 min-h-[18rem] flex-1'
						: 'mt-4 h-[26rem] lg:landscape:h-auto lg:landscape:min-h-[18rem] lg:landscape:flex-1'
				}
			/>
		</>
	);
}
