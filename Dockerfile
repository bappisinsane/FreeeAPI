FROM node:22-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npx playwright install --with-deps chromium

ENV PORT=1337
EXPOSE 1337

CMD ["npm", "start"]
