import { read } from '$app/server';
import { env } from 'cloudflare:workers';
import { render as renderComponent } from 'svelte/server';
import { type ImageSource, render } from 'takumi-js';
import { collectCodepoints, container, type FontSubset, googleFonts, image, type Node, text } from 'takumi-js/helpers';
import CalendarDays from '@lucide/svelte/icons/calendar-days';
import CircleEuro from '@lucide/svelte/icons/circle-euro';
import Flame from '@lucide/svelte/icons/flame';
import Gem from '@lucide/svelte/icons/gem';
import Heart from '@lucide/svelte/icons/heart';
import Layers from '@lucide/svelte/icons/layers';
import LayoutGrid from '@lucide/svelte/icons/layout-grid';
import Library from '@lucide/svelte/icons/library';
import Lock from '@lucide/svelte/icons/lock';
import Paintbrush from '@lucide/svelte/icons/paintbrush';
import PawPrint from '@lucide/svelte/icons/paw-print';
import Sparkles from '@lucide/svelte/icons/sparkles';
import Users from '@lucide/svelte/icons/users';
import Flag from '#components/Flag.svelte';
import appCss from '#src/app.css?raw';
import watermarkUrl from '#src/assets/og-watermark.png';
import logoUrl from '#src/assets/pokecards-collector.png';
import clashBold from '#src/fonts/ClashDisplay-Bold.ttf';
import clashMedium from '#src/fonts/ClashDisplay-Medium.ttf';
import clashSemibold from '#src/fonts/ClashDisplay-Semibold.ttf';
import colorsCss from '#src/styles/colors.css?raw';
import { BASE_URL, CARDTRADER_IMAGES, POKEMONS_COUNT, SITE_NAME } from '#src/constants.ts';
import { type ImageQuality, processCardImage } from '#helpers/card-images.ts';
import { cardPrice, formatCardNumber, setCardCount, setValues } from '#helpers/card-utils.ts';
import { CATALOGUES, type Language, LANGUAGES } from '#helpers/catalogues.ts';
import { formatEuros } from '#helpers/format.ts';
import { formatOgEuros, OG_HEIGHT, OG_WIDTH, type OgPage, ogPrice, type OgTarget, type OgUserKind } from '#helpers/og-image.ts';
import { ownedTotals } from '#helpers/owned-cards.ts';
import { RARITY_SYMBOLS, type RarityTone } from '#helpers/rarity-symbols.ts';
import { SET_IMAGE_DIR } from '#helpers/set-images.ts';
import { countCards, getCardPageByCode, getCards, getCatalogue, getOwnedCards, getPrices, getSets } from '#helpers/catalogue-data.ts';
import { RARITY_SHAPES, TYPE_SYMBOLS } from '#helpers/tcg-symbols.ts';
import { getProfileByUsername } from '#lib/services/profiles.ts';
import { supabase } from '#lib/supabase.ts';
import type { Card, PriceData } from '#lib/types.js';

/**
 * Share previews are seen ~500px wide in Discord, X or iMessage, so every image is one focal point at sizes that survive a 2.4x
 * shrink: a 72-96px title, one gold hero number, at most three 32px facts drawn as icon + text, and the scan or three cards on the
 * right. The site shows through its details only: Clash Display, the `@theme` gold and grays, the logo watermark of the root layout,
 * and the real flag, rarity, energy and set symbols.
 */

/** The `@theme` colors of `app.css` and the energy colors of `colors.css`, read from the files so the images follow a palette change. */
const COLORS: Record<string, string> = Object.fromEntries(
	[...`${appCss}\n${colorsCss}`.matchAll(/--(?:color-)?([\w-]+):\s*(#[\da-f]{6})\b/gi)].map(([, name, value]) => [name, value]),
);
const color = (name: string): string => COLORS[name] ?? COLORS.colorless;

/** Tailwind's own v4 shades `RARITY_TONES` and the Card.dle tiles use, which `@theme` does not redeclare. */
const GREEN_600 = '#00a63e';
const RED_600 = '#e7000b';
const RARITY_FILLS: Record<RarityTone, string> = { gold: color('gold-400'), ink: color('gray-200'), pink: '#fb64b6', silver: '#cad5e2' };

/** TCGdex scans are 600x825. */
const CARD_RATIO = 825 / 600;
const LEFT = 64;

const FONT_FAMILIES = ['Clash Display', 'Noto Sans JP'];

/** Keyed, so the renderer registers each face once per isolate and never calls `data` again. */
const CLASH_FONTS = ([[500, clashMedium], [600, clashSemibold], [700, clashBold]] as const).map(([weight, url]) => ({
	data: () => read(url).arrayBuffer(),
	key: `clash-${weight}`,
	name: 'Clash Display',
	weight,
}));

let fallbackFonts: Promise<FontSubset[]> | undefined;

/** Google Fonts and the scan downloads each give up after this long, so a slow host cannot hold every render. */
const FONT_TIMEOUT_MS = 5000;
const IMAGE_TIMEOUT_MS = 5000;

/** What one render collects while its layout is built: the scans it fetched itself, and whether every image it needs arrived. */
interface RenderState {
	complete: boolean;
	/** A scan or logo the renderer asked for answered 4xx: the image is complete without it, but the file may arrive later. */
	missing: boolean;
	/** A card image drawn as the plate because the card has no scan of its own: the route renders it again as soon as the card has one. */
	scanless: boolean;
	sources: ImageSource[];
}

/**
 * The codepoints Clash Display draws, read from the cmap of its Medium, Semibold and Bold TTFs (identical in the three): hex ranges, a lone
 * value being a range of one. Regenerate it if the font files change.
 */
const CLASH_RANGES = 'd,20-5f,61-7e,a0-a3,a5-a7,a9-ab,ad-ae,b0-b3,b6-b7,b9-137,139-148,14a-17e,192,1fc-1ff,218-21b,237,300-304,306-308,30a-30c,312,326-328,335,337-338,1e80-1e85,1ebc-1ebd,1ef2-1ef3,1ef8-1ef9,2013-2014,2018-201a,201c-201e,2020-2022,2026,2030,2039-203a,2044,2070,2074,20ac,20b9,2122,2212,2248,2260,2264-2265,fb00-fb04'
	.split(',')
	.map((range): [number, number] => {
		const [from, to = from] = range.split('-').map(hex => Number.parseInt(hex, 16));
		return [from, to];
	});

const inRanges = (codepoint: number, ranges: [number, number][]) => ranges.some(([from, to]) => codepoint >= from && codepoint <= to);

/**
 * Clash Display only covers Latin, so Japanese names and symbols such as ♀ or ☆ fall back to Noto Sans JP. A render whose text Clash Display
 * draws entirely never calls this, which skips the Google Fonts CSS read (~38 ms on a cold isolate). The CSS is read once per isolate and
 * lists ~120 `unicode-range` subsets, of which a render downloads only those its text uses. A failed or timed out read renders without the
 * fallback, which flags a render that needs it as incomplete since a Japanese name would be stored without its glyphs, and retries next time.
 */
function notoFonts(): Promise<FontSubset[]> {
	return fallbackFonts ??= googleFonts({ families: [{ name: 'Noto Sans JP', weight: 700 }], timeout: FONT_TIMEOUT_MS }).catch((error: unknown) => {
		console.error('OG fallback font unavailable:', error);
		fallbackFonts = undefined;
		return [];
	});
}

/** A Vite asset's `src` is a site-relative URL the renderer cannot fetch: its bytes are handed over under that same `src`, read once per isolate. */
function assetSource(src: string) {
	let bytes: Promise<ArrayBuffer> | undefined;
	return {
		cache: 'auto' as const,
		/** A failed read is dropped, like `notoFonts`, so one bad read never breaks every later render of the isolate. */
		data: () => bytes ??= read(src).arrayBuffer().catch((error: unknown) => {
			bytes = undefined;
			throw error;
		}),
		src,
	};
}

const logoSource = assetSource(logoUrl);
const watermarkSource = assetSource(watermarkUrl);

const MIRRORED_PREFIX = `${BASE_URL}/${SET_IMAGE_DIR}/`;

/**
 * The renderer only fetches absolute URLs, so a mirrored logo (`/set-images/...`) is given on the site origin, and `fetchImage` reads it from the
 * assets binding instead of the Worker requesting its own public URL. Without the binding (dev) the plain `fetch` still tries that URL.
 */
const absoluteImage = (src: string) => src.startsWith('/') ? new URL(src, BASE_URL).href : src;

const formatCount = (value: number) => value.toLocaleString('en-US');

/** Clash Display Bold runs ~0.62em per character (measured on "Archéduc-ex"), ~0.8em per capital ("30th CELEBRATION" overflowed at 0.62), a CJK glyph a full em. */
const ems = (value: string) => [...value].reduce((sum, char) => sum + (char.codePointAt(0)! >= 0x2e80 ? 1 : /[A-Z]/.test(char) ? 0.8 : 0.62), 0);

/** A component's SVG as an image: Svelte's hydration comments go, and the namespace inline markup omits is added for a standalone file. */
function svg(markup: string, width: number, height = width): Node {
	const clean = markup.replace(/<!--[\s\S]*?-->/g, '');
	const file = clean.includes('xmlns=') ? clean : clean.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
	return image({ height, src: `data:image/svg+xml;utf8,${encodeURIComponent(file)}`, width });
}

type LucideIcon = typeof Library;

/** The same Lucide components the pages draw, rendered to SVG on the server. */
const icon = (Icon: LucideIcon, size: number, stroke = color('gold-400')): Node => svg(renderComponent(Icon, { props: { color: stroke, size, strokeWidth: 2.25 } }).body, size);

const flag = (language: Language, height = 32): Node => container({
	children: [svg(renderComponent(Flag, { props: { language } }).body, Math.round(height * 1.5), height)],
	style: { boxShadow: '0 0 0 1.5px rgb(255 255 255 / 0.25)' },
	tw: 'flex overflow-hidden rounded-[4px]',
});

/**
 * `RaritySymbol` and `TypeSymbol` color their SVG through Tailwind classes and CSS variables a standalone file cannot resolve, so they
 * are drawn here from the same shape tables, with the fills the classes resolve to.
 */
function raritySymbol(rarity: string, size: number): Node | null {
	const spec = RARITY_SYMBOLS[rarity];
	if (!spec) return null;
	const width = spec.count * 112 - 12;
	const glyphs = Array.from({ length: spec.count }, (_, index) => `<path d="${RARITY_SHAPES[spec.shape]}" fill="${RARITY_FILLS[spec.tone]}" transform="translate(${index * 112} 0)"/>`).join('');
	return svg(`<svg viewBox="0 0 ${width} 100">${glyphs}</svg>`, Math.round(size * width / 100), size);
}

function typeSymbol(type: string, size: number): Node {
	const key = type.trim().toLowerCase();
	const glyph = TYPE_SYMBOLS[key];
	return svg(
		`<svg viewBox="0 0 100 100"><defs><radialGradient id="t" cx=".3" cy=".25" r=".85"><stop offset="0" stop-color="${color(key)}"/><stop offset="1" stop-color="${color(`${key}2`)}"/></radialGradient></defs>`
		+ `<circle cx="50" cy="50" r="47.5" fill="url(#t)" stroke="#fff" stroke-opacity="0.5" stroke-width="5"/>`
		+ (glyph ? `<path d="${glyph}" fill="#0a0a0a" transform="translate(13 13) scale(0.74)"/>` : '')
		+ '</svg>',
		size,
	);
}

/**
 * The title at the largest size that fits `width` on one line, 96px at most, else on two lines at 56-80px, smaller only when its
 * longest word alone would not fit a line ("CELEBRATION" was cut at the two-line size).
 */
function title(value: string, width: number, max = 96): Node {
	const oneLine = Math.floor(width / ems(value));
	const longestWord = Math.max(...value.split(/\s+/).map(ems));
	const size = oneLine >= 72 ? Math.min(oneLine, max) : Math.max(40, Math.min(80, Math.floor(oneLine * 1.9), Math.floor(width / longestWord)));
	return text({ style: { fontSize: size, lineClamp: 2, textOverflow: 'ellipsis' }, text: value, tw: 'font-bold leading-[1.05] text-white' });
}

/** A secondary fact: its symbols, then one line of text. */
function fact(symbols: Node[], label: string): Node {
	return container({
		children: [...symbols, text({ style: { lineClamp: 1, textOverflow: 'ellipsis' }, text: label, tw: 'min-w-0' })],
		tw: `flex items-center gap-3 text-[32px] font-medium text-[${color('gray-200')}]`,
	});
}

/** The gold hero number, 80px unless the column is too narrow for it: Clash Display digits run ~0.56em ("5,477.52 €" wrapped at 80px in 416px). */
const hero = (value: string, width: number): Node => text({
	style: { fontSize: Math.min(80, Math.floor(width / ([...value].length * 0.56))) },
	text: value,
	tw: `mt-2 font-bold leading-none whitespace-nowrap text-[${color('gold-400')}]`,
});

const pitch = (value: string): Node => text({ style: { lineClamp: 2 }, text: value, tw: `text-[34px] font-medium leading-[1.25] text-[${color('gray-300')}]` });

/**
 * The canvas every image shares: the page black, the root layout's logo watermark, the brand in the top left corner and the domain
 * in the bottom left, with `content` between them and `visual` drawn in the width left on the right side.
 */
function canvas(width: number, content: Node[], visual: Node | ((room: number) => Node)): Node {
	const room = OG_WIDTH - width - 48;
	return container({
		children: [
			/** The logo pre-rendered with the grayscale filter and 5% opacity, since filtering it on every render cost ~15 ms: render it again if the logo changes. */
			image({ height: 504, src: watermarkUrl, style: { left: 320, position: 'absolute', top: 100 }, width: 560 }),
			container({
				children: [
					container({ children: [image({ height: 45, src: logoUrl, width: 50 }), text({ text: SITE_NAME, tw: `text-[28px] font-semibold text-[${color('gray-300')}]` })], tw: 'flex items-center gap-3' }),
					container({ children: content, tw: 'flex flex-col gap-5' }),
					text({ text: new URL(BASE_URL).host, tw: `text-[24px] font-medium text-[${color('gray-500')}]` }),
				],
				style: { paddingLeft: LEFT, width },
				tw: 'flex h-full shrink-0 flex-col justify-between py-[44px]',
			}),
			container({ children: [typeof visual === 'function' ? visual(room) : visual], tw: 'flex flex-1 items-center justify-center pr-[48px]' }),
		],
		tw: 'relative flex h-full w-full bg-black text-white',
	});
}

const cardShadow = '0 24px 48px rgb(0 0 0 / 0.7)';

/** A straight scan with the site's card radius, `rounded-xl` scaled to the card. Alone on the black page the shadow is invisible, so only overlapping cards draw it. */
const scan = (src: string, height: number, boxShadow?: string): Node => image({
	height,
	src,
	style: { borderRadius: Math.round(height * 0.035), boxShadow },
	width: Math.round(height / CARD_RATIO),
});

/** Three cards side by side, straight, overlapping a little with the middle one on top, as large as `room` allows. */
function trio(scans: string[], room: number): Node {
	const overlap = 34;
	const width = Math.min(300, Math.floor((room - 16 + overlap * (scans.length - 1)) / scans.length));
	const height = Math.round(width * CARD_RATIO);
	const step = width - overlap;
	const order = scans.length === 3 ? [0, 2, 1] : scans.map((_, index) => index);
	return container({
		children: order.map(index => container({ children: [scan(scans[index], height, cardShadow)], style: { left: index * step, top: 0 }, tw: 'absolute flex' })),
		style: { height, width: width + step * (scans.length - 1) },
		tw: 'relative flex',
	});
}

const logoVisual = (): Node => image({ height: 297, src: logoUrl, style: { opacity: 0.9 }, width: 330 });

interface Ranked {
	card: Card;
	price: number;
}

/**
 * A Japanese card with no scan of its own shows its English twin's, which prints another number (Nidoran♀ #20/51 under a scan
 * reading 40/116), so its number is left out rather than contradict the image.
 */
const borrowsScan = (card: Card, language = card.language): boolean => language === 'ja' && card.image.startsWith('https://assets.tcgdex.net/en/');

/**
 * The card hero is drawn ~393x540 and the hidden-price card 500 px high, so they take `high` (TCGdex 600 px). The trio of the set, user and page
 * images is drawn at most 300 px wide, so it takes `low` (TCGdex 245 px, CardTrader `show_` 500 px). A CardTrader scan is `low` everywhere,
 * since its 868 px original costs ~2 MB decoded in a 128 MB isolate.
 * A TCGdex scan is the PNG of the URL `processCardImage` gives as WebP: the renderer's WASM decodes the PNG ~27 ms faster for the 600 px hero
 * (lossless WebP decoding is slow in takumi's WASM build), and `high.png` and `low.png` exist for every TCGdex scan (360 of 360 sampled across en, ja and fr).
 */
const ogScan = (image: string, quality: ImageQuality): string => image.startsWith(CARDTRADER_IMAGES)
	? processCardImage(image, 'low')
	: processCardImage(image, quality).replace(/\.webp$/, '.png');

/** The cards that have a scan, most valuable first. */
function ranked(cards: Card[], prices: Record<string, PriceData>): Ranked[] {
	return cards
		.filter(card => card.image)
		.map(card => ({ card, price: cardPrice(prices[card.cardCode]) ?? 0 }))
		.sort((a, b) => b.price - a.price);
}

/**
 * A CDN error page can come with status 200, and the renderer leaves out bytes it cannot decode with only a warning, so a success that is not an
 * `image/*` counts as a failed download, not as an image.
 */
const isImage = (response: Response): boolean => !!response.headers.get('content-type')?.startsWith('image/');

/**
 * A scan from the CDN, headers and bytes. A 4xx is a scan that does not exist (`null`); a network error, a timeout, a 5xx, a success that is not an
 * image or a body that dies is retried once, then `undefined`. The timeout covers the whole download of each attempt, and it never rejects, so one
 * slow candidate cannot fail the render. TCGdex drops the odd request under a burst (5 of 5 fan scans once failed locally).
 */
async function fetchScan(src: string, signal: AbortSignal): Promise<ImageSource | null | undefined> {
	const attempt = async (): Promise<ImageSource | null> => {
		const response = await fetch(src, { signal: AbortSignal.any([signal, AbortSignal.timeout(IMAGE_TIMEOUT_MS)]) });
		if (response.ok && isImage(response)) return { cache: 'none', data: await response.arrayBuffer(), src };
		await response.body?.cancel();
		if (response.ok || response.status >= 500) throw new Error(`${response.status} ${response.headers.get('content-type')} for ${src}`);
		return null;
	};
	return attempt().catch(attempt).catch(() => undefined);
}

/**
 * The scans of the first `count` entries the CDN has, at the `low` size, handed to the renderer under their URL with their bytes: one GET each
 * and no second download inside the renderer. A card can carry an `image` TCGdex has no file for (the French 30th Celebration Mews), which left an
 * empty card in the image, so twice as many candidates are requested in parallel and the first `count` that answered are kept, in rank order.
 * The candidates are awaited in rank order and the rest are aborted as soon as `count` are kept, so a slow spare never holds the render back.
 * A candidate that failed after its retry flags the render as incomplete, unless `count` scans were found before it.
 */
async function scans(entries: Ranked[], state: RenderState, count = 3, quality: ImageQuality = 'low'): Promise<string[]> {
	const controller = new AbortController();
	const requests = entries.slice(0, count * 2).map(({ card }) => fetchScan(ogScan(card.image, quality), controller.signal));
	const kept: ImageSource[] = [];

	for (const request of requests) {
		if (kept.length === count) break;
		const source = await request;
		if (source) kept.push(source);
		else if (source === undefined) state.complete = false;
	}

	controller.abort();
	state.sources.push(...kept);
	return kept.map(({ src }) => src);
}

const trioOrLogo = (urls: string[]) => (room: number): Node => urls.length ? trio(urls, room) : logoVisual();

/**
 * A card with no scan of its own: a gold-framed plate holding the illustration box of the borrowed `artImage` when it has one, cropped
 * like `CardPlateArt` (the box spans 8-92 % of the scan width and 11.5-47 % of its height, centered at 29.25 %, 33 % on a Trainer).
 */
function plate(card: Card, height: number): Node {
	const width = Math.round(height / CARD_RATIO);
	const window = { height: Math.round(height * 0.45), width: width - 44 };
	const scale = Math.max(window.width / 0.84, window.height / 0.488);
	const art = card.artImage
		? image({
			height: Math.round(scale * CARD_RATIO),
			src: ogScan(card.artImage, 'high'),
			style: { left: window.width / 2 - scale / 2, position: 'absolute', top: window.height / 2 - scale * CARD_RATIO * (card.supertype === 'Trainer' ? 0.33 : 0.2925) },
			width: Math.round(scale),
		})
		: image({ src: logoUrl, tw: 'h-[120px] w-[134px] opacity-50' });

	return container({
		children: [
			text({ style: { lineClamp: 1, textOverflow: 'ellipsis' }, text: card.name, tw: 'w-full text-[30px] font-bold' }),
			container({ children: [art], style: window, tw: `relative flex items-center justify-center overflow-hidden rounded-[8px] bg-[${color('gray-900')}]` }),
			text({ text: card.artImage ? 'Art from another print' : 'No scan yet', tw: `text-[28px] text-[${color('gray-400')}]` }),
		],
		style: { borderRadius: Math.round(height * 0.035), boxShadow: cardShadow, height, width },
		tw: `flex shrink-0 flex-col items-center gap-5 border-[10px] border-[${color('gold-400')}] bg-[${color('gray-800')}] px-3 py-6`,
	});
}

/**
 * The card's name, its set with the logo, its flag, energy types and rarity, and the scan. The card and its set come from the card page buckets,
 * so no catalogue table is read. No price (see `cardOgVersion`), so a render never reads the price table.
 */
async function cardImage(language: Language, code: string, state: RenderState): Promise<Node | null> {
	const page = await getCardPageByCode(language, code);
	if (!page) return null;

	const { card } = page;
	state.scanless = !card.image;
	const set = page.group.sets.find(entry => entry.setId === card.setId);
	const number = card.localId && !borrowsScan(card, language) ? formatCardNumber(card.localId, set?.printedTotal) : '';
	const types = card.types.split(',').map(type => type.trim()).filter(Boolean);
	const rarity = card.rarity ? raritySymbol(card.rarity, 30) : null;

	return canvas(700, [
		title(card.name, 620),
		fact(set?.logo ? [image({ src: absoluteImage(set.logo), tw: 'h-[50px] max-w-[140px] object-contain' })] : [icon(Library, 34)], card.setName),
		fact([flag(language), ...types.map(type => typeSymbol(type, 36)), ...(rarity ? [rarity] : [])], [card.rarity, number].filter(Boolean).join('  ·  ')),
	], card.image ? scan(ogScan(card.image, 'high'), 540) : plate(card, 540));
}

/** The set logo large, its name, its card count and year, its total value in gold, and its three most valuable cards. */
async function setImage(language: Language, setId: string, state: RenderState): Promise<Node | null> {
	const { cards, prices, sets } = await getCatalogue(language);
	const set = sets.find(entry => entry.setId === setId);
	if (!set) return null;

	const setCards = cards.filter(card => card.setId === setId);
	const value = ogPrice(setValues(cards, prices).get(setId) ?? 0);
	const year = set.releaseDate.getUTCFullYear();

	return canvas(480, [
		...(set.logo ? [image({ src: absoluteImage(set.logo), tw: 'h-[130px] max-w-[400px] object-contain object-left' })] : []),
		title(set.name, 410, 80),
		fact([flag(language)], [`${formatCount(setCardCount(set) || setCards.length)} cards`, year > 1995 ? String(year) : ''].filter(Boolean).join('  ·  ')),
		...(value ? [hero(formatOgEuros(value), 400)] : []),
	], trioOrLogo(await scans(ranked(setCards, prices), state)));
}

/** A failed read throws so the route answers 500 uncached, instead of drawing an empty image that would be stored for a day (user images), 30 days (set images) or a year (card images). */
function readFailed(what: string, error: unknown): never {
	throw new Error(`OG image: ${what} read failed: ${error instanceof Error ? error.message : JSON.stringify(error)}`);
}

/**
 * Read with the anonymous client only, never with a visitor's session: row level security then shows public profiles and their rows alone,
 * so a cached image can never carry what only the owner sees. A private or unknown user gets the same image, which tells neither apart.
 */
async function userImage(kind: OgUserKind, username: string, state: RenderState): Promise<Node> {
	const { data: profile, error: profileError } = await getProfileByUsername(username, supabase);
	/** `.single()` answers `PGRST116` for an unknown user, who gets the private image; any other error is a failed read, which must not be cached as that image. */
	if (profileError && !(typeof profileError === 'object' && 'code' in profileError && profileError.code === 'PGRST116')) readFailed('profile', profileError);
	if (!profile?.is_public) {
		return canvas(560, [title(username, 480), fact([icon(Lock, 34)], `Private ${kind === 'wishlist' ? 'wishlist' : 'collection'}`)], logoVisual());
	}

	const name = profile.username;
	if (kind === 'wishlist') {
		const wishlist = await getOwnedCards(supabase, name, 'wishlist').catch((cause: unknown) => readFailed('wishlist', cause));
		const { totalValue } = ownedTotals(wishlist);
		const wanted = wishlist.cards.filter(({ image }) => image).map(card => ({ card, price: card.price ?? 0 })).sort((a, b) => b.price - a.price);
		return canvas(470, [
			title(name, 400),
			fact([icon(Heart, 34)], `${formatCount(wishlist.rows)} cards wanted`),
			...(totalValue ? [hero(formatEuros(totalValue), 390)] : []),
		], trioOrLogo(await scans(wanted, state)));
	}

	/** The profile image draws nothing from the wishlist, so it reads the collection alone. */
	const collection = await getOwnedCards(supabase, name, 'collection').catch((cause: unknown) => readFailed('collection', cause));
	const { top, totalValue, uniqueCards } = ownedTotals(collection);

	return canvas(470, [
		title(name, 400),
		fact([icon(Layers, 34)], uniqueCards ? `${formatCount(uniqueCards)} cards collected` : 'No cards yet'),
		...(totalValue ? [hero(formatEuros(totalValue), 390)] : []),
	], trioOrLogo(await scans(top.filter(({ image }) => image).map(card => ({ card, price: card.price })), state)));
}

/** Card.dle guess rows: tiles turning from red to green with the hint icons, the shape of a solved board without its card. */
function dleBoard(): Node {
	const hints: LucideIcon[] = [PawPrint, Paintbrush, Library, Gem, Layers, Sparkles, CircleEuro];
	const rows = ['xxoxxox', 'oxooxoo', 'ooooooo'];
	return container({
		children: rows.map(row => container({
			children: [...row].map((tile, position) => container({
				children: [icon(hints[position], 36, '#ffffff')],
				style: { backgroundColor: tile === 'o' ? GREEN_600 : RED_600, boxShadow: '0 8px 20px rgb(0 0 0 / 0.5)' },
				tw: 'flex h-[72px] w-[72px] items-center justify-center rounded-[10px]',
			})),
			tw: 'flex gap-3',
		})),
		tw: 'flex flex-col gap-3',
	});
}

/** One card with the price the game hides, as a gold tag over its bottom edge. */
function hiddenPrice(src: string): Node {
	return container({
		children: [
			scan(src, 500),
			container({
				children: [text('??? €')],
				tw: `absolute bottom-[-18px] flex items-center rounded-full border-[6px] border-black bg-[${color('gold-400')}] px-10 py-2 text-[64px] font-bold text-black`,
			}),
		],
		tw: 'relative flex flex-col items-center',
	});
}

async function pageImage(name: OgPage, state: RenderState): Promise<Node> {
	const language: Language = name === 'japan' ? 'ja' : name === 'france' ? 'fr' : 'en';
	const [cards, prices, sets] = await Promise.all([getCards(language), getPrices(language), getSets(language)]);
	const top = async (list: Card[]) => trioOrLogo(await scans(ranked(list, prices), state));
	const page = async (heading: string, tagline: string, line: Node, list: Card[] = cards) => canvas(510, [title(heading, 440), pitch(tagline), line], await top(list));

	switch (name) {
		case 'card.dle':
			return canvas(560, [title('Card.dle', 490), pitch('Guess the Pokémon card of the day from its hints.'), fact([icon(CalendarDays, 34)], 'A new card every day')], dleBoard());
		case 'guess-the-price': {
			const [first] = await scans(ranked(cards, prices), state, 1, 'high');
			return canvas(600, [title('Guess the Price', 530), pitch('How much is this card worth on Cardmarket?'), fact([icon(Flame, 34)], 'Streak combo up to x3')], first ? hiddenPrice(first) : logoVisual());
		}
		case 'home': {
			const total = (await Promise.all(LANGUAGES.map(countCards))).reduce((sum, count) => sum + count, 0);
			return page(SITE_NAME, 'Every card, its price, your collection.', fact(LANGUAGES.map(code => flag(code)), `${formatCount(total)} cards`));
		}
		case 'artists':
			return page('Pokémon TCG artists', 'Every illustrator and their most valuable cards.', fact([icon(Paintbrush, 34)], `${formatCount(new Set(cards.map(card => card.artist).filter(Boolean)).size)} artists`));
		case 'binder':
			return page('Binder builder', 'Lay out your binder page by page.', fact([icon(LayoutGrid, 34)], 'Export it as an image'));
		case 'pokemons':
			return page('Every Pokémon', 'And every card it appears on.', fact([icon(PawPrint, 34)], `${formatCount(POKEMONS_COUNT)} Pokémon`), cards.filter(card => card.supertype === 'Pokémon'));
		case 'sets':
			return page('Pokémon TCG sets', 'From Base Set to the latest release.', fact([icon(Library, 34)], `${formatCount(sets.length)} sets`));
		case 'trainers': {
			const trainers = cards.filter(card => card.supertype !== 'Pokémon');
			return page('Trainer & Energy cards', 'Every Trainer and Energy card with its prints.', fact([icon(Layers, 34)], `${formatCount(trainers.length)} cards`), trainers);
		}
		case 'users':
			return page('Pokémon TCG collectors', 'Browse the collections other players share.', fact([icon(Users, 34)], 'Collections and wishlists'));
		case 'cards-list':
		case 'france':
		case 'japan': {
			const { adjective } = CATALOGUES[language];
			return page(`${adjective} cards`, `Every ${adjective} Pokémon card and its price.`, fact([flag(language)], `${formatCount(cards.length)} cards in ${formatCount(sets.length)} sets`));
		}
	}
}

function layout(target: OgTarget, state: RenderState): Promise<Node | null> {
	switch (target.kind) {
		case 'card': return cardImage(target.language, target.code, state);
		case 'page': return pageImage(target.name, state);
		case 'set': return setImage(target.language, target.setId, state);
		default: return userImage(target.kind, target.username, state);
	}
}

interface OgRender {
	/** False when a scan, or the fallback font for a text Clash Display cannot draw, could not be fetched: the image is still served, but must not be cached. */
	complete: boolean;
	/** The 1200x630 JPEG. */
	image: Uint8Array<ArrayBuffer>;
	/** True when a scan or logo answered 4xx: the route keeps such a card image a month instead of a year. */
	missing: boolean;
	/** True for a card image drawn without the card's own scan. */
	scanless: boolean;
}

/** The 1200x630 JPEG of `target`, or `null` when the card or set does not exist. */
export async function renderOgImage(target: OgTarget): Promise<OgRender | null> {
	const state: RenderState = { complete: true, missing: false, scanless: false, sources: [] };
	const node = await layout(target, state);
	if (!node) return null;

	/**
	 * `collectCodepoints` is deprecated since the renderer picks subsets itself, but handing it only the subsets the text needs spares ~8 ms of
	 * matching every descriptor, and the Google Fonts CSS read (~38 ms on a cold isolate) when Clash Display draws all of it.
	 */
	const missing = [...collectCodepoints(node)].filter(codepoint => !inRanges(codepoint, CLASH_RANGES));
	const noto = missing.length ? await notoFonts() : [];
	if (missing.length && !noto.length) state.complete = false;

	/**
	 * The card hero and the logos the renderer fetches itself: a cached image would keep a blank card for a year, so a network error, a timeout,
	 * a 5xx, a success that is not an image or a body that dies is retried once, then flags the render as incomplete. A 4xx is a scan that does not
	 * exist, final for this render and flagged `missing`. The body is read here because the renderer reads it after its own retries, and the last
	 * error is a plain `Error` because the renderer would retry a `TypeError` or a timeout twice more.
	 */
	const fetchImage = (input: string, init?: RequestInit): Promise<Response> => {
		const attempt = async () => {
			const mirrored = input.startsWith(MIRRORED_PREFIX) ? await env.ASSETS?.fetch(input) : undefined;
			if (mirrored?.ok) return mirrored;
			await mirrored?.body?.cancel();
			const response = await fetch(input, { ...init, signal: AbortSignal.any([AbortSignal.timeout(IMAGE_TIMEOUT_MS), ...(init?.signal ? [init.signal] : [])]) });
			if (response.status >= 500 || (response.ok && !isImage(response))) {
				await response.body?.cancel();
				throw new Error(`${response.status} ${response.headers.get('content-type')} for ${input}`);
			}
			const body = await response.arrayBuffer();
			if (!response.ok) state.missing = true;
			return new Response(body, response);
		};
		return attempt().catch(attempt).catch((cause: unknown) => {
			state.complete = false;
			throw new Error(`Image fetch failed: ${input}`, { cause });
		});
	};

	const bytes = await render(node, {
		/** No emoji set, so the renderer draws characters like ☆ with Noto Sans JP instead of fetching Twemoji images. */
		emoji: false,
		/** Noto is only named when it is handed over: the renderer warns about a family that no font provides. */
		fontFamilies: noto.length ? FONT_FAMILIES : FONT_FAMILIES.slice(0, 1),
		fonts: [...CLASH_FONTS, ...noto.filter(({ unicodeRange }) => !unicodeRange.length || missing.some(codepoint => inRanges(codepoint, unicodeRange)))],
		/**
		 * JPEG at quality 85, measured on the WASM build over 30 interleaved renders: 103 ms and 160 kB, against 125 ms and 491 kB for PNG.
		 * WASM WebP is lossless only (452 kB, no smaller than PNG), so JPEG is the only lossy format the Worker has.
		 */
		format: 'jpeg',
		height: OG_HEIGHT,
		/**
		 * A scan or logo that fails to load is left out rather than failing the whole image. Scans are not kept decoded: takumi's 64 MiB
		 * default cache would fill on a crawler burst inside the 128 MB isolate that also holds the catalogue memos, so only the logo stays.
		 * The trio scans are in `sources`, matched by URL before any fetch.
		 */
		images: { cache: 'none', fetch: fetchImage, sources: [logoSource, watermarkSource, ...state.sources], throwOnError: false },
		quality: 85,
		width: OG_WIDTH,
	});
	return { complete: state.complete, image: bytes, missing: state.missing, scanless: state.scanless };
}
