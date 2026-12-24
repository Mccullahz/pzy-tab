// load + save profile modals. both fetch the current profile list from the
// backend when opened so they always reflect what's stored.
//
// state that should reset "when the modal opens" is reset on the closed->open
// transition only (tracked during render), never on every poll -- otherwise the
// one-second /status feed would wipe the Save form while the operator types.

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import Modal from './Modal';
import * as api from '../lib/api';
import type { Profile } from '../lib/api';
import { useSettings } from '../lib/settings';
import { formatDuration } from '../lib/format';
import { DEFAULT_STEPS, totalDuration } from '../lib/profile';
import { CheckIcon } from './icons';

const inputClass =
	'h-touch w-full rounded-design border border-theme-border bg-theme-page/40 px-3 text-base text-theme-foreground outline-none transition-colors focus:border-theme-accent';

// the backend's own reason for a refusal (ApiError), else the fallback with
// whatever the network layer said (timeout, unreachable).
function message(err: unknown, fallback: string): string {
	if (err instanceof api.ApiError) return err.message;
	return err instanceof Error && err.message ? `${fallback} (${err.message})` : fallback;
}

// --- Load ------------------------------------------------------------------

type LoadProps = {
	open: boolean;
	onClose: () => void;
	onLoad: (name: string) => Promise<void> | void;
	activeName?: string;
	// a running roast's program can't be swapped out from under the heater.
	running?: boolean;
};

export function LoadProfileModal({ open, onClose, onLoad, activeName, running = false }: LoadProps) {
	const { settings } = useSettings();
	// null = still fetching; [] = fetched, nothing saved.
	const [profiles, setProfiles] = useState<Profile[] | null>(null);
	const [busy, setBusy] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [wasOpen, setWasOpen] = useState(open);

	if (open !== wasOpen) {
		setWasOpen(open);
		if (open) {
			setProfiles(null);
			setError(null);
		}
	}

	useEffect(() => {
		if (!open) return;
		let alive = true;
		api
			.getProfiles(settings.backendUrl)
			.then((p) => alive && setProfiles(p))
			.catch((err) => {
				if (!alive) return;
				setProfiles([]);
				setError(message(err, 'Could not reach the roaster.'));
			});
		return () => {
			alive = false;
		};
	}, [open, settings.backendUrl]);

	const choose = async (name: string) => {
		if (running) return;
		setBusy(name);
		setError(null);
		try {
			await onLoad(name);
			onClose();
		} catch (err) {
			setError(message(err, 'Failed to load that profile.'));
		} finally {
			setBusy(null);
		}
	};

	const locked = running || busy !== null;

	return (
		<Modal open={open} onClose={onClose} title="Load Profile">
			{running && (
				<p className="mb-3 rounded-design border border-theme-border bg-theme-page/40 px-4 py-3 text-sm text-theme-foreground">
					Stop the roast to change program.
				</p>
			)}
			{error && <p className="mb-3 text-sm text-theme-stop">{error}</p>}
			<div className="flex flex-col gap-3">
				{profiles === null && (
					<p className="py-8 text-center text-sm text-theme-muted" role="status">
						Loading profiles…
					</p>
				)}
				{profiles?.length === 0 && !error && (
					<p className="py-8 text-center text-sm text-theme-muted">No saved profiles yet.</p>
				)}
				{profiles?.map((p) => {
					const isActive = p.name === activeName;
					return (
						<button
							key={p.name}
							type="button"
							disabled={locked}
							onClick={() => choose(p.name)}
							className={[
								'flex min-h-[4.5rem] items-center justify-between gap-4 rounded-design border px-4 py-3 text-left transition-all active:scale-[0.99] active:bg-theme-page/40',
								isActive ? 'border-theme-accent bg-theme-page/40' : 'border-theme-border hover:border-theme-accent',
								locked ? 'opacity-50' : '',
							].join(' ')}
						>
							<div>
								<div className="font-serif text-lg text-theme-foreground">{p.name}</div>
								<div className="text-sm text-theme-muted">
									{p.roast_level} • {p.target_weight} • {formatDuration(p.duration_sec)} •{' '}
									{p.steps?.length ?? 0} steps
								</div>
							</div>
							{busy === p.name ? (
								<span className="shrink-0 text-sm text-theme-muted">Loading…</span>
							) : (
								isActive && <CheckIcon className="h-5 w-5 shrink-0 text-theme-accent" />
							)}
						</button>
					);
				})}
			</div>
		</Modal>
	);
}

// --- Save ------------------------------------------------------------------

type SaveProps = {
	open: boolean;
	onClose: () => void;
	activeProfile: Profile | null;
	onSaved?: () => void;
};

type FormState = { name: string; roast_level: string; target_weight: string };

const EMPTY: FormState = { name: '', roast_level: '', target_weight: '' };

export function SaveProfileModal({ open, onClose, activeProfile, onSaved }: SaveProps) {
	const { settings } = useSettings();
	const [profiles, setProfiles] = useState<Profile[]>([]);
	const [form, setForm] = useState<FormState>(EMPTY);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [wasOpen, setWasOpen] = useState(false);

	// the program being saved: whatever the roaster is currently set to run.
	const steps = activeProfile?.steps?.length ? activeProfile.steps : DEFAULT_STEPS;

	// seed the form once per opening. activeProfile is a fresh object on every
	// poll, so it must not be a reset trigger.
	if (open !== wasOpen) {
		setWasOpen(open);
		if (open) {
			setError(null);
			setForm(
				activeProfile
					? {
							name: activeProfile.name,
							roast_level: activeProfile.roast_level,
							target_weight: activeProfile.target_weight,
						}
					: EMPTY,
			);
		}
	}

	useEffect(() => {
		if (!open) return;
		let alive = true;
		api
			.getProfiles(settings.backendUrl)
			.then((p) => alive && setProfiles(p))
			.catch(() => alive && setProfiles([]));
		return () => {
			alive = false;
		};
	}, [open, settings.backendUrl]);

	const editTo = activeProfile ? `/profiles/${encodeURIComponent(activeProfile.name)}/edit` : '/profiles/new';

	const trimmedName = form.name.trim();
	const willOverwrite = profiles.some((p) => p.name === trimmedName);

	const submit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!trimmedName) return;
		setBusy(true);
		setError(null);
		try {
			await api.saveProfile(settings.backendUrl, {
				name: trimmedName,
				roast_level: form.roast_level.trim(),
				target_weight: form.target_weight.trim(),
				steps,
				duration_sec: 0, // derived server-side from the steps
			});
			onSaved?.();
			onClose();
		} catch (err) {
			setError(message(err, 'Failed to save the profile.'));
		} finally {
			setBusy(false);
		}
	};

	return (
		<Modal
			open={open}
			onClose={onClose}
			title="Save Profile"
			dismissOnBackdrop={false}
			footer={
				<div className="flex flex-wrap items-center justify-between gap-3">
					<span className="text-sm text-theme-muted">
						{willOverwrite ? `Overwrites "${trimmedName}".` : 'Saved as a new profile.'}
					</span>
					<div className="ml-auto flex gap-3">
						<button
							type="button"
							onClick={onClose}
							className="h-touch rounded-full border border-theme-border px-5 text-sm uppercase tracking-[0.15em] text-theme-muted transition-colors hover:text-theme-foreground active:bg-theme-subtle"
						>
							Cancel
						</button>
						<button
							type="submit"
							form="save-profile-form"
							disabled={busy || !trimmedName}
							className="h-touch rounded-full bg-theme-accent px-6 text-sm uppercase tracking-[0.15em] text-theme-accent-fg transition-transform active:scale-[0.97] disabled:opacity-50"
						>
							{busy ? 'Saving…' : 'Save'}
						</button>
					</div>
				</div>
			}
		>
			<form id="save-profile-form" onSubmit={submit} className="flex flex-col gap-4">
				{/* what's actually being saved -- the program, not just the label. */}
				<div className="flex flex-wrap items-center justify-between gap-x-2 rounded-design border border-theme-border bg-theme-page/40 py-1 pl-4 pr-1 text-sm">
					{/* wraps under the summary on a phone; the link's padding then lines up with the text */}
					<span>
						<span className="text-theme-muted">Saving the active program: </span>
						<span className="text-theme-foreground">
							{steps.length} steps • {formatDuration(totalDuration(steps))}
						</span>
					</span>
					<Link
						to={editTo}
						onClick={onClose}
						className="-ml-3 inline-flex h-touch items-center rounded-full px-3 text-theme-accent active:bg-theme-accent/10 sm:ml-0"
					>
						Edit steps
					</Link>
				</div>

				{profiles.length > 0 && (
					<div>
						<div className="mb-2 text-xs uppercase tracking-[0.15em] text-theme-muted">Overwrite existing</div>
						<div className="flex flex-wrap gap-3">
							{profiles.map((p) => (
								<button
									key={p.name}
									type="button"
									onClick={() => setForm((f) => ({ ...f, name: p.name }))}
									className={[
										'h-touch rounded-full border px-4 text-sm transition-colors active:bg-theme-subtle',
										p.name === trimmedName
											? 'border-theme-accent text-theme-foreground'
											: 'border-theme-border text-theme-muted hover:border-theme-accent hover:text-theme-foreground',
									].join(' ')}
								>
									{p.name}
								</button>
							))}
						</div>
					</div>
				)}

				<label className="flex flex-col gap-1">
					<span className="text-xs uppercase tracking-[0.15em] text-theme-muted">Profile Name</span>
					<input
						className={inputClass}
						value={form.name}
						maxLength={64}
						onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
						placeholder="e.g. Colombia Huila"
						autoFocus
					/>
				</label>

				<div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
					<label className="flex flex-col gap-1">
						<span className="text-xs uppercase tracking-[0.15em] text-theme-muted">Roast Level</span>
						<input
							className={inputClass}
							value={form.roast_level}
							maxLength={32}
							onChange={(e) => setForm((f) => ({ ...f, roast_level: e.target.value }))}
							placeholder="AG:70-75"
						/>
					</label>
					<label className="flex flex-col gap-1">
						<span className="text-xs uppercase tracking-[0.15em] text-theme-muted">Target Weight</span>
						<input
							className={inputClass}
							value={form.target_weight}
							maxLength={32}
							onChange={(e) => setForm((f) => ({ ...f, target_weight: e.target.value }))}
							placeholder="2.5KG"
						/>
					</label>
				</div>

				{error && <p className="text-sm text-theme-stop">{error}</p>}
			</form>
		</Modal>
	);
}
