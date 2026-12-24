// app shell: fixed top bar, the routed page scrolling in between, and the
// portrait-only bottom tab bar. the document itself never scrolls -- content
// scrolls inside <main>, which is what makes this feel like an app rather
// than a web page on the tablet.
//
// while a roast runs, the RunningBar (Stop, elapsed, stage, temp) is pinned in
// the shell outside <main>: under the top bar in landscape, above the tab bar in
// portrait. flex `order` moves it, so there is only ever one instance.

import type { CSSProperties } from 'react';
import { Outlet } from 'react-router-dom';
import { useRoaster } from '../hooks/useRoaster';
import NavBar from './NavBar';
import BackendBadge from './BackendBadge';
import TabBar from './TabBar';
import RunningBar from './RunningBar';
import StatusToasts from './StatusToasts';

export default function Layout() {
	const { status } = useRoaster();
	const running = status?.running ?? false;

	return (
		<div
			className="app-shell flex h-full flex-col bg-theme-page text-theme-foreground"
			style={{ '--runbar-h': running ? '4.5rem' : '0rem' } as CSSProperties}
		>
			<div className="order-1">
				<NavBar />
				<BackendBadge />
			</div>
			<div className="order-4 landscape:order-2">
				<RunningBar />
			</div>
			<main className="app-scroll order-3 flex-1 overflow-y-auto overflow-x-hidden">
				<div className="px-shell mx-auto w-full max-w-shell py-4">
					<Outlet />
				</div>
			</main>
			<div className="order-5">
				<TabBar />
			</div>
			<StatusToasts />
		</div>
	);
}
