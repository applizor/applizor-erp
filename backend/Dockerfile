# Dependencies Stage
FROM node:22-alpine AS deps

WORKDIR /app

# Install OpenSSL for Prisma
RUN apk add --no-cache openssl openssl-dev

# Install dependencies
COPY package*.json ./
RUN npm ci

# Full source stage (used by development target)
FROM deps AS builder
COPY . .

# Development stage (stops here for fast builds)
FROM builder AS development
RUN npx prisma generate
# No build here, will run via volume + npm run dev

# Production Build (copy only schema, configs, and src — excludes .env, tests, logs, uploads)
FROM deps AS build-prod
COPY tsconfig.json tsconfig.build.json ./
COPY prisma ./prisma
COPY src ./src
RUN npx prisma generate
RUN npm run build

# Remove devDependencies
RUN npm prune --production

# Production Stage
FROM node:22-alpine AS runner

WORKDIR /app

# Install OpenSSL for Prisma (runtime)
RUN apk add --no-cache openssl

# Copy artifacts from builder
COPY --from=build-prod /app/package*.json ./
COPY --from=build-prod /app/node_modules ./node_modules
COPY --from=build-prod /app/dist ./dist
COPY --from=build-prod /app/prisma ./prisma

# Set environment
ENV NODE_ENV=production

# Expose port
EXPOSE 5000

# Start application
CMD ["node", "dist/src/server.js"]
