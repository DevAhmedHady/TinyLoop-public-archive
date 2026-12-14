# NInfer's pinned cache can be full before your first request

A successful pin (`pinned Host tier`) is not enough. On 2026-12-14 the server pinned 6.00 GiB, then its context store restored 4 old sessions, 5.98 GiB, into that same tier (`context store | ... restored 4 sessions, 5.98 GiB`). From then on most requests logged `context cache: no Host room for this request's endpoint (N MiB); the next turn resumes from the prompt's checkpoint`, and checkpoints were captured only now and then.

- Effect: append-only, byte-identical turns still miss (T1.8: 36 of 44 requests under 95% cached, lowest 0%). The harness prefix was fine (one hash, chain stable).
- Before any cache measurement, check the latest start for the `restored ... GiB` figure and grep recent lines for `no Host room`. If either is high, the numbers are about the server, not the harness.
- Freeing it is the developer's call (`--context-store-max-gib`, or clearing old sessions in `%LOCALAPPDATA%\ninfer\context-store`). Other clients on the same server also fill the tier.
- Details and measurements: `../NInferNotes.md`.
