import { Global, Module } from '@nestjs/common';
import { StorageCleaner } from '../storage/storage.module.js';
import { ProjectAccessService } from './project-access.service.js';
import { AccessLinksController, ProjectsController } from './projects.controller.js';
import { PROJECT_FILES_CLEANUP, ProjectsService } from './projects.service.js';

@Global()
@Module({
  controllers: [ProjectsController, AccessLinksController],
  providers: [
    ProjectsService,
    ProjectAccessService,
    { provide: PROJECT_FILES_CLEANUP, useExisting: StorageCleaner },
  ],
  exports: [ProjectAccessService],
})
export class ProjectsModule {}
