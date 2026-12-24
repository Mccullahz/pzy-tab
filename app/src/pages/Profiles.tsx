// profiles view. browse, load, edit and delete saved roast programs, import from
// the marketplace, or create a new one. loading a profile makes it the program
// the roaster will execute on the next roast.

import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import * as api from '../lib/api';
import type { Profile } from '../lib/api';
import { useSettings } from '../lib/settings';
import { useRoaster } from '../hooks/useRoaster';
import { formatClock } from '../lib/format';
import MarketplaceModal from '../components/MarketplaceModal';
import { PlusIcon, TrashIcon, CheckIcon, FolderIcon } from '../components/icons';

const pillBtn =
	'inline-flex min-h-[3rem] items-center justify-center gap-2 rounded-full border border-theme-border px-5 py-2 text-sm uppercase tracking-[0.15em] transition-colors active:bg-theme-foreground/10 disabled:opacity-50 disabled:active:bg-transparent';

function describe(e: unknown, conflict: string): string {
	// 409 = refused because a roast is running; give the operator the fix, not the code.
	if (e instanceof api.ApiError) return e.status === 409 ? conflict : e.message;
	const msg = e instanceof Error ? e.message : '';
	if (/timed out/i.test(msg) || (e instanceof Error && (e.name === 'AbortError' || e.name === 'TimeoutError')))
		return 'The roaster did not respond in time.';
	if (e instanceof TypeError) return 'Could not reach the roaster.';
	return msg || 'Unknown error.';
}

export default function Profiles() {
	const { settings } = useSettings();
	const { status } = useRoaster();
	const navigate = useNavigate();
	const url = settings.backendUrl;

	const [profiles, setProfiles] = useState<Profile[]>([]);
	const [loaded, setLoaded] = useState(false);
	const [activeName, setActiveName] = useState<string | undefined>();
	const [error, setError] = useState<string | null>(null);
	const [actionError, setActionError] = useState<{ name: string; message: string } | null>(null);
	const [busy, setBusy] = useState<string | null>(null);
	const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
	const [marketOpen, setMarketOpen] = useState(false);

	const running = !!status?.running;
	// the live status wins once it's in, so a profile loaded from Control shows
	// as active here without a refetch.
	const active = status?.active_profile?.name ?? activeName;

	const refresh = useCallback(async () => {
		try {
			const [ps, st] = await Promise.all([api.getProfiles(url), api.getStatus(url)]);
			setProfiles(ps ?? []);
			setActiveName(st.active_profile?.name);
			setError(null);
		} catch {
			setError('Could not reach the roaster.');
		} finally {
			setLoaded(true);
		}
	}, [url]);

	useEffect(() => {
		refresh();
	}, [refresh]);

	const load = async (name: string) => {
		setBusy(name);
		setActionError(null);
		try {
			await api.loadProfile(url, name);
			await refresh();
		} catch (e) {
			setActionError({
				name,
				message: `Could not load: ${describe(e, 'stop the roast to change program.')}`,
			});
			await refresh();
		} finally {
			setBusy(null);
		}
	};

	const remove = async (name: string) => {
		setBusy(name);
		setActionError(null);
		try {
			await api.deleteProfile(url, name);
			setConfirmDelete(null);
			await refresh();
		} catch (e) {
			setActionError({
				name,
				message: `Could not delete: ${describe(e, 'it is in use by the running roast.')}`,
			});
		} finally {
			setBusy(null);
		}
	};

	return (
		<div className="flex flex-col gap-6">
			<div className="flex flex-wrap items-center justify-between gap-4">
				<div>
					<h1 className="font-serif text-3xl text-theme-foreground">Profiles</h1>
					<p className="mt-1 text-sm text-theme-muted">
						Roast programs. Load one to make it active for the next roast.
					</p>
				</div>
				<div className="flex flex-wrap gap-3">
					<button
						type="button"
						onClick={() => setMarketOpen(true)}
						className={`${pillBtn} text-theme-foreground hover:border-theme-accent`}
					>
						<FolderIcon className="h-5 w-5" />
						Marketplace
					</button>
					<button
						type="button"
						onClick={() => navigate('/profiles/new')}
						className="inline-flex min-h-[3rem] items-center gap-2 rounded-full bg-theme-accent px-5 py-2 text-sm uppercase tracking-[0.15em] text-theme-accent-fg transition-transform hover:scale-[1.02] active:scale-[0.97] active:brightness-90"
					>
						<PlusIcon className="h-5 w-5" />
						New Profile
					</button>
				</div>
			</div>

			{error && <p className="text-sm text-theme-accent">{error}</p>}
			{running && (
				<p className="text-sm text-theme-muted">
					A roast is running. Stop the roast to change program or delete the one in use.
				</p>
			)}

			<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
				{profiles.map((p) => {
					const isActive = p.name === active;
					const inUse = isActive && running;
					const isBusy = busy === p.name;
					const err = actionError?.name === p.name ? actionError.message : null;
					return (
						<div
							key={p.name}
							className={[
								'flex flex-col gap-4 rounded-design-lg border bg-theme-subtle p-5 shadow-xl shadow-black/10',
								isActive ? 'border-theme-accent' : 'border-theme-border',
							].join(' ')}
						>
							<div className="flex items-start justify-between gap-3">
								<h2 className="min-w-0 break-words font-serif text-2xl text-theme-foreground">{p.name}</h2>
								{isActive && (
									<span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-theme-accent px-2 py-0.5 text-xs uppercase tracking-[0.15em] text-theme-accent">
										<CheckIcon className="h-3.5 w-3.5" /> {inUse ? 'Running' : 'Active'}
									</span>
								)}
							</div>

							<dl className="grid grid-cols-4 gap-2 text-sm">
								<Field label="Roast" value={p.roast_level || '—'} />
								<Field label="Target" value={p.target_weight || '—'} />
								<Field label="Time" value={formatClock(p.duration_sec)} />
								<Field label="Steps" value={String(p.steps?.length ?? 0)} />
							</dl>

							{err && <p className="text-sm text-theme-accent">{err}</p>}

							{confirmDelete === p.name ? (
								<div className="mt-auto flex flex-col gap-3 rounded-design border border-theme-status-warn/60 bg-theme-status-warn/10 p-3">
									<span className="text-sm text-theme-foreground">
										Delete “{p.name}”? This can’t be undone.
									</span>
									<div className="flex items-center justify-between gap-3">
										<button
											type="button"
											onClick={() => setConfirmDelete(null)}
											className={`${pillBtn} text-theme-foreground hover:border-theme-accent`}
										>
											Cancel
										</button>
										<button
											type="button"
											onClick={() => remove(p.name)}
											disabled={isBusy || inUse}
											className="min-h-[3rem] rounded-full bg-theme-status-warn px-5 py-2 text-sm uppercase tracking-[0.15em] text-theme-page transition-transform active:scale-[0.97] active:brightness-90 disabled:opacity-50"
										>
											{isBusy ? 'Deleting…' : 'Delete'}
										</button>
									</div>
								</div>
							) : (
								<div className="mt-auto flex flex-col gap-2">
									<div className="flex items-center gap-3">
										<button
											type="button"
											onClick={() => load(p.name)}
											disabled={isActive || isBusy || running}
											className={`${pillBtn} flex-1 text-theme-foreground hover:border-theme-accent`}
										>
											{isActive ? 'Loaded' : isBusy ? 'Loading…' : 'Load'}
										</button>
										<Link
											to={`/profiles/${encodeURIComponent(p.name)}/edit`}
											className={`${pillBtn} text-theme-muted hover:text-theme-foreground`}
										>
											Edit
										</Link>
										{/* destructive action set apart from the rest */}
										<button
											type="button"
											onClick={() => {
												setActionError(null);
												setConfirmDelete(p.name);
											}}
											disabled={inUse}
											aria-label={`Delete ${p.name}`}
											className="ml-3 flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-theme-border text-theme-muted transition-colors hover:border-theme-status-warn hover:text-theme-status-warn active:bg-theme-status-warn/15 disabled:opacity-40 disabled:active:bg-transparent"
										>
											<TrashIcon className="h-5 w-5" />
										</button>
									</div>
									{running && !isActive && (
										<p className="text-xs text-theme-muted">Stop the roast to change program.</p>
									)}
									{inUse && (
										<p className="text-xs text-theme-muted">
											Running now. Stop the roast to delete or rename it.
										</p>
									)}
								</div>
							)}
						</div>
					);
				})}

				{!loaded && <p className="text-sm text-theme-muted">Loading profiles…</p>}

				{loaded && profiles.length === 0 && !error && (
					<p className="text-sm text-theme-muted">
						No profiles saved yet. Create one, or import from the marketplace.
					</p>
				)}
			</div>

			<MarketplaceModal
				open={marketOpen}
				onClose={() => setMarketOpen(false)}
				onImported={refresh}
				existingNames={profiles.map((p) => p.name)}
			/>
		</div>
	);
}

function Field({ label, value }: { label: string; value: string }) {
	return (
		<div className="min-w-0">
			<dt className="text-xs uppercase tracking-[0.1em] text-theme-muted">{label}</dt>
			<dd className="mt-0.5 break-words font-medium text-theme-foreground">{value}</dd>
		</div>
	);
}
