// top app bar. portrait shows only the wordmark (navigation lives in the bottom TabBar); landscape pulls the tabs up here, per the redesign pdfs. active route is highlighted so the operator always knows which view they're on -- this is a utility panel, not a marketing site
//
// opaque (no backdrop blur): nothing scrolls beneath it, and blur costs the
// kiosk's GPU on every frame.

import { NavLink } from 'react-router-dom';
import { useTabs } from './tabs';

export default function NavBar() {
	const tabs = useTabs();

	return (
		<header className="shrink-0 border-b border-theme-border bg-theme-nav pt-[env(safe-area-inset-top)]">
			<nav className="px-shell mx-auto flex h-[var(--nav-h)] max-w-shell items-center justify-between gap-4">
				{/* logo */}
				<NavLink
					to="/"
					className="flex h-touch items-center font-serif text-2xl font-extrabold tracking-wide text-theme-foreground"
				>
					PZY ROASTER
				</NavLink>

				{/* nav items -- landscape only */}
				<div className="hidden items-center gap-3 landscape:flex">
					{tabs.map((tab) => (
						<NavLink
							key={tab.name}
							to={tab.to}
							end={tab.end}
							className={({ isActive }) =>
								[
									'flex h-touch items-center rounded-full px-5 text-sm font-medium uppercase tracking-[0.15em] transition-colors duration-comfortable ease-quiet',
									isActive
										? 'bg-theme-elevated text-theme-foreground'
										: 'text-theme-muted hover:text-theme-foreground active:bg-theme-subtle',
								].join(' ')
							}
						>
							{tab.name}
						</NavLink>
					))}
				</div>
			</nav>
		</header>
	);
}
