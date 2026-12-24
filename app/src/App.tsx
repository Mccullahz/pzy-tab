import { Routes, Route } from 'react-router-dom';

import { SettingsProvider } from './lib/SettingsProvider';
import ErrorBoundary from './components/ErrorBoundary';
import Layout from './components/Layout';
import Control from './pages/Control';
import Orders from './pages/Orders';
import Profiles from './pages/Profiles';
import ProfileEditor from './pages/ProfileEditor';
import Settings from './pages/Settings';

export default function App() {
	return (
		<SettingsProvider>
			{/* a render crash anywhere below falls back to a screen that still
			    offers an emergency STOP (components/ErrorBoundary.tsx). */}
			<ErrorBoundary>
				<Routes>
					<Route element={<Layout />}>
						<Route path="/" element={<Control />} />
						<Route path="/orders" element={<Orders />} />
						<Route path="/profiles" element={<Profiles />} />
						<Route path="/profiles/new" element={<ProfileEditor />} />
						<Route path="/profiles/:name/edit" element={<ProfileEditor />} />
						<Route path="/settings" element={<Settings />} />
					</Route>
				</Routes>
			</ErrorBoundary>
		</SettingsProvider>
	);
}
