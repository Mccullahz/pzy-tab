// provides the persisted Settings (lib/settings.tsx) to the app.

import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { DEFAULTS, STORAGE_KEY, SettingsContext, loadSettings } from './settings';
import type { Settings, SettingsContextValue } from './settings';

export function SettingsProvider({ children }: { children: ReactNode }) {
	const [settings, setSettings] = useState<Settings>(loadSettings);

	// keep the document theme class and persisted copy in sync with state.
	useEffect(() => {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
		document.documentElement.classList.toggle('dark', settings.theme === 'dark');
	}, [settings]);

	const value = useMemo<SettingsContextValue>(
		() => ({
			settings,
			update: (patch) => setSettings((s) => ({ ...s, ...patch })),
			reset: () => setSettings(DEFAULTS),
		}),
		[settings],
	);

	return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}
