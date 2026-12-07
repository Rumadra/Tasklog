/** Contracts shared by the popup and the service worker, which run in separate contexts and talk by message. */

/** Values the popup remembers between openings in `chrome.storage.local`. */
interface SavedSettings {
  backlogDomain?: string;
  backlogApiKey?: string;
  tasklogUrl?: string;
  tasklogApiKey?: string;
}

/** Written to `chrome.storage.local.exportProgress` by the service worker; the popup shows it while a job runs. */
interface ExportProgress {
  stage: string;
  pct: number;
  error?: boolean;
}

type ExportMode = 'download' | 'push';

type ExporterMessage =
  | { type: 'LIST_PROJECTS'; domain: string; apiKey: string }
  | {
      type: 'EXPORT_PROJECTS';
      domain: string;
      apiKey: string;
      projectKeys: string[];
      includeComments: boolean;
      mode: ExportMode;
      tasklogUrl: string;
      tasklogApiKey: string;
    };

interface ExporterProject {
  id: number;
  projectKey: string;
  name: string;
  archived: boolean;
}

interface ExporterFailure {
  ok: false;
  error: string;
}

type ListProjectsResponse = { ok: true; projects: ExporterProject[] } | ExporterFailure;

type ExportProjectsResponse =
  | {
      ok: true;
      mode: ExportMode;
      projectCount: number;
      /** Set for `download`. */
      filename?: string;
      totalIssues?: number;
      /** Set for `push`: the body Tasklog answered the import with. */
      result?: unknown;
    }
  | ExporterFailure;

type ExporterResponse = ListProjectsResponse | ExportProjectsResponse;
