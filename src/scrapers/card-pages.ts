import {
	bestCardByPokemon,
	cardGroupKey,
	cardPath,
	cardPrice,
	cardSlugParts,
	chainIds,
	pokemonsById,
	setNeighbourLinks,
} from '#helpers/card-utils.ts';
import {
	CARD_PAGE_BUCKETS,
	bucketOf,
	type CardDetails,
	type CardListRow,
	type CardRecord,
	type CardVersions,
	type PrintGroup,
	pricesByCardCode,
	type PriceRow,
	type SetRow,
	toCard,
} from '#helpers/catalogue-snapshot.ts';
import { CATALOGUES, type Language } from '#helpers/catalogues.ts';
import type { Card, Pokemon, PriceData } from '#lib/types.js';

/**
 * The pure builder of the card page buckets: the rows of one language in, the content of its four bucket families out. It imports no Node, R2 or Supabase,
 * so it runs in the scraper Worker and, on a downloaded snapshot, in a script that checks its output.
 */

export interface CardPageInput {
	cards: CardListRow[];
	details: Record<string, CardDetails>;
	pokemons: Pokemon[];
	prices: PriceRow[];
	sets: SetRow[];
	versions: CardVersions;
}

/**
 * Always exactly `CARD_PAGE_BUCKETS` buckets, the empty ones included, because the site reads whichever index a key hashes to.
 * `Object.fromEntries` defines an own property even for `__proto__`, which an assignment would turn into a prototype change.
 */
function intoBuckets<T>(entries: Iterable<[key: string, value: T]>): Record<string, T>[] {
	const buckets = Array.from({ length: CARD_PAGE_BUCKETS }, () => [] as [string, T][]);
	for (const entry of entries) buckets[bucketOf(entry[0])].push(entry);

	return buckets.map(bucket => Object.fromEntries(bucket));
}

/**
 * A slug depends only on the card's own fields, so two different cards can share one only when their name, set and number are alike.
 * The card with the lowest `cardCode` keeps the slug, so the pick is the same on every publish.
 */
function keepLowest<T extends { cardCode: string }>(index: Map<string, T>, key: string, value: T): boolean {
	const kept = index.get(key);
	if (!kept || value.cardCode < kept.cardCode) index.set(key, value);

	return kept !== undefined && kept.cardCode !== value.cardCode;
}

/**
 * Per language, the four views of the card pages: a record per slug (`pages`), a print group per `cardGroupKey` (`prints`), each card's slug by its code
 * (`codes`) and the `set-number` tail of every slug (`tails`). It keeps what those need and never the raw rows, so the caller can free them.
 * Card codes are unique, since the publisher refuses a table that was read twice, so no view dedupes them.
 */
export class CardPageBuckets {
	private readonly cards: Card[];
	private readonly details: Record<string, CardDetails>;
	/** Every card with its own slug, in list order. */
	private readonly own: [cardCode: string, slug: string][] = [];
	/** The card that keeps each slug. */
	private readonly owners = new Map<string, Card>();
	private readonly pokemons: Pokemon[];
	private readonly prices: Record<string, PriceData>;
	private readonly setRows: Map<string, SetRow>;
	private readonly setSlugs = new Map<string, string>();
	/** `set-number` of a slug, only for a card that has both parts, so a URL with a wrong or stale name part still finds its card. */
	private readonly tailOwners = new Map<string, { cardCode: string; slug: string }>();
	private readonly versions: CardVersions;

	constructor(private readonly language: Language, input: CardPageInput) {
		this.cards = input.cards.map(toCard);
		this.details = input.details;
		this.pokemons = input.pokemons;
		this.prices = pricesByCardCode(input.prices);
		/** Keyed like `toSet` keys a set, the last row of an id wins like `setsById`. */
		this.setRows = new Map(input.sets.map(row => [row.set_id || '', row]));
		this.versions = input.versions;

		let collisions = 0;
		for (const card of this.cards) {
			const parts = cardSlugParts(card, language, this.setSlugs);
			const slug = parts.filter(Boolean).join('-');
			this.own.push([card.cardCode, slug]);
			if (keepLowest(this.owners, slug, card)) collisions++;

			const [, set, number] = parts;
			if (set && number) keepLowest(this.tailOwners, `${set}-${number}`, { cardCode: card.cardCode, slug });
		}

		if (collisions) console.warn(`${CATALOGUES[language].tables.cards}: ${collisions} card slugs shared by several cards`);
	}

	/** Each slug to the record of the card that owns it. */
	pages(): Record<string, CardRecord>[] {
		return intoBuckets(this.owners.entries().map(([slug, card]): [string, CardRecord] => {
			const versions = this.versions[card.cardCode];
			return [slug, {
				code: card.cardCode,
				details: this.details[card.cardCode],
				group: cardGroupKey(card),
				neighbours: setNeighbourLinks(this.language, card, this.cards, this.setSlugs),
				...(versions && { versions }),
			}];
		}));
	}

	/**
	 * Each `cardGroupKey` to every card of the group, with what the page of any of them draws. The group keeps the cards with no set name and the chains of
	 * every Pokédex number it holds, because it is stored once for all its prints: `cardPageSlice` drops what the shown card does not show.
	 */
	prints(): Record<string, PrintGroup<SetRow>>[] {
		const groups = new Map<string, Card[]>();
		for (const card of this.cards) {
			const key = cardGroupKey(card);
			const group = groups.get(key);
			if (group) group.push(card);
			else groups.set(key, [card]);
		}

		const byId = pokemonsById(this.pokemons);
		const best = bestCardByPokemon(this.cards, this.prices);

		return intoBuckets(groups.entries().map(([key, group]): [string, PrintGroup<SetRow>] => {
			const prints = group.toSorted((a, b) => (cardPrice(this.prices[b.cardCode]) ?? 0) - (cardPrice(this.prices[a.cardCode]) ?? 0));

			const ids = new Set<number>();
			for (const number of new Set(prints.map(card => card.pokemonNumber))) for (const id of chainIds(number, byId)) ids.add(id);

			const pokemonPaths: Record<number, string> = {};
			for (const id of ids) {
				const card = best.get(id);
				if (card) pokemonPaths[id] = cardPath(this.language, card, this.setSlugs);
			}

			return [key, {
				pokemonPaths,
				pokemons: ids.size ? this.pokemons.filter(pokemon => ids.has(pokemon.id)) : [],
				prices: Object.fromEntries(prints.flatMap(card => this.prices[card.cardCode] ? [[card.cardCode, this.prices[card.cardCode]]] : [])),
				prints,
				sets: [...new Set(prints.map(card => card.setId))].flatMap(setId => this.setRows.get(setId) ?? []),
			}];
		}));
	}

	/** Each card's own slug by its code: the slug a legacy `/card/<cardCode>` URL redirects to, which answers with the owner when another card shares it. */
	codes(): Record<string, string>[] {
		return intoBuckets(this.own);
	}

	/** The `set-number` tail of every slug to the slug of the card that owns it, for the URLs whose name part is stale. A single object, read on a slug miss only. */
	tails(): Record<string, string> {
		return Object.fromEntries(this.tailOwners.entries().map(([tail, { slug }]) => [tail, slug]));
	}
}
