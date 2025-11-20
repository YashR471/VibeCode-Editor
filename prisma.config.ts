// prisma.config.ts
import dotenv from 'dotenv';
dotenv.config({ path: './.env' }); // load .env into process.env

// If you import helpers from ./prisma/config, load .env first so they can read it.
import { defineConfig, env } from './prisma/config';

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  engine: "classic",
  datasource: {
    url: env("DATABASE_URL"),
  },
});
