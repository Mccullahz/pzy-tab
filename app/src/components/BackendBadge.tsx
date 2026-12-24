// a thin strip naming the backend this device is driving, shown only when it
// has been repointed away from the same-origin default -- so a kiosk aimed at a
// different roaster is obvious at a glance rather than buried in Settings.

import { Link } from 'react-router-dom';
import { hostLabel, isSameOriginDefault, useSettings } from '../lib/settings';

export default function BackendBadge() {
	const { settings } = useSettings();
	if (isSameOriginDefault(settings.backendUrl)) return null;

	return (
		<Link
			to="/settings"
			className="block shrink-0 truncate border-b border-theme-border bg-theme-subtle px-gutter py-1 text-center text-xs text-theme-muted"
		>
			Controlling roaster at <span className="font-medium text-theme-foreground">{hostLabel(settings.backendUrl)}</span>
		</Link>
	);
}
