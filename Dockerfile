# Base image ships Chromium already matching this exact Playwright version —
# no `npx playwright install` needed at build time. Bump the tag if you bump
# the `playwright` dependency in package.json.
FROM mcr.microsoft.com/playwright:v1.60.0-jammy

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

# DEFAULT_HOST, not EAKOMADORI_HOST: a baked-in EAKOMADORI_HOST would silently beat
# the deprecated EAVEXA_HOST that an existing deployment may pass to the container.
ENV NODE_ENV=production \
    DEFAULT_HOST=0.0.0.0 \
    CHROME_SANDBOX=auto

EXPOSE 8123

CMD ["node", "src/cli/cli.js", "serve"]
