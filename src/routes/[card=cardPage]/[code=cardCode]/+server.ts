import { error, redirect } from '@sveltejs/kit';
import { cardSlugPath } from '#helpers/card-utils.ts';
import { getCardSlug } from '#helpers/catalogue-data.ts';
import type { RequestHandler } from './$types';

/** The card codes that predate the readable URLs: every old link, sitemap entry and share still lands on the card. */
export const GET: RequestHandler = async ({ params }) => {
	const slug = await getCardSlug(params.card, params.code);
	if (slug === undefined) error(404, 'Card not found');

	redirect(301, cardSlugPath(params.card, slug));
};
