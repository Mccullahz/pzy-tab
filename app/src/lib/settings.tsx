// app-wide settings, persisted to localStorage. these are operator preferences
// (where the backend lives, how often to poll, units, theme) rather than roast
// state, so they belong on the client, not the roaster.
//
// the provider component lives in SettingsProvider.tsx (fast refresh wants
// component files to export only components); this module holds the types,
// validation, persistence and the hook.

import { createContext, useContext } from 'react';

export type TempUnit = 'C' | 'F';
export type Theme = 'dark' | 'light';

export type Settings = {
	backendUrl: string;
	marketplaceUrl: string;
	pollMs: number;
	tempUnit: TempUnit;
	theme: Theme;
};

// same-origin by default: the dev server proxies /api to the backend, so the app
// works from any device on the LAN without being told the roaster's IP. an
// absolute URL still works here if the backend lives somewhere else.
export const SAME_ORIGIN_API = '/api';

// the poll intervals offered in Settings; anything else in storage is ignored.
export const POLL_OPTIONS = [500, 1000, 2000, 5000] as const;

export const DEFAULTS: Settings = {
	backendUrl: SAME_ORIGIN_API,
	// the real marketplace service doesn't exist yet; this points at the stub
	// catalog served by the roaster backend. repoint when the real host ships.
	marketplaceUrl: SAME_ORIGIN_API,
	pollMs: 1000,
	tempUnit: 'C',
	theme: 'dark',
};

export const STORAGE_KEY = 'pzy-settings';

// validateUrl returns an error message, or null when `raw` is acceptable as a
// backend/marketplace base: a same-origin path ("/api") or an absolute http(s)
// URL without embedded credentials.
export function validateUrl(raw: string): string | null {
	const v = raw.trim();
	if (!v) return 'Enter a URL.';
	if (v.length > 512) return 'That URL is too long.';
	if (v.startsWith('/')) {
		// "//host" would be protocol-relative, i.e. another origin in disguise.
		if (v.startsWith('//') || v.includes('\\')) return 'Use a path like /api, or a full http(s):// URL.';
		return null;
	}
	let u: URL;
	try {
		u = new URL(v);
	} catch {
		return 'Use a path like /api, or a full http(s):// URL.';
	}
	if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'Only http:// and https:// URLs are allowed.';
	if (u.username || u.password) return 'Don’t put credentials in the URL.';
	return null;
}

export function isSameOriginDefault(url: string): boolean {
	return url.replace(/\/+$/, '') === SAME_ORIGIN_API;
}

// short label for where `url` points: host[:port] for absolute URLs, the path
// for same-origin ones.
export function hostLabel(url: string): string {
	try {
		return new URL(url).host;
	} catch {
		return url;
	}
}

// devices set up before the proxy existed have the old localhost default
// persisted, which points a tablet at itself. rewrite it rather than leaving
// them stuck on an unreachable backend.
const LEGACY_DEFAULTS = ['http://localhost:8080', 'http://127.0.0.1:8080'];

function urlField(v: unknown, fallback: string): string {
	if (typeof v !== 'string') return fallback;
	const url = v.trim();
	if (LEGACY_DEFAULTS.includes(url.replace(/\/$/, ''))) return SAME_ORIGIN_API;
	return validateUrl(url) === null ? url : fallback;
}

// loadSettings reads persisted settings, validating each field on its own and
// falling back to the default for anything missing or malformed -- storage is
// editable by anything running on this origin, so it isn't trusted blindly.
export function loadSettings(): Settings {
	let stored: Record<string, unknown> = {};
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		const parsed: unknown = raw ? JSON.parse(raw) : null;
		if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
			stored = parsed as Record<string, unknown>;
		}
	} catch {
		/* fall through to defaults */
	}
	return {
		backendUrl: urlField(stored.backendUrl, DEFAULTS.backendUrl),
		marketplaceUrl: urlField(stored.marketplaceUrl, DEFAULTS.marketplaceUrl),
		pollMs: (POLL_OPTIONS as readonly unknown[]).includes(stored.pollMs)
			? (stored.pollMs as number)
			: DEFAULTS.pollMs,
		tempUnit: stored.tempUnit === 'C' || stored.tempUnit === 'F' ? stored.tempUnit : DEFAULTS.tempUnit,
		theme: stored.theme === 'dark' || stored.theme === 'light' ? stored.theme : DEFAULTS.theme,
	};
}

export type SettingsContextValue = {
	settings: Settings;
	update: (patch: Partial<Settings>) => void;
	reset: () => void;
};

export const SettingsContext = createContext<SettingsContextValue | null>(null);

export function useSettings(): SettingsContextValue {
	const ctx = useContext(SettingsContext);
	if (!ctx) throw new Error('useSettings must be used within a SettingsProvider');
	return ctx;
}
