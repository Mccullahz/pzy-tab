// typed client for the roaster backend. base URL is configurable (Settings page)
// because the frontend and backend are served from different ports in dev/kiosk.

import { getControlToken } from './controlToken';

export type StepMode = 'hold' | 'ramp';

// one segment of a roast program: holds or ramps a target ROR while commanding
// a fan speed and drum rpm.
export type Step = {
	duration_sec: number;
	mode: StepMode;
	ror: number; // target at step start, C/min
	ror_end: number; // target at step end; used when mode === 'ramp'
	fan_speed: number; // %
	drum_rpm: number;
};

export type Profile = {
	name: string;
	roast_level: string;
	target_weight: string;
	steps: Step[];
	duration_sec: number; // derived server-side: sum of step durations
};

// a marketplace listing: a profile plus its catalog metadata.
export type MarketProfile = Profile & {
	author: string;
	description: string;
	downloads: number;
};

// null means "follow the profile".
export type Overrides = {
	ror: number | null;
	fan_speed: number | null;
	drum_rpm: number | null;
};

export type OverridePatch = Partial<{ ror: number; fan_speed: number; drum_rpm: number }>;
export type OverrideParam = 'ror' | 'fan_speed' | 'drum_rpm' | 'all';

export type Status = {
	running: boolean;
	temperature: number; // C
	fan_speed: number; // %
	drum_rpm: number;
	heat_level: string; // L / M / H
	elapsed_seconds: number;
	ror: number; // observed, C/min
	target_ror: number; // commanded by program/override, C/min
	stage: string;
	progress: number; // %
	step_index: number; // active step, -1 when none
	overrides: Overrides;
	active_profile: Profile | null;
	// set when the backend stopped the roast on its own ("over_temperature" |
	// "max_duration"); absent otherwise.
	fault?: string;
};

function join(base: string, path: string): string {
	return base.replace(/\/$/, '') + path;
}

// ApiError carries the HTTP status so callers can tell a refusal (400/409) from
// an unreachable backend. its message is meant to be shown to the operator.
export class ApiError extends Error {
	readonly status: number;
	constructor(status: number, message: string) {
		super(message);
		this.name = 'ApiError';
		this.status = status;
	}
}

// errorMessage turns whatever a request threw into operator-facing text: the
// backend's own explanation for HTTP errors, `fallback` for network failures.
export function errorMessage(err: unknown, fallback: string): string {
	return err instanceof ApiError ? err.message : fallback;
}

const MAX_ERROR_TEXT = 200;

// a hung backend must surface as an error, not a request that never settles --
// the UI keys its "disconnected" state and button busy flags off these.
const DEFAULT_TIMEOUT_MS = 5000;

type RequestOptions = RequestInit & {
	// attach the control token (backend requests only, never the marketplace).
	auth?: boolean;
	timeoutMs?: number;
};

async function request(base: string, path: string, opts: RequestOptions = {}): Promise<unknown> {
	const { auth = true, timeoutMs = DEFAULT_TIMEOUT_MS, headers, ...init } = opts;
	const method = (init.method ?? 'GET').toUpperCase();
	const h = new Headers(headers);
	// GETs carry no Content-Type so they stay "simple" requests (no CORS
	// preflight); every write declares JSON, which roasterd requires (415).
	if (method !== 'GET' && method !== 'HEAD' && !h.has('Content-Type')) {
		h.set('Content-Type', 'application/json');
	}
	const token = auth ? getControlToken() : null;
	if (token) h.set('Authorization', `Bearer ${token}`);

	const ctrl = new AbortController();
	const timer = setTimeout(() => ctrl.abort(), timeoutMs);
	let res: Response;
	try {
		res = await fetch(join(base, path), { ...init, headers: h, signal: ctrl.signal });
	} catch (err) {
		if (ctrl.signal.aborted) throw new Error(`${path} timed out after ${timeoutMs / 1000}s`);
		throw err;
	} finally {
		clearTimeout(timer);
	}
	if (!res.ok) {
		if (res.status === 401) {
			throw new ApiError(401, 'Control token required or wrong — set it in Settings → Connection.');
		}
		// roasterd answers 400/409/413 with a short plain-text reason; surface it
		// (trimmed, single line, capped) so the operator sees why.
		let detail = '';
		try {
			detail = (await res.text()).replace(/\s+/g, ' ').trim().slice(0, MAX_ERROR_TEXT);
		} catch {
			/* no body */
		}
		throw new ApiError(res.status, detail || `${path} -> ${res.status} ${res.statusText}`);
	}
	try {
		return await res.json();
	} catch {
		throw new ApiError(res.status, `${path}: response was not JSON`);
	}
}

// --- response validation -------------------------------------------------
// everything below treats the backend (and especially the marketplace host) as
// untrusted input: wrong types are coerced to safe defaults, null arrays become
// [], list and string lengths are capped so a hostile or buggy server can't
// blow up rendering. a top-level shape that's simply wrong is rejected.

const MAX_LIST = 500;
const MAX_STEPS = 64; // backend allows 32; leave headroom without trusting it
const MAX_TEXT = 200;

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function str(v: unknown, max = MAX_TEXT): string {
	return typeof v === 'string' ? v.slice(0, max) : '';
}

function optStr(v: unknown, max = MAX_TEXT): string | undefined {
	return typeof v === 'string' ? v.slice(0, max) : undefined;
}

function num(v: unknown, fallback = 0): number {
	return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function optNum(v: unknown): number | undefined {
	return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function nullableNum(v: unknown): number | null {
	return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function list(v: unknown, max = MAX_LIST): unknown[] {
	return Array.isArray(v) ? v.slice(0, max) : [];
}

function bad(path: string): never {
	throw new ApiError(0, `Unexpected response from ${path}`);
}

function toStep(v: unknown): Step | null {
	if (!isObj(v)) return null;
	return {
		duration_sec: num(v.duration_sec),
		mode: v.mode === 'ramp' ? 'ramp' : 'hold',
		ror: num(v.ror),
		ror_end: num(v.ror_end),
		fan_speed: num(v.fan_speed),
		drum_rpm: num(v.drum_rpm),
	};
}

function toProfile(v: unknown): Profile | null {
	if (!isObj(v) || typeof v.name !== 'string' || v.name === '') return null;
	return {
		name: str(v.name, 64),
		roast_level: str(v.roast_level, 32),
		target_weight: str(v.target_weight, 32),
		steps: list(v.steps, MAX_STEPS)
			.map(toStep)
			.filter((s): s is Step => s !== null),
		duration_sec: num(v.duration_sec),
	};
}

function toProfiles(v: unknown, path: string): Profile[] {
	if (v !== null && !Array.isArray(v)) bad(path);
	return list(v)
		.map(toProfile)
		.filter((p): p is Profile => p !== null);
}

function toMarketProfile(v: unknown): MarketProfile | null {
	const p = toProfile(v);
	if (!p || !isObj(v)) return null;
	return {
		...p,
		author: str(v.author, 64),
		description: str(v.description, 500),
		downloads: num(v.downloads),
	};
}

function toStatus(v: unknown, path: string): Status {
	if (!isObj(v)) bad(path);
	const o = isObj(v.overrides) ? v.overrides : {};
	return {
		running: v.running === true,
		temperature: num(v.temperature),
		fan_speed: num(v.fan_speed),
		drum_rpm: num(v.drum_rpm),
		heat_level: str(v.heat_level, 8),
		elapsed_seconds: num(v.elapsed_seconds),
		ror: num(v.ror),
		target_ror: num(v.target_ror),
		stage: str(v.stage, 64),
		progress: num(v.progress),
		step_index: num(v.step_index, -1),
		overrides: {
			ror: nullableNum(o.ror),
			fan_speed: nullableNum(o.fan_speed),
			drum_rpm: nullableNum(o.drum_rpm),
		},
		active_profile: toProfile(v.active_profile),
		fault: optStr(v.fault, 64) || undefined,
	};
}

// polled every second, so it gets a shorter fuse than actions: a dead link should
// flip the UI to "disconnected" within a couple of seconds.
export async function getStatus(base: string, timeoutMs = 2500): Promise<Status> {
	return toStatus(await request(base, '/status', { timeoutMs }), '/status');
}

export async function startRoast(base: string): Promise<Status> {
	return toStatus(await request(base, '/start-roast', { method: 'POST' }), '/start-roast');
}

export async function stopRoast(base: string): Promise<Status> {
	return toStatus(await request(base, '/stop-roast', { method: 'POST' }), '/stop-roast');
}

export async function getProfiles(base: string): Promise<Profile[]> {
	return toProfiles(await request(base, '/profiles'), '/profiles');
}

export async function saveProfile(base: string, profile: Profile): Promise<Profile[]> {
	const res = await request(base, '/profiles', {
		method: 'POST',
		body: JSON.stringify(profile),
	});
	return toProfiles(res, '/profiles');
}

export async function deleteProfile(base: string, name: string): Promise<Profile[]> {
	const res = await request(base, `/profiles?name=${encodeURIComponent(name)}`, {
		method: 'DELETE',
	});
	return toProfiles(res, '/profiles');
}

export async function loadProfile(base: string, name: string): Promise<Status> {
	const res = await request(base, '/load-profile', {
		method: 'POST',
		body: JSON.stringify({ name }),
	});
	return toStatus(res, '/load-profile');
}

export async function setOverride(base: string, patch: OverridePatch): Promise<Status> {
	const res = await request(base, '/override', {
		method: 'POST',
		body: JSON.stringify(patch),
	});
	return toStatus(res, '/override');
}

export async function clearOverride(base: string, param: OverrideParam = 'all'): Promise<Status> {
	const res = await request(base, `/override?param=${encodeURIComponent(param)}`, { method: 'DELETE' });
	return toStatus(res, '/override');
}

// --- fulfillment orders -------------------------------------------------
// present only when this deployment is configured for storefront sync
// (docs/SYNC.md); a standalone roaster reports sync_enabled: false and the
// order queue is hidden entirely.

export type Capabilities = {
	sync_enabled: boolean;
};

// a line item as snapshotted by the store at order.created (contract -7.3).
export type OrderItem = {
	product_id?: string;
	name?: string;
	roast?: number;
	quantity?: number;
	net_weight_grams?: number;
	unit_cents?: number;
	kind?: string;
};

// mirrors sync.OrderState. the roast floor deliberately sees order id, items
// and weights but no customer PII (contract -9).
export type Order = {
	order_id: string;
	fulfillment_status: string;
	fulfillment_ordinal: number;
	held: boolean;
	placed_at?: string; // RFC3339, carried on order.created
	hold_reason?: string;
	terminal?: string;
	items?: OrderItem[];
	total_weight_grams?: number;
	tracking_number?: string;
	carrier?: string;
};

export type OrderBoard = {
	orders: Order[];
	active_order_id: string;
};

function toOrderItem(v: unknown): OrderItem | null {
	if (!isObj(v)) return null;
	return {
		product_id: optStr(v.product_id, 64),
		name: optStr(v.name),
		roast: optNum(v.roast),
		quantity: optNum(v.quantity),
		net_weight_grams: optNum(v.net_weight_grams),
		unit_cents: optNum(v.unit_cents),
		kind: optStr(v.kind, 32),
	};
}

function toOrder(v: unknown): Order | null {
	if (!isObj(v) || typeof v.order_id !== 'string' || v.order_id === '') return null;
	return {
		order_id: str(v.order_id, 64),
		fulfillment_status: str(v.fulfillment_status, 32),
		fulfillment_ordinal: num(v.fulfillment_ordinal),
		held: v.held === true,
		placed_at: optStr(v.placed_at, 64),
		hold_reason: optStr(v.hold_reason),
		terminal: optStr(v.terminal, 32),
		items: list(v.items, 100)
			.map(toOrderItem)
			.filter((i): i is OrderItem => i !== null),
		total_weight_grams: optNum(v.total_weight_grams),
		tracking_number: optStr(v.tracking_number, 100),
		carrier: optStr(v.carrier, 64),
	};
}

function toOrderBoard(v: unknown, path: string): OrderBoard {
	if (!isObj(v)) bad(path);
	return {
		orders: list(v.orders)
			.map(toOrder)
			.filter((o): o is Order => o !== null),
		active_order_id: str(v.active_order_id, 64),
	};
}

export async function getCapabilities(base: string): Promise<Capabilities> {
	const res = await request(base, '/capabilities');
	return { sync_enabled: isObj(res) && res.sync_enabled === true };
}

export async function getOrders(base: string): Promise<OrderBoard> {
	return toOrderBoard(await request(base, '/orders'), '/orders');
}

// claiming an order advances it to in_progress and attaches subsequent roast
// events to it. pass "" to release without advancing anything.
export async function selectOrder(base: string, orderId: string): Promise<OrderBoard> {
	const res = await request(base, '/orders/select', {
		method: 'POST',
		body: JSON.stringify({ order_id: orderId }),
	});
	return toOrderBoard(res, '/orders/select');
}

// browsed from a separate marketplace host (configurable in Settings), which is
// why this takes its own base rather than reusing the roaster's. it is a third
// party as far as we're concerned: never send it the control token, and
// validate everything it returns.
export async function getMarketplace(base: string): Promise<MarketProfile[]> {
	const res = await request(base, '/marketplace', { auth: false });
	if (res !== null && !Array.isArray(res)) bad('/marketplace');
	return list(res)
		.map(toMarketProfile)
		.filter((p): p is MarketProfile => p !== null);
}

export async function checkHealth(base: string): Promise<boolean> {
	try {
		const res = await fetch(join(base, '/health'));
		return res.ok;
	} catch {
		return false;
	}
}
