-- Daily in-app reminders only. UTC 04/10/16 = 09/15/21 Asia/Tashkent.
create extension if not exists pg_cron;
select cron.schedule('sfp-test-inbox','0 4,10,16 * * *',
  $job$select sfp_test.remind(now()); delete from sfp_test.event_ids where received<now()-interval '10 days';$job$);
