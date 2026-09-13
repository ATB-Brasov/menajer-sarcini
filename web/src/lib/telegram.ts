import { browser } from '$app/environment';

interface ThemeParams {
	bg_color?: string;
	text_color?: string;
	hint_color?: string;
	link_color?: string;
	button_color?: string;
	button_text_color?: string;
	secondary_bg_color?: string;
	header_bg_color?: string;
	accent_text_color?: string;
	section_bg_color?: string;
	section_header_text_color?: string;
	separator_color?: string;
}

interface TelegramWebApp {
	ready(): void;
	expand(): void;
	initData: string;
	initDataUnsafe?: { start_param?: string };
	themeParams: ThemeParams;
	colorScheme: 'light' | 'dark';
	onEvent(event: string, cb: () => void): void;
	offEvent(event: string, cb: () => void): void;
	setHeaderColor(color: string): void;
	setBackgroundColor(color: string): void;
	/** Viewport metrics; contentSafeArea exists on Bot API 8.0+ clients. */
	viewportStableHeight?: number;
	contentSafeAreaInset?: { top: number; bottom: number; left: number; right: number };
	MainButton: {
		text: string;
		show(): void;
		hide(): void;
		onClick(cb: () => void): void;
		offClick(cb: () => void): void;
		showProgress(): void;
		hideProgress(): void;
	};
	HapticFeedback: {
		impactOccurred(style: 'light' | 'medium' | 'heavy'): void;
		notificationOccurred(type: 'error' | 'success' | 'warning'): void;
	};
}

declare global {
	interface Window {
		Telegram?: { WebApp?: TelegramWebApp };
		/** Set by the inline boot script in app.html once the theme is applied. */
		__tgThemeBoot?: () => void;
	}
}

export function getWebApp(): TelegramWebApp | null {
	if (!browser) return null;
	return window.Telegram?.WebApp ?? null;
}

/**
 * Publishes Telegram's theme as CSS custom properties so the UI follows
 * the client theme (light/dark and custom color themes alike).
 */
function applyTheme(): void {
	const wa = getWebApp();
	if (!wa) return;

	const t = wa.themeParams;
	const root = document.documentElement;
	const set = (name: string, value?: string) => {
		if (value) root.style.setProperty(name, value);
	};

	set('--tg-bg', t.bg_color ?? t.secondary_bg_color);
	set('--tg-secondary-bg', t.secondary_bg_color ?? t.bg_color);
	set('--tg-section-bg', t.section_bg_color ?? t.bg_color);
	set('--tg-text', t.text_color);
	set('--tg-hint', t.hint_color);
	set('--tg-link', t.link_color ?? t.accent_text_color ?? t.button_color);
	set('--tg-accent', t.accent_text_color ?? t.button_color);
	set('--tg-button', t.button_color);
	set('--tg-button-text', t.button_text_color);
	set('--tg-header-bg', t.header_bg_color ?? t.secondary_bg_color);
	set('--tg-separator', t.separator_color ?? t.hint_color);
	set('--tg-section-header-text', t.section_header_text_color ?? t.hint_color);

	root.style.colorScheme = wa.colorScheme;

	// Match the app background to the chat theme, avoiding white flashes
	try {
		if (t.bg_color) {
			wa.setBackgroundColor(t.bg_color);
			wa.setHeaderColor(t.header_bg_color ?? 'bg_color');
		}
	} catch {
		// older clients: ignore
	}
}

/**
 * Publishes the bottom inset Telegram reserves for its own chrome (main
 * button area / home indicator) as a CSS variable, so fixed bottom bars
 * never overlap it. Falls back to viewportStableHeight math on older
 * clients without contentSafeAreaInset.
 */
function applySafeArea(): void {
	const wa = getWebApp();
	if (!wa) return;
	const root = document.documentElement;
	const contentBottom = wa.contentSafeAreaInset?.bottom ?? 0;
	const stable = wa.viewportStableHeight;
	const viewport = window.visualViewport?.height ?? window.innerHeight;
	// On old clients the stable viewport is shorter than the window when the
	// bottom chrome is shown; the difference is the reserved area.
	const legacy = stable !== undefined ? Math.max(0, viewport - stable) : 0;
	root.style.setProperty('--tg-bottom-inset', `${Math.max(contentBottom, legacy)}px`);
}

/** Must be called once on app start inside Telegram. */
export function initTelegram(): void {
	const wa = getWebApp();
	if (!wa) return;

	wa.ready();
	wa.expand();

	applySafeArea();
	const onViewportChange = () => applySafeArea();
	wa.onEvent('viewportChanged', onViewportChange);
	wa.onEvent('contentSafeAreaChanged', onViewportChange);
	window.addEventListener('beforeunload', () => {
		wa.offEvent('viewportChanged', onViewportChange);
		wa.offEvent('contentSafeAreaChanged', onViewportChange);
	});

	// The inline boot script in app.html already applied the theme before the
	// first paint and listens for themeChanged — skip the duplicate work.
	if (window.__tgThemeBoot) return;

	applyTheme();

	const handler = () => applyTheme();
	wa.onEvent('themeChanged', handler);
	window.addEventListener('beforeunload', () => wa.offEvent('themeChanged', handler));
}

/** Raw initData for the `Authorization: tma` header ('' outside Telegram). */
export function getInitData(): string {
	return getWebApp()?.initData ?? '';
}

/**
 * start_param from a Mini App direct link (t.me/<bot>/<app>?startapp=...),
 * e.g. 'task-5' (view) or 'edit-5' (edit form) when opened from a task
 * button in a group.
 */
export function getStartParam(): string | null {
	return getWebApp()?.initDataUnsafe?.start_param ?? null;
}

export function haptic(type: 'success' | 'error' | 'warning' = 'success'): void {
	getWebApp()?.HapticFeedback.notificationOccurred(type);
}

export interface WidgetUser {
	id: number;
	first_name?: string;
	last_name?: string;
	username?: string;
	photo_url?: string;
	auth_date: number;
	hash: string;
}

/**
 * Mounts the Telegram Login Widget (an iframe injected via script tag, which
 * posts a signed `telegram-login-<bot>` CustomEvent). Returns a cleanup fn.
 */
export function mountTelegramWidget(
	container: HTMLElement,
	botUser: string,
	onAuth: (user: WidgetUser) => void
): () => void {
	const name = `telegram-login-${botUser}`;
	const listener = (e: Event) => onAuth((e as CustomEvent<WidgetUser>).detail as WidgetUser);

	const script = document.createElement('script');
	script.async = true;
	script.src = `https://telegram.org/js/telegram-widget.js?22`;
	script.setAttribute('data-telegram-login', botUser);
	script.setAttribute('data-size', 'large');
	script.setAttribute('data-radius', '8');
	script.setAttribute('data-request-access', 'write');
	const global = window as unknown as Record<string, unknown>;
	global[`onTelegramLogin_${botUser}`] = onAuth;
	script.setAttribute('data-onauth', `onTelegramLogin_${botUser}(user)`);

	window.addEventListener(name, listener);
	container.appendChild(script);

	return () => {
		window.removeEventListener(name, listener);
		delete global[`onTelegramLogin_${botUser}`];
		script.remove();
	};
}

export function mainButton(text: string, onClick: () => void): { remove: () => void } | null {
	const wa = getWebApp();
	if (!wa) return null;
	wa.MainButton.text = text;
	wa.MainButton.onClick(onClick);
	wa.MainButton.show();
	return { remove: () => wa.MainButton.offClick(onClick) };
}
