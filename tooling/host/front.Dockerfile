# What ends HTTPS on a real host: Caddy as its makers publish it, by its exact content. It has a file of its own because Dependabot
# keeps the images in Dockerfiles current, and doesn't read host.yml.
FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
