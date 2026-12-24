// fallback screen for ErrorBoundary: a short error, an emergency STOP that talks
// to the roaster directly, and a Reload.

import { useState } from 'react';
import { stopRoast, errorMessage } from '../lib/api';
import { loadSettings } from '../lib/settings';

type StopState = { kind: 'idle' | 'sending' | 'sent' } | { kind: 'failed'; message: string };

export default function CrashScreen({ error }: { error: Error }) {
	const [stop, setStop] = useState<StopState>({ kind: 'idle' });

	// read settings straight from storage rather than context: the crash may
	// have come from the provider tree itself. stopRoast attaches the control
	// token on its own if one is configured.
	const emergencyStop = async () => {
		setStop({ kind: 'sending' });
		try {
			await stopRoast(loadSettings().backendUrl);
			setStop({ kind: 'sent' });
		} catch (e) {
			setStop({ kind: 'failed', message: errorMessage(e, 'Could not reach the roaster.') });
		}
	};

	return (
		<div role="alert" className="flex h-full flex-col items-center justify-center gap-6 bg-theme-page p-6 text-center text-theme-foreground">
			<div className="max-w-md">
				<h1 className="font-serif text-3xl">Something went wrong</h1>
				<p className="mt-2 text-sm text-theme-muted">
					The control panel hit an error and stopped drawing. The roaster keeps running on its own
					program — use STOP below if you need to end the roast now.
				</p>
				<p className="mt-2 break-words text-xs text-theme-muted">{String(error.message).slice(0, 200)}</p>
			</div>

			<button
				type="button"
				onClick={emergencyStop}
				disabled={stop.kind === 'sending'}
				className="min-h-[72px] w-full max-w-md rounded-design-lg bg-red-700 px-8 py-4 font-serif text-3xl font-bold uppercase tracking-wide text-white shadow-xl active:scale-[0.98] disabled:opacity-70"
			>
				{stop.kind === 'sending' ? 'Stopping…' : 'Stop Roast'}
			</button>
			{stop.kind === 'sent' && <p className="text-sm">Stop sent. The roast has ended.</p>}
			{stop.kind === 'failed' && <p className="text-sm text-theme-accent">Stop failed: {stop.message}</p>}

			<button
				type="button"
				onClick={() => window.location.reload()}
				className="min-h-[56px] w-full max-w-md rounded-full border border-theme-border px-8 py-3 text-sm uppercase tracking-[0.15em] text-theme-foreground"
			>
				Reload
			</button>
		</div>
	);
}
