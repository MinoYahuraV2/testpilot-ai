// Resource first, then identity and child resource for prefix invalidation.
export const queryKeys = {
  session: ['session'],
  health: ['health'],
  projects: ['projects'],
  project: (id: string) => ['projects', id] as const,
  requirements: (projectId: string) => ['projects', projectId, 'requirements'] as const,
} as const;
