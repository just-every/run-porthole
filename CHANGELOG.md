# Changes

## 0.1.3 (17 Dec 2026)

- Compare requests, errors and p95 latency across services, then expand a row to inspect evidence or follow a link back to the trace. Services groups dependencies by source and shows when retained spans provide no request latency.
- Back up the installation, update from v0.1.2 to v0.1.3 and rebuild. No migrations or settings changes are required. Open Services from Traces and check the evidence for a service. To roll back, rebuild v0.1.2 with the same data and settings.

## 0.1.2 (2 Dec 2026)

- rer 0.2.177: setup finishes inside an agent sandbox that refuses ps

## 0.1.1 (30 Nov 2026)

- The demo opens on Northstar Market's checkout trace, with sampled latency and retained query, log, profile, and deploy evidence.
- Explore the related services, dashboard, monitors, and investigation notebook from the disposable workspace.

## 0.1.0 (27 Nov 2026)

First published release.

- Mail off by default for a hosted installation: `MAIL_PROVIDER=none` needs no sender or mail key, every send is refused with `mail_off` without contacting a provider, and the owner signs in with `rer signin`.
- RER 0.2.143. The demo workflow deploys each published release at its tag.
- The agent door and Business settings are Base 6e207e22's (rer 0.2.143), so the hosted agent-door conformance passes (865/865): auth-first challenge, Business relay and stop, erasure and replay custody. New migrations `0068_agent_door_relay_upgrade.sql` and `0069_business_retired.sql`; `/api/rer/agent-decisions` is routed to the door.
- RELEASE.json lists all 72 migrations (69 core, 3 analytics Worker).
