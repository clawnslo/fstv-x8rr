# FStv x8rr fork

Pinned from https://github.com/x8rr/movies at commit
`831246f986946146509a1c92c1a19ddb079a1747` (MIT, upstream LICENSE retained).
Only the Dockerfile was changed: non-root `bun` user and default HOST/PORT.

Upstream warning: this server executes JavaScript downloaded from third-party
streaming sites with `node:vm`, which is not a security boundary. It runs in
its own container with only `TMDB_API_KEY` as a secret.
