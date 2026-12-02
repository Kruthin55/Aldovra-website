-- 2 Dec 2026: the join popup now also links Instagram; daily motivation strip counts as a place.
alter table public.channel_join_clicks drop constraint channel_join_clicks_channel_check, drop constraint channel_join_clicks_place_check;
alter table public.channel_join_clicks add constraint channel_join_clicks_channel_check check (channel = any (array['whatsapp','telegram','instagram'])),
  add constraint channel_join_clicks_place_check check (place = any (array['popup','card','jobs','daily','quick']));
