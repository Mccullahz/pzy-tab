// control column: start/stop the roast (3b), open the load (3c) and save (3d)
// profile modals, and show the active profile (3e).
//
// Start/Stop is the shared RoastButton: hold-to-start, single-tap Stop, never a
// toggle. this column reads the shared roaster state itself, so the button and
// the modals agree with the running bar and every other route.

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useRoaster } from '../hooks/useRoaster';
import { LoadProfileModal, SaveProfileModal } from './ProfileModals';
import RoastButton from './RoastButton';
import { FolderIcon, BookmarkIcon, InfoIcon } from './icons';

export default function Options() {
	const { status, load } = useRoaster();
	const [loadOpen, setLoadOpen] = useState(false);
	const [saveOpen, setSaveOpen] = useState(false);

	const running = status?.running ?? false;
	const active = status?.active_profile ?? null;

	return (
		<section className="flex h-full flex-col gap-3">
			<RoastButton size="hero" />

			{/* load / save */}
			<div className="grid grid-cols-2 gap-3">
				<ActionCard label="Load Profile" onClick={() => setLoadOpen(true)}>
					<FolderIcon className="h-7 w-7" />
				</ActionCard>
				<ActionCard label="Save Profile" onClick={() => setSaveOpen(true)}>
					<BookmarkIcon className="h-7 w-7" />
				</ActionCard>
			</div>

			{/* active profile */}
			<div className="flex flex-1 flex-col justify-center rounded-design-lg border border-theme-border bg-theme-subtle py-3 pl-5 pr-2 shadow-xl shadow-black/10">
				<div className="flex items-center justify-between gap-3">
					<span className="text-xs uppercase tracking-[0.2em] text-theme-muted">Active Profile</span>
					<Link
						to="/profiles"
						aria-label="Open profiles"
						className="inline-flex h-touch w-touch shrink-0 items-center justify-center rounded-full text-theme-muted transition-colors hover:text-theme-foreground active:bg-theme-elevated"
					>
						<InfoIcon className="h-6 w-6" />
					</Link>
				</div>

				{!status ? (
					<h3 className="font-serif text-2xl text-theme-muted">--</h3>
				) : active ? (
					<div className="pr-3">
						<h3 className="truncate font-serif text-2xl text-theme-foreground">{active.name}</h3>
						<p className="mt-1 text-sm text-theme-muted">
							{active.roast_level} • {active.target_weight} Target
						</p>
					</div>
				) : (
					<div className="flex flex-wrap items-center justify-between gap-2 pr-3">
						<h3 className="font-serif text-2xl text-theme-muted">No profile selected</h3>
						<button
							type="button"
							onClick={() => setLoadOpen(true)}
							className="inline-flex h-touch items-center rounded-full border border-theme-accent px-4 text-sm uppercase tracking-[0.15em] text-theme-accent active:bg-theme-accent/10"
						>
							Load a profile
						</button>
					</div>
				)}
			</div>

			<LoadProfileModal
				open={loadOpen}
				onClose={() => setLoadOpen(false)}
				onLoad={load}
				activeName={active?.name}
				running={running}
			/>
			<SaveProfileModal open={saveOpen} onClose={() => setSaveOpen(false)} activeProfile={active} />
		</section>
	);
}

function ActionCard({
	label,
	onClick,
	children,
}: {
	label: string;
	onClick: () => void;
	children: React.ReactNode;
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			className="flex min-h-[4.5rem] flex-col items-center justify-center gap-1 rounded-design-lg border border-theme-border bg-theme-elevated px-3 py-2.5 md:flex-row md:gap-3 lg:landscape:flex-col lg:landscape:gap-1 text-theme-foreground shadow-xl shadow-black/10 transition-all duration-comfortable ease-quiet active:scale-[0.97] active:border-theme-accent"
		>
			{children}
			<span className="whitespace-nowrap text-sm uppercase tracking-[0.1em] text-theme-muted">{label}</span>
		</button>
	);
}
