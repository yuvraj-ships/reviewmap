export type LineType = 'add' | 'del' | 'ctx';

export interface DiffLine {
  type: LineType;
  text: string;
  oldNo?: number;
  newNo?: number;
}

export interface Hunk {
  header: string;
  /** Function or class name git prints after the @@ marker, if any. */
  section: string;
  oldStart: number;
  newStart: number;
  lines: DiffLine[];
}

export type FileStatus = 'added' | 'deleted' | 'modified' | 'renamed';

export interface FileDiff {
  oldPath: string;
  newPath: string;
  /** The path to show: the new path, or the old one for deleted files. */
  path: string;
  status: FileStatus;
  binary: boolean;
  modeChange?: { from: string; to: string };
  hunks: Hunk[];
  additions: number;
  deletions: number;
}

/** 1 = worth a glance, 2 = look, 3 = look carefully, 4 = could break things or leak data. */
export type Severity = 1 | 2 | 3 | 4;

export type Category = 'security' | 'data' | 'money' | 'tests' | 'errors' | 'dependencies' | 'config' | 'hygiene' | 'api' | 'size';

export interface Finding {
  rule: string;
  title: string;
  why: string;
  /** A concrete thing to verify, used for the checklist. */
  check: string;
  severity: Severity;
  category: Category;
  path?: string;
  /** New-file line number (or old for deleted lines). */
  line?: number;
  lineType?: LineType;
  excerpt?: string;
}

export type FileKind = 'code' | 'test' | 'config' | 'migration' | 'docs' | 'generated' | 'lockfile' | 'asset';

export type Level = 'skip' | 'low' | 'medium' | 'high' | 'critical';

export interface FileReport {
  file: FileDiff;
  kind: FileKind;
  language: string;
  /** Why this file can be skipped, when it can. */
  noise?: 'generated' | 'lockfile' | 'formatting' | 'rename' | 'binary' | 'ignored';
  findings: Finding[];
  score: number;
  level: Level;
}

export interface Report {
  files: FileReport[];
  /** Findings about the pull request as a whole (e.g. "no tests changed"). */
  prFindings: Finding[];
  totals: { files: number; additions: number; deletions: number; reviewFiles: number; skippedFiles: number; skippedLines: number };
  level: Level;
  /** Rough minutes for a careful review of the files that matter. */
  minutes: number;
  checklist: { category: Category; check: string; paths: string[] }[];
}
