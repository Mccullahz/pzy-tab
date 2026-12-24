// pure roast-program math, shared by the profile editor (previewing an unsaved
// draft) and the control graph (overlaying the active program's target curve).
//
// IMPORTANT: targetRorAt and planPoints mirror the backend simulator in
// roasterd/internal/data/roast.go (commandLocked + Tick). If the step semantics change there, they
// must change here too, or the predicted curve will drift from the real one.

import type { Step, StepMode } from './api';

export const AMBIENT_C = 22; // mirrors data.ambientTemp
export const MAX_C = 260; // mirrors data.maxTemp

export const DEFAULT_STEPS: Step[] = [
	{ duration_sec: 120, mode: 'hold', ror: 26, ror_end: 26, fan_speed: 75, drum_rpm: 62 },
	{ duration_sec: 240, mode: 'ramp', ror: 26, ror_end: 14, fan_speed: 70, drum_rpm: 60 },
	{ duration_sec: 240, mode: 'ramp', ror: 14, ror_end: 8, fan_speed: 60, drum_rpm: 58 },
	{ duration_sec: 120, mode: 'hold', ror: 8, ror_end: 8, fan_speed: 50, drum_rpm: 55 },
];

// newStep continues from the previous step's end so added steps start sensible.
export function newStep(prev?: Step): Step {
	const ror = prev ? (prev.mode === 'ramp' ? prev.ror_end : prev.ror) : 20;
	return {
		duration_sec: 120,
		mode: 'hold',
		ror,
		ror_end: ror,
		fan_speed: prev?.fan_speed ?? 70,
		drum_rpm: prev?.drum_rpm ?? 60,
	};
}

export function totalDuration(steps: Step[]): number {
	return steps.reduce((sum, s) => sum + Math.max(0, s.duration_sec), 0);
}

// stepBounds returns each step's [start, end) in elapsed seconds.
export function stepBounds(steps: Step[]): { start: number; end: number }[] {
	let acc = 0;
	return steps.map((s) => {
		const start = acc;
		acc += s.duration_sec;
		return { start, end: acc };
	});
}

// targetRorAt resolves the commanded ROR at an elapsed second, interpolating
// across ramp steps and holding the final value past the end of the program.
export function targetRorAt(steps: Step[], t: number): number {
	let acc = 0;
	for (const s of steps) {
		if (t < acc + s.duration_sec) {
			if (s.mode === 'ramp' && s.duration_sec > 0) {
				const f = (t - acc) / s.duration_sec;
				return s.ror + (s.ror_end - s.ror) * f;
			}
			return s.ror;
		}
		acc += s.duration_sec;
	}
	if (steps.length > 0) {
		const last = steps[steps.length - 1];
		return last.mode === 'ramp' ? last.ror_end : last.ror;
	}
	return 0;
}

export type PlanPoint = { t: number; temp: number };

// work caps for planPoints. the backend rejects profiles beyond 32 steps or
// 1800 s, but a profile arriving from a hostile backend/marketplace could claim
// millions of steps or seconds, and the per-second integration below would
// freeze the UI. anything past these is simply not plotted.
export const PLAN_MAX_STEPS = 32;
export const PLAN_MAX_SECONDS = 7200;

// planPoints integrates the commanded ROR into the predicted temperature curve,
// one second at a time (matching the backend), emitting a point every
// `resolution` seconds to keep the path light.
export function planPoints(allSteps: Step[], resolution = 5): PlanPoint[] {
	const steps = allSteps.slice(0, PLAN_MAX_STEPS);
	const total = Math.min(totalDuration(steps), PLAN_MAX_SECONDS);
	if (!(total > 0)) return [];
	resolution = Math.max(1, Math.floor(resolution) || 1);

	const pts: PlanPoint[] = [{ t: 0, temp: AMBIENT_C }];
	let temp = AMBIENT_C;
	for (let t = 1; t <= total; t++) {
		temp = Math.min(Math.max(temp + targetRorAt(steps, t) / 60, AMBIENT_C), MAX_C);
		if (t % resolution === 0 || t === total) pts.push({ t, temp });
	}
	return pts;
}

// predictedFinalTemp is where the program is expected to land.
export function predictedFinalTemp(steps: Step[]): number {
	const pts = planPoints(steps, 60);
	return pts.length ? pts[pts.length - 1].temp : AMBIENT_C;
}

// rorRange spans the commanded ROR values, for scaling the editor's ROR axis.
export function rorRange(steps: Step[]): { min: number; max: number } {
	const vals = steps.flatMap((s) => [s.ror, s.mode === 'ramp' ? s.ror_end : s.ror]);
	if (vals.length === 0) return { min: 0, max: 30 };
	return { min: Math.min(0, ...vals), max: Math.max(...vals, 10) };
}

export const STEP_MODES: StepMode[] = ['hold', 'ramp'];

// LIMITS mirrors roasterd's profile validation, which REJECTS (400) anything
// outside these rather than clamping. the editor enforces them up front so it
// can't produce a profile the server will refuse.
export const LIMITS = {
	nameMax: 64,
	textMax: 32, // roast_level, target_weight
	maxSteps: 32,
	stepMinSec: 1,
	stepMaxSec: 1800,
	totalMaxSec: 1800,
	rorMin: -50,
	rorMax: 60,
	fanMin: 20,
	fanMax: 100,
	drumMin: 20,
	drumMax: 200,
} as const;

type Draft = { name: string; roast_level: string; target_weight: string; steps: Step[] };

const within = (v: number, lo: number, hi: number) => Number.isFinite(v) && v >= lo && v <= hi;

// profileProblems lists, in operator language, why the backend would reject
// this draft. empty means it should save.
export function profileProblems(p: Draft): string[] {
	const L = LIMITS;
	const out: string[] = [];
	const name = p.name.trim();
	if (!name) out.push('Give the profile a name.');
	if (name.length > L.nameMax) out.push(`Name must be ${L.nameMax} characters or fewer.`);
	if (p.roast_level.trim().length > L.textMax) out.push(`Roast level must be ${L.textMax} characters or fewer.`);
	if (p.target_weight.trim().length > L.textMax) out.push(`Target weight must be ${L.textMax} characters or fewer.`);
	if (p.steps.length < 1 || p.steps.length > L.maxSteps) out.push(`Use between 1 and ${L.maxSteps} steps.`);
	p.steps.forEach((s, i) => {
		const n = i + 1;
		if (!Number.isInteger(s.duration_sec) || !within(s.duration_sec, L.stepMinSec, L.stepMaxSec))
			out.push(`Step ${n}: duration must be ${L.stepMinSec}–${L.stepMaxSec} s.`);
		if (!within(s.ror, L.rorMin, L.rorMax) || !within(s.ror_end, L.rorMin, L.rorMax))
			out.push(`Step ${n}: ROR must be between ${L.rorMin} and ${L.rorMax}.`);
		if (!within(s.fan_speed, L.fanMin, L.fanMax)) out.push(`Step ${n}: fan must be ${L.fanMin}–${L.fanMax}%.`);
		if (!within(s.drum_rpm, L.drumMin, L.drumMax)) out.push(`Step ${n}: drum must be ${L.drumMin}–${L.drumMax} rpm.`);
	});
	if (totalDuration(p.steps) > L.totalMaxSec) out.push(`Total time must be ${L.totalMaxSec / 60} minutes or less.`);
	return out;
}
