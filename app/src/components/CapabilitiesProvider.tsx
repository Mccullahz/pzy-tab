// one capabilities fetch for the whole app (see hooks/useCapabilities.ts).

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import * as api from '../lib/api';
import { useSettings } from '../lib/settings';
import { CapabilitiesContext, DEFAULT_CAPABILITIES } from '../hooks/useCapabilities';

const RECHECK_MS = 60_000;
const RETRY_MIN_MS = 2_000;
const RETRY_MAX_MS = 30_000;

export default function CapabilitiesProvider({ children }: { children: ReactNode }) {
	const { settings } = useSettings();
	const [caps, setCaps] = useState<api.Capabilities>(DEFAULT_CAPABILITIES);

	useEffect(() => {
		let alive = true;
		let timer: ReturnType<typeof setTimeout> | undefined;
		let retry = RETRY_MIN_MS;
		const check = async () => {
			try {
				const c = await api.getCapabilities(settings.backendUrl);
				if (!alive) return;
				// keep the same object when nothing changed, so tabs don't re-render.
				setCaps((prev) => (prev.sync_enabled === c.sync_enabled ? prev : c));
				retry = RETRY_MIN_MS;
				timer = setTimeout(check, RECHECK_MS);
			} catch {
				if (!alive) return;
				// unreachable (roaster still booting?): keep the last known answer and
				// try again soon, backing off toward RETRY_MAX_MS.
				timer = setTimeout(check, retry);
				retry = Math.min(retry * 2, RETRY_MAX_MS);
			}
		};
		check();
		return () => {
			alive = false;
			clearTimeout(timer);
		};
	}, [settings.backendUrl]);

	return <CapabilitiesContext.Provider value={caps}>{children}</CapabilitiesContext.Provider>;
}
