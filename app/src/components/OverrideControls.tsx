// manual override controls: nudge what the roaster is doing mid-roast without
// editing the profile. an overridden value stops following the program until it
// is handed back to Auto. overrides are cleared when a new roast starts, so the
// program is always the starting point.
//
// steppers are optimistic: each tap moves a local target instantly, and the
// absolute value is sent once taps pause (~250ms), so three quick +5s land as
// +15 however slow the link is. holding a button repeats, accelerating. the
// server's answer replaces the local value once no newer taps are pending.
//
// rendered bare (no card chrome) -- RoastConsole composes these above the graph.

import { useEffect, useRef, useState } from 'react';
import type { MouseEvent, PointerEvent, ReactNode } from 'react';
import type { OverrideParam, OverridePatch, Status } from '../lib/api';
import { useSettings } from '../lib/settings';
import { formatRor } from '../lib/format';
import { UndoIcon } from './icons';

const DEBOUNCE_MS = 250;
const REPEAT_DELAY_MS = 450;

type Props = {
	status: Status | null;
	connected: boolean | null;
	onSet: (patch: OverridePatch) => Promise<void> | void;
	onClear: (param: OverrideParam) => Promise<void> | void;
};

export default function OverrideControls({ status, connected, onSet, onClear }: Props) {
	const { settings } = useSettings();
	const live = status !== null && connected === true;
	const running = live && status.running;
	const ov = status?.overrides;
	const unit = settings.tempUnit;

	return (
		<div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
			<Stepper
				label="Target ROR"
				unit={`°${unit}/min`}
				server={live ? status.target_ror : null}
				format={(v) => formatRor(v, unit).replace(` °${unit}/min`, '')}
				normalize={round1}
				manual={ov?.ror != null}
				disabled={!running}
				step={1}
				onCommit={(v) => onSet({ ror: v })}
				onAuto={() => onClear('ror')}
			/>
			<Stepper
				label="Fan Speed"
				unit="%"
				server={live ? status.fan_speed : null}
				format={String}
				normalize={(v) => clamp(Math.round(v), 0, 100)}
				manual={ov?.fan_speed != null}
				disabled={!running}
				step={5}
				onCommit={(v) => onSet({ fan_speed: v })}
				onAuto={() => onClear('fan_speed')}
			/>
			<Stepper
				label="Drum Speed"
				unit="RPM"
				server={live ? status.drum_rpm : null}
				format={String}
				normalize={(v) => clamp(Math.round(v), 0, 200)}
				manual={ov?.drum_rpm != null}
				disabled={!running}
				step={1}
				onCommit={(v) => onSet({ drum_rpm: v })}
				onAuto={() => onClear('drum_rpm')}
			/>
		</div>
	);
}

function Stepper({
	label,
	unit,
	server,
	format,
	normalize,
	manual,
	disabled,
	step,
	onCommit,
	onAuto,
}: {
	label: string;
	unit: string;
	server: number | null;
	format: (v: number) => string;
	normalize: (v: number) => number;
	manual: boolean;
	disabled: boolean;
	step: number;
	onCommit: (value: number) => Promise<void> | void;
	onAuto: () => Promise<void> | void;
}) {
	// the operator's pending target; null = show the server's value.
	const [local, setLocal] = useState<number | null>(null);
	const pending = useRef<number | null>(null);
	const version = useRef(0);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

	// handlers outlive renders (hold-repeat timers), so they read through refs.
	const latest = useRef({ server, normalize, onCommit, disabled });
	useEffect(() => {
		latest.current = { server, normalize, onCommit, disabled };
	});

	const send = async (value: number, v: number) => {
		try {
			await latest.current.onCommit(value);
		} catch {
			/* shown by the shared error toast; fall back to the server's value */
		}
		// reconcile: hand display back to the server unless newer taps are queued.
		if (version.current === v) {
			pending.current = null;
			setLocal(null);
		}
	};

	const nudge = (delta: number) => {
		const { server: base0, normalize: norm, disabled: off } = latest.current;
		const base = pending.current ?? base0;
		if (off || base === null) return;
		const next = norm(base + delta);
		pending.current = next;
		setLocal(next);
		const v = ++version.current;
		clearTimeout(timer.current);
		timer.current = setTimeout(() => {
			timer.current = undefined;
			send(next, v);
		}, DEBOUNCE_MS);
	};

	// leaving the page mid-debounce still delivers the last target.
	useEffect(
		() => () => {
			if (timer.current && pending.current !== null) {
				clearTimeout(timer.current);
				Promise.resolve(latest.current.onCommit(pending.current)).catch(() => {});
			}
		},
		[],
	);

	const shown = disabled ? server : (local ?? server);

	return (
		<div
			className={[
				'flex flex-col gap-2 rounded-design border p-3 transition-opacity',
				manual ? 'border-theme-accent' : 'border-theme-border',
				disabled ? 'opacity-50' : '',
			].join(' ')}
		>
			<div className="flex items-baseline justify-between gap-2">
				<span className="text-xs font-medium uppercase tracking-[0.15em] text-theme-muted">{label}</span>
				<span className="text-xs text-theme-muted">{unit}</span>
			</div>

			<div className="flex items-center justify-between gap-3">
				<span
					className={[
						'min-w-0 font-serif text-[1.75rem] leading-tight tabular-nums lg:landscape:text-3xl',
						local !== null && !disabled ? 'text-theme-accent' : 'text-theme-foreground',
					].join(' ')}
				>
					{shown === null ? '--' : format(shown)}
				</span>
				<div className="flex shrink-0 gap-3">
					<StepButton label={`Decrease ${label}`} disabled={disabled} onStep={() => nudge(-step)}>
						−
					</StepButton>
					<StepButton label={`Increase ${label}`} disabled={disabled} onStep={() => nudge(step)}>
						+
					</StepButton>
				</div>
			</div>

			{manual ? (
				<button
					type="button"
					onClick={() => {
						Promise.resolve(onAuto()).catch(() => {});
					}}
					disabled={disabled}
					className="inline-flex h-touch items-center justify-center gap-2 rounded-full border border-theme-accent text-sm uppercase tracking-[0.12em] text-theme-accent transition-colors hover:bg-theme-accent/10 active:bg-theme-accent/20"
				>
					<UndoIcon className="h-4 w-4" />
					Back to auto
				</button>
			) : (
				<span className="flex h-touch items-center justify-center text-sm text-theme-muted">
					{server === null ? '' : 'Following profile'}
				</span>
			)}
		</div>
	);
}

// a ≥3.5rem stepper button: tap = one step; hold = repeat, speeding up.
function StepButton({
	children,
	label,
	disabled,
	onStep,
}: {
	children: ReactNode;
	label: string;
	disabled: boolean;
	onStep: () => void;
}) {
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const stepRef = useRef(onStep);
	useEffect(() => {
		stepRef.current = onStep;
	});

	const stop = () => {
		clearTimeout(timer.current);
		timer.current = undefined;
	};
	useEffect(() => stop, []);

	const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
		if (disabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
		stop();
		stepRef.current();
		let n = 0;
		const tick = () => {
			n += 1;
			stepRef.current();
			timer.current = setTimeout(tick, n < 4 ? 180 : n < 12 ? 100 : 50);
		};
		timer.current = setTimeout(tick, REPEAT_DELAY_MS);
	};

	// pointer input is handled above; a click with detail 0 is the keyboard.
	const onClick = (e: MouseEvent<HTMLButtonElement>) => {
		if (e.detail === 0) stepRef.current();
	};

	return (
		<button
			type="button"
			aria-label={label}
			disabled={disabled}
			onPointerDown={onPointerDown}
			onPointerUp={stop}
			onPointerLeave={stop}
			onPointerCancel={stop}
			onClick={onClick}
			onContextMenu={(e) => e.preventDefault()}
			className="inline-flex h-touch-lg w-touch-lg select-none items-center justify-center rounded-full border border-theme-border bg-theme-page/40 text-2xl text-theme-foreground transition-[transform,border-color] duration-100 hover:border-theme-accent active:scale-95 active:border-theme-accent active:bg-theme-accent/15 disabled:opacity-40 disabled:active:scale-100"
		>
			{children}
		</button>
	);
}

function clamp(v: number, lo: number, hi: number) {
	return Math.min(Math.max(v, lo), hi);
}

function round1(v: number) {
	return Math.round(v * 10) / 10;
}
