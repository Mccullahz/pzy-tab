// shared roaster state. ONE poll loop runs app-wide (RoasterProvider, mounted in
// App) and every consumer reads the same snapshot through useRoaster(), so the
// persistent Stop bar, the Control page and the profile pages never disagree
// about whether a roast is running.
//
// actions (start/stop/load/override) fold their fresh Status back into the
// shared state immediately. on failure they set `error` (shown app-wide as a
// toast) AND reject, so a caller that wants an inline message can still catch.

import { createContext, useContext } from 'react';
import type { OverrideParam, OverridePatch, Status } from '../lib/api';

export type Sample = { t: number; temp: number };

export type RoasterContextValue = {
	status: Status | null;
	samples: Sample[];
	// null until the first poll settles: "unknown" is not the same as "fine".
	connected: boolean | null;
	// a start/stop/load is in flight. shared so every Start/Stop button in the
	// app disables together.
	busy: boolean;
	// performance.now() when status.running last flipped (0 = never seen a flip).
	// Start/Stop buttons ignore taps for a moment after it, so the second tap of
	// a double-tap can't land on the button's new meaning.
	flippedAt: number;
	// the last failed action's message, until dismissed or a later action succeeds.
	error: string | null;
	clearError: () => void;
	start: () => Promise<void>;
	stop: () => Promise<void>;
	load: (name: string) => Promise<void>;
	setOverride: (patch: OverridePatch) => Promise<void>;
	clearOverride: (param: OverrideParam) => Promise<void>;
};

export const RoasterContext = createContext<RoasterContextValue | null>(null);

export function useRoaster(): RoasterContextValue {
	const ctx = useContext(RoasterContext);
	if (!ctx) throw new Error('useRoaster must be used within a RoasterProvider');
	return ctx;
}
