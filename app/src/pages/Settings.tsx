// settings view. operator preferences persisted on the device: where the backend
// lives, how often to poll it, temperature units and theme. also a quick health
// check so you can confirm the tablet can actually reach the roaster.

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { POLL_OPTIONS, hostLabel, useSettings, validateUrl } from '../lib/settings';
import type { Settings } from '../lib/settings';
import { checkHealth } from '../lib/api';
import { clearControlToken, getControlToken, isValidControlToken, setControlToken } from '../lib/controlToken';

const inputClass =
	'min-h-[3rem] w-full rounded-design border border-theme-border bg-theme-subtle px-3 py-2 text-theme-foreground outline-none transition-colors focus:border-theme-accent';

const HEALTH_POLL_MS = 5000;

type Health = 'checking' | 'ok' | 'down';
type HealthResult = { url: string; ok: boolean };

export default function SettingsPage() {
	const { settings, update, reset } = useSettings();
	const url = settings.backendUrl;
	// the last answer, tagged with the URL it was for: a result for an old URL
	// reads as "checking" without having to reset state when the URL changes.
	const [result, setResult] = useState<HealthResult | null>(null);
	const [testing, setTesting] = useState(false);
	const [confirmReset, setConfirmReset] = useState(false);

	// re-check on an interval while the page is open, so the badge is actually
	// live rather than a snapshot from when the page mounted.
	useEffect(() => {
		let alive = true;
		let inFlight = false;
		const tick = async () => {
			if (inFlight) return;
			inFlight = true;
			const ok = await checkHealth(url);
			inFlight = false;
			if (alive) setResult({ url, ok });
		};
		tick();
		const id = setInterval(tick, HEALTH_POLL_MS);
		return () => {
			alive = false;
			clearInterval(id);
		};
	}, [url]);

	const runTest = async () => {
		setTesting(true);
		const ok = await checkHealth(url);
		setResult({ url, ok });
		setTesting(false);
	};

	const health: Health = testing || result?.url !== url ? 'checking' : result.ok ? 'ok' : 'down';

	return (
		<div className="mx-auto flex max-w-2xl flex-col gap-8">
			<div>
				<h1 className="font-serif text-3xl text-theme-foreground">Settings</h1>
				<p className="mt-1 text-sm text-theme-muted">Device preferences for this tablet.</p>
			</div>

			{/* connection */}
			<Panel title="Connection">
				<Row
					label="Backend URL"
					hint="Where the roaster backend is reachable from this device. /api routes through whichever host served this page — leave it unless the backend lives elsewhere."
				>
					{/* keyed so it remounts (dropping any draft) when the value
					    changes elsewhere, e.g. Reset to defaults. */}
					<UrlField
						key={settings.backendUrl}
						value={settings.backendUrl}
						onApply={(v) => update({ backendUrl: v })}
						placeholder="/api"
						confirm={(next) => (
							<>
								Point this device at <span className="font-medium">{hostLabel(next)}</span>? Start, Stop and
								every other roast command will go to that machine.
							</>
						)}
					/>
				</Row>

				<Row
					label="Control token"
					hint="Only if the roaster was started with ROASTERD_CONTROL_TOKEN. Stored on this device only, sent to the backend above and never to the marketplace."
				>
					<ControlTokenField />
				</Row>

				<Row label="Status" hint="Reachability of the backend, re-checked every 5 seconds.">
					<div className="flex items-center gap-3">
						<span
							className={[
								'inline-flex min-h-[2.25rem] items-center gap-2 rounded-full border px-3 py-1 text-sm',
								health === 'down'
									? 'border-theme-accent/60 text-theme-foreground'
									: health === 'ok'
										? 'border-theme-border text-theme-foreground'
										: 'border-theme-border text-theme-muted',
							].join(' ')}
						>
							<span
								className={[
									'h-2 w-2 rounded-full',
									health === 'ok'
										? 'bg-theme-foreground'
										: health === 'down'
											? 'bg-theme-accent'
											: 'bg-theme-muted',
								].join(' ')}
							/>
							{health === 'ok' ? 'Connected' : health === 'down' ? 'Unreachable' : 'Checking…'}
						</span>
						<button
							type="button"
							onClick={runTest}
							disabled={testing}
							className="min-h-[3rem] rounded-full border border-theme-border px-5 py-2 text-sm uppercase tracking-[0.15em] text-theme-muted transition-colors hover:text-theme-foreground active:bg-theme-foreground/10 disabled:opacity-50"
						>
							Test now
						</button>
					</div>
				</Row>

				<Row label="Poll Interval" hint="How often the dashboard refreshes live readings.">
					<ToggleGroup<number>
						value={settings.pollMs}
						onChange={(v) => update({ pollMs: v })}
						options={POLL_OPTIONS.map((ms) => ({ value: ms, label: `${ms / 1000}s` }))}
					/>
				</Row>
			</Panel>

			{/* marketplace */}
			<Panel title="Marketplace">
				<Row
					label="Marketplace URL"
					hint="Where shared roast profiles are browsed from. The public service isn't live yet; this defaults to the stub catalog on your roaster backend."
				>
					<UrlField
						key={settings.marketplaceUrl}
						value={settings.marketplaceUrl}
						onApply={(v) => update({ marketplaceUrl: v })}
						placeholder="/api"
					/>
				</Row>
			</Panel>

			{/* display */}
			<Panel title="Display">
				<Row label="Temperature Unit">
					<ToggleGroup<Settings['tempUnit']>
						value={settings.tempUnit}
						onChange={(v) => update({ tempUnit: v })}
						options={[
							{ value: 'C', label: '°C' },
							{ value: 'F', label: '°F' },
						]}
					/>
				</Row>
				<Row label="Theme">
					<ToggleGroup<Settings['theme']>
						value={settings.theme}
						onChange={(v) => update({ theme: v })}
						options={[
							{ value: 'dark', label: 'Dark' },
							{ value: 'light', label: 'Light' },
						]}
					/>
				</Row>
			</Panel>

			{/* resetting also rewrites the backend URL, which can cut the tablet off from the roaster -- so it asks first */}
			{confirmReset ? (
				<div className="flex flex-col gap-3 rounded-design-lg border border-theme-status-warn/60 bg-theme-status-warn/10 p-4">
					<p className="text-sm text-theme-foreground">
						Reset every setting on this tablet, including the backend URL?
					</p>
					<div className="flex justify-between gap-3">
						<button
							type="button"
							onClick={() => setConfirmReset(false)}
							className="min-h-[3rem] rounded-full border border-theme-border px-5 py-2 text-sm uppercase tracking-[0.15em] text-theme-foreground transition-colors hover:border-theme-accent active:bg-theme-foreground/10"
						>
							Cancel
						</button>
						<button
							type="button"
							onClick={() => {
								reset();
								setConfirmReset(false);
							}}
							className="min-h-[3rem] rounded-full bg-theme-status-warn px-5 py-2 text-sm uppercase tracking-[0.15em] text-theme-page transition-transform active:scale-[0.97] active:brightness-90"
						>
							Reset
						</button>
					</div>
				</div>
			) : (
				<div>
					<button
						type="button"
						onClick={() => setConfirmReset(true)}
						className="min-h-[3rem] rounded-full border border-theme-border px-5 py-2 text-sm uppercase tracking-[0.15em] text-theme-muted transition-colors hover:border-theme-accent hover:text-theme-foreground active:bg-theme-foreground/10"
					>
						Reset to defaults
					</button>
				</div>
			)}
		</div>
	);
}

// UrlField edits a URL locally and only commits on Apply, so a live-polling URL
// isn't rewritten on every keystroke. invalid input is reported inline and never
// saved; with `confirm`, a valid change needs a second, explicit tap.
function UrlField({
	value,
	onApply,
	placeholder,
	confirm,
}: {
	value: string;
	onApply: (v: string) => void;
	placeholder: string;
	confirm?: (next: string) => ReactNode;
}) {
	const [draft, setDraft] = useState(value);
	const [error, setError] = useState<string | null>(null);
	const [pending, setPending] = useState<string | null>(null);

	const apply = () => {
		const next = draft.trim();
		if (next === value) return;
		const err = validateUrl(next);
		setError(err);
		if (err) return;
		if (confirm) setPending(next);
		else onApply(next);
	};

	return (
		<div className="flex flex-col gap-2 sm:items-end">
			<div className="flex w-full gap-3">
				<input
					className={inputClass}
					value={draft}
					onChange={(e) => {
						setDraft(e.target.value);
						setError(null);
						setPending(null);
					}}
					onKeyDown={(e) => e.key === 'Enter' && apply()}
					placeholder={placeholder}
					inputMode="url"
					autoCapitalize="none"
					autoCorrect="off"
					spellCheck={false}
					aria-invalid={error !== null}
				/>
				<button
					type="button"
					onClick={apply}
					disabled={draft.trim() === value || pending !== null}
					className="min-h-[3rem] shrink-0 rounded-full bg-theme-accent px-5 py-2 text-sm uppercase tracking-[0.15em] text-theme-accent-fg transition-transform hover:scale-[1.02] active:scale-[0.97] disabled:opacity-40"
				>
					Apply
				</button>
			</div>
			{error && <p className="text-left text-xs text-theme-accent">{error}</p>}
			{pending !== null && confirm && (
				<div className="w-full rounded-design border border-theme-accent/60 bg-theme-accent/10 p-3 text-left text-sm text-theme-foreground">
					<p>{confirm(pending)}</p>
					<div className="mt-3 flex justify-end gap-3">
						<button
							type="button"
							onClick={() => setPending(null)}
							className="min-h-[3rem] rounded-full border border-theme-border px-5 py-2 text-sm uppercase tracking-[0.15em] text-theme-muted active:bg-theme-foreground/10"
						>
							Cancel
						</button>
						<button
							type="button"
							onClick={() => onApply(pending)}
							className="min-h-[3rem] rounded-full bg-theme-accent px-5 py-2 text-sm uppercase tracking-[0.15em] text-theme-accent-fg active:brightness-90"
						>
							Confirm
						</button>
					</div>
				</div>
			)}
		</div>
	);
}

// ControlTokenField stores the optional roasterd control token under its own
// localStorage key (lib/controlToken.ts) -- deliberately outside Settings, so
// Reset to defaults doesn't touch it. the saved value is never shown again.
function ControlTokenField() {
	const [isSet, setIsSet] = useState(() => getControlToken() !== null);
	const [draft, setDraft] = useState('');
	const [error, setError] = useState<string | null>(null);

	const save = () => {
		const token = draft.trim();
		if (!isValidControlToken(token)) {
			setError('Use 1–512 visible characters, no spaces.');
			return;
		}
		try {
			setControlToken(token);
			setIsSet(true);
			setDraft('');
			setError(null);
		} catch {
			setError('Could not store the token on this device.');
		}
	};

	const clear = () => {
		clearControlToken();
		setIsSet(false);
		setDraft('');
		setError(null);
	};

	return (
		<div className="flex flex-col gap-2 sm:items-end">
			<div className="flex w-full gap-2">
				<input
					type="password"
					className={inputClass}
					value={draft}
					onChange={(e) => {
						setDraft(e.target.value);
						setError(null);
					}}
					onKeyDown={(e) => e.key === 'Enter' && save()}
					placeholder={isSet ? 'Token saved — enter a new one to replace' : 'Not set'}
					autoComplete="off"
					autoCapitalize="none"
					autoCorrect="off"
					spellCheck={false}
				/>
				<button
					type="button"
					onClick={save}
					disabled={draft.trim() === ''}
					className="min-h-[3rem] shrink-0 rounded-full bg-theme-accent px-5 py-2 text-sm uppercase tracking-[0.15em] text-theme-accent-fg transition-transform hover:scale-[1.02] disabled:opacity-40"
				>
					Save
				</button>
				<button
					type="button"
					onClick={clear}
					disabled={!isSet}
					className="min-h-[3rem] shrink-0 rounded-full border border-theme-border px-4 py-2 text-sm uppercase tracking-[0.15em] text-theme-muted transition-colors hover:text-theme-foreground disabled:opacity-40"
				>
					Clear
				</button>
			</div>
			{error && <p className="text-left text-xs text-theme-accent">{error}</p>}
			{!error && <p className="text-left text-xs text-theme-muted">{isSet ? 'A token is saved on this device.' : 'No token saved.'}</p>}
		</div>
	);
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
	return (
		<section className="rounded-design-lg border border-theme-border bg-theme-subtle p-6 shadow-xl shadow-black/10">
			<h2 className="mb-4 text-xs uppercase tracking-[0.2em] text-theme-muted">{title}</h2>
			<div className="flex flex-col divide-y divide-theme-border">{children}</div>
		</section>
	);
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
	return (
		<div className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
			<div className="sm:max-w-[16rem]">
				<div className="text-sm font-medium text-theme-foreground">{label}</div>
				{hint && <div className="mt-0.5 text-xs text-theme-muted">{hint}</div>}
			</div>
			<div className="sm:min-w-[16rem] sm:text-right">{children}</div>
		</div>
	);
}

function ToggleGroup<T extends string | number>({
	value,
	onChange,
	options,
}: {
	value: T;
	onChange: (v: T) => void;
	options: { value: T; label: string }[];
}) {
	return (
		<div role="group" className="inline-flex gap-1 rounded-full border border-theme-border p-1">
			{options.map((o) => (
				<button
					key={String(o.value)}
					type="button"
					onClick={() => onChange(o.value)}
					className={[
						'min-h-[3rem] min-w-[3.5rem] rounded-full px-4 text-sm transition-colors',
						o.value === value
							? 'bg-theme-accent text-theme-accent-fg active:brightness-90'
							: 'text-theme-muted hover:text-theme-foreground active:bg-theme-foreground/10',
					].join(' ')}
				>
					{o.label}
				</button>
			))}
		</div>
	);
}
