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
	}

	let { collector }: Props = $props();
</script>

<a
	aria-label="Profile of {collector.username}: {pluralize(collector.unique_cards, 'unique card')} worth {roundedEuros(collector.total_value)}"
	class="group focus-ring relative isolate flex h-full flex-col gap-2 overflow-hidden rounded-2xl border border-white/10 bg-gray-900 p-3.5 shadow-lg transition duration-300 hover:border-(--accent) motion-safe:hover:-translate-y-1"
	href={resolve('/profile/[user]', { user: encodeURIComponent(collector.username) })}
	style="--accent: {profileColorOf(collector.profile_color)}"
>
	<div
		class="pointer-events-none absolute inset-0 -z-10"
		style="background: radial-gradient(ellipse 60% 80% at 100% 0%, color-mix(in oklab, var(--accent) 24%, transparent), transparent)"
	></div>

	<div class="flex items-center gap-2.5">
		<Avatar class="size-10 shrink-0 text-lg" profileColor={collector.profile_color} username={collector.username} />
		<div class="min-w-0">
			<h3 class="truncate text-lg leading-tight font-bold text-white transition-colors group-hover:text-gold-400">{collector.username}</h3>
			<p class="truncate text-xs text-gray-400">Joined {timeAgo(collector.created_at)}</p>
		</div>
	</div>

	<div class="flex items-center justify-between gap-2">
		<p class="min-w-0">
			<span class="block text-4xl leading-none font-bold text-gold-400 tabular-nums">{collector.unique_cards.toLocaleString('en-US')}</span>
			<span class="mt-1 block text-xs text-gray-300">unique {collector.unique_cards === 1 ? 'card' : 'cards'}</span>
			{#if collector.last_added_at}
				<span class="mt-1.5 block text-xs text-gray-400">Last card {timeAgo(collector.last_added_at)}</span>
			{/if}
		</p>
		<CardFan cards={collector.top_cards} class="h-24 w-40 shrink-0 xl:h-28 xl:w-44" />
	</div>

	<CollectorFigures {collector} />
</a>
