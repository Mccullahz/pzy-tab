// optional control token for roasterd (ROASTERD_CONTROL_TOKEN). when the backend
// is started with one, every non-GET request must carry
// `Authorization: Bearer <token>`; api.ts attaches it to requests aimed at the
// configured backend (never the marketplace host).
//
// kept under its own localStorage key, outside the settings object, so it is not
// part of "Reset to defaults" or anything else that serialises settings. it is
// removed only by the explicit Clear button in Settings.
//
// TODO(capacitor): localStorage is readable by any script on this origin. the
// Capacitor builds (kiosk tablet + phones) should move this into Keychain /
// Keystore-backed secure storage instead.

const KEY = 'pzy-control-token';

// header-safe: visible ASCII only (no spaces/newlines), sane length.
const VALID = /^[\x21-\x7e]{1,512}$/;

export function isValidControlToken(token: string): boolean {
	return VALID.test(token);
}

export function getControlToken(): string | null {
	try {
		const t = localStorage.getItem(KEY);
		return t && VALID.test(t) ? t : null;
	} catch {
		return null;
	}
}

export function setControlToken(token: string): void {
	if (!VALID.test(token)) throw new Error('Invalid control token');
	localStorage.setItem(KEY, token);
}

export function clearControlToken(): void {
	try {
		localStorage.removeItem(KEY);
	} catch {
		/* nothing stored */
	}
}
