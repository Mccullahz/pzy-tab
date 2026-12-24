// bottom tab bar -- the portrait navigation, per docs/redesign-port.pdf. hidden in landscape, where the tabs move into the top bar instead. thumbs live at the bottom of a hand-held tablet; that's where navigation belongs.
//
// opaque (no backdrop blur): nothing scrolls beneath it.

import { NavLink } from 'react-router-dom';
import { useTabs } from './tabs';

export default function TabBar() {
	const tabs = useTabs();

	return (
		<nav className="shrink-0 border-t border-theme-border bg-theme-nav pb-[env(safe-area-inset-bottom)] landscape:hidden">
			<div className="px-shell flex h-[var(--tabbar-h)] items-center justify-around gap-2">
				{tabs.map((tab) => (
					<NavLink
						key={tab.name}
						to={tab.to}
						end={tab.end}
						className={({ isActive }) =>
							[
								// flexes rather than a hard min-width: a synced install has a fourth tab, which must still fit across a narrow portrait screen.
								'flex h-touch min-w-0 max-w-[8.75rem] flex-1 items-center justify-center rounded-full px-2 text-xs font-medium uppercase tracking-[0.08em] transition-colors duration-comfortable ease-quiet sm:min-w-[4.75rem] sm:px-3 sm:text-sm sm:tracking-[0.15em]',
								isActive
									? 'bg-theme-elevated text-theme-foreground'
									: 'text-theme-muted active:bg-theme-subtle',
							].join(' ')
						}
					>
						{tab.name}
					</NavLink>
				))}
			</div>
		</nav>
	);
}
