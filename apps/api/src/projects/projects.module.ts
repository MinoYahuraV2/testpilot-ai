import { Global, Module } from '@nestjs/common';
import { ProjectAccessService } from './project-access.service.js';
import { AccessLinksController, ProjectsController } from './projects.controller.js';
import { PROJECT_FILES_CLEANUP, ProjectsService } from './projects.service.js';

@Global()
@Module({
  controllers: [ProjectsController, AccessLinksController],
  providers: [
    ProjectsService,
    ProjectAccessService,
    // Replaced by StorageModule's implementation once storage exists (step 5).
    { provide: PROJECT_FILES_CLEANUP, useValue: { deleteFiles: async () => undefined } },
  ],
  exports: [ProjectAccessService],
})
export class ProjectsModule {}
