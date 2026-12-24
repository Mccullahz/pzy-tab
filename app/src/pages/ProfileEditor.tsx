// profile editor: build the roast program the roaster will execute.
//
// each step holds or ramps a target ROR while commanding a fan speed and drum
// rpm for its slice of the roast. the preview chart re-renders as you type, so
// you can see the resulting curve before committing.
//
// numeric fields are edited as raw strings so clearing one doesn't snap it to
// 0 mid-edit; they're parsed for the preview and validated on blur / save.

import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { useBlocker, useNavigate, useParams } from 'react-router-dom';
import * as api from '../lib/api';
import type { Step, StepMode } from '../lib/api';
import { useSettings } from '../lib/settings';
import { useRoaster } from '../hooks/useRoaster';
import { DEFAULT_STEPS, LIMITS as ENVELOPE, newStep, totalDuration, predictedFinalTemp } from '../lib/profile';
import { formatClock, formatTemp } from '../lib/format';
import ProfilePlanChart from '../components/ProfilePlanChart';
import Modal from '../components/Modal';
import { PlusIcon, TrashIcon } from '../components/icons';

// the editor's view of the backend envelope. values come from lib/profile's
// LIMITS (which mirrors roasterd/internal/data/validate.go), reshaped as ranges
// for per-field validation.
const LIMITS = {
	name: ENVELOPE.nameMax,
	label: ENVELOPE.textMax,
	steps: ENVELOPE.maxSteps,
	duration: [ENVELOPE.stepMinSec, ENVELOPE.stepMaxSec],
	program: ENVELOPE.totalMaxSec,
	ror: [ENVELOPE.rorMin, ENVELOPE.rorMax],
	fan: [ENVELOPE.fanMin, ENVELOPE.fanMax],
	drum: [ENVELOPE.drumMin, ENVELOPE.drumMax],
} as const;

const inputClass =
	'min-h-[3rem] w-full rounded-design border border-theme-border bg-theme-page/40 px-3 py-2 text-theme-foreground outline-none transition-colors focus:border-theme-accent disabled:opacity-50';
const cellBase =
	'min-h-[3rem] w-full min-w-0 rounded-design border bg-theme-page/40 px-2 py-2 text-center tabular-nums text-theme-foreground outline-none transition-colors focus:border-theme-accent disabled:opacity-40';

type NumField = 'duration_sec' | 'ror' | 'ror_end' | 'fan_speed' | 'drum_rpm';

type StepDraft = { id: number } & { mode: StepMode } & Record<NumField, string>;

type Form = {
	name: string;
	roast_level: string;
	target_weight: string;
	steps: StepDraft[];
};

let nextId = 1;

function toDraft(s: Step): StepDraft {
	return {
		id: nextId++,
		mode: s.mode,
		duration_sec: String(s.duration_sec),
		ror: String(s.ror),
		ror_end: String(s.mode === 'ramp' ? s.ror_end : s.ror),
		fan_speed: String(s.fan_speed),
		drum_rpm: String(s.drum_rpm),
	};
}

function parseNum(raw: string): number {
	const t = raw.trim();
	if (t === '' || t === '-' || t === '.' || t === '-.') return NaN;
	return Number(t);
}

// toStep parses a draft. invalid fields come back NaN; `forPreview` swaps them
// for 0 so the chart can still draw the rest of the program.
function toStep(d: StepDraft, forPreview = false): Step {
	const n = (raw: string) => {
		const v = parseNum(raw);
		return forPreview && !Number.isFinite(v) ? 0 : v;
	};
	const ror = n(d.ror);
	return {
		duration_sec: n(d.duration_sec),
		mode: d.mode,
		ror,
		ror_end: d.mode === 'ramp' ? n(d.ror_end) : ror,
		fan_speed: n(d.fan_speed),
		drum_rpm: n(d.drum_rpm),
	};
}

function rangeError(raw: string, [min, max]: readonly [number, number], integer: boolean, unit = ''): string | null {
	const v = parseNum(raw);
	if (!Number.isFinite(v)) return 'Required';
	if (integer && !Number.isInteger(v)) return 'Whole number';
	if (v < min || v > max) return `${min}–${max}${unit}`;
	return null;
}

function validateStep(d: StepDraft): Partial<Record<NumField, string>> {
	const out: Partial<Record<NumField, string>> = {};
	const put = (f: NumField, e: string | null) => {
		if (e) out[f] = e;
	};
	put('duration_sec', rangeError(d.duration_sec, LIMITS.duration, true, ' s'));
	put('ror', rangeError(d.ror, LIMITS.ror, false));
	if (d.mode === 'ramp') put('ror_end', rangeError(d.ror_end, LIMITS.ror, false));
	put('fan_speed', rangeError(d.fan_speed, LIMITS.fan, true, ' %'));
	put('drum_rpm', rangeError(d.drum_rpm, LIMITS.drum, true));
	return out;
}

// serialise only what would be saved, so dirtiness ignores draft ids.
function snapshot(f: Form): string {
	return JSON.stringify([
		f.name.trim(),
		f.roast_level.trim(),
		f.target_weight.trim(),
		f.steps.map((d) => [d.mode, d.duration_sec, d.ror, d.ror_end, d.fan_speed, d.drum_rpm]),
	]);
}

function describe(e: unknown, conflict: string): string {
	// 409 = refused because a roast is running; give the operator the fix, not the code.
	if (e instanceof api.ApiError) return e.status === 409 ? conflict : e.message;
	const msg = e instanceof Error ? e.message : '';
	if (/timed out/i.test(msg) || (e instanceof Error && (e.name === 'AbortError' || e.name === 'TimeoutError')))
		return 'The roaster did not respond in time.';
	if (e instanceof TypeError) return 'Could not reach the roaster.';
	return msg || 'Unknown error.';
}

const blankForm = (): Form => ({
	name: '',
	roast_level: '',
	target_weight: '',
	steps: DEFAULT_STEPS.map(toDraft),
});

export default function ProfileEditor() {
	const { name: routeName } = useParams();
	const navigate = useNavigate();
	const { settings } = useSettings();
	const { status } = useRoaster();
	const isNew = !routeName;

	const [form, setForm] = useState<Form>(blankForm);
	const [baseline, setBaseline] = useState(() => snapshot(form));
	const [existingNames, setExistingNames] = useState<string[]>([]);
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const [saved, setSaved] = useState(false);
	const [touched, setTouched] = useState<Set<string>>(() => new Set());
	const [submitted, setSubmitted] = useState(false);
	const [confirmOverwrite, setConfirmOverwrite] = useState(false);
	const [removed, setRemoved] = useState<{ step: StepDraft; index: number } | null>(null);

	useEffect(() => {
		let alive = true;
		api
			.getProfiles(settings.backendUrl)
			.then((ps) => {
				if (!alive) return;
				setExistingNames(ps.map((p) => p.name));
				if (isNew) return;
				const p = ps.find((x) => x.name === routeName);
				if (!p) {
					setLoadError(`No profile named "${routeName}".`);
					return;
				}
				const next: Form = {
					name: p.name,
					roast_level: p.roast_level,
					target_weight: p.target_weight,
					steps: (p.steps ?? []).map(toDraft),
				};
				setForm(next);
				setBaseline(snapshot(next));
			})
			.catch(() => {
				// a new profile can still be written offline-first; an edit can't
				// be, since there's nothing to edit.
				if (alive && !isNew) setLoadError('Could not reach the roaster.');
			})
			.finally(() => alive && setLoading(false));
		return () => {
			alive = false;
		};
	}, [isNew, routeName, settings.backendUrl]);

	// navigate only after the post-save render, so the unsaved-changes guard has
	// already seen the form go clean.
	useEffect(() => {
		if (saved) navigate('/profiles');
	}, [saved, navigate]);

	const patchStep = useCallback((i: number, patch: Partial<StepDraft>) => {
		setForm((f) => ({
			...f,
			steps: f.steps.map((s, idx) => (idx === i ? { ...s, ...patch } : s)),
		}));
	}, []);

	const touch = (key: string) =>
		setTouched((t) => {
			if (t.has(key)) return t;
			const n = new Set(t);
			n.add(key);
			return n;
		});

	const setMode = (i: number, mode: StepMode) =>
		// leaving ramp pins the end value back to the start so the row can't keep a
		// stale, invisible ror_end.
		patchStep(i, mode === 'hold' ? { mode, ror_end: form.steps[i].ror } : { mode });

	const addStep = () =>
		setForm((f) => {
			const last = f.steps[f.steps.length - 1];
			return { ...f, steps: [...f.steps, toDraft(newStep(last ? toStep(last, true) : undefined))] };
		});

	const removeStep = (i: number) => {
		setRemoved({ step: form.steps[i], index: i });
		setForm((f) => ({ ...f, steps: f.steps.filter((_, idx) => idx !== i) }));
	};

	const undoRemove = () => {
		if (!removed) return;
		setForm((f) => {
			const steps = [...f.steps];
			steps.splice(Math.min(removed.index, steps.length), 0, removed.step);
			return { ...f, steps };
		});
		setRemoved(null);
	};

	const moveStep = (i: number, dir: -1 | 1) =>
		setForm((f) => {
			const j = i + dir;
			if (j < 0 || j >= f.steps.length) return f;
			const steps = [...f.steps];
			[steps[i], steps[j]] = [steps[j], steps[i]];
			return { ...f, steps };
		});

	const previewSteps = useMemo(() => form.steps.map((d) => toStep(d, true)), [form.steps]);
	const stepErrors = useMemo(() => form.steps.map(validateStep), [form.steps]);

	const trimmed = form.name.trim();
	const running = !!status?.running;
	const activeName = status?.active_profile?.name;
	// editing the program that's on the drum: the backend refuses to overwrite
	// it mid-roast, and a rename (save-then-delete) would pull it out from under
	// the roast.
	const lockedByRun = running && !isNew && routeName === activeName;

	const total = totalDuration(previewSteps);
	const nameError = !trimmed
		? 'Give the profile a name'
		: trimmed.length > LIMITS.name
			? `At most ${LIMITS.name} characters`
			: running && trimmed === activeName && routeName !== activeName
				? `"${trimmed}" is running. Stop the roast to overwrite it.`
				: null;
	const programError =
		form.steps.length === 0
			? 'Add at least one step'
			: total > LIMITS.program
				? `Program runs ${formatClock(total)}; the limit is ${formatClock(LIMITS.program)}`
				: null;
	const invalidCount =
		stepErrors.reduce((n, e) => n + Object.keys(e).length, 0) + (nameError ? 1 : 0) + (programError ? 1 : 0);

	const dirty = !saved && snapshot(form) !== baseline;
	const canSave = !saving && !lockedByRun && !loading && !loadError;

	const showErr = (key: string) => submitted || touched.has(key);

	const doSave = async () => {
		setConfirmOverwrite(false);
		setSaving(true);
		setError(null);
		const name = trimmed;
		try {
			await api.saveProfile(settings.backendUrl, {
				name,
				roast_level: form.roast_level.trim(),
				target_weight: form.target_weight.trim(),
				steps: form.steps.map((d) => toStep(d)),
				duration_sec: 0, // derived server-side from the steps
			});
		} catch (e) {
			setError(`Could not save: ${describe(e, 'that program is running. Stop the roast first.')}`);
			setSaving(false);
			return;
		}
		// an edit that changes the name is a rename: the save created a new
		// profile, so drop the one it replaced.
		if (!isNew && routeName && routeName !== name) {
			try {
				await api.deleteProfile(settings.backendUrl, routeName);
			} catch (e) {
				setError(
					`Saved as "${name}", but the old "${routeName}" could not be removed: ${describe(e, 'it is in use by the running roast.')}`,
				);
				setBaseline(snapshot(form));
				setSaving(false);
				return;
			}
		}
		setSaved(true);
	};

	const save = () => {
		setSubmitted(true);
		if (!canSave || invalidCount > 0) return;
		if (trimmed !== routeName && existingNames.includes(trimmed)) {
			setConfirmOverwrite(true);
			return;
		}
		void doSave();
	};

	if (loading) return <p className="text-sm text-theme-muted">Loading profile…</p>;

	if (loadError) {
		return (
			<div className="flex flex-col items-start gap-4">
				<p className="text-sm text-theme-accent">{loadError}</p>
				<button type="button" onClick={() => navigate('/profiles')} className={secondaryBtn}>
					Back to Profiles
				</button>
			</div>
		);
	}

	return (
		<div className="flex flex-col gap-6">
			<UnsavedGuard when={dirty} />

			{/* header */}
			<div>
				<h1 className="font-serif text-3xl text-theme-foreground">{isNew ? 'New Profile' : 'Edit Profile'}</h1>
				<p className="mt-1 text-sm text-theme-muted">
					Each step holds or ramps a target rate of rise while commanding fan and drum.
				</p>
			</div>

			{lockedByRun && (
				<p className="rounded-design border border-theme-status-warn/60 bg-theme-status-warn/10 px-4 py-3 text-sm text-theme-foreground">
					This program is running. You can review it, but saving and renaming are blocked until the roast
					stops.
				</p>
			)}

			{/* metadata */}
			<section className="grid grid-cols-1 gap-4 rounded-design-lg border border-theme-border bg-theme-subtle p-5 sm:grid-cols-3">
				<Field
					label="Profile Name"
					error={showErr('name') ? nameError : null}
					note={lockedByRun ? 'Stop the roast to rename this program.' : undefined}
				>
					<input
						className={inputClass}
						value={form.name}
						maxLength={LIMITS.name}
						disabled={lockedByRun}
						onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
						onBlur={() => touch('name')}
						placeholder="e.g. Colombia Huila"
						autoComplete="off"
						enterKeyHint="next"
					/>
				</Field>
				<Field label="Roast Level">
					<input
						className={inputClass}
						value={form.roast_level}
						maxLength={LIMITS.label}
						onChange={(e) => setForm((f) => ({ ...f, roast_level: e.target.value }))}
						placeholder="AG:70-75"
						autoComplete="off"
						enterKeyHint="next"
					/>
				</Field>
				<Field label="Target Weight">
					<input
						className={inputClass}
						value={form.target_weight}
						maxLength={LIMITS.label}
						onChange={(e) => setForm((f) => ({ ...f, target_weight: e.target.value }))}
						placeholder="2.5KG"
						autoComplete="off"
						enterKeyHint="done"
					/>
				</Field>
			</section>

			{/* summary + preview */}
			<div className="grid grid-cols-3 gap-3 sm:gap-4">
				<Summary label="Total Time" value={formatClock(total)} />
				<Summary label="Steps" value={String(form.steps.length)} />
				<Summary
					label="Predicted Finish"
					value={formatTemp(predictedFinalTemp(previewSteps), settings.tempUnit)}
				/>
			</div>

			<ProfilePlanChart steps={previewSteps} />

			{/* steps */}
			<section className="flex flex-col gap-3">
				<div className="flex flex-wrap items-center justify-between gap-3">
					<h2 className="text-xs uppercase tracking-[0.2em] text-theme-muted">Steps</h2>
					<button
						type="button"
						onClick={addStep}
						disabled={form.steps.length >= LIMITS.steps}
						className={`${secondaryBtn} inline-flex items-center gap-2`}
					>
						<PlusIcon className="h-5 w-5" />
						Add Step
					</button>
				</div>
				{form.steps.length >= LIMITS.steps && (
					<p className="text-sm text-theme-muted">A program can have at most {LIMITS.steps} steps.</p>
				)}
				{programError && (
					<p className="text-sm text-theme-status-warn">{programError}</p>
				)}

				{removed && (
					<div className="flex items-center justify-between gap-3 rounded-design border border-theme-border bg-theme-subtle px-4 py-2">
						<span className="text-sm text-theme-foreground">Step {removed.index + 1} removed.</span>
						<button type="button" onClick={undoRemove} className={secondaryBtn}>
							Undo
						</button>
					</div>
				)}

				{/* column headers, wide layout only; narrow cards label each field */}
				<div
					aria-hidden="true"
					className={`hidden gap-2 border border-transparent px-3 lg:grid ${ROW_COLS} lg:[grid-template-areas:'num_dur_mode_ror_end_fan_drum_act']`}
				>
					<Head>#</Head>
					<Head>Duration (s)</Head>
					<Head>Mode</Head>
					<Head>ROR start</Head>
					<Head>ROR end</Head>
					<Head>Fan %</Head>
					<Head>Drum RPM</Head>
					<Head> </Head>
				</div>

				<div className="flex flex-col gap-3 lg:gap-2">
					{form.steps.map((s, i) => (
						<StepRow
							key={s.id}
							index={i}
							count={form.steps.length}
							step={s}
							errors={stepErrors[i]}
							showErr={(f) => showErr(`${s.id}.${f}`)}
							onTouch={(f) => touch(`${s.id}.${f}`)}
							onPatch={(patch) => patchStep(i, patch)}
							onMode={(m) => setMode(i, m)}
							onMove={(dir) => moveStep(i, dir)}
							onRemove={() => removeStep(i)}
						/>
					))}
				</div>
			</section>

			{/* sticky action bar: stays under the thumb however long the program is */}
			<div className="sticky bottom-3 z-10 rounded-design-lg border border-theme-border bg-theme-elevated/95 px-4 py-3 shadow-xl shadow-black/20 backdrop-blur landscape:bottom-[max(0.75rem,env(safe-area-inset-bottom))]">
				{error && <p className="mb-2 text-sm text-theme-accent">{error}</p>}
				<div className="flex flex-wrap items-center justify-end gap-3">
					<p className="mr-auto min-w-0 text-sm text-theme-muted">
						{lockedByRun
							? 'Stop the roast to save changes.'
							: submitted && invalidCount > 0
								? `${invalidCount} field${invalidCount === 1 ? '' : 's'} need${invalidCount === 1 ? 's' : ''} attention.`
								: dirty
									? 'Unsaved changes'
									: ''}
					</p>
					<button type="button" onClick={() => navigate('/profiles')} className={secondaryBtn}>
						Cancel
					</button>
					<button
						type="button"
						onClick={save}
						disabled={!canSave}
						className="min-h-[3rem] rounded-full bg-theme-accent px-6 py-2 text-sm uppercase tracking-[0.15em] text-theme-accent-fg transition-transform hover:scale-[1.02] active:scale-[0.97] active:brightness-90 disabled:opacity-40 disabled:active:scale-100"
					>
						{saving ? 'Saving…' : 'Save Profile'}
					</button>
				</div>
			</div>

			<Modal
				open={confirmOverwrite}
				onClose={() => setConfirmOverwrite(false)}
				title="Overwrite profile?"
				footer={
					<div className="flex justify-between gap-3">
						<button type="button" onClick={() => setConfirmOverwrite(false)} className={secondaryBtn}>
							Keep editing
						</button>
						<button type="button" onClick={() => void doSave()} className={dangerBtn}>
							Overwrite
						</button>
					</div>
				}
			>
				<p className="text-sm text-theme-foreground">
					A profile named <span className="font-medium">“{trimmed}”</span> already exists. Saving replaces
					it.
				</p>
			</Modal>
		</div>
	);
}

// shared button looks, local to this page.
const secondaryBtn =
	'min-h-[3rem] rounded-full border border-theme-border px-5 py-2 text-sm uppercase tracking-[0.15em] text-theme-foreground transition-colors hover:border-theme-accent active:bg-theme-foreground/10 disabled:opacity-40';
const dangerBtn =
	'min-h-[3rem] rounded-full bg-theme-status-warn px-5 py-2 text-sm uppercase tracking-[0.15em] text-theme-page transition-transform active:scale-[0.97] active:brightness-90';
const iconBtn =
	'flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-theme-border text-lg text-theme-muted transition-colors hover:border-theme-accent hover:text-theme-foreground active:bg-theme-foreground/10 disabled:opacity-30';

// one grid for both layouts: a two-column card on narrow screens, a single
// table row from lg up. cells are placed by grid area so the markup is shared.
const ROW_COLS =
	'lg:grid-cols-[2rem_minmax(5.5rem,1fr)_8.25rem_minmax(8rem,1.2fr)_minmax(8rem,1.2fr)_minmax(4.5rem,1fr)_minmax(4.5rem,1fr)_11rem]';

function StepRow({
	index,
	count,
	step: s,
	errors,
	showErr,
	onTouch,
	onPatch,
	onMode,
	onMove,
	onRemove,
}: {
	index: number;
	count: number;
	step: StepDraft;
	errors: Partial<Record<NumField, string>>;
	showErr: (f: NumField) => boolean;
	onTouch: (f: NumField) => void;
	onPatch: (patch: Partial<StepDraft>) => void;
	onMode: (m: StepMode) => void;
	onMove: (dir: -1 | 1) => void;
	onRemove: () => void;
}) {
	const err = (f: NumField) => (showErr(f) ? (errors[f] ?? null) : null);
	const dur = parseNum(s.duration_sec);

	return (
		<div
			className={[
				'grid grid-cols-2 items-start gap-x-3 gap-y-3 rounded-design border border-theme-border bg-theme-subtle p-3 lg:items-center lg:gap-2',
				"[grid-template-areas:'head_head''dur_mode''ror_end''fan_drum']",
				"lg:[grid-template-areas:'num_dur_mode_ror_end_fan_drum_act']",
				ROW_COLS,
			].join(' ')}
		>
			<div className="flex min-h-[3rem] items-center gap-2 self-center justify-self-start [grid-area:head] lg:justify-self-center lg:[grid-area:num]">
				<span className="text-sm font-medium tabular-nums text-theme-foreground lg:font-normal lg:text-theme-muted">
					<span className="lg:hidden">Step </span>
					{index + 1}
				</span>
			</div>

			<div className="flex items-center gap-3 self-center justify-self-end [grid-area:head] lg:[grid-area:act]">
				<button
					type="button"
					aria-label={`Move step ${index + 1} up`}
					onClick={() => onMove(-1)}
					disabled={index === 0}
					className={iconBtn}
				>
					↑
				</button>
				<button
					type="button"
					aria-label={`Move step ${index + 1} down`}
					onClick={() => onMove(1)}
					disabled={index === count - 1}
					className={iconBtn}
				>
					↓
				</button>
				{/* set apart from the move buttons; removing can be undone */}
				<button
					type="button"
					aria-label={`Remove step ${index + 1}`}
					onClick={onRemove}
					disabled={count === 1}
					className={`${iconBtn} ml-2 hover:border-theme-status-warn hover:text-theme-status-warn`}
				>
					<TrashIcon className="h-5 w-5" />
				</button>
			</div>

			<Cell area="[grid-area:dur]" label="Duration (s)" error={err('duration_sec')}>
				{(id) => (
					<>
						<NumInput
							id={id}
							value={s.duration_sec}
							integer
							invalid={!!err('duration_sec')}
							onChange={(v) => onPatch({ duration_sec: v })}
							onBlur={() => onTouch('duration_sec')}
						/>
						<div className="mt-1 text-center text-xs tabular-nums text-theme-muted">
							{Number.isFinite(dur) ? formatClock(dur) : '—'}
						</div>
					</>
				)}
			</Cell>

			<div className="flex flex-col gap-1 [grid-area:mode]">
				<span className="text-xs uppercase tracking-[0.15em] text-theme-muted lg:sr-only">Mode</span>
				<ModeToggle mode={s.mode} onChange={onMode} />
			</div>

			<Cell area="[grid-area:ror]" label="ROR start" error={err('ror')}>
				{(id) => (
					<SignedInput
						id={id}
						value={s.ror}
						invalid={!!err('ror')}
						onChange={(v) => onPatch(s.mode === 'hold' ? { ror: v, ror_end: v } : { ror: v })}
						onBlur={() => onTouch('ror')}
					/>
				)}
			</Cell>

			<Cell area="[grid-area:end]" label="ROR end" error={err('ror_end')}>
				{(id) => (
					<SignedInput
						id={id}
						value={s.ror_end}
						disabled={s.mode === 'hold'}
						invalid={!!err('ror_end')}
						onChange={(v) => onPatch({ ror_end: v })}
						onBlur={() => onTouch('ror_end')}
					/>
				)}
			</Cell>

			<Cell area="[grid-area:fan]" label="Fan %" error={err('fan_speed')}>
				{(id) => (
					<NumInput
						id={id}
						value={s.fan_speed}
						integer
						invalid={!!err('fan_speed')}
						onChange={(v) => onPatch({ fan_speed: v })}
						onBlur={() => onTouch('fan_speed')}
					/>
				)}
			</Cell>

			<Cell area="[grid-area:drum]" label="Drum RPM" error={err('drum_rpm')}>
				{(id) => (
					<NumInput
						id={id}
						value={s.drum_rpm}
						integer
						invalid={!!err('drum_rpm')}
						onChange={(v) => onPatch({ drum_rpm: v })}
						onBlur={() => onTouch('drum_rpm')}
					/>
				)}
			</Cell>
		</div>
	);
}

function Cell({
	area,
	label,
	error,
	children,
}: {
	area: string;
	label: string;
	error: string | null;
	children: (id: string) => React.ReactNode;
}) {
	const id = useId();
	return (
		<div className={`flex min-w-0 flex-col gap-1 ${area}`}>
			<label htmlFor={id} className="text-xs uppercase tracking-[0.15em] text-theme-muted lg:sr-only">
				{label}
			</label>
			{children(id)}
			{error && <span className="text-xs text-theme-status-warn">{error}</span>}
		</div>
	);
}

function NumInput({
	id,
	value,
	integer,
	signed,
	invalid,
	disabled,
	onChange,
	onBlur,
}: {
	id: string;
	value: string;
	integer?: boolean;
	signed?: boolean;
	invalid?: boolean;
	disabled?: boolean;
	onChange: (v: string) => void;
	onBlur: () => void;
}) {
	return (
		<input
			id={id}
			type="text"
			inputMode={integer ? 'numeric' : 'decimal'}
			autoComplete="off"
			enterKeyHint="next"
			disabled={disabled}
			aria-invalid={invalid || undefined}
			className={`${cellBase} ${invalid ? 'border-theme-status-warn' : 'border-theme-border'}`}
			value={value}
			onChange={(e) => onChange(sanitize(e.target.value, !!integer, !!signed))}
			onBlur={onBlur}
			onFocus={(e) => e.target.select()}
		/>
	);
}

// a decimal field plus a ± key: plenty of Android numeric keypads have no
// minus, and ROR can legitimately go negative late in a roast.
function SignedInput(props: Omit<React.ComponentProps<typeof NumInput>, 'integer' | 'signed'>) {
	const flip = () => {
		const v = props.value.trim();
		props.onChange(v.startsWith('-') ? v.slice(1) : `-${v}`);
	};
	return (
		<div className="flex min-w-0 gap-2">
			<button
				type="button"
				onClick={flip}
				disabled={props.disabled}
				aria-label="Toggle negative"
				className="flex h-12 w-12 shrink-0 items-center justify-center rounded-design border border-theme-border text-lg text-theme-muted transition-colors hover:text-theme-foreground active:bg-theme-foreground/10 disabled:opacity-30"
			>
				±
			</button>
			<NumInput {...props} signed />
		</div>
	);
}

function sanitize(raw: string, integer: boolean, signed: boolean): string {
	const neg = signed && raw.trim().startsWith('-');
	let body = raw.replace(integer ? /[^0-9]/g : /[^0-9.]/g, '');
	if (!integer) {
		const dot = body.indexOf('.');
		if (dot !== -1) body = body.slice(0, dot + 1) + body.slice(dot + 1).replace(/\./g, '');
	}
	return (neg ? '-' : '') + body;
}

function Head({ children }: { children: React.ReactNode }) {
	return <span className="text-xs uppercase tracking-[0.15em] text-theme-muted">{children}</span>;
}

function Field({
	label,
	error,
	note,
	children,
}: {
	label: string;
	error?: string | null;
	note?: string;
	children: React.ReactNode;
}) {
	return (
		<label className="flex flex-col gap-1">
			<span className="text-xs uppercase tracking-[0.15em] text-theme-muted">{label}</span>
			{children}
			{note && <span className="text-xs text-theme-muted">{note}</span>}
			{error && <span className="text-xs text-theme-status-warn">{error}</span>}
		</label>
	);
}

function Summary({ label, value }: { label: string; value: string }) {
	return (
		<div className="rounded-design-lg border border-theme-border bg-theme-subtle p-3 text-center sm:p-4">
			<div className="text-xs uppercase tracking-[0.15em] text-theme-muted">{label}</div>
			<div className="mt-1 font-serif text-xl text-theme-foreground sm:text-2xl">{value}</div>
		</div>
	);
}

function ModeToggle({ mode, onChange }: { mode: StepMode; onChange: (m: StepMode) => void }) {
	return (
		<div role="group" aria-label="Step mode" className="inline-flex w-full rounded-full border border-theme-border p-0.5 lg:w-auto">
			{(['hold', 'ramp'] as StepMode[]).map((m) => (
				<button
					key={m}
					type="button"
					onClick={() => onChange(m)}
					aria-pressed={m === mode}
					className={[
						'min-h-[3rem] min-w-[3.75rem] flex-1 rounded-full px-3 text-sm uppercase tracking-[0.1em] transition-colors',
						m === mode
							? 'bg-theme-accent text-theme-accent-fg active:brightness-90'
							: 'text-theme-muted hover:text-theme-foreground active:bg-theme-foreground/10',
					].join(' ')}
				>
					{m}
				</button>
			))}
		</div>
	);
}

// ---------------------------------------------------------------------------
// unsaved-changes guard
//
// useBlocker needs the data router mounted in main.tsx; it catches in-app
// links, navigate() calls and the Android/browser back button. beforeunload
// covers reloads and closing the tab.

function UnsavedGuard({ when }: { when: boolean }) {
	useEffect(() => {
		if (!when) return;
		const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
		window.addEventListener('beforeunload', onBeforeUnload);
		return () => window.removeEventListener('beforeunload', onBeforeUnload);
	}, [when]);

	const blocker = useBlocker(
		({ currentLocation, nextLocation }) => when && currentLocation.pathname !== nextLocation.pathname,
	);
	return (
		<DiscardDialog
			open={blocker.state === 'blocked'}
			onStay={() => blocker.reset?.()}
			onLeave={() => blocker.proceed?.()}
		/>
	);
}

function DiscardDialog({ open, onStay, onLeave }: { open: boolean; onStay: () => void; onLeave: () => void }) {
	return (
		<Modal
			open={open}
			onClose={onStay}
			title="Discard changes?"
			footer={
				<div className="flex justify-between gap-3">
					<button type="button" onClick={onStay} className={secondaryBtn}>
						Keep editing
					</button>
					<button type="button" onClick={onLeave} className={dangerBtn}>
						Discard
					</button>
				</div>
			}
		>
			<p className="text-sm text-theme-foreground">This profile has unsaved changes. Leaving now throws them away.</p>
		</Modal>
	);
}
