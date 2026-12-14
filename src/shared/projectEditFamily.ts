/** Path-free, main-verified saved version relationships for one project. */
export interface ProjectEditFamily {
  readonly rootProjectId: string;
  readonly edits: readonly {
    readonly projectId: string;
    readonly name: string;
    readonly parentProjectId?: string;
    readonly number: number;
  }[];
}
