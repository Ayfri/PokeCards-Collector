-- Every public collector with the figures the Users page draws, in one call: `unique_cards` and `copies` count orphan rows too, codes no table carries,
-- like `owned_cards` does, and the code to catalogue and price rules are the ones of `owned_cards`. `top_cards` holds the three priciest cards that have a scan.
-- Security invoker, and `is_public` is tested on top of the policies: an owner or a service role calling it never gets a private profile either.
create or replace function public.collectors(p_limit integer default 200)
returns table (
	username text,
	profile_color text,
	created_at timestamptz,
	unique_cards integer,
	copies integer,
	total_value double precision,
	sets integer,
	last_added_at timestamptz,
	wishlist_cards integer,
	top_cards jsonb
)
language sql
stable
security invoker
set search_path = ''
as $$
	with owned as (
		select c.username, c.card_code, count(*)::int as copies, max(c.created_at) as added_at
		from public.collections c
		join public.profiles p on p.username = c.username and p.is_public
		group by c.username, c.card_code
	),
	found as (
		select o.username, o.copies, o.added_at,
			case when e.card_code is not null then 'en:' || e.set_id when j.card_code is not null then 'ja:' || j.set_id when f.card_code is not null then 'fr:' || f.set_id end as set_key,
			coalesce(e.name, j.name, f.name) as name,
			coalesce(e.image, j.image, f.image) as image,
			greatest(coalesce(ep.simple, ep.trend, ep.avg30, ep.low, jp.simple, jp.trend, jp.avg30, jp.low, fp.simple, fp.trend, fp.avg30, fp.low), 0)::text::float8 as price
		from owned o
		left join public.cards e on e.card_code = o.card_code and o.card_code !~ '^[^_]+_\d+_fr'
		left join public.prices ep on ep.card_code = e.card_code
		left join public.jp_cards j on j.card_code = o.card_code and e.card_code is null and o.card_code !~ '^[^_]+_\d+_fr'
		left join public.jp_prices jp on jp.card_code = j.card_code
		left join public.fr_cards f on f.card_code = o.card_code and o.card_code ~ '^[^_]+_\d+_fr'
		left join public.fr_prices fp on fp.card_code = f.card_code
	),
	totals as (
		select f.username, count(*)::int as unique_cards, sum(f.copies)::int as copies, round(sum(f.price * f.copies)::numeric, 2)::float8 as total_value,
			count(distinct f.set_key)::int as sets, max(f.added_at) as last_added_at
		from found f
		group by f.username
	),
	ranked as (
		select f.username, f.image, f.name, row_number() over (partition by f.username order by f.price desc, f.name) as position
		from found f
		where f.image is not null
	),
	tops as (
		select r.username, jsonb_agg(jsonb_build_object('image', r.image, 'name', r.name) order by r.position) as top_cards
		from ranked r
		where r.position <= 3
		group by r.username
	),
	wished as (
		select w.username, count(distinct w.card_code)::int as wishlist_cards
		from public.wishlists w
		group by w.username
	)
	select p.username, p.profile_color, p.created_at,
		coalesce(t.unique_cards, 0), coalesce(t.copies, 0), coalesce(t.total_value, 0), coalesce(t.sets, 0), t.last_added_at,
		coalesce(w.wishlist_cards, 0), coalesce(s.top_cards, '[]'::jsonb)
	from public.profiles p
	left join totals t on t.username = p.username
	left join tops s on s.username = p.username
	left join wished w on w.username = p.username
	where p.is_public
	order by coalesce(t.unique_cards, 0) desc, p.username
	limit p_limit;
$$;

-- PostgREST publishes the function under /rest/v1/rpc, and EXECUTE is granted to PUBLIC by default.
revoke execute on function public.collectors(integer) from public;
grant execute on function public.collectors(integer) to anon, authenticated, service_role;
