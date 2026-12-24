import { Routes, Route } from 'react-router-dom';

import { SettingsProvider } from './lib/settings';
import RoasterProvider from './components/RoasterProvider';
import CapabilitiesProvider from './components/CapabilitiesProvider';
import Layout from './components/Layout';
import Control from './pages/Control';
import Orders from './pages/Orders';
import Profiles from './pages/Profiles';
import ProfileEditor from './pages/ProfileEditor';
import Settings from './pages/Settings';

export default function App() {
	return (
		<SettingsProvider>
			<CapabilitiesProvider>
				{/* one /status poll loop for the whole app; every route reads it */}
				<RoasterProvider>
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
				</RoasterProvider>
			</CapabilitiesProvider>
		</SettingsProvider>
	);
}
