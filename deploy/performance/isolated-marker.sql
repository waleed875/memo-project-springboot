-- Only the dedicated performance Compose file mounts this initialization script.
create table system.memo_performance_fixture_guard (
  singleton boolean primary key default true check (singleton),
  marker text not null check (marker = 'SYNTHETIC-ONLY-MEMO-PERF-V1')
);
insert into system.memo_performance_fixture_guard(marker) values ('SYNTHETIC-ONLY-MEMO-PERF-V1');
