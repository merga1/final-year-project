'use strict';
// Vercel serverless entry point. Requires DATABASE_URL (or POSTGRES_URL) and JWT_SECRET in env.
require('dotenv').config();
require('reflect-metadata');

// Ensure pg driver is retained in package bundle
try {
  require('pg');
} catch (_) {}

if (!process.env.DATABASE_URL && !process.env.POSTGRES_URL) {
  throw new Error('DATABASE_URL or POSTGRES_URL environment variable is required.');
}
if (!process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET environment variable is required.');
}

const express = require('express');
const server = express();
let appReady = null;

async function bootstrap() {
  const { NestFactory } = require('@nestjs/core');
  const { ExpressAdapter } = require('@nestjs/platform-express');
  const { AppModule } = require('../dist/app.module');
  const { configureApp } = require('../dist/app.config');

  const app = await NestFactory.create(AppModule, new ExpressAdapter(server), {
    logger: ['error', 'warn'],
    rawBody: true,
  });
  configureApp(app);
  await app.init();
}

module.exports = async function handler(req, res) {
  try {
    if (!appReady) {
      appReady = bootstrap().catch((err) => {
        appReady = null;
        throw err;
      });
    }
    await appReady;
    server(req, res);
  } catch (err) {
    console.error('Vercel serverless bootstrap failed:', err.message);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          error: 'Backend initialization failed',
        }),
      );
    }
  }
};
