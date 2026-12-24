// the one Start/Stop control, rendered at three sizes (the hero button on the
// Control page, the compact one in the full-screen console, the persistent
// running bar). Start and Stop are distinct actions, never a toggle:
//
//  - idle shows Start, which must be HELD (~600ms, with a visible fill). a tap
//    alone does nothing but say "hold", so a stray or double tap can't light the
//    heater.
//  - running shows Stop: a single deliberate tap, in its own stop colour with a
//    square stop icon. it's the safe action, so it never waits behind `busy`.
//  - for a second after the running state flips, taps are ignored, so the
//    second tap of a double-tap can't land on the button's new meaning.
//
// failures surface through the shared roaster error toast.

import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { useRoaster } from '../hooks/useRoaster';
import { PlayIcon, StopIcon } from './icons';

const HOLD_MS = 600;
const FLIP_GUARD_MS = 1000;

type Size = 'hero' | 'compact' | 'bar';

const shape: Record<Size, string> = {
	hero: 'min-h-[5.5rem] w-full gap-4 rounded-design-lg px-6 font-serif text-3xl font-bold tracking-wide',
	compact: 'h-touch-lg gap-2 rounded-full px-5 text-sm font-semibold tracking-[0.15em]',
	bar: 'h-touch-lg gap-2 rounded-full px-5 text-base font-semibold tracking-[0.1em] sm:px-6 sm:tracking-[0.15em]',
};
const iconSize: Record<Size, string> = { hero: 'h-8 w-8', compact: 'h-5 w-5', bar: 'h-5 w-5' };

export default function RoastButton({ size }: { size: Size }) {
	const { status, connected, busy, flippedAt, start, stop } = useRoaster();
	const running = status?.running ?? false;
	const guarded = () => performance.now() - flippedAt < FLIP_GUARD_MS;

	return running ? (
		<StopButton size={size} guarded={guarded} onStop={stop} />
	) : (
		<StartButton
			size={size}
			guarded={guarded}
			disabled={busy || connected !== true || !status}
			busy={busy}
			onStart={start}
		/>
	);
}

function StopButton({
	size,
	guarded,
	onStop,
}: {
	size: Size;
	guarded: () => boolean;
	onStop: () => Promise<void>;
}) {
	const [stopping, setStopping] = useState(false);

	const click = async () => {
		if (stopping || guarded()) return;
		setStopping(true);
		try {
			await onStop();
		} catch {
			/* shown by the shared error toast */
		} finally {
			setStopping(false);
		}
	};

	return (
		<button
			type="button"
			onClick={click}
			aria-label="Stop roast"
			className={[
				'relative inline-flex shrink-0 select-none items-center justify-center uppercase',
				'border border-theme-stop bg-theme-stop text-theme-stop-fg shadow-lg shadow-black/20',
				'transition-transform duration-150 ease-quiet active:scale-[0.97] active:brightness-90',
				shape[size],
			].join(' ')}
		>
			<StopIcon className={iconSize[size]} />
			{stopping ? 'Stopping…' : size === 'hero' ? 'Stop Roast' : 'Stop'}
		</button>
	);
}

function StartButton({
	size,
	guarded,
	disabled,
	busy,
	onStart,
}: {
	size: Size;
	guarded: () => boolean;
	disabled: boolean;
	busy: boolean;
	onStart: () => Promise<void>;
}) {
	const [holding, setHolding] = useState(false);
	// a released-too-soon tap flips the label to an explicit instruction.
	const [nudge, setNudge] = useState(false);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

	useEffect(() => () => clearTimeout(timer.current), []);
	useEffect(() => {
		if (!nudge) return;
		const t = setTimeout(() => setNudge(false), 2000);
		return () => clearTimeout(t);
	}, [nudge]);

	const begin = () => {
		if (disabled || guarded() || timer.current) return;
		setHolding(true);
		setNudge(false);
		timer.current = setTimeout(() => {
			timer.current = undefined;
			setHolding(false);
			onStart().catch(() => {
				/* shown by the shared error toast */
			});
		}, HOLD_MS);
	};
	const cancel = () => {
		if (!timer.current) return;
		clearTimeout(timer.current);
		timer.current = undefined;
		setHolding(false);
		setNudge(true);
	};

	const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
		if (e.pointerType === 'mouse' && e.button !== 0) return;
		begin();
	};
	const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
		if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
			e.preventDefault();
			begin();
		}
	};
	const onKeyUp = (e: KeyboardEvent<HTMLButtonElement>) => {
		if (e.key === 'Enter' || e.key === ' ') cancel();
	};

	const label = busy
		? 'Starting…'
		: holding
			? 'Keep holding…'
			: nudge
				? 'Hold to start'
				: size === 'hero'
					? 'Hold to Start'
					: 'Hold · Start';

	return (
		<button
			type="button"
			disabled={disabled}
			aria-label="Start roast (press and hold)"
			onPointerDown={onPointerDown}
			onPointerUp={cancel}
			onPointerLeave={cancel}
			onPointerCancel={cancel}
			onKeyDown={onKeyDown}
			onKeyUp={onKeyUp}
			onContextMenu={(e) => e.preventDefault()}
			className={[
				'relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden uppercase',
				'border border-theme-accent bg-theme-accent/10 text-theme-accent shadow-lg shadow-black/10',
				'transition-[transform,background-color] duration-150 ease-quiet hover:bg-theme-accent/20',
				'active:scale-[0.98] active:bg-theme-accent/20 disabled:opacity-50 disabled:active:scale-100',
				shape[size],
			].join(' ')}
		>
			<span
				aria-hidden="true"
				data-holding={holding}
				style={{ '--hold-ms': `${HOLD_MS}ms` } as React.CSSProperties}
				className="hold-fill pointer-events-none absolute inset-0 bg-theme-accent/40"
			/>
			<PlayIcon className={['relative', iconSize[size]].join(' ')} />
			<span className="relative">{label}</span>
		</button>
	);
}
