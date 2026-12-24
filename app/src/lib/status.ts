// small predicates over the roaster's /status payload, shared by widgets.

import type { Status } from './api';

// anyManual reports whether the operator has taken over any value.
export function anyManual(status: Status | null): boolean {
	const ov = status?.overrides;
	return !!(ov && (ov.ror !== null || ov.fan_speed !== null || ov.drum_rpm !== null));
}
