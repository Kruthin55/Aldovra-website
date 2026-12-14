-- 11 more employer boards (14 Dec 2026, founder asked to add fresher-hiring boards). About 330 Greenhouse/Lever/Ashby
-- boards and a few Workday early-career sites were probed through pg_net; these had live India listings, and each
-- had at least one India role passing job_fresher_ok at the time (bureau, fourkites, valgenesis have India roles that
-- regularly include interns). Most Indian startups do not use these public ATS boards, and startup boards are mostly
-- experienced roles, so expect a modest gain (about 15 fresher jobs). The sync still applies the India + fresher filters.
insert into public.job_sources (provider, board_token, company_name, enabled) values
 ('greenhouse','karya','Karya',true),
 ('greenhouse','celonis','Celonis',true),
 ('greenhouse','towerresearchcapital','Tower Research Capital',true),
 ('greenhouse','alphagrepsecurities','AlphaGrep',true),
 ('greenhouse','inizio','Inizio',true),
 ('greenhouse','fourkites','FourKites',true),
 ('lever','stable-money1','Stable Money',true),
 ('lever','nium','Nium',true),
 ('lever','acceldata','Acceldata',true),
 ('lever','valgenesis','ValGenesis',true),
 ('ashby','bureau','Bureau',true)
on conflict (provider, board_token) do nothing;
