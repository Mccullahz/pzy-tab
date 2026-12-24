FROM node:22-alpine AS base

WORKDIR /app

# everything below runs as the unprivileged `node` user that ships with the
# image. it owns /app because vite writes its dep cache (node_modules/.vite)
# at runtime.
RUN chown node:node /app
USER node

# install exactly what package-lock.json pins.
COPY --chown=node:node package*.json ./
RUN npm ci

COPY --chown=node:node . .

EXPOSE 8000

# host/port live in vite.config.ts so the container and bare `npm run dev`
# behave identically.
#
# NOTE: this still runs the vite DEV server (the LAN tablets load it on :8000).
# the plan is a production build embedded in and served by roasterd
# (docs/ARCHITECTURE.md roadmap step 7), which retires this container.
CMD ["npm", "run", "dev"]
