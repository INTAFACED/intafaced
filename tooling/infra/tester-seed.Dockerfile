# The tester profile's image (docker-compose.tester.yml `seed`, `test-chain`, `test-venue`; J-home-ia-11 #1): the app
# image, plus anvil for the TEST chain (local-test-chain.mjs serve). The app image is the one compose builds for this stack
# (its `additional_contexts`), so the seed runs exactly the code the stack runs; anvil comes from the pinned foundry image
# docker-compose.yml's `evm` runs. LOCAL TEST only: no deployment builds it.
FROM app AS seed
USER root
COPY --from=foundry /usr/local/bin/anvil /usr/local/bin/anvil
USER node
