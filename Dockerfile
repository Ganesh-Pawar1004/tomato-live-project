FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev && npm cache clean --force
COPY --chown=node:node . .
USER node
EXPOSE 8000
CMD ["sh","-c","node scripts/migrate.js && exec node src/index.js"]
