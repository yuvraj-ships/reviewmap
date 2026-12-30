/** The few GitLab API calls the merge request comment needs. The token only ever goes to the given API address. */

export interface GitLabUser {
  id: number;
  username: string;
}

export interface MergeRequest {
  title: string;
  description?: string | null;
  web_url: string;
  source_branch: string;
  target_branch: string;
  author: GitLabUser;
  reviewers?: GitLabUser[];
}

export interface Note {
  id: number;
  body: string;
  /** "DiffNote" for a comment on a line. */
  type?: string | null;
  system: boolean;
  created_at: string;
  author: GitLabUser;
  position?: { head_sha?: string } | null;
}

export interface DiffVersion {
  head_commit_sha: string;
  base_commit_sha: string;
  created_at: string;
}

export class GitLabError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const HINT: Record<number, string> = {
  401: 'The token is wrong or has expired.',
  403: 'The token needs the "api" scope, and at least the Reporter role in this project.',
  404: "The token can't see this project, or the address is wrong.",
};

export class GitLab {
  private readonly mr: string;

  constructor(
    private readonly apiUrl: string,
    private readonly token: string,
    project: string,
    iid: string,
  ) {
    this.mr = `/projects/${encodeURIComponent(project)}/merge_requests/${encodeURIComponent(iid)}`;
  }

  private async call<T>(what: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    let res: Response;
    try {
      res = await fetch(this.apiUrl.replace(/\/$/, '') + path, {
        method: init.method ?? 'GET',
        // A followed redirect would turn a POST into a GET and look like it worked.
        redirect: 'manual',
        signal: AbortSignal.timeout(30_000),
        headers: { Authorization: `Bearer ${this.token}`, 'User-Agent': 'reviewmap', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
        body: init.body ? JSON.stringify(init.body) : undefined,
      });
    } catch (err) {
      const cause = (err as { cause?: { code?: string; message?: string } }).cause;
      const why = cause?.code ?? cause?.message ?? (err instanceof Error ? err.message : String(err));
      const tls = /CERT|SIGNATURE|ISSUER|SELF_SIGNED/.test(why) ? ' If your GitLab uses its own certificate authority, set NODE_EXTRA_CA_CERTS to its CA file.' : '';
      throw new GitLabError(`${what}: can't reach ${this.apiUrl} (${why}).${tls}`, 0);
    }
    if (res.status >= 300 && res.status < 400) throw new GitLabError(`${what}: ${this.apiUrl} redirects to ${res.headers.get('location') ?? 'another address'}. Check the external_url of your GitLab.`, res.status);
    if (!res.ok) throw new GitLabError(`${what}: GitLab answered ${res.status}.${HINT[res.status] ? ` ${HINT[res.status]}` : ''}`, res.status);
    return (await res.json()) as T;
  }

  me = () => this.call<GitLabUser>('reading the token’s user', '/user');
  mergeRequest = () => this.call<MergeRequest>('reading the merge request', this.mr);
  versions = () => this.call<DiffVersion[]>('reading the merge request versions', `${this.mr}/versions?per_page=100`);
  createNote = (body: string) => this.call<Note>('posting the comment', `${this.mr}/notes`, { method: 'POST', body: { body } });
  updateNote = (id: number, body: string) => this.call<Note>('updating the comment', `${this.mr}/notes/${id}`, { method: 'PUT', body: { body } });
  setReviewers = (ids: number[]) => this.call<MergeRequest>('asking for reviewers', this.mr, { method: 'PUT', body: { reviewer_ids: ids } });

  async user(username: string): Promise<GitLabUser | undefined> {
    const hits = await this.call<GitLabUser[]>(`looking up ${username}`, `/users?username=${encodeURIComponent(username)}`);
    return hits.find((u) => u.username.toLowerCase() === username.toLowerCase());
  }

  /** Every comment and system note, newest first. */
  async notes(): Promise<Note[]> {
    const all: Note[] = [];
    for (let page = 1; page <= 20; page++) {
      const batch = await this.call<Note[]>('reading the comments', `${this.mr}/notes?sort=desc&order_by=created_at&per_page=100&page=${page}`);
      all.push(...batch);
      if (batch.length < 100) break;
    }
    return all;
  }
}
