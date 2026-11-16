import type { Card, Pokemon, PriceData, Set } from '#lib/types.js';
import {
	type CardListRow,
	type CardRecord,
	type CardVersions,
	type CatalogueManifest,
	type PrintGroup,
	pricesByCardCode,
	type SetRow,
	toCard,
	withDetails,
} from '#helpers/catalogue-snapshot.ts';
import { catalogueManifest, catalogueObject, manifestObject, readBucket } from '#helpers/data-cache.ts';
import { CATALOGUES, type Language, type LanguagePaths, LANGUAGES } from '#helpers/catalogues.ts';
import { type CardLink, cardPath, cardSlugPath, matchCardTail, memoizedOn, setPath, setsById, setSlug } from '#helpers/card-utils.ts';
import { mirrorPath } from '#helpers/set-images.ts';
import setTwinsJson from '#scrapers/tcgdex/jp-set-twins.json' with { type: 'json' };
import type { SupabaseClient } from '@supabase/supabase-js';

const SET_TWINS: Record<'en' | 'ja', Partial<Record<string, string>>> = setTwinsJson;

let staticFiles: Promise<ReadonlySet<string>> | undefined;

/**
 * The static files of the build, `/`-prefixed. `$app/manifest` is imported on demand because a static import keeps its whole data module
 * (every route and asset) in any client bundle that pulls this module in. A failed import is forgotten so the next
 * call retries, and meanwhile the sets keep their remote URLs, as an unmirrored set does.
 */
const buildStaticFiles = () => staticFiles ??= import('$app/manifest').then(({ assets }) => new Set(assets.map(asset => `/${asset.path}`)), () => {
	staticFiles = undefined;
	return new Set<string>();
});

/** A set logo or symbol is served from its mirror when the build holds the file, so a set added after the mirror keeps its remote URL. */
function localImage(url: string | null, files: ReadonlySet<string>): string {
	const path = url ? mirrorPath(url) : undefined;
	return path && files.has(path) ? path : url || '';
}

function toSet(set: SetRow, files: ReadonlySet<string>): Set {
	const released = new Date(set.release_date ?? '');

	return {
		logo: localImage(set.logo, files),
		name: set.name,
		printedTotal: set.printed_total || 0,
		ptcgoCode: set.ptcgo_code || '',
		/** `release_date` is a text column TCGdex fills: a missing or unparseable one reads as 1995, before every real set, so no reader meets an invalid `Date`. */
		releaseDate: Number.isNaN(released.getTime()) ? new Date('1995-01-01') : released,
		series: set.series || '',
		setId: set.set_id || '',
		symbol: localImage(set.symbol, files),
		totalCards: set.total_cards || 0,
	};
}

export async function getPokemons(): Promise<Pokemon[]> {
	return catalogueObject('pokemons', rows => rows);
}

export async function getCards(language: Language = 'en'): Promise<Card[]> {
	return catalogueObject(CATALOGUES[language].tables.cards, rows => rows.map(toCard), true);
}

/** Each card's twin page paths in the other catalogues, precomputed by the publisher: the alternates of the card sitemaps. */
function cardVersions(language: 'en' | 'fr'): Promise<CardVersions> {
	return catalogueObject(`${CATALOGUES[language].tables.cards}:versions`, versions => versions, true);
}

type TwinPaths = Record<'en' | 'fr', string>;

const twinPathsMemo = new WeakMap<object, unknown>();

/**
 * The page paths of an English card and its French twin, by `cardCode` of `language`, for the cards that have one. Memoized on the identity of the
 * two reads behind it (the card list and its versions), since each one is replaced on its own, and the memo keeps none of them alive.
 */
export async function getTwinPaths(language: 'en' | 'fr'): Promise<Map<string, TwinPaths>> {
	const other = language === 'en' ? 'fr' : 'en';
	const [cards, versions] = await Promise.all([getCards(language), cardVersions(language)]);

	return memoizedOn(twinPathsMemo, [cards, versions], () => {
		const twins = new Map<string, TwinPaths>();
		const setSlugs = new Map<string, string>();
		for (const card of cards) {
			const twin = versions[card.cardCode]?.[other];
			if (!twin) continue;

			twins.set(card.cardCode, language === 'en' ? { en: cardPath('en', card, setSlugs), fr: twin } : { en: twin, fr: cardPath('fr', card, setSlugs) });
		}

		return twins;
	});
}

/** A random English card, with the fields its URL is built from. */
export async function getRandomCard(): Promise<(CardLink & { cardCode: string }) | null> {
	const cards = await getCards();
	return cards[Math.floor(Math.random() * cards.length)] ?? null;
}

const cardIndexMemo = new WeakMap<object, unknown>();

/** Keyed on the memoized list, so the map goes with a refreshed table (rule 2). For a read that resolves many codes without a scan each. */
export async function getCardIndex(language: Language): Promise<ReadonlyMap<string, Card>> {
	const cards = await getCards(language);
	return memoizedOn(cardIndexMemo, [cards], () => new Map(cards.map(card => [card.cardCode, card])));
}

/** What a card page reads: the shown card with its details, its print group and its record, which carries the neighbours and the twin paths. */
export interface CardPage {
	card: Card;
	group: PrintGroup<Set>;
	record: CardRecord;
}

/**
 * The page of a slug, from its record in the `:pages` bucket and its group in the `:prints` bucket, both read through `manifest` so they come from one publish.
 * A record whose group does not hold its own card is a publisher bug, so it throws: no other publish can explain it.
 */
async function readCardPage(manifest: CatalogueManifest, language: Language, slug: string): Promise<CardPage | null> {
	const { cards } = CATALOGUES[language].tables;
	const record = await readBucket(manifest, `${cards}:pages`, slug);
	if (!record) return null;

	const [raw, files] = await Promise.all([readBucket(manifest, `${cards}:prints`, record.group), buildStaticFiles()]);
	const print = raw?.prints.find(card => card.cardCode === record.code);
	if (!raw || !print) throw new Error(`${cards}: the print group ${record.group} does not hold ${record.code}`);

	return { card: withDetails(print, record.details), group: { ...raw, sets: raw.sets.map(set => toSet(set, files)) }, record };
}

/** The card page of a slug, already NFC and lowercase, or `null` when no card owns it. */
export async function getCardPage(language: Language, slug: string): Promise<CardPage | null> {
	return readCardPage(await catalogueManifest(), language, slug);
}

/** The card page a `cardCode` leads to, through its own slug: a card whose slug another card owns gets the owner's page. */
export async function getCardPageByCode(language: Language, cardCode: string): Promise<CardPage | null> {
	const manifest = await catalogueManifest();
	const slug = await readBucket(manifest, `${CATALOGUES[language].tables.cards}:codes`, cardCode);
	return slug === undefined ? null : readCardPage(manifest, language, slug);
}

/** The slug of a card by its code: the legacy `/card/<cardCode>` redirect. */
export async function getCardSlug(language: Language, cardCode: string): Promise<string | undefined> {
	return readBucket(await catalogueManifest(), `${CATALOGUES[language].tables.cards}:codes`, cardCode);
}

/** The slug a stale one points at, matched on its `set-number` tail (`matchCardTail`). The tails are one object per language, read here on a slug miss only. */
export async function findCardSlug(language: Language, slug: string): Promise<string | undefined> {
	const tails = await catalogueObject(`${CATALOGUES[language].tables.cards}:tails`, raw => new Map(Object.entries(raw)));
	return matchCardTail(tails, slug);
}

/**
 * The same card in the other catalogues, from the twin paths in its record. The twin rules live on `versionsOf` in the publisher: English and French
 * cards share their TCGdex id, a Japanese card is paired through the English id of its twin, and the first `card_code` stands for several Japanese prints.
 * A card with no twin only has itself, and an unknown code has nothing. A card whose slug another card owns gets the owner's twins. Only the card's own language is read.
 */
export async function getCardVersions(language: Language, cardCode: string): Promise<LanguagePaths> {
	const manifest = await catalogueManifest();
	const { cards } = CATALOGUES[language].tables;
	const slug = await readBucket(manifest, `${cards}:codes`, cardCode);
	if (slug === undefined) return {};

	return { [language]: cardSlugPath(language, slug), ...(await readBucket(manifest, `${cards}:pages`, slug))?.versions };
}

/**
 * The same set in the other catalogues. English and French share TCGdex set ids, and a Japanese set is paired with an English one through
 * `jp-set-twins.json` (`bun run scrapers link`), French following the English id. A language with no such set is left out.
 */
export async function getSetVersions(language: Language, set: Set): Promise<LanguagePaths> {
	const english = language === 'ja' ? SET_TWINS.ja[set.setId] : set.setId;
	const ids: Record<Language, string | undefined> = { en: english, fr: english, ja: language === 'ja' ? set.setId : english && SET_TWINS.en[english] };
	const versions: LanguagePaths = {};

	await Promise.all(LANGUAGES.map(async target => {
		const id = ids[target];
		const other = id ? setsById(await getSets(target)).get(id) : undefined;
		if (other) versions[target] = setPath(other, CATALOGUES[target]);
	}));

	return versions;
}

/** The manifest records each object's row count, so the homepage and the sitemaps print it without loading the 12781 rows behind it. */
export async function countCards(language: Language): Promise<number> {
	return (await manifestObject(CATALOGUES[language].tables.cards)).rows;
}

export async function getPrices(language: Language = 'en'): Promise<Record<string, PriceData>> {
	return catalogueObject(CATALOGUES[language].tables.prices, pricesByCardCode, true);
}

export async function getSets(language: Language = 'en'): Promise<Set[]> {
	const files = await buildStaticFiles();
	return catalogueObject(CATALOGUES[language].tables.sets, rows => rows.map(set => toSet(set, files)));
}

/** Keyed on the memoized set list, so the index is rebuilt exactly when `catalogueObject` hands out a fresh one. */
const setSlugIndexes = new WeakMap<object, unknown>();

/**
 * The set a URL slug names, compared in NFC and lowercase like the card page load. Set slugs are unique in the three catalogues (`verify` and `check` fail on a
 * duplicate; the two Japanese sets named "レイジングサーフ" differ by set id), but the earliest `releaseDate` keeps a slug two sets would share,
 * so the pick never depends on the order the table is read in.
 * `canonical` is the set's own slug: the caller redirects to it when it differs from the one requested.
 */
export async function findSetBySlug(language: Language, slug: string): Promise<{ canonical: string; set: Set } | null> {
	const sets = await getSets(language);
	const index = memoizedOn(setSlugIndexes, [sets], () => {
		const bySlug = new Map<string, Set>();
		const released = (set: Set) => new Date(set.releaseDate).getTime() || Infinity;

		for (const set of sets) {
			const key = setSlug(set, language);
			const kept = bySlug.get(key);
			if (!kept || released(set) < released(kept)) bySlug.set(key, set);
		}

		return bySlug;
	});

	const set = index.get(slug.normalize('NFC').toLowerCase());
	return set ? { canonical: setSlug(set, language), set } : null;
}

type OwnedList = 'collection' | 'wishlist';

/** An owned card with its copy count, the catalogue that resolved it and its `cardPrice()`. */
export interface OwnedCard extends Card {
	copies: number;
	language: Language;
	price: number | null;
}

/** The card count and summed price of one whole set. */
interface SetTotal {
	cards: number;
	language: Language;
	set_id: string;
	value: number;
}

/** `rows` and `codes` count the orphan rows too (codes no table carries), which `cards` never holds. `sets` is filled by `withSets` only. */
export interface OwnedCards {
	cards: OwnedCard[];
	codes: number;
	rows: number;
	sets: SetTotal[];
}

/** What `owned_cards` returns: `jsonb_strip_nulls` leaves the null columns off a card, and `toCard` reads a missing key like a null. */
interface OwnedRows extends Omit<OwnedCards, 'cards'> {
	cards: (Partial<CardListRow> & Pick<CardListRow, 'card_code' | 'name'> & { copies: number; language: Language; price?: number })[];
}

/**
 * One user's collection or wishlist resolved against the three catalogues, in one database call (the `owned_cards` SQL function): no table is loaded.
 * Pass `locals.supabase` or the anonymous client, never a service-role one: row level security is the privacy gate, a private list comes back empty.
 * Cards come ordered en, ja, fr, each by name then code. Orphan rows count in `rows` and `codes` but never come back as cards.
 * A failed call throws, with no retry: the caller decides what a missing list means.
 */
export async function getOwnedCards(client: SupabaseClient, username: string, list: OwnedList, withSets = false): Promise<OwnedCards> {
	const { data: result, error } = await client.rpc('owned_cards', { p_list: list, p_username: username, p_with_sets: withSets });
	if (error) throw new Error(`Failed to call owned_cards ${list} ${username}: ${error.message}`);

	/** The untyped client reads every rpc result as a row array, and `overrideTypes` refuses to cast an array to the object this scalar function returns. */
	const { cards, codes, rows, sets } = result as OwnedRows;

	return {
		cards: cards.map(({ copies, language, price, ...row }) => {
			const card = toCard(row as CardListRow);
			delete card.cardMarketUpdatedAt;
			return { ...card, copies, language, price: price ?? null };
		}),
		codes,
		rows,
		sets,
	};
}

/** What one catalogue holds: its card list, its price table and its sets. */
interface CatalogueData {
	cards: Card[];
	prices: Record<string, PriceData>;
	sets: Set[];
}

/** The three reads of one language, memoized like each of them. */
export async function getCatalogue(language: Language): Promise<CatalogueData> {
	const [cards, prices, sets] = await Promise.all([getCards(language), getPrices(language), getSets(language)]);
	return { cards, prices, sets };
}

export async function getTypes(): Promise<string[]> {
	return catalogueObject('types', rows => rows.map(type => type.name));
}
