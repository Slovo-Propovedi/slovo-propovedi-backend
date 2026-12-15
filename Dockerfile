###################
# BUILD FOR LOCAL DEVELOPMENT
###################

FROM node:26-alpine AS development

# Create app directory
WORKDIR /usr/src/app

# Copy application dependency manifests to the container image.
# A wildcard is used to ensure copying both package.json AND package-lock.json (when available).
# Copying this first prevents re-running npm install on every code change.
COPY --chown=node:node package*.json ./

# Install app dependencies from the lockfile (`npm ci` is reproducible, `npm install` is not)
RUN npm ci

# Bundle app source
COPY --chown=node:node . .

# Use the node user from the image (instead of the root user)
USER node

###################
# BUILD FOR PRODUCTION
###################

FROM node:26-alpine AS build

WORKDIR /usr/src/app

COPY --chown=node:node package*.json ./

# In order to run `npm run build` we need access to the Nest CLI which is a dev dependency. In the previous development stage we ran `npm ci` which installed all dependencies, so we can copy over the node_modules directory from the development image
COPY --chown=node:node --from=development /usr/src/app/node_modules ./node_modules

COPY --chown=node:node . .

# Cap the Node.js heap so the build stays within the Docker build memory limit
# (configured via `slovo_backend_container_image_build_memory` in the playbook).
ENV NODE_OPTIONS="--max-old-space-size=768"

# Run the build command which creates the production bundle
RUN npm run build

# Set NODE_ENV environment variable
ENV NODE_ENV=production

# Install only production dependencies, strictly from the lockfile.
# `npm ci` wipes node_modules first; `--ignore-scripts` is needed because the
# root `prepare` hook (`husky`) is a devDependency and is absent here.
# `npm rebuild` then runs the dependencies' install scripts (bcrypt's native
# build) without re-running the root hook.
RUN npm ci --omit=dev --ignore-scripts && npm rebuild && npm cache clean --force

USER node

###################
# PRODUCTION
###################

FROM node:26-alpine AS production

# OCI source label: links the image in the Forgejo container registry back to
# this repository's Packages tab (belt-and-suspenders alongside the
# registry-path naming convention). No hardcoded value: the release workflow
# injects it via --build-arg OCI_IMAGE_SOURCE="${REPOSITORY_URL}/${GITHUB_REPOSITORY}".
# The ARG (no default) is declared in this stage scope, next to the LABEL it
# feeds (Dockerfile limitation: one variable per LABEL instruction).
ARG OCI_IMAGE_SOURCE
LABEL org.opencontainers.image.source=$OCI_IMAGE_SOURCE

# Copy the bundled code from the build stage to the production image
COPY --chown=node:node --from=build /usr/src/app/node_modules ./node_modules
COPY --chown=node:node --from=build /usr/src/app/dist ./dist

# Never run as root. The deployment unit may override uid/gid
# (`--user=$SLOVO_UID:$SLOVO_GID`), but the image default stays unprivileged.
USER node

# Start the server using the production build
CMD [ "node", "dist/main.js" ]

# Verify the container is healthy by polling the /health endpoint
HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
  CMD wget -q -O /dev/null http://localhost:3000/health || exit 1
