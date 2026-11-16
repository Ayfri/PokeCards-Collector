import type { SetNeighbourLinks } from '#helpers/card-utils.ts';
import type { CardTable, LanguagePaths, PriceTable, SetTable } from '#helpers/catalogues.ts';
import type { Card, Pokemon, PriceData } from '#lib/types.js';

/**
 * The contract between the publisher (`src/scrapers/publish.ts`) and the site: what an R2 object holds and how it is named.
 * It imports nothing from `cloudflare:workers`, `$app/*` or Node, since the scraper Worker bundles it and the browser can pull its types in.
 */

export const MANIFEST_KEY = 'manifest.json';

export type CardPageFamily = `${CardTable}:${'codes' | 'pages' | 'prints'}`;

/** Only the English and French card sitemaps read a `:versions` object, for their alternates, so the Japanese one is not published. */
export type CatalogueObjectName = CardTable | PriceTable | SetTable | CardPageFamily | `${CardTable}:tails` | `${Exclude<CardTable, 'jp_cards'>}:versions` | 'pokemons' | 'types';

export interface PublishedObject {
	bytes: number;
	key: string;
	rows: number;
}

export interface CatalogueManifest {
	objects: Record<CatalogueObjectName, PublishedObject>;
	publishedAt: string;
}

export interface PublishSummary extends CatalogueManifest {
	/** The manifest this publish replaced, `null` on the first one. */
	previous: CatalogueManifest | null;
	removed: number;
	written: CatalogueObjectName[];
}

/** `cards:tails` -> `cards-tails/3f2a9c0d1e4b5a6c7d8e9f0a1b2c3d4e.json.gz`: one prefix per name, so a key never matches another name's prefix. */
export const objectKey = (name: CatalogueObjectName, hash: string): string => `${name.replace(':', '-')}/${hash}.json.gz`;

/** FNV-1a over UTF-16 code units, as an unsigned 32-bit number: it places a card page in its bucket and keys the share image versions. */
export function fnv1a(input: string): number {
	let hash = 0x811c9dc5;
	for (let index = 0; index < input.length; index++) hash = Math.imul(hash ^ input.charCodeAt(index), 0x01000193);
	return hash >>> 0;
}

/**
 * Each card page family is split into this many buckets, and a card page reads one or two of them: a cold whole-table load costs about 450 ms,
 * two buckets are objects of tens of kB. One record per card is not possible, since it would copy the print group into every print of the group
 * (about 379 MB for the English catalogue). Changing the value moves every key and a family key does not carry it, so a site and a publish that
 * disagree on it miss half their lookups whatever the deploy order: a new count needs new family names, published next to the old ones until the
 * site that reads them is deployed.
 */
export const CARD_PAGE_BUCKETS = 256;

export const bucketOf = (key: string): number => fnv1a(key) % CARD_PAGE_BUCKETS;

/**
 * `cards:pages` -> `cards-pages/<hash of the whole family>`. The manifest names the prefix, not a bucket, and garbage collection keeps everything
 * under a kept prefix, so the 256 buckets of a family live and die together.
 */
export const familyKey = (name: CardPageFamily, hash: string): string => `${name.replace(':', '-')}/${hash}`;

export const bucketKey = (family: string, index: number): string => `${family}/${index}.json.gz`;

/**
 * The columns a card list reads. The list holds every card of a table, and nothing draws `regulation_mark` or `tcgdex_id` of it, so
 * they travel in `CardDetails` and stay out of the payload the browser parses before the grid can paint. `hp`, `stage` and the art
 * columns are read, but `toCard` only keeps them on cards with no scan.
 */
export const CARD_LIST_SELECT = 'card_code,art_image,art_source,artist,card_market_updated_at,card_market_url,hp,image,local_id,name,pokemon_id,rarity,set_id,set_name,stage,subtype,supertype,types';

export interface CardListRow {
	art_image: string | null;
	art_source: string | null;
	artist: string | null;
	card_code: string;
	card_market_updated_at: string | null;
	card_market_url: string | null;
	hp: number | null;
	image: string | null;
	local_id: string | null;
	name: string;
	pokemon_id: number | null;
	rarity: string | null;
	set_id: string | null;
	set_name: string | null;
	stage: string | null;
	subtype: string | null;
	supertype: string | null;
	types: string | null;
}

export const PRICE_SELECT = 'card_code,avg1,avg7,avg30,low,reverse_avg1,reverse_avg7,reverse_avg30,reverse_low,reverse_simple,reverse_trend,simple,trend';

export interface PriceRow {
	avg1: number | null;
	avg7: number | null;
	avg30: number | null;
	card_code: string;
	low: number | null;
	reverse_avg1: number | null;
	reverse_avg7: number | null;
	reverse_avg30: number | null;
	reverse_low: number | null;
	reverse_simple: number | null;
	reverse_trend: number | null;
	simple: number | null;
	trend: number | null;
}

export const SET_SELECT = 'set_id,logo,name,printed_total,ptcgo_code,release_date,series,symbol,total_cards';

export interface SetRow {
	logo: string | null;
	name: string;
	printed_total: number | null;
	ptcgo_code: string | null;
	release_date: string | null;
	series: string | null;
	set_id: string | null;
	symbol: string | null;
	total_cards: number | null;
}

export const POKEMON_SELECT = 'id,name,description,evolves_from,evolves_to';

export interface TypeRow {
	name: string;
}

/**
 * What a card page reads beyond the list row, in the card's `CardRecord` so it stays out of every card list payload.
 * `null` hp and `''` for a missing string, like `toCard` reads them. `hp` and `stage` are stored for every card: the published list row carries
 * them too, but the list card `toCard` maps from it drops them on a card with a scan.
 */
export type CardDetails = [hp: number | null, stage: string, regulationMark: string, tcgdexId: string];

/**
 * Own `cardCode` -> the page path of its twin in each other language. Only cards with at least one twin; the own language is never a key.
 * A path is built at publish time, so a change of the slug rule reaches the twins at the next publish (a stale slug answers a 301).
 */
export type CardVersions = Record<string, LanguagePaths>;

/** What a card page reads of one card: where its print group lives and the links only it needs. */
export interface CardRecord {
	code: string;
	details: CardDetails;
	/** The `cardGroupKey` of the card, which names its `:prints` bucket entry. */
	group: string;
	neighbours: SetNeighbourLinks;
	versions?: LanguagePaths;
}

/** Every card of one `cardGroupKey` with what the page of any of them draws, so the group is stored once instead of once per print. */
export interface PrintGroup<S> {
	pokemonPaths: Record<number, string>;
	pokemons: Pokemon[];
	prices: Record<string, PriceData>;
	prints: Card[];
	sets: S[];
}

/** The value a key holds inside one bucket of a family: the `:codes` family maps a `cardCode` to its slug. */
export type FamilyEntry<N extends CardPageFamily> =
	N extends `${string}:pages` ? CardRecord : N extends `${string}:prints` ? PrintGroup<SetRow> : string;

export type RawObject<N extends CatalogueObjectName> =
	N extends CardTable ? CardListRow[] : N extends PriceTable ? PriceRow[] : N extends SetTable ? SetRow[]
	: N extends CardPageFamily ? Record<string, FamilyEntry<N>> : N extends `${string}:tails` ? Record<string, string>
	: N extends `${string}:versions` ? CardVersions : N extends 'pokemons' ? Pokemon[] : TypeRow[];

/** The first 16 bytes of the SHA-256 of `raw`, in hex (32 chars): it names an R2 object and is the ETag of a payload. */
export async function contentHash(raw: Uint8Array<ArrayBuffer>): Promise<string> {
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', raw));
	return Array.from(digest.subarray(0, 16), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** gzip, since `CompressionStream` has no Brotli on Workers (`workers-types` declares gzip, deflate and deflate-raw). */
export async function gzipJson(value: unknown): Promise<{ gzip: Uint8Array<ArrayBuffer>; hash: string }> {
	const raw = new TextEncoder().encode(JSON.stringify(value));
	const gzip = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
	return { gzip, hash: await contentHash(raw) };
}

/** A missing object throws: the manifest names it, so a hole means a collected or never written object. */
export async function readGzipJson<T>(bucket: R2Bucket, key: string): Promise<T> {
	const object = await bucket.get(key);
	if (!object) throw new Error(`${key} is not in the bucket`);
	return await new Response(object.body.pipeThrough(new DecompressionStream('gzip'))).json<T>();
}

/**
 * One card with the details only its own page reads (`hp`, `stage`, `regulationMark`, `tcgdexId`). The list card keeps `hp` and `stage` only when it has
 * no scan, so they come from the details for every card. A new object: the list card may be shared with other readers.
 * A null HP stays off the object like the other optional keys: devalue writes an undefined one as `void 0`.
 */
export const withDetails = (card: Card, [hp, stage, regulationMark, tcgdexId]: CardDetails): Card => ({ ...card, ...(hp != null && { hp }), regulationMark, stage, tcgdexId });

export function toCard(card: CardListRow): Card {
	return {
		artist: card.artist || '',
		cardCode: card.card_code,
		cardMarketUpdatedAt: card.card_market_updated_at || '',
		cardMarketUrl: card.card_market_url || '',
		image: card.image || '',
		localId: card.local_id || '',
		name: card.name,
		rarity: card.rarity || '',
		setId: card.set_id || '',
		setName: card.set_name || '',
		/** Trainers and Energy have no Pokédex id, so they carry no `void 0` key. */
		...(card.pokemon_id != null && { pokemonNumber: card.pokemon_id }),
		/** Only a card drawn as a plate shows its HP, so the tiles with a scan skip it: 1251 numbers in the English grid payload instead of 17941. */
		...(!card.image && card.hp != null && { hp: card.hp }),
		/** The plate names the stage (`Basic`, `Stage1`) in its name bar like a real card, so only the cards drawn as plates carry it. */
		...(!card.image && card.stage && { stage: card.stage }),
		/** A card with a scan never draws its plate, so a stale borrowed artwork (the scan arrived after the CLI stored it) stays off the object. */
		...(!card.image && card.art_image && { artImage: card.art_image, ...(card.art_source && { artSource: card.art_source }) }),
		/** Only Trainer and Energy cards have one, so the 17k Pokémon carry no empty key. */
		...(card.subtype && { subtype: card.subtype }),
		supertype: card.supertype || '',
		types: card.types || '',
	};
}

const PRICE_COLUMNS: [column: Exclude<keyof PriceRow, 'card_code'>, key: keyof PriceData][] = [
	['simple', 'simple'],
	['low', 'low'],
	['trend', 'trend'],
	['avg1', 'avg1'],
	['avg7', 'avg7'],
	['avg30', 'avg30'],
	['reverse_simple', 'reverseSimple'],
	['reverse_low', 'reverseLow'],
	['reverse_trend', 'reverseTrend'],
	['reverse_avg1', 'reverseAvg1'],
	['reverse_avg7', 'reverseAvg7'],
	['reverse_avg30', 'reverseAvg30'],
];

/** A null column leaves its key off the record: devalue writes an undefined one as `void 0` into every document that carries prices. */
function toPrice(price: PriceRow): PriceData {
	const data: PriceData = {};
	for (const [column, key] of PRICE_COLUMNS) {
		if (price[column] !== null) data[key] = price[column];
	}
	return data;
}

export function pricesByCardCode(rows: PriceRow[]): Record<string, PriceData> {
	const pricesObject: Record<string, PriceData> = {};
	for (const price of rows) {
		pricesObject[price.card_code] = toPrice(price);
	}
	return pricesObject;
}
