'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { createProjectSchema, type Project } from '@testpilot/api-contract';
import { useForm } from 'react-hook-form';
export function useProjectForm(project?: Project) {
  return useForm({
    resolver: zodResolver(createProjectSchema),
    defaultValues: {
      name: project?.name ?? '',
      description: project?.description ?? '',
      outputLanguage: project?.outputLanguage ?? 'EN',
    },
  });
}
