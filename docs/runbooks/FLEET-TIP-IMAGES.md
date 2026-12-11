# Fleet tip images (D26-P2-04)

The running fleet is the image built from the git tip you meant, or it is refused. Proof: `pnpm fleet:tip-images` (`tooling/scripts/fleet-tip-image.mjs`).

- **Local:** `pnpm platform:up` (`docker compose -f docker-compose.apps.yml up -d --build`) always builds `intafaced/app:dev` from this tree. `pnpm platform:reset` is `down -v` then the same. `pnpm platform:ps` shows every service healthy and migrate `Exited (0)`.
- **Staging:** pull the GHCR digest, `docker tag` it to `intafaced/app:dev`, inspect that the tag is the pulled digest, then `up -d --no-build` (`.github/workflows/staging-deploy.yml`). Building on the host would replace reviewed bytes with whatever is on disk.

Namesquatting trap: `intafaced/app:dev` is unqualified, and this project does not control `docker.io/intafaced/app`. If the tag is missing locally, `compose up` pulls it from Docker Hub and the fleet is not ours.

Do not:

- run `up -d` without `--build` as the everyday local command;
- `docker pull intafaced/app:dev` from Hub, or retag a random local image as it;
- add a second runtime Dockerfile or compose stack, or bring `01_wallet_rpc` into this compose file.

Run `pnpm platform:up` again after every fetch; a running laptop does not follow origin/main.
