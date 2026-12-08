import * as path from 'path';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { getDatabaseUrl } from '../config/env';
import { pgSslOption } from './data-source';

const dbUrl = getDatabaseUrl();
// Match compiled `.js` migrations in dist/ (without accidentally matching `*.d.ts`), or `.ts` under ts-node.
const migrations = [
  path.join(__dirname, __filename.endsWith('.js') ? 'migrations/*.js' : 'migrations/*.ts'),
];

@Module({
  imports: [
    TypeOrmModule.forRoot(
      dbUrl
        ? {
            type: 'postgres',
            url: dbUrl,
            autoLoadEntities: true,
            // Production uses explicit versioned TypeORM migrations; never enable schema auto-sync by default.
            synchronize: false,
            migrations,
            migrationsRun: process.env.DB_MIGRATIONS_RUN !== 'false',
            ssl: pgSslOption(),
            logging: false,
          }
        : {
            type: 'better-sqlite3',
            database: process.env.DB_PATH || './water.sqlite',
            autoLoadEntities: true,
            synchronize: process.env.DB_SYNC === 'false' ? false : true,
            migrations,
            migrationsRun: process.env.DB_MIGRATIONS_RUN === 'true',
            logging: false,
          },
    ),
  ],
})
export class DatabaseModule {}
