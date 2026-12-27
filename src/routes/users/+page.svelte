<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import Avatar from '#components/auth/Avatar.svelte';
	import FilterBar from '#components/filters/FilterBar.svelte';
	import Select from '#components/filters/Select.svelte';
	import TextInput from '#components/filters/TextInput.svelte';
	import PageHeader, { type PageStat } from '#components/PageHeader.svelte';
	import PodiumCard from '#components/users/PodiumCard.svelte';
	import UserCard from '#components/users/UserCard.svelte';
	import { roundedEuros, timeAgo } from '#helpers/format.ts';
	import type { Collector } from '#lib/types.js';
	import ArrowUpDownIcon from '@lucide/svelte/icons/arrow-up-down';
	import GemIcon from '@lucide/svelte/icons/gem';
	import InfoIcon from '@lucide/svelte/icons/info';
	import LayersIcon from '@lucide/svelte/icons/layers';
	import SearchIcon from '@lucide/svelte/icons/search';
	import AlertTriangleIcon from '@lucide/svelte/icons/triangle-alert';
	import UserXIcon from '@lucide/svelte/icons/user-x';
	import UsersIcon from '@lucide/svelte/icons/users';
	import type { PageData } from './$types';

	interface Props {
		data: PageData;
	}

	let { data }: Props = $props();

	/** Each sort puts the highest key first; ties keep the order of the RPC, by unique cards then name. */
	const SORTS: Record<string, { key: (collector: Collector) => number; label: string }> = {
		unique: { key: collector => collector.unique_cards, label: 'Unique cards' },
		value: { key: collector => collector.total_value, label: 'Value' },
		sets: { key: collector => collector.sets, label: 'Sets' },
		active: { key: collector => Date.parse(collector.last_added_at ?? collector.created_at), label: 'Recently active' },
		newest: { key: collector => Date.parse(collector.created_at), label: 'Newest member' },
	};
	const SORT_OPTIONS = Object.entries(SORTS).map(([value, { label }]) => ({ label, value }));
	/** The DOM keeps the ranking order, and from `lg` the first place moves to the middle. */
	const PODIUM_ORDER = ['lg:order-2', 'lg:order-1 motion-safe:[animation-delay:80ms]', 'lg:order-3 motion-safe:[animation-delay:160ms]'];

	/** A shallow `goto` leaves `page.url` alone and sets `page.shallow`, which a Back into this entry restores. */
	const params = $derived((page.shallow?.url ?? page.url).searchParams);
	let query = $derived(params.get('q') ?? '');
	let sortBy = $derived(SORT_OPTIONS.find(({ value }) => value === params.get('sort'))?.value ?? 'unique');

	/** The list filters and sorts in the browser, so the address only has to follow the two controls. */
	function syncUrl() {
		const url = new URL(page.url.href);
		if (query) url.searchParams.set('q', query);
		else url.searchParams.delete('q');
		if (sortBy === 'unique') url.searchParams.delete('sort');
		else url.searchParams.set('sort', sortBy);
		goto(url, { replace: true, reset: false, shallow: true });
	}

	function changeSort(value: string) {
		sortBy = value;
		syncUrl();
	}

	const term = $derived(query.trim().toLowerCase());
	const matches = $derived(data.collectors.filter(collector => collector.username.toLowerCase().includes(term)));
	const ranked = $derived.by(() => {
		const { key } = SORTS[sortBy]!;
		return matches.filter(collector => collector.unique_cards > 0).toSorted((a, b) => key(b) - key(a));
	});
	const podium = $derived(sortBy === 'unique' && !term ? ranked.slice(0, 3) : []);
	const others = $derived(ranked.slice(podium.length));
	const newcomers = $derived(matches.filter(collector => !collector.unique_cards).toSorted((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)));

	/** Totals of every public collector, not of the search. */
	const stats = $derived.by((): PageStat[] => data.collectors.length ? [
		{ icon: UsersIcon, label: 'collectors', title: 'Members with a public profile', value: data.collectors.length.toLocaleString('en-US') },
		{ icon: LayersIcon, label: 'cards collected', title: 'Every copy in the public collections', value: data.collectors.reduce((sum, collector) => sum + collector.copies, 0).toLocaleString('en-US') },
		{ icon: GemIcon, label: 'total value', title: 'Cardmarket value of the public collections', value: roundedEuros(data.collectors.reduce((sum, collector) => sum + collector.total_value, 0)) },
	] : []);
</script>

<div class="container mx-auto space-y-6 px-4 pb-6 text-white">
	<PageHeader
		lede="Browse public collections, compare who holds the most cards, or search a collector by name."
		{stats}
		title="Users & Collectors"
	>
		{#snippet controls()}
			<FilterBar>
				{#snippet search()}
					<TextInput
						bind:value={query}
						clearable
						icon={SearchIcon}
						id="user-search"
						label="Search"
						onDebouncedInput={syncUrl}
						placeholder="Username..."
					/>
				{/snippet}
				{#snippet sort()}
					<Select activeCondition={sortBy !== 'unique'} bind:value={() => sortBy, changeSort} icon={ArrowUpDownIcon} id="user-sort" label="Sort by" options={SORT_OPTIONS} />
				{/snippet}
			</FilterBar>
		{/snippet}
	</PageHeader>

	{#if data.collectorsError}
		<div class="alert-error mx-auto max-w-md text-center">
			<AlertTriangleIcon class="mx-auto mb-3 text-red-400" size={40} />
			<h2 class="mb-1 text-xl font-semibold text-white">Error Loading Collectors</h2>
			<p class="text-gray-300">{data.collectorsError}</p>
		</div>
	{/if}

	{#if podium.length}
		<section aria-labelledby="podium-title">
			<h2 class="sr-only" id="podium-title">Top collectors</h2>
			<ol class="grid list-none gap-4 p-0 lg:grid-cols-[1fr_1.15fr_1fr] lg:items-end lg:gap-5" role="list">
				{#each podium as collector, index (collector.username)}
					<li class={['min-w-0 motion-safe:animate-reveal max-lg:mx-auto max-lg:w-full max-lg:max-w-md', PODIUM_ORDER[index]]}>
						<PodiumCard {collector} rank={index + 1} />
					</li>
				{/each}
			</ol>
		</section>
	{/if}

	{#if others.length}
		<section aria-labelledby="collectors-title">
			<h2 class="mb-3 flex items-baseline gap-2 text-xl font-bold text-gold-400 md:text-2xl" id="collectors-title">
				{podium.length ? 'More collectors' : 'Collectors'}
				<span class="text-sm font-normal text-gray-400 tabular-nums">{others.length.toLocaleString('en-US')}</span>
			</h2>
			<ul class="grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3" role="list">
				{#each others as collector (collector.username)}
					<li class="min-w-0">
						<UserCard {collector} />
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	{#if newcomers.length}
		<section aria-labelledby="newcomers-title">
			<h2 class="mb-3 text-lg font-bold text-gray-300" id="newcomers-title">Just getting started</h2>
			<ul class="flex list-none flex-col gap-2 p-0 sm:flex-row sm:flex-wrap" role="list">
				{#each newcomers as collector (collector.username)}
					<li class="min-w-0">
						<a
							aria-label="Profile of {collector.username}"
							class="focus-ring flex items-center gap-2.5 rounded-full border border-white/10 bg-gray-900 py-1.5 pr-4 pl-1.5 transition-colors hover:border-gold-400"
							href={resolve('/profile/[user]', { user: encodeURIComponent(collector.username) })}
						>
							<Avatar class="size-9 shrink-0 text-base" profileColor={collector.profile_color} username={collector.username} />
							<span class="min-w-0">
								<span class="block truncate text-sm font-semibold text-white">{collector.username}</span>
								<span class="flex gap-x-3 text-xs text-gray-400">
									<span>Joined {timeAgo(collector.created_at)}</span>
									{#if collector.wishlist_cards}
										<span class="text-gold-400">{collector.wishlist_cards.toLocaleString('en-US')} wished</span>
									{/if}
								</span>
							</span>
						</a>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	{#if term && !ranked.length && !newcomers.length && !data.collectorsError}
		<div class="mx-auto max-w-md rounded-2xl border border-white/10 bg-gray-900 px-4 py-8 text-center">
			<UserXIcon class="mx-auto mb-3 text-gray-400" size={40} />
			<h2 class="mb-1 text-xl font-semibold">No collector found</h2>
			<p class="break-words text-gray-400">No public profile matches <strong class="text-gold-400">"{query.trim()}"</strong>.</p>
		</div>
	{/if}

	<p class="flex items-center justify-center gap-2 rounded-lg border border-gray-700/50 bg-gray-800/50 p-3 text-center text-sm text-gray-400">
		<InfoIcon class="shrink-0" size={16} />
		Want to be on this page? Make your profile public and add cards to your collection.
	</p>
</div>
