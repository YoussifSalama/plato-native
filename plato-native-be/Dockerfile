# Plato API. Build: prisma client + nest; run: node dist/main.
# The Prisma CLI stays in the image so the container can run `prisma db push` (Mongo indexes) at start.
FROM node:22-alpine AS build
RUN apk add --no-cache openssl
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine
# chromium + fonts: tailored resumes are rendered to PDF by a headless browser (resume/resume-render.ts).
# mongodb-tools: the nightly database backup (backup/backup.service.ts).
RUN apk add --no-cache openssl mongodb-tools chromium font-noto ttf-freefont
ENV NODE_ENV=production
ENV CHROMIUM_PATH=/usr/bin/chromium-browser
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
# The company catalogue sheet (data/company_sources.csv), read by CompanyCatalogService.
COPY --from=build /app/data ./data
COPY --from=build /app/package.json ./
# Paid job pages are saved here before the database (ingest.service.ts); docker-compose keeps it on a volume.
RUN mkdir ingest-backup && chown node:node ingest-backup
USER node
EXPOSE 3000
CMD ["sh", "-c", "npx prisma db push --skip-generate --accept-data-loss=false && node dist/main"]
