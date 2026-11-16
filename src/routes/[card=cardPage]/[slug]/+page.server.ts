import { error, redirect } from '@sveltejs/kit';
import { findCardSlug, getCardPage } from '#helpers/catalogue-data.ts';
import { CATALOGUES } from '#helpers/catalogues.ts';
import { cardOgVersion, ogImage } from '#helpers/og-image.ts';
import { cardPageSlice, cardPrice, cardSlugPath, formatCardNumber, setPath } from '#helpers/card-utils.ts';
import { article, breadcrumbs, cardSchema } from '#helpers/seo.ts';
import type { PageServerLoad } from './$types';

/**
 * The English page and the Japanese and French ones share this load. Their wording differs where `english` is tested, and every other line reads the catalogue of `params.card`.
 * It reads no `locals`, cookie or header: the route is cached for visitors without a session, so its HTML depends on the path and the catalogue only.
 */
export const load: PageServerLoad = async ({ params }) => {
	const language = params.card;
	const english = language === 'en';
	const catalogue = CATALOGUES[language];
	const { adjective } = catalogue;
	/** The slug is compared in NFC and lowercase, since a Japanese slug reaches the server percent-encoded in either normalization form. */
	const wanted = params.slug.normalize('NFC').toLowerCase();
	const page = await getCardPage(language, wanted);

	if (!page) {
		/** A slug that misses (the name was renamed, or typed wrong) points at the card of its `set-number` tail, when it has one. */
		const slug = await findCardSlug(language, wanted);
		if (slug === undefined) throw error(404, 'Card not found');

		redirect(301, cardSlugPath(language, slug));
	}

	/** Built from the slug, so it never follows the request's percent-encoding of it. */
	const canonical = cardSlugPath(language, wanted);

	if (params.slug !== wanted) {
		redirect(301, canonical);
	}

	const { card, group, record } = page;
	const pokemon = card.pokemonNumber && (!english || card.supertype?.toLowerCase() === 'pokémon') ? group.pokemons.find(({ id }) => id === card.pokemonNumber) : undefined;
	const set = group.sets.find(({ setId }) => setId === card.setId);
	const price = group.prices[card.cardCode];
	const value = cardPrice(price);

	/**
	 * The title has the set, the printed number and "Price" because people search for a card that way ("Charizard ex 199/165 price", "Dracaufeu-ex 125/197"),
	 * and price sites (PriceCharting, TCGplayer) title their card pages the same.
	 */
	const numbering = card.localId ? ` ${formatCardNumber(card.localId, set?.printedTotal)}` : '';
	const rarity = english ? card.rarity || 'Pokémon' : card.rarity;

	return {
		...cardPageSlice(card, group),
		/** The same trail the English set page publishes, so a card sits under its set rather than under the unfiltered grid. */
		breadcrumbs: breadcrumbs(
			...(english
				? set ? [{ name: 'Sets', url: catalogue.setsRoute }, { name: set.name, url: setPath(set, catalogue) }] : [{ name: 'Cards', url: catalogue.gridRoute }]
				: [{ name: `${adjective} cards`, url: catalogue.gridRoute }, ...(set ? [{ name: set.name, url: setPath(set, catalogue) }] : [])]),
			{ name: card.name, url: canonical },
		),
		canonical,
		/** The first sentence answers the query alone, since answer engines quote the start of a page far more than the rest. The price comes last because it goes stale first. */
		description: [
			english
				? `${card.name}${numbering} is ${article(rarity)} ${rarity} card from the ${card.setName} Pokémon TCG set`
				: `${card.name}${numbering} is a ${adjective} Pokémon TCG card${rarity ? ` of rarity ${rarity}` : ''} from the ${card.setName} set`,
			card.artist ? `, illustrated by ${card.artist}` : '',
			'.',
			value ? ` It trades around €${value.toFixed(2)} on Cardmarket.` : '',
			english && pokemon?.description ? ` ${pokemon.description}` : '',
		].join('').slice(0, 300),
		image: ogImage(
			{ code: card.cardCode, kind: 'card', language },
			`${card.name} ${english ? '' : `${adjective} `}Pokémon card from ${card.setName}`,
			...cardOgVersion(card, set),
		),
		keywords: (english
			? [card.name, `${card.name} price`, card.setName, card.rarity, card.artist, 'Pokémon TCG']
			: [card.name, `${card.name} ${adjective.toLowerCase()} card`, card.setName, `${adjective} Pokémon TCG`]
		).filter(Boolean),
		neighbours: record.neighbours,
		schemas: [cardSchema(card, price, pokemon, set, catalogue)],
		title: `${card.name}${numbering} - ${card.setName} Price${english ? '' : ` (${adjective})`}`,
		type: 'Product' as const,
		versions: { [language]: canonical, ...record.versions },
	};
};
