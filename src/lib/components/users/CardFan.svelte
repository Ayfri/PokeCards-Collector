<script lang="ts">
	import CardImage from '#components/card/CardImage.svelte';
	import type { Collector } from '#lib/types.js';
	import type { ClassValue } from 'svelte/elements';

	interface Props {
		cards: Collector['top_cards'];
		/** Sizes the box: a card takes 86% of its height, and a full fan spreads to about 1.55 times the height. */
		class: ClassValue;
		/** For a fan above the fold. */
		eager?: boolean;
	}

	let { cards, class: classNames, eager = false }: Props = $props();

	/** By number of cards, then by price rank: the priciest is listed first and drawn in front. The fan opens further on hover and keyboard focus. */
	const PLACES = [
		['motion-safe:group-hover:-translate-y-1.5 motion-safe:group-focus-visible:-translate-y-1.5'],
		[
			'z-10 translate-x-[22%] rotate-6 motion-safe:group-hover:translate-x-[34%] motion-safe:group-hover:rotate-9 motion-safe:group-focus-visible:translate-x-[34%] motion-safe:group-focus-visible:rotate-9',
			'-translate-x-[22%] -rotate-6 motion-safe:group-hover:-translate-x-[34%] motion-safe:group-hover:-rotate-9 motion-safe:group-focus-visible:-translate-x-[34%] motion-safe:group-focus-visible:-rotate-9',
		],
		[
			'z-10 motion-safe:group-hover:-translate-y-2 motion-safe:group-focus-visible:-translate-y-2',
			'-translate-x-[46%] -rotate-12 brightness-75 motion-safe:group-hover:-translate-x-[53%] motion-safe:group-hover:-rotate-15 motion-safe:group-hover:brightness-100 motion-safe:group-focus-visible:-translate-x-[53%] motion-safe:group-focus-visible:-rotate-15',
			'translate-x-[46%] rotate-12 brightness-75 motion-safe:group-hover:translate-x-[53%] motion-safe:group-hover:rotate-15 motion-safe:group-hover:brightness-100 motion-safe:group-focus-visible:translate-x-[53%] motion-safe:group-focus-visible:rotate-15',
		],
	];
</script>

<div aria-hidden="true" class={['relative', classNames]}>
	<!-- Keyed by position: two owned codes can share one scan. -->
	{#each cards as { image }, index (index)}
		<div class={['absolute inset-x-0 bottom-[7%] mx-auto aspect-245/337 h-[86%] origin-bottom transition-all duration-500 motion-reduce:transition-none', PLACES[cards.length - 1]?.[index]]}>
			<CardImage alt="" class="size-full rounded-[4.5%] object-cover shadow-lg shadow-black/60" imageUrl={image} lazy={!eager} lowRes />
		</div>
	{/each}
</div>
