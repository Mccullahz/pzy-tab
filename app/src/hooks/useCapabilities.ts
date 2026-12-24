// what this particular roaster deployment can do. sync is off by default, so
// the Orders queue only exists on installs paired with a storefront -- rather
// than showing a dead tab everywhere, we ask the backend and hide it.
//
// fetched once app-wide by CapabilitiesProvider (not once per NavBar/TabBar),
// retried with backoff while the roaster is still booting, and re-checked
// periodically so a newly paired install grows its Orders tab without a reload.

import { createContext, useContext } from 'react';
import type * as api from '../lib/api';

// assume off until told otherwise: a backend we can't reach shouldn't flash a
// tab that then disappears.
export const DEFAULT_CAPABILITIES: api.Capabilities = { sync_enabled: false };

export const CapabilitiesContext = createContext<api.Capabilities>(DEFAULT_CAPABILITIES);

export function useCapabilities(): api.Capabilities {
	return useContext(CapabilitiesContext);
}
