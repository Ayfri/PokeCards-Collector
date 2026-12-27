<script lang="ts">
	import { resolve } from '$app/paths';
	import Avatar from '#components/auth/Avatar.svelte';
	import CardFan from '#components/users/CardFan.svelte';
	import CollectorFigures from '#components/users/CollectorFigures.svelte';
	import { pluralize, roundedEuros, timeAgo } from '#helpers/format.ts';
	import type { Collector } from '#lib/types.js';
	import { profileColorOf } from '#src/constants.ts';

	interface Props {
		collector: Collector;
		/** 1, 2 or 3. */
		rank: number;
	}

	let { collector, rank }: Props = $props();

	/** Gold, silver and bronze: the badge, then the line along the top edge of the tile. */
	const MEDALS = [
		{ badge: 'from-gold-200 to-gold-600 text-black', edge: 'via-gold-400' },
		{ badge: 'from-gray-50 to-gray-400 text-black', edge: 'via-gray-200' },
		{ badge: 'from-amber-600 to-amber-900 text-white', edge: 'via-amber-600' },
	];

	const medal = $derived(MEDALS[rank - 1]);
	const first = $derived(rank === 1);
</script>

<a
	aria-label="Profile of {collector.username}, rank {rank}: {pluralize(collector.unique_cards, 'unique card')} worth {roundedEuros(collector.total_value)}"
	class={[
		'group focus-ring relative isolate flex h-full flex-col items-center overflow-hidden rounded-3xl border border-white/10 bg-gray-900 px-4 pb-4 text-center shadow-2xl transition duration-300 hover:border-(--accent) motion-safe:hover:-translate-y-1.5',
		first ? 'pt-3 lg:pt-5' : 'pt-3',
	]}
	href={resolve('/profile/[user]', { user: encodeURIComponent(collector.username) })}
	style="--accent: {profileColorOf(collector.profile_color)}"
>
	<div
		class="pointer-events-none absolute inset-0 -z-10"
		style="background: radial-gradient(ellipse 85% 50% at 50% 25%, color-mix(in oklab, var(--accent) 45%, transparent), transparent), radial-gradient(ellipse 90% 35% at 50% 100%, color-mix(in oklab, var(--accent) 18%, transparent), transparent)"
	></div>
	<div class="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(circle,rgb(255_255_255/0.07)_1px,transparent_1px)] bg-size-[18px_18px] mask-b-from-20% mask-b-to-70%"></div>
	<div class={['pointer-events-none absolute inset-x-6 top-0 h-0.5 bg-linear-to-r from-transparent to-transparent', medal?.edge]}></div>

	<CardFan cards={collector.top_cards} class={['w-full', first ? 'h-40 xl:h-48' : 'h-36 xl:h-40']} eager />

	<div class="relative z-20 -mt-6">
		<div class="rounded-full bg-gray-900 p-1 ring-2 ring-(--accent)">
			<Avatar class={first ? 'size-16 text-3xl' : 'size-14 text-2xl'} profileColor={collector.profile_color} username={collector.username} />
		</div>
		<span class={['absolute -right-2 -bottom-1 flex size-7 items-center justify-center rounded-full border-2 border-gray-900 bg-linear-to-br text-sm font-bold shadow-lg', medal?.badge]}>
			{rank}
		</span>
	</div>

	<h3 class={['mt-1 w-full truncate font-bold text-white', first ? 'text-2xl' : 'text-xl']}>{collector.username}</h3>
	<p class={['leading-none font-bold text-gold-400 tabular-nums', first ? 'text-5xl' : 'text-4xl']}>{collector.unique_cards.toLocaleString('en-US')}</p>
	<p class="mt-1 text-xs tracking-[0.2em] text-gray-300 uppercase">unique {collector.unique_cards === 1 ? 'card' : 'cards'}</p>

	<CollectorFigures class="mt-3 w-full" {collector} />

	<p class="mt-2 flex flex-wrap justify-center gap-x-4 text-xs text-gray-400">
		<span>Joined {timeAgo(collector.created_at)}</span>
		{#if collector.last_added_at}
			<span>Last card {timeAgo(collector.last_added_at)}</span>
		{/if}
	</p>
</a>
