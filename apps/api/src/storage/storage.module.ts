import { Global, Inject, Injectable, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import type { ProjectFilesCleanup } from '../projects/projects.service.js';
import { LocalStorageProvider, type StorageProvider } from './storage.provider.js';

export const STORAGE = Symbol('STORAGE');

/** Deletes files best-effort; failures are logged and left for the cleanup job. */
@Injectable()
export class StorageCleaner implements ProjectFilesCleanup {
  private readonly logger = new Logger(StorageCleaner.name);

  constructor(@Inject(STORAGE) private readonly storage: StorageProvider) {}

  async deleteFiles(storageKeys: string[]): Promise<void> {
    let failed = 0;
    for (const key of storageKeys) {
      try {
        await this.storage.delete(key);
      } catch {
        failed++;
      }
    }
    if (failed > 0)
      this.logger.warn(`${failed} file(s) could not be deleted; cleanup job will retry`);
  }
}

@Global()
@Module({
  providers: [
    {
      provide: STORAGE,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): StorageProvider => {
        switch (config.get('STORAGE_PROVIDER', { infer: true })) {
          case 'local':
            return new LocalStorageProvider(config.get('STORAGE_DIR', { infer: true }));
        }
      },
    },
    StorageCleaner,
  ],
  exports: [STORAGE, StorageCleaner],
})
export class StorageModule {}
