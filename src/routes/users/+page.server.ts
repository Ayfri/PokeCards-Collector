import type { PageServerLoad } from './$types';
import { ogImage } from '#helpers/og-image.ts';
import { breadcrumbs } from '#helpers/seo.ts';
import { getCollectors } from '#lib/services/profiles.ts';
import { BASE_URL } from '#src/constants.ts';

export const load: PageServerLoad = async () => {
	const { data, error } = await getCollectors();
	if (error) console.error('Error loading collectors:', error);

	const collectors = data ?? [];
	const ranked = collectors.filter(collector => collector.unique_cards > 0);

	return {
		breadcrumbs: breadcrumbs({ name: 'Collectors', url: '/users' }),
		collectors,
		collectorsError: error ? 'Could not fetch the collectors.' : null,
		description: 'Browse the public Pokémon TCG collections on PokéCards-Collector. See who holds the most unique and most valuable cards, and search a collector by name.',
		image: ogImage({ kind: 'page', name: 'users' }, 'The Pokémon TCG collectors sharing their collections on PokéCards-Collector'),
		keywords: ['Pokémon TCG collectors', 'public Pokémon collections', 'Pokémon card collection ranking'],
		schemas: [{
			'@type': 'ItemList',
			itemListElement: ranked.map((collector, index) => ({
				'@type': 'ListItem',
				name: collector.username,
				position: index + 1,
				url: `${BASE_URL}/profile/${collector.username}`,
			})),
			name: 'Pokémon TCG collectors',
			numberOfItems: ranked.length,
		}],
		title: 'Pokémon TCG Collectors',
		type: 'CollectionPage' as const,
	};
};
