# Migration incident notes

## Five rejected bookings

The first five-user k6 run returned five HTTP 400s. No booking was committed.
The browser tests used standard versioned UUIDs. The original k6 client
encodes 16 random bytes in UUID text form without setting version bits.
Java accepted those opaque keys. Zod's version-aware UUID check rejected
them. The API now checks the same hyphenated GUID shape and normalizes case.
The request key still needs the correct length, hex digits and separators.
Replaying the unchanged generator produced all five expected outcomes.

~~~mermaid
flowchart LR
  Error[HTTP error] --> ID[Find request ID]
  ID --> Stage{Stage}
  Stage -->|Setup| Stop[Stop invalid attempt]
  Stage -->|Uncertain commit| Key[Retry original key]
  Key --> Read[Read current entry]
  Stage -->|Delivery| Lease[Inspect lease and attempts]
  Lease --> Inbox[Check unique inbox event]
~~~

## Mobile discovery

The portal sent an empty date when a resident searched by location alone.
The first browser run failed because the API required an ISO date even for
an empty filter. Treating only the empty string as absent restored the mobile
journey. The invalid date check remains in place.

For the earlier Java pool and failover experiments see BENCHMARKS.md.
