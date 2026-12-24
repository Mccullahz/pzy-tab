// control (landing) view. the live dashboard: gauge cluster, roast controls,
// manual overrides and the roast graph, all driven by the shared /status feed.
//
// landscape tablet (lg): a viewport "stage" -- the page is exactly the height
// left under the chrome, with Info + Options in a left column and the console
// (overrides + chart) on the right, the chart flexing to fill. nothing important
// sits below the fold. portrait: Info and Options share a row so the chart is
// on screen without scrolling; phones stack and scroll.

import { useMemo } from 'react';
import type { Step } from '../lib/api';
import { useRoaster } from '../hooks/useRoaster';
import { planPoints } from '../lib/profile';
import Info from '../components/Info';
import Options from '../components/Options';
import RoastConsole from '../components/RoastConsole';

// why the backend stopped a roast on its own (Status.fault).
const FAULT_TEXT: Record<string, string> = {
	over_temperature: 'the bean temperature went over the safety limit',
	max_duration: 'it reached the maximum roast duration',
};

export default function Control() {
	const { status, samples, connected, setOverride, clearOverride } = useRoaster();

	// the active program's predicted curve, for the graph overlay. keyed off the
	// serialised steps so it only recomputes when the program actually changes,
	// not on every one-second poll.
	const stepsKey = JSON.stringify(status?.active_profile?.steps ?? []);
	const plan = useMemo(() => {
		const steps: Step[] = JSON.parse(stepsKey);
		return steps.length ? planPoints(steps, 5) : [];
	}, [stepsKey]);

	return (
		<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:landscape:h-[calc(100svh-var(--nav-h)-env(safe-area-inset-top)-var(--runbar-h)-2.25rem)] lg:landscape:min-h-[36rem] lg:landscape:grid-cols-12">
			{/* left column (landscape) / top row (portrait) */}
			<div className="contents lg:landscape:col-span-4 lg:landscape:flex lg:landscape:min-h-0 lg:landscape:flex-col lg:landscape:gap-4">
				{/* latched until the next start: the backend stopped the roast itself */}
				{status?.fault && (
					<div
						role="alert"
						className="rounded-design border-2 border-theme-status-warn bg-theme-status-warn/15 px-4 py-3 text-base font-medium text-theme-foreground sm:col-span-2 lg:landscape:shrink-0"
					>
						Roast stopped automatically: {FAULT_TEXT[status.fault] ?? status.fault}.
					</div>
				)}
				<div className="min-h-0 lg:landscape:flex-1">
					<Info status={status} connected={connected} />
				</div>
				<div className="lg:landscape:shrink-0">
					<Options />
				</div>
			</div>

			<RoastConsole
				className="min-h-0 sm:col-span-2 lg:landscape:col-span-8"
				status={status}
				connected={connected}
				samples={samples}
				plan={plan}
				onSet={setOverride}
				onClear={clearOverride}
			/>
		</div>
	);
}
