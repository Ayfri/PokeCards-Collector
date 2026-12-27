<script lang="ts">
	import { roundedEuros } from '#helpers/format.ts';
	import type { Collector } from '#lib/types.js';
	import type { ClassValue } from 'svelte/elements';

	interface Props {
		class?: ClassValue;
		collector: Collector;
	}

	let { class: classNames, collector }: Props = $props();

	const figures = $derived([
		{ label: 'Value', value: roundedEuros(collector.total_value) },
		{ label: 'Sets', value: collector.sets.toLocaleString('en-US') },
		{ label: 'Wishlist', value: collector.wishlist_cards.toLocaleString('en-US') },
	]);
</script>

<dl class={['grid grid-cols-3 divide-x divide-white/10 rounded-lg border border-white/10 bg-black/35 py-1.5 text-center', classNames]}>
	{#each figures as { label, value } (label)}
		<div class="min-w-0 px-1">
			<dt class="text-[0.65rem] tracking-wider text-gray-400 uppercase">{label}</dt>
			<dd class="truncate text-sm font-semibold text-white tabular-nums">{value}</dd>
		</div>
	{/each}
</dl>
