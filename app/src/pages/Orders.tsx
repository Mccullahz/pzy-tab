// order queue. the roast floor's view of what the storefront has sent over (docs/SYNC.md). claiming an order puts it on the drum: it advances to in_progress, and the roast you start next reports roasting, then roasted, back to the store automatically.
//
// this board is read _mostly_ by design. the store owns order existence and everything after roasted (shipping, cancellation); the only thing the roaster originates here is which order it's working.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import * as api from '../lib/api';
import type { Order } from '../lib/api';
import { useSettings } from '../lib/settings';
import {
	DEFAULT_HIDDEN,
	FILTERABLE_STATUSES,
	ORDINALS,
	STATUS_LABELS,
	TONE_CHIP,
	TONE_DOT,
	TONE_EDGE,
	labelOf,
	sortOrders,
	statusOf,
	toneOf,
} from '../lib/fulfillment';
import type { SortDir, SortField, Tone } from '../lib/fulfillment';
import Modal from '../components/Modal';
import { CheckIcon, FilterIcon, SortAscIcon, SortDescIcon } from '../components/icons';

const POLL_MS = 5000;

// the status filter lives in the URL (?hide=shipped,delivered) so it survives
// navigating away and reloading the kiosk. no param means the default set; an
// empty one means nothing is hidden.
function parseHidden(raw: string | null): string[] {
	if (raw === null) return DEFAULT_HIDDEN;
	return raw.split(',').filter((s) => FILTERABLE_STATUSES.includes(s));
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

const pillBtn =
	'inline-flex min-h-[3rem] items-center justify-center gap-2 rounded-full border px-5 py-2 text-sm uppercase tracking-[0.15em] transition-colors active:bg-theme-foreground/10 disabled:opacity-50 disabled:active:bg-transparent';

export default function Orders() {
	const { settings } = useSettings();
	const navigate = useNavigate();
	const url = settings.backendUrl;

	const [orders, setOrders] = useState<Order[]>([]);
	const [activeId, setActiveId] = useState('');
	const [loaded, setLoaded] = useState(false);
	// `error` tracks the poll and clears itself when the roaster answers again; `actionError` is the outcome of something the operator did, and stays until dismissed or the next action.
	const [error, setError] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [busy, setBusy] = useState<string | null>(null);
	const [confirmRelease, setConfirmRelease] = useState(false);

	// board controls. `hidden` is the set of statuses filtered OUT, so the default (ship-and-beyond) needs no special casing on first render.
	const [params, setParams] = useSearchParams();
	const hidden = useMemo(() => parseHidden(params.get('hide')), [params]);
	const setHidden = (next: string[]) =>
		setParams(
			(prev) => {
				const p = new URLSearchParams(prev);
				if (sameSet(next, DEFAULT_HIDDEN)) p.delete('hide');
				else p.set('hide', next.join(','));
				return p;
			},
			{ replace: true },
		);
	const [sortField, setSortField] = useState<SortField>('status');
	const [sortDir, setSortDir] = useState<SortDir>('asc');
	const [filterOpen, setFilterOpen] = useState(false);

	const applyBoard = useCallback((board: api.OrderBoard) => {
		setOrders(board?.orders ?? []);
		setActiveId(board?.active_order_id ?? '');
	}, []);

	const refresh = useCallback(async () => {
		try {
			applyBoard(await api.getOrders(url));
			setError(null);
		} catch {
			setError('Could not reach the roaster.');
		} finally {
			setLoaded(true);
		}
	}, [url, applyBoard]);

	// the store pushes on its own schedule, so poll rather than wait for the operator to navigate back.
	useEffect(() => {
		refresh();
		const id = setInterval(refresh, POLL_MS);
		return () => clearInterval(id);
	}, [refresh]);

	const claim = async (orderId: string) => {
		setBusy(orderId);
		setActionError(null);
		try {
			applyBoard(await api.selectOrder(url, orderId));
		} catch (e) {
			await refresh();
			setActionError(
				e instanceof api.ApiError && e.status === 401
					? e.message
					: `Could not claim ${orderId}. It may have moved on; the board has been refreshed.`,
			);
		} finally {
			setBusy(null);
		}
	};

	const release = async () => {
		setConfirmRelease(false);
		setBusy(activeId);
		setActionError(null);
		try {
			applyBoard(await api.selectOrder(url, ''));
		} catch (e) {
			setActionError(
				api.errorMessage(e, `Could not release ${activeId}. Check the connection and try again.`),
			);
			await refresh();
		} finally {
			setBusy(null);
		}
	};

	const active = orders.find((o) => o.order_id === activeId);

	const visible = useMemo(() => {
		// the claimed order always shows, whatever the filter says -- hiding what's on the drum would be actively misleading.
		const kept = orders.filter((o) => o.order_id === activeId || !hidden.includes(statusOf(o)));
		return sortOrders(kept, sortField, sortDir);
	}, [orders, hidden, sortField, sortDir, activeId]);

	const hiddenCount = orders.length - visible.length;

	return (
		<div className="flex flex-col gap-6">
			<div className="flex flex-wrap items-start justify-between gap-4">
				<div>
					<h1 className="font-serif text-3xl text-theme-foreground">Orders</h1>
					<p className="mt-1 text-sm text-theme-muted">
						Sent over from the storefront. Claim one to put it on the drum.
					</p>
				</div>
			</div>

			<BoardControls
				hiddenCount={hiddenCount}
				filterActive={hidden.length > 0}
				onOpenFilter={() => setFilterOpen(true)}
				sortField={sortField}
				sortDir={sortDir}
				onSortField={setSortField}
				onToggleDir={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
			/>

			{error && <p className="text-sm text-theme-accent">{error}</p>}

			{actionError && (
				<div className="flex flex-wrap items-center justify-between gap-3 rounded-design border border-theme-accent/60 bg-theme-accent/10 px-4 py-2">
					<p className="text-sm text-theme-foreground">{actionError}</p>
					<button
						type="button"
						onClick={() => setActionError(null)}
						className={`${pillBtn} border-theme-border text-theme-muted hover:text-theme-foreground`}
					>
						Dismiss
					</button>
				</div>
			)}

			{active && (
				<div className="rounded-design-lg border border-theme-accent bg-theme-subtle p-5 shadow-xl shadow-black/10">
					<div className="flex flex-wrap items-center justify-between gap-3">
						<div>
							<div className="text-xs uppercase tracking-[0.2em] text-theme-muted">On the drum</div>
							<div className="mt-1 font-serif text-2xl text-theme-foreground">{active.order_id}</div>
						</div>
						<div className="flex flex-wrap items-center gap-3">
							<button
								type="button"
								onClick={() => setConfirmRelease(true)}
								disabled={busy !== null}
								className={`${pillBtn} border-theme-border text-theme-muted hover:border-theme-accent hover:text-theme-foreground`}
							>
								{busy === activeId ? 'Releasing…' : 'Release'}
							</button>
							<button
								type="button"
								onClick={() => navigate('/')}
								className="min-h-[3rem] rounded-full bg-theme-accent px-5 py-2 text-sm uppercase tracking-[0.15em] text-theme-accent-fg transition-transform hover:scale-[1.02] active:scale-[0.97] active:brightness-90"
							>
								Go to Control
							</button>
						</div>
					</div>
					<p className="mt-3 text-sm text-theme-muted">
						Start → <span className="text-theme-foreground">Roasting</span>. Program finishes →{' '}
						<span className="text-theme-foreground">Roasted</span>. Manual stop reports nothing.
					</p>
				</div>
			)}

			<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
				{visible.map((o) => (
					<OrderCard
						key={o.order_id}
						order={o}
						isActive={o.order_id === activeId}
						busy={busy === o.order_id}
						hasActive={activeId !== ''}
						onClaim={() => claim(o.order_id)}
					/>
				))}
			</div>

			{!loaded && <p className="text-sm text-theme-muted">Loading orders…</p>}

			{loaded && visible.length === 0 && !error && (
				<p className="text-sm text-theme-muted">
					{orders.length === 0
						? 'No orders on the board. They arrive as the storefront sends them.'
						: `Nothing matches this filter — ${orders.length} order${orders.length === 1 ? '' : 's'} hidden.`}
				</p>
			)}

			<FilterModal
				open={filterOpen}
				onClose={() => setFilterOpen(false)}
				hidden={hidden}
				counts={countByStatus(orders)}
				onToggle={(status) =>
					setHidden(hidden.includes(status) ? hidden.filter((s) => s !== status) : [...hidden, status])
				}
				onShowAll={() => setHidden([])}
				onReset={() => setHidden(DEFAULT_HIDDEN)}
			/>

			<Modal
				open={confirmRelease}
				onClose={() => setConfirmRelease(false)}
				title="Release this order?"
				footer={
					<div className="flex justify-between gap-3">
						<button
							type="button"
							onClick={() => setConfirmRelease(false)}
							className={`${pillBtn} border-theme-border text-theme-foreground hover:border-theme-accent`}
						>
							Keep it
						</button>
						<button
							type="button"
							onClick={release}
							className="min-h-[3rem] rounded-full bg-theme-status-warn px-5 py-2 text-sm uppercase tracking-[0.15em] text-theme-page transition-transform active:scale-[0.97] active:brightness-90"
						>
							Release
						</button>
					</div>
				}
			>
				<p className="text-sm text-theme-foreground">
					<span className="font-medium">{activeId}</span> comes off the drum and goes back on the board. Its
					status doesn’t change, and the next roast won’t report against it.
				</p>
			</Modal>
		</div>
	);
}

// BoardControls holds the filter + sort affordances: a wrapping row of pill buttons rather than a menu, so it stays one tap deep and survives a narrow portrait screen. every target clears 3rem.
function BoardControls({
	hiddenCount,
	filterActive,
	onOpenFilter,
	sortField,
	sortDir,
	onSortField,
	onToggleDir,
}: {
	hiddenCount: number;
	filterActive: boolean;
	onOpenFilter: () => void;
	sortField: SortField;
	sortDir: SortDir;
	onSortField: (f: SortField) => void;
	onToggleDir: () => void;
}) {
	const DirIcon = sortDir === 'asc' ? SortAscIcon : SortDescIcon;

	return (
		<div className="flex flex-wrap items-center gap-3">
			<button
				type="button"
				onClick={onOpenFilter}
				className={[
					'inline-flex min-h-[3rem] items-center gap-2 rounded-full border px-5 py-2 text-sm uppercase tracking-[0.15em] transition-colors active:bg-theme-foreground/10',
					filterActive
						? 'border-theme-accent text-theme-foreground'
						: 'border-theme-border text-theme-muted hover:text-theme-foreground',
				].join(' ')}
			>
				<FilterIcon className="h-5 w-5" />
				Filter
				{hiddenCount > 0 && (
					<span className="rounded-full bg-theme-accent px-2 py-0.5 text-xs tracking-normal text-theme-accent-fg">
						{hiddenCount}
					</span>
				)}
			</button>

			<div role="group" aria-label="Sort by" className="inline-flex items-center gap-1 rounded-full border border-theme-border p-1">
				{(
					[
						['status', 'Status'],
						['placed', 'Date'],
					] as [SortField, string][]
				).map(([value, label]) => (
					<button
						key={value}
						type="button"
						onClick={() => onSortField(value)}
						className={[
							'min-h-[3rem] min-w-[4.5rem] rounded-full px-4 text-sm transition-colors',
							value === sortField
								? 'bg-theme-accent text-theme-accent-fg active:brightness-90'
								: 'text-theme-muted hover:text-theme-foreground active:bg-theme-foreground/10',
						].join(' ')}
					>
						{label}
					</button>
				))}
			</div>

			{/* direction is its own control, spaced off the field toggle, with its state written out rather than left to a tooltip */}
			<button
				type="button"
				onClick={onToggleDir}
				aria-label={`Sorted ${sortDir === 'asc' ? 'ascending' : 'descending'}. Tap to reverse.`}
				className="inline-flex min-h-[3rem] items-center gap-2 rounded-full border border-theme-border px-4 text-sm text-theme-muted transition-colors hover:text-theme-foreground active:bg-theme-foreground/10"
			>
				<DirIcon className="h-5 w-5" />
				{sortDir === 'asc' ? 'Asc' : 'Desc'}
			</button>
		</div>
	);
}

// the filter lives in a dialog rather than an inline chip row: eight statuses would wrap into a wall on a portrait tablet, and a sheet gives each one a proper thumb-sized target.
function FilterModal({
	open,
	onClose,
	hidden,
	counts,
	onToggle,
	onShowAll,
	onReset,
}: {
	open: boolean;
	onClose: () => void;
	hidden: string[];
	counts: Record<string, number>;
	onToggle: (status: string) => void;
	onShowAll: () => void;
	onReset: () => void;
}) {
	return (
		<Modal
			open={open}
			onClose={onClose}
			title="Filter by status"
			footer={
				<div className="flex gap-3">
					<button
						type="button"
						onClick={onShowAll}
						className={`${pillBtn} flex-1 border-theme-border text-theme-foreground hover:border-theme-accent`}
					>
						Show all
					</button>
					<button
						type="button"
						onClick={onReset}
						className={`${pillBtn} flex-1 border-theme-border text-theme-muted hover:text-theme-foreground`}
					>
						Reset
					</button>
				</div>
			}
		>
			<div className="flex flex-col gap-2">
				{FILTERABLE_STATUSES.map((status) => {
					const shown = !hidden.includes(status);
					const tone = toneForStatus(status);
					return (
						<button
							key={status}
							type="button"
							onClick={() => onToggle(status)}
							aria-pressed={shown}
							className={[
								'flex min-h-[3.5rem] items-center justify-between gap-3 rounded-design border px-4 py-3 text-left transition-colors active:bg-theme-foreground/10',
								shown ? 'border-theme-border bg-theme-subtle' : 'border-theme-border/50 opacity-50',
							].join(' ')}
						>
							<span className="flex items-center gap-3">
								<span className={['h-2.5 w-2.5 rounded-full', TONE_DOT[tone]].join(' ')} />
								<span className="text-theme-foreground">{STATUS_LABELS[status] ?? status}</span>
								<span className="text-xs text-theme-muted">{counts[status] ?? 0}</span>
							</span>
							<span
								className={[
									'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border',
									shown
										? 'border-theme-accent bg-theme-accent text-theme-accent-fg'
										: 'border-theme-border text-transparent',
								].join(' ')}
							>
								<CheckIcon className="h-4 w-4" />
							</span>
						</button>
					);
				})}
			</div>
		</Modal>
	);
}

function OrderCard({
	order,
	isActive,
	busy,
	hasActive,
	onClaim,
}: {
	order: Order;
	isActive: boolean;
	busy: boolean;
	hasActive: boolean;
	onClaim: () => void;
}) {
	// only unclaimed, un-held, live orders that haven't been roasted yet can go on the drum. the ladder would reject anything else anyway (§4.3); this just avoids offering a button that can't work.
	const claimable =
		!isActive && !order.held && !order.terminal && order.fulfillment_ordinal < ORDINALS.roasting;
	const tone = toneOf(order);

	return (
		<div
			className={[
				'flex flex-col gap-4 rounded-design-lg border border-l-4 bg-theme-subtle p-5 shadow-xl shadow-black/10',
				isActive ? 'border-theme-accent' : 'border-theme-border',
				// the left edge carries the same colour as the chip, so status reads from across the room without hunting for the label.
				TONE_EDGE[tone],
				order.terminal ? 'opacity-60' : '',
			].join(' ')}
		>
			<div className="flex items-start justify-between gap-3">
				<h2 className="font-serif text-xl text-theme-foreground">{order.order_id}</h2>
				{isActive && (
					<span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-theme-accent px-2 py-0.5 text-xs uppercase tracking-[0.15em] text-theme-accent">
						<CheckIcon className="h-3.5 w-3.5" /> On drum
					</span>
				)}
			</div>

			<div className="flex flex-wrap items-center gap-2">
				<StatusChip order={order} />
				{order.held && (
					<span className="rounded-full border border-theme-status-warn/50 px-2 py-0.5 text-xs uppercase tracking-[0.15em] text-theme-status-warn">
						Held{order.hold_reason ? `: ${order.hold_reason}` : ''}
					</span>
				)}
				{order.placed_at && <span className="text-xs text-theme-muted">{formatPlaced(order.placed_at)}</span>}
			</div>

			{order.items && order.items.length > 0 && (
				<ul className="flex flex-col gap-1 text-sm text-theme-foreground">
					{order.items.map((item, i) => (
						<li key={item.product_id ?? i} className="flex justify-between gap-3">
							<span>
								{item.quantity ? `${item.quantity} × ` : ''}
								{item.name ?? 'Unnamed item'}
							</span>
							{item.net_weight_grams != null && (
								<span className="shrink-0 text-theme-muted">{item.net_weight_grams} g</span>
							)}
						</li>
					))}
				</ul>
			)}

			{order.total_weight_grams != null && (
				<div className="text-xs uppercase tracking-[0.15em] text-theme-muted">
					Total {formatWeight(order.total_weight_grams)}
				</div>
			)}

			{order.tracking_number && (
				<div className="text-xs text-theme-muted">
					{order.carrier ?? 'Shipment'} · {order.tracking_number}
				</div>
			)}

			<div className="mt-auto">
				{claimable ? (
					<div className="flex flex-col gap-2">
						<button
							type="button"
							onClick={onClaim}
							disabled={busy || hasActive}
							className={`${pillBtn} w-full border-theme-border text-theme-foreground hover:border-theme-accent`}
						>
							{busy ? 'Claiming…' : 'Claim'}
						</button>
						{hasActive && <p className="text-xs text-theme-muted">Release the order on the drum first.</p>}
					</div>
				) : (
					<p className="text-xs text-theme-muted">{whyNotClaimable(order, isActive)}</p>
				)}
			</div>
		</div>
	);
}

function StatusChip({ order }: { order: Order }) {
	const tone = toneOf(order);
	// only a live roast pulses. a static dot everywhere else keeps the motion meaningful rather than decorative.
	const live = order.fulfillment_status === 'roasting' && !order.terminal && !order.held;

	return (
		<span
			className={[
				'inline-flex items-center gap-2 rounded-full border px-2.5 py-0.5 text-xs uppercase tracking-[0.15em]',
				TONE_CHIP[tone],
			].join(' ')}
		>
			<span className={['h-2 w-2 rounded-full', TONE_DOT[tone], live ? 'animate-pulse' : ''].join(' ')} />
			{labelOf(order)}
		</span>
	);
}

// the filter list styles a bare status string, which has no held/terminal overlay to consider -- unlike toneOf, which reads a whole order.
function toneForStatus(status: string): Tone {
	const terminal = status === 'canceled' || status === 'refunded' ? status : undefined;
	return toneOf({
		order_id: '',
		fulfillment_status: status,
		fulfillment_ordinal: ORDINALS[status] ?? 0,
		held: false,
		terminal,
	});
}

function countByStatus(orders: Order[]): Record<string, number> {
	const counts: Record<string, number> = {};
	for (const o of orders) {
		const key = statusOf(o);
		counts[key] = (counts[key] ?? 0) + 1;
	}
	return counts;
}

function whyNotClaimable(order: Order, isActive: boolean): string {
	if (isActive) return 'Claimed by this roaster.';
	if (order.terminal) return `Order was ${order.terminal} by the store.`;
	if (order.held) return 'On hold. The store has to lift it before this can be roasted.';
	if (order.fulfillment_ordinal >= ORDINALS.roasted) return 'Roasted. Waiting on the store to ship.';
	return 'Being roasted elsewhere.';
}

function formatPlaced(iso: string): string {
	const t = Date.parse(iso);
	if (Number.isNaN(t)) return '';
	return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatWeight(grams: number): string {
	return grams >= 1000 ? `${(grams / 1000).toFixed(2)} kg` : `${grams} g`;
}
