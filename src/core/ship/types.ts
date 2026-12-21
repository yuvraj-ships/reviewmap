/** Types for the launch check: a scan of a whole project (not a diff) for the holes that get apps hacked. */

export type ShipSeverity = 'critical' | 'high' | 'medium' | 'low';

/** How sure the check is. sure: the code plainly does it. likely: very probably, read the line. maybe: depends on things we can't see. */
export type Confidence = 'sure' | 'likely' | 'maybe';

export interface ProjectFile {
  /** Forward-slash path relative to the project root. */
  path: string;
  /** File contents. Empty for files we only know by name (binaries, databases, large files). */
  text: string;
  /** Whether git tracks this file. Undefined when we can't tell (a dropped folder). */
  tracked?: boolean;
  /** Whether .gitignore covers it. Undefined when we can't tell. */
  ignored?: boolean;
}

export interface Project {
  name: string;
  files: ProjectFile[];
  /** True when tracked/untracked is known for every file (the CLI inside a git repo). */
  gitKnown: boolean;
  /** Where the files came from: a folder, a GitHub repo (only committed files), or the CLI. */
  source: 'folder' | 'github' | 'cli' | 'sample';
  /** Set when the project was too big to read whole, so "we didn't find X" may be wrong. */
  partial?: { read: number; total: number };
}

export interface ShipFinding {
  check: string;
  severity: ShipSeverity;
  title: string;
  /** What it means, in plain words, for someone who didn't write the code. */
  what: string;
  /** Steps a person can follow. */
  fix: string[];
  /** A prompt to paste into an AI coding tool. Never contains a secret value. */
  prompt: string;
  path?: string;
  line?: number;
  /** The line, with any secret masked. */
  excerpt?: string;
  confidence?: Confidence;
}

/** A finding someone marked as fine, with their reason. */
export interface AllowedFinding {
  check: string;
  title: string;
  path?: string;
  line?: number;
  reason: string;
}

export interface ShipNote {
  title: string;
  text: string;
}

export interface CheckResult {
  id: string;
  name: string;
  /** Plain description of what passing means. */
  passed: string;
  status: 'pass' | 'fail' | 'skip';
  count: number;
}

export interface ShipReport {
  project: string;
  source: Project['source'];
  findings: ShipFinding[];
  checks: CheckResult[];
  /** Things that look scary but are fine (public keys that are meant to be public). */
  fine: ShipNote[];
  /** What we couldn't see from the code, and how to check it by hand. */
  manual: ShipNote[];
  /** Findings marked as fine in .reviewmap.json (or in the browser). They don't count against the score. */
  allowed: AllowedFinding[];
  score: number;
  verdict: string;
  stack: string[];
  scanned: number;
}
