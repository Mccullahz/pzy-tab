// reusable modal shell (backdrop + panel + title/close) built on Headless UI so
// focus trapping and escape-to-close come for free.
//
// the panel never outgrows the viewport: it caps at the dynamic viewport height
// (minus safe-area insets), the body scrolls, and an optional `footer` stays
// pinned below it so the primary action is always reachable -- even on a phone
// with the keyboard up. on phones it rises as a bottom sheet; from `sm` up it's
// a centred card. motion uses the shared sheet tokens.
//
// `dismissOnBackdrop={false}` for forms: a stray tap outside must not throw
// away what the operator typed. Escape and the close button still work.

import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from '@headlessui/react';
import type { ReactNode } from 'react';
import { CloseIcon } from './icons';

type ModalProps = {
	open: boolean;
	onClose: () => void;
	title: string;
	children: ReactNode;
	footer?: ReactNode;
	dismissOnBackdrop?: boolean;
};

export default function Modal({ open, onClose, title, children, footer, dismissOnBackdrop = true }: ModalProps) {
	return (
		<Dialog
			open={open}
			onClose={dismissOnBackdrop ? onClose : () => {}}
			transition
			className="relative z-50"
		>
			<DialogBackdrop
				transition
				className="fixed inset-0 bg-black/60 transition-opacity duration-sheet ease-sheet data-[closed]:opacity-0"
			/>
			<div className="fixed inset-0 overflow-y-auto">
				<div className="p-safe flex min-h-full items-end justify-center sm:items-center">
					<DialogPanel
						transition
						onKeyDown={(e) => {
							if (!dismissOnBackdrop && e.key === 'Escape') onClose();
						}}
						className={[
							'flex w-full max-w-lg flex-col rounded-design-lg border border-theme-border bg-theme-elevated shadow-2xl shadow-black/40',
							'max-h-[calc(100dvh-max(1.5rem,env(safe-area-inset-top))-max(1.5rem,env(safe-area-inset-bottom)))]',
							'transition duration-sheet ease-sheet data-[closed]:translate-y-8 data-[closed]:opacity-0 sm:data-[closed]:translate-y-4',
						].join(' ')}
					>
						<div className="flex shrink-0 items-center justify-between gap-4 py-3 pl-6 pr-3">
							<DialogTitle className="font-serif text-2xl text-theme-foreground">{title}</DialogTitle>
							<button
								type="button"
								onClick={onClose}
								aria-label="Close"
								className="inline-flex h-touch w-touch shrink-0 items-center justify-center rounded-full text-theme-muted transition-colors hover:text-theme-foreground active:bg-theme-subtle"
							>
								<CloseIcon className="h-6 w-6" />
							</button>
						</div>
						<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pb-6 pt-2">{children}</div>
						{footer && (
							<div className="shrink-0 rounded-b-design-lg border-t border-theme-border bg-theme-elevated px-6 py-3">
								{footer}
							</div>
						)}
					</DialogPanel>
				</div>
			</div>
		</Dialog>
	);
}
