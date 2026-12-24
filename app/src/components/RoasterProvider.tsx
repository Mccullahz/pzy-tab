// the single /status poll loop and the roast actions, shared through
// RoasterContext (see hooks/useRoaster.ts).
//
// ordering: every request (poll or action) takes a sequence number. a poll is
// applied only if it was issued after the last applied response; when an action
// response is applied, every request already in flight is invalidated, so a poll
// that raced the action can't roll the UI back to the pre-action state.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useSettings } from '../lib/settings';
import * as api from '../lib/api';
import type { OverrideParam, OverridePatch, Status } from '../lib/api';
import { RoasterContext } from '../hooks/useRoaster';
import type { RoasterContextValue, Sample } from '../hooks/useRoaster';

// cap the retained series; a 13 min roast at 1 Hz is ~780 points.
const MAX_SAMPLES = 1500;
// while the roaster is unreachable, back off a little rather than hammering.
const OFFLINE_POLL_MS = 2000;

function message(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}

export default function RoasterProvider({ children }: { children: ReactNode }) {
	const { settings } = useSettings();
	const { backendUrl, pollMs } = settings;

	const [status, setStatus] = useState<Status | null>(null);
	const [samples, setSamples] = useState<Sample[]>([]);
	const [connected, setConnected] = useState<boolean | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [flippedAt, setFlippedAt] = useState(0);

	const issued = useRef(0); // last sequence number handed out
	const applied = useRef(0); // requests numbered <= this are stale
	const lastAction = useRef(0); // newest action response applied
	const busyRef = useRef(false);
	const runningRef = useRef<boolean | null>(null);

	const ingest = useCallback((s: Status) => {
		if (runningRef.current !== null && runningRef.current !== s.running) {
			setFlippedAt(performance.now());
		}
		runningRef.current = s.running;
		setStatus(s);
		setSamples((prev) => {
			// idle and reset: clear any leftover series from a previous roast.
			if (!s.running && s.elapsed_seconds === 0) return prev.length ? [] : prev;
			const last = prev[prev.length - 1];
			// a fresh roast rewinds elapsed -> start a new series at the origin.
			if (last && s.elapsed_seconds < last.t) {
				return [{ t: s.elapsed_seconds, temp: s.temperature }];
			}
			// only append when the clock has advanced to a new second.
			if (!last || s.elapsed_seconds > last.t) {
				const next = [...prev, { t: s.elapsed_seconds, temp: s.temperature }];
				return next.length > MAX_SAMPLES ? next.slice(next.length - MAX_SAMPLES) : next;
			}
			return prev;
		});
	}, []);

	// poll with a chained timeout: the next request is only scheduled once the
	// previous one settles, so a slow backend never stacks up requests.
	useEffect(() => {
		let alive = true;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const poll = async () => {
			const seq = ++issued.current;
			const startedAt = performance.now();
			let ok = true;
			try {
				const s = await api.getStatus(backendUrl, Math.max(2500, pollMs * 2));
				if (!alive) return;
				if (seq > applied.current) {
					applied.current = seq;
					setConnected(true);
					ingest(s);
				}
			} catch {
				ok = false;
				if (alive && seq > applied.current) setConnected(false);
			}
			if (!alive) return;
			const interval = ok ? pollMs : Math.max(pollMs, OFFLINE_POLL_MS);
			timer = setTimeout(poll, Math.max(0, interval - (performance.now() - startedAt)));
		};
		poll();
		return () => {
			alive = false;
			clearTimeout(timer);
		};
	}, [backendUrl, pollMs, ingest]);

	// run an action and fold its Status in, unless a newer action already landed.
	const act = useCallback(
		async (fn: () => Promise<Status>) => {
			const seq = ++issued.current;
			try {
				const s = await fn();
				if (seq > lastAction.current) {
					lastAction.current = seq;
					applied.current = issued.current; // drop polls already in flight
					setConnected(true);
					ingest(s);
				}
				setError(null);
			} catch (err) {
				setError(message(err));
				throw err;
			}
		},
		[ingest],
	);

	// start/stop/load share one busy flag so no two of them overlap.
	const exclusive = useCallback(
		async (fn: () => Promise<Status>) => {
			if (busyRef.current) return;
			busyRef.current = true;
			setBusy(true);
			try {
				await act(fn);
			} finally {
				busyRef.current = false;
				setBusy(false);
			}
		},
		[act],
	);

	const start = useCallback(() => exclusive(() => api.startRoast(backendUrl)), [exclusive, backendUrl]);
	// stop is the safe action: it never waits behind the busy flag.
	const stop = useCallback(() => act(() => api.stopRoast(backendUrl)), [act, backendUrl]);
	const load = useCallback(
		(name: string) => exclusive(() => api.loadProfile(backendUrl, name)),
		[exclusive, backendUrl],
	);
	const setOverride = useCallback(
		(patch: OverridePatch) => act(() => api.setOverride(backendUrl, patch)),
		[act, backendUrl],
	);
	const clearOverride = useCallback(
		(param: OverrideParam) => act(() => api.clearOverride(backendUrl, param)),
		[act, backendUrl],
	);
	const clearError = useCallback(() => setError(null), []);

	const value = useMemo<RoasterContextValue>(
		() => ({
			status,
			samples,
			connected,
			busy,
			flippedAt,
			error,
			clearError,
			start,
			stop,
			load,
			setOverride,
			clearOverride,
		}),
		[status, samples, connected, busy, flippedAt, error, clearError, start, stop, load, setOverride, clearOverride],
	);

	return <RoasterContext.Provider value={value}>{children}</RoasterContext.Provider>;
}
