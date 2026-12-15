'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { createProjectSchema } from '@testpilot/api-contract';
import { useForm } from 'react-hook-form';

export function useProjectForm() {
  return useForm({
    resolver: zodResolver(createProjectSchema),
    defaultValues: { name: '', description: '', outputLanguage: 'EN' },
  });
}
