// app-wide notices that float over the content instead of pushing it down: the
// "can't reach the roaster" pill (top, under the header) and the last failed
// action (bottom). neither shifts layout, so a flaky link doesn't make the
// controls jump under the operator's finger.

import { Link } from 'react-router-dom';
import { useRoaster } from '../hooks/useRoaster';
import { useSettings } from '../lib/settings';
import { AlertIcon, CloseIcon } from './icons';

export default function StatusToasts() {
	const { connected, error, clearError } = useRoaster();
	const { settings } = useSettings();

	return (
		<>
			{connected === false && (
				<div
					role="status"
					className="pointer-events-none fixed inset-x-0 z-40 flex justify-center px-4"
					style={{
						top: 'calc(var(--nav-h) + env(safe-area-inset-top) + var(--runbar-top, 0rem) + 0.75rem)',
					}}
				>
					<div className="pointer-events-auto flex max-w-full items-center gap-3 rounded-full border border-theme-stop/60 bg-theme-elevated py-1.5 pl-4 pr-1.5 text-sm text-theme-foreground shadow-xl shadow-black/30">
						<AlertIcon className="h-5 w-5 shrink-0 text-theme-stop" />
						<span className="min-w-0 truncate">
							Can’t reach the roaster <span className="hidden text-theme-muted sm:inline">at {settings.backendUrl}</span>
						</span>
						<Link
							to="/settings"
							className="inline-flex h-touch shrink-0 items-center rounded-full border border-theme-border px-4 text-xs uppercase tracking-[0.15em] text-theme-foreground active:bg-theme-subtle"
						>
							Settings
						</Link>
					</div>
				</div>
			)}

			{error && (
				<div
					role="alert"
					className="pointer-events-none fixed inset-x-0 z-40 flex justify-center px-4"
					style={{
						bottom:
							'calc(env(safe-area-inset-bottom) + var(--tabbar-bottom, 0rem) + var(--runbar-bottom, 0rem) + 0.75rem)',
					}}
				>
					<div className="pointer-events-auto flex max-w-xl items-center gap-3 rounded-design border border-theme-stop/60 bg-theme-elevated py-1.5 pl-4 pr-1.5 text-sm text-theme-foreground shadow-xl shadow-black/30">
						<AlertIcon className="h-5 w-5 shrink-0 text-theme-stop" />
						<span className="min-w-0 flex-1 break-words">{error}</span>
						<button
							type="button"
							onClick={clearError}
							aria-label="Dismiss"
							className="inline-flex h-touch w-touch shrink-0 items-center justify-center rounded-full text-theme-muted active:bg-theme-subtle"
						>
							<CloseIcon className="h-5 w-5" />
						</button>
					</div>
				</div>
			)}
		</>
	);
}
