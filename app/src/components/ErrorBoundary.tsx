// last line of defence for the UI: if rendering throws anywhere in the routed
// app, show a plain fallback instead of a blank screen -- and keep an emergency
// STOP that talks to the roaster directly, because a crashed control panel must
// never leave the operator without a way to stop the drum.

import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import CrashScreen from './CrashScreen';

type Props = { children: ReactNode };
type State = { error: Error | null };

export default class ErrorBoundary extends Component<Props, State> {
	state: State = { error: null };

	static getDerivedStateFromError(error: Error): State {
		return { error };
	}

	componentDidCatch(error: Error, info: ErrorInfo) {
		console.error('UI crashed', error, info.componentStack);
	}

	render() {
		return this.state.error ? <CrashScreen error={this.state.error} /> : this.props.children;
	}
}
