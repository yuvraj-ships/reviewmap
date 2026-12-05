/**
 * Review Map for VS Code. Shows your branch's changes in review order, puts the flags on the lines
 * they're about, and runs the cheat check, scope check, PR description, split plan, launch check
 * and Claude Code seatbelt from the command palette. Same engine as the CLI; nothing is uploaded.
 */
import * as vscode from 'vscode';
import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { analyze, checklistMarkdown } from '../../src/core/analyze.js';
import { detectCheats, cheatPrompt, type CheatReport } from '../../src/core/cheat.js';
import { CONFIG_FILE, loadConfig, NO_CONFIG, type LoadedConfig } from '../../src/core/config.js';
import { describeChanges, suggestTitle } from '../../src/core/describe.js';
import { sinceReview } from '../../src/core/interdiff.js';
import { checkScope, scopePrompt } from '../../src/core/scope.js';
import { checkRegistries, runShip, allFixesPrompt, type ShipFinding } from '../../src/core/ship/index.js';
import { planSplit, splitCommands } from '../../src/core/split.js';
import { noiseText, reviewOrder } from '../../src/core/summary.js';
import type { FileReport, Finding, Level, Report } from '../../src/core/types.js';
import { formatScopeMarkdown, formatSplitMarkdown } from '../../src/node/extras.js';
import { changes, currentBranch, defaultBase, lastReviewed, markReviewed, patchAt, repoRoot } from '../../src/node/git.js';
import { formatCheatMarkdown, installHooks, settingsPath } from '../../src/node/seatbelt.js';
import { addAllowRule, allowRuleFor, collectProject, formatShipMarkdown } from '../../src/node/ship.js';
import { cheatNotes, mergeNotes, reviewKey, reviewNotes, shipFindingsIn, shipNotes, statusText, type LineNote, type MinSetting } from './model.js';

const LEVEL_LABEL: Record<Level, string> = { critical: 'Critical', high: 'Careful', medium: 'Look', low: 'Glance', skip: 'Skip' };
const LEVEL_COLOR: Record<Level, string> = { critical: 'charts.red', high: 'charts.orange', medium: 'charts.yellow', low: 'charts.blue', skip: 'disabledForeground' };

interface State {
  root?: string;
  report?: Report;
  cheat?: CheatReport;
  config: LoadedConfig;
  /** What was compared, e.g. "changes since origin/main". */
  label: string;
  error?: string;
  sinceOnly: boolean;
}

type Node =
  | { kind: 'message'; text: string; detail?: string; icon?: string }
  | { kind: 'summary' }
  | { kind: 'cheat' }
  | { kind: 'cheatFinding'; index: number }
  | { kind: 'file'; file: FileReport }
  | { kind: 'finding'; file: FileReport; finding: Finding }
  | { kind: 'skipped' };

export function activate(ctx: vscode.ExtensionContext): void {
  const state: State = { config: NO_CONFIG, label: '', sinceOnly: false };
  const out = vscode.window.createOutputChannel('Review Map');
  const review = vscode.languages.createDiagnosticCollection('reviewmap');
  const launch = vscode.languages.createDiagnosticCollection('reviewmap-launch');
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  status.command = 'reviewmap.view.focus';
  const changed = new vscode.EventEmitter<Node | undefined>();
  const reviewed = new Set<string>(ctx.workspaceState.get<string[]>('reviewed') ?? []);
  ctx.subscriptions.push(out, review, launch, status, changed);

  const setting = <T>(key: string, fallback: T) => vscode.workspace.getConfiguration('reviewmap').get<T>(key, fallback);
  const uri = (path: string) => vscode.Uri.file(join(state.root!, path));

  // ------------------------------------------------------------------ the tree

  const provider: vscode.TreeDataProvider<Node> = {
    onDidChangeTreeData: changed.event,
    getChildren(node) {
      const r = state.report;
      if (!node) {
        if (state.error) return [{ kind: 'message', text: state.error, icon: 'info' }];
        if (!r) return [{ kind: 'message', text: 'Working…', icon: 'loading~spin' }];
        if (!r.files.length) return [{ kind: 'message', text: state.sinceOnly ? 'Nothing new since your last review' : 'No changes', detail: state.label, icon: 'check' }];
        const nodes: Node[] = [{ kind: 'summary' }];
        if (state.cheat && state.cheat.verdict !== 'clean') nodes.push({ kind: 'cheat' });
        nodes.push(...reviewOrder(r).map((file): Node => ({ kind: 'file', file })));
        if (r.files.some((f) => f.level === 'skip')) nodes.push({ kind: 'skipped' });
        return nodes;
      }
      if (node.kind === 'file') return node.file.findings.map((finding): Node => ({ kind: 'finding', file: node.file, finding }));
      if (node.kind === 'cheat') return (state.cheat?.findings ?? []).map((_, index): Node => ({ kind: 'cheatFinding', index }));
      if (node.kind === 'skipped') return (r?.files ?? []).filter((f) => f.level === 'skip').map((file): Node => ({ kind: 'file', file }));
      return [];
    },
    getTreeItem(node) {
      const r = state.report!;
      switch (node.kind) {
        case 'message': {
          const t = new vscode.TreeItem(node.text);
          t.description = node.detail;
          if (node.icon) t.iconPath = new vscode.ThemeIcon(node.icon);
          return t;
        }
        case 'summary': {
          const n = reviewOrder(r).length;
          const done = reviewOrder(r).filter((f) => reviewed.has(reviewKey(f))).length;
          const t = new vscode.TreeItem(`${LEVEL_LABEL[r.level]}: ${n} file${n === 1 ? '' : 's'} to review`);
          t.description = `${done}/${n} done · ~${r.minutes} min`;
          t.tooltip = `${state.label}\n+${r.totals.additions} −${r.totals.deletions} in ${r.totals.files} files`;
          t.iconPath = new vscode.ThemeIcon('map', new vscode.ThemeColor(LEVEL_COLOR[r.level]));
          t.command = { command: 'reviewmap.pickBase', title: 'Compare with…' };
          return t;
        }
        case 'cheat': {
          const c = state.cheat!;
          const t = new vscode.TreeItem(`Did the AI cheat? ${c.verdict === 'cheated' ? 'Yes' : 'Sort of'}`, vscode.TreeItemCollapsibleState.Expanded);
          t.description = c.headline;
          t.iconPath = new vscode.ThemeIcon('warning', new vscode.ThemeColor(c.verdict === 'cheated' ? 'charts.red' : 'charts.orange'));
          t.contextValue = 'cheat';
          return t;
        }
        case 'cheatFinding': {
          const f = state.cheat!.findings[node.index]!;
          const t = new vscode.TreeItem(f.title);
          t.description = `${f.path}${f.line ? `:${f.line}` : ''}`;
          t.tooltip = new vscode.MarkdownString(`**${f.title}**\n\n${f.what}`);
          t.iconPath = new vscode.ThemeIcon('circle-small-filled');
          t.command = open(f.path, f.line);
          return t;
        }
        case 'file': {
          const f = node.file;
          const p = f.file.path;
          const t = new vscode.TreeItem(p.slice(p.lastIndexOf('/') + 1), f.findings.length ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
          t.resourceUri = uri(p);
          t.description = `${p.includes('/') ? p.slice(0, p.lastIndexOf('/')) + ' · ' : ''}+${f.file.additions} −${f.file.deletions}${f.noise ? ` · ${noiseText(f)}` : ''}`;
          t.tooltip = new vscode.MarkdownString(`**${LEVEL_LABEL[f.level]}** \`${p}\`${f.findings.length ? '\n\n' + f.findings.map((x) => `- ${x.title}`).join('\n') : ''}`);
          t.iconPath = new vscode.ThemeIcon('circle-filled', new vscode.ThemeColor(LEVEL_COLOR[f.level]));
          if (f.level !== 'skip') t.checkboxState = reviewed.has(reviewKey(f)) ? vscode.TreeItemCheckboxState.Checked : vscode.TreeItemCheckboxState.Unchecked;
          t.command = open(p, f.findings.find((x) => x.line && x.lineType !== 'del')?.line);
          t.contextValue = 'file';
          return t;
        }
        case 'finding': {
          const x = node.finding;
          const t = new vscode.TreeItem(x.title);
          t.description = x.line ? `${x.lineType === 'del' ? 'removed ' : ''}line ${x.line}` : '';
          t.tooltip = new vscode.MarkdownString(`**${x.title}**\n\n${x.why}\n\n*Check:* ${x.check}${x.excerpt ? `\n\n\`${x.excerpt.replace(/`/g, "'")}\`` : ''}`);
          t.iconPath = new vscode.ThemeIcon(x.severity >= 4 ? 'error' : x.severity === 3 ? 'warning' : 'info');
          t.command = open(node.file.file.path, x.lineType === 'del' ? undefined : x.line);
          return t;
        }
        case 'skipped': {
          const n = r.files.filter((f) => f.level === 'skip').length;
          const t = new vscode.TreeItem(`Safe to skip (${n})`, vscode.TreeItemCollapsibleState.Collapsed);
          t.iconPath = new vscode.ThemeIcon('eye-closed');
          t.description = 'lockfiles, generated, moves, formatting';
          return t;
        }
      }
    },
  };

  function open(path: string, line?: number): vscode.Command {
    const sel = line ? new vscode.Range(line - 1, 0, line - 1, 0) : undefined;
    return { command: 'vscode.open', title: 'Open', arguments: [uri(path), { selection: sel, preview: true }] };
  }

  const view = vscode.window.createTreeView('reviewmap.view', { treeDataProvider: provider, showCollapseAll: true });
  ctx.subscriptions.push(
    view,
    // A view that was hidden when the extension started may have missed the first update.
    view.onDidChangeVisibility((e) => e.visible && changed.fire(undefined)),
    view.onDidChangeCheckboxState((e) => {
      for (const [node, s] of e.items) {
        if (node.kind !== 'file') continue;
        if (s === vscode.TreeItemCheckboxState.Checked) reviewed.add(reviewKey(node.file));
        else reviewed.delete(reviewKey(node.file));
      }
      void ctx.workspaceState.update('reviewed', [...reviewed].slice(-2000));
      changed.fire(undefined);
    }),
  );

  // ------------------------------------------------------------------ analysis

  function findRoot(): string | undefined {
    const active = vscode.window.activeTextEditor?.document.uri;
    const folder = (active && vscode.workspace.getWorkspaceFolder(active)) ?? vscode.workspace.workspaceFolders?.[0];
    if (!folder || folder.uri.scheme !== 'file') return undefined;
    return repoRoot(folder.uri.fsPath);
  }

  function readConfig(root: string): LoadedConfig {
    const file = join(root, CONFIG_FILE);
    if (!existsSync(file)) return NO_CONFIG;
    const c = loadConfig(readFileSync(file, 'utf8'));
    for (const e of c.errors) out.appendLine(`${CONFIG_FILE}: ${e}`);
    return c;
  }

  function baseSetting(): { base?: string; staged?: boolean } {
    const b = ctx.workspaceState.get<string>('base') ?? setting<string>('base', '');
    if (b === ':staged') return { staged: true };
    return b ? { base: b } : {};
  }

  /** Current changes as a diff, honouring the base and "since last review". */
  function currentDiff(root: string): string {
    const c = changes({ cwd: root, ...baseSetting() });
    state.label = c.label;
    if (!state.sinceOnly) return c.diff;
    const last = lastReviewed(root);
    if (!last) {
      state.sinceOnly = false;
      void vscode.window.showInformationMessage('No review marked on this branch yet. Use “Review Map: Mark as reviewed” after you review.');
      return c.diff;
    }
    const s = sinceReview(patchAt(root, last, baseSetting().base), c.diff);
    state.label = `since your review at ${last.slice(0, 7)}`;
    return s.diff;
  }

  function refresh(): void {
    const root = findRoot();
    state.root = root;
    state.error = undefined;
    if (!root) {
      state.report = undefined;
      state.error = 'Open a folder that is a git repository.';
    } else {
      try {
        state.config = readConfig(root);
        const diff = currentDiff(root);
        state.report = analyze(diff, state.config);
        state.cheat = detectCheats(diff, state.config);
      } catch (err) {
        state.report = undefined;
        state.error = err instanceof Error ? err.message : String(err);
        out.appendLine(state.error);
      }
    }
    showNotes();
    const s = statusText(state.report, state.cheat);
    status.text = s.text;
    status.tooltip = s.tooltip;
    if (setting('statusBar', true) && root) status.show();
    else status.hide();
    view.description = state.report?.files.length ? state.label : undefined;
    void vscode.commands.executeCommand('setContext', 'reviewmap.sinceOnly', state.sinceOnly);
    changed.fire(undefined);
  }

  function toDiagnostics(coll: vscode.DiagnosticCollection, notes: LineNote[], source: string): void {
    coll.clear();
    const by = new Map<string, vscode.Diagnostic[]>();
    for (const n of notes) {
      const d = new vscode.Diagnostic(
        new vscode.Range(n.line - 1, 0, n.line - 1, Number.MAX_SAFE_INTEGER),
        n.message,
        { error: vscode.DiagnosticSeverity.Error, warning: vscode.DiagnosticSeverity.Warning, info: vscode.DiagnosticSeverity.Information, hint: vscode.DiagnosticSeverity.Hint }[n.level],
      );
      d.source = source;
      d.code = n.code;
      by.set(n.path, [...(by.get(n.path) ?? []), d]);
    }
    for (const [p, list] of by) coll.set(uri(p), list);
  }

  function showNotes(): void {
    if (!state.report || !state.root) return review.clear();
    const min = setting<MinSetting>('problems', 'medium');
    toDiagnostics(review, min === 'off' ? [] : mergeNotes(reviewNotes(state.report, min), cheatNotes(state.cheat)), 'Review Map');
  }

  let timer: NodeJS.Timeout | undefined;
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(refresh, 700);
  };

  // ------------------------------------------------------------------ commands

  async function showMarkdown(md: string): Promise<void> {
    const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: md });
    await vscode.window.showTextDocument(doc, { preview: true, viewColumn: vscode.ViewColumn.Beside });
  }

  const needReport = (): Report | undefined => {
    if (!state.report) refresh();
    if (!state.report?.files.length) {
      void vscode.window.showInformationMessage(state.error ?? 'No changes to look at.');
      return undefined;
    }
    return state.report;
  };

  const command = (id: string, fn: (...args: never[]) => unknown) => ctx.subscriptions.push(vscode.commands.registerCommand(id, fn));

  command('reviewmap.refresh', refresh);

  command('reviewmap.pickBase', async () => {
    const root = state.root ?? findRoot();
    const def = root ? defaultBase(root) : undefined;
    const pick = await vscode.window.showQuickPick(
      [
        { label: 'Default branch', description: def ?? 'main or master', value: '' },
        { label: 'Uncommitted changes only', description: 'HEAD', value: 'HEAD' },
        { label: 'Staged changes only', description: 'what the next commit holds', value: ':staged' },
        { label: 'Another branch, tag or commit…', value: '?' },
      ],
      { title: 'Review Map: compare with' },
    );
    if (!pick) return;
    let value = pick.value;
    if (value === '?') {
      value = (await vscode.window.showInputBox({ title: 'Compare with', prompt: 'A branch, tag or commit', value: def ?? 'main' })) ?? '';
      if (!value) return;
    }
    await ctx.workspaceState.update('base', value);
    refresh();
  });

  command('reviewmap.markReviewed', () => {
    if (!state.root) return;
    try {
      const sha = markReviewed(state.root);
      void vscode.window.showInformationMessage(`Marked ${sha.slice(0, 7)} as reviewed. “Show only changes since my last review” will start from here.`);
    } catch (err) {
      void vscode.window.showErrorMessage(err instanceof Error ? err.message : String(err));
    }
  });
  command('reviewmap.sinceLast', () => {
    state.sinceOnly = true;
    refresh();
  });
  command('reviewmap.showAll', () => {
    state.sinceOnly = false;
    refresh();
  });

  command('reviewmap.copyChecklist', async () => {
    const r = needReport();
    if (!r) return;
    await vscode.env.clipboard.writeText(checklistMarkdown(r));
    void vscode.window.showInformationMessage('Review checklist copied as Markdown.');
  });

  command('reviewmap.cheat', async () => {
    refresh();
    const c = state.cheat;
    if (!c || !state.report?.files.length) return void vscode.window.showInformationMessage(state.error ?? 'No changes to check.');
    if (c.verdict === 'clean') return void vscode.window.showInformationMessage(`Did the AI cheat? No. ${c.headline}`);
    await showMarkdown(formatCheatMarkdown(c));
    const pick = await vscode.window.showWarningMessage(`Did the AI cheat? ${c.headline}`, 'Copy message for the agent');
    if (pick) {
      await vscode.env.clipboard.writeText(cheatPrompt(c));
      void vscode.window.showInformationMessage('Copied. Paste it into your agent.');
    }
  });

  command('reviewmap.scope', async () => {
    const r = needReport();
    if (!r) return;
    const task = await vscode.window.showInputBox({
      title: 'Did it stay on task?',
      prompt: 'What was this change meant to do? Paste the issue or the prompt you gave your agent.',
      value: ctx.workspaceState.get<string>('task') ?? '',
      ignoreFocusOut: true,
    });
    if (!task) return;
    await ctx.workspaceState.update('task', task);
    const s = checkScope(r, task);
    if (!s.unrelated.length) return void vscode.window.showInformationMessage(s.headline);
    await showMarkdown(formatScopeMarkdown(s).replace('Checked against the pull request title and description. ', 'Checked against the task you gave. '));
    const pick = await vscode.window.showWarningMessage(s.headline, 'Copy message for the agent');
    if (pick) await vscode.env.clipboard.writeText(scopePrompt(s));
  });

  command('reviewmap.describe', async () => {
    const r = needReport();
    if (!r) return;
    const body = describeChanges(r);
    await vscode.env.clipboard.writeText(body);
    await showMarkdown(`<!-- Title: ${suggestTitle(r)} -->\n\n${body}`);
    void vscode.window.showInformationMessage('PR description copied. Fill in the “Why” before you post it.');
  });

  command('reviewmap.split', async () => {
    const r = needReport();
    if (!r || !state.root) return;
    const plan = planSplit(r);
    const base = baseSetting().base ?? defaultBase(state.root) ?? 'main';
    const head = currentBranch(state.root) ?? 'your-branch';
    await showMarkdown(`${formatSplitMarkdown(plan)}${plan.worth ? `\n#### Make the branches\n\nCommit your work first. Then:\n\n\`\`\`sh\n${splitCommands(plan, base, head)}\n\`\`\`\n` : ''}`);
  });

  /** The last launch check, so its squiggles can be marked as fine. */
  let shipLast: { root: string; findings: ShipFinding[] } | undefined;
  const LAUNCH_SOURCE = 'Review Map launch check';
  const showShip = () => {
    if (!shipLast) return launch.clear();
    const prevRoot = state.root;
    state.root = shipLast.root;
    toDiagnostics(launch, shipNotes({ findings: shipLast.findings } as Parameters<typeof shipNotes>[0]), LAUNCH_SOURCE);
    state.root = prevRoot ?? shipLast.root;
  };

  ctx.subscriptions.push(
    vscode.languages.registerCodeActionsProvider(
      { scheme: 'file' },
      {
        provideCodeActions(doc, range, context) {
          if (!shipLast) return [];
          const rel = relative(shipLast.root, doc.uri.fsPath).split('\\').join('/');
          return shipFindingsIn(shipLast.findings, rel, range.start.line + 1, range.end.line + 1).map((f) => {
            const action = new vscode.CodeAction(`Review Map: “${f.title.replace(/`/g, '')}” is fine…`, vscode.CodeActionKind.QuickFix);
            action.diagnostics = context.diagnostics.filter((d) => d.source === LAUNCH_SOURCE && d.code === f.check);
            action.command = { command: 'reviewmap.markFine', title: 'This is fine', arguments: [f] };
            return action;
          });
        },
      },
      { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] },
    ),
  );

  command('reviewmap.markFine', async (f?: ShipFinding) => {
    if (!shipLast) return void vscode.window.showInformationMessage('Run the launch check first.');
    if (!f) {
      const pick = await vscode.window.showQuickPick(
        shipLast.findings.map((x) => ({ label: x.title.replace(/`/g, ''), description: x.path ? `${x.path}${x.line ? `:${x.line}` : ''}` : '', f: x })),
        { placeHolder: 'Which launch check problem is fine?' },
      );
      if (!pick) return;
      f = pick.f;
    }
    const reason = await vscode.window.showInputBox({ prompt: `Why is “${f.title.replace(/`/g, '')}” fine? This goes in .reviewmap.json so the next person knows.`, placeHolder: 'For example: prices are looked up again in priceOf()', validateInput: (v) => (v.trim() ? undefined : 'Give a short reason.') });
    if (!reason) return;
    try {
      addAllowRule(shipLast.root, allowRuleFor(f, reason.trim()));
    } catch (err) {
      return void vscode.window.showErrorMessage(err instanceof Error ? err.message : String(err));
    }
    shipLast.findings = shipLast.findings.filter((x) => x !== f);
    showShip();
    void vscode.window.showInformationMessage('Marked as fine in .reviewmap.json. Commit it so it stays fine for everyone.');
  });

  command('reviewmap.launchCheck', async () => {
    const root = state.root ?? findRoot();
    if (!root) return void vscode.window.showInformationMessage('Open a project folder first.');
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Review Map: launch check' }, async (p) => {
      const project = collectProject(root);
      let r = runShip(project);
      if (setting('onlinePackageChecks', true)) {
        p.report({ message: 'Checking package names with npm and PyPI…' });
        r = await checkRegistries(r, project);
      }
      shipLast = { root, findings: [...r.findings] };
      showShip();
      await showMarkdown(formatShipMarkdown(r));
      if (r.findings.length) {
        const pick = await vscode.window.showWarningMessage(`Launch check: ${r.verdict}`, 'Copy one prompt to fix everything');
        if (pick) await vscode.env.clipboard.writeText(allFixesPrompt(r));
      } else void vscode.window.showInformationMessage(`Launch check: ${r.verdict}`);
    });
  });

  command('reviewmap.seatbelt', async () => {
    const root = state.root ?? findRoot();
    if (!root) return;
    const file = settingsPath(root, false);
    const yes = await vscode.window.showInformationMessage(
      `Add Review Map's seatbelt to ${file}? Claude Code will refuse dangerous commands (rm -rf, force push, DROP TABLE, reading .env…) and be sent back if it skips tests to finish.`,
      { modal: true },
      'Add the seatbelt',
    );
    if (!yes) return;
    const res = installHooks(file);
    void vscode.window.showInformationMessage(res === 'already' ? 'The seatbelt is already on.' : 'Seatbelt on. Restart Claude Code to load it.');
  });

  // ------------------------------------------------------------------ keep it current

  ctx.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument(() => setting('refreshOnSave', true) && soon()),
    vscode.workspace.onDidCreateFiles(soon),
    vscode.workspace.onDidDeleteFiles(soon),
    vscode.workspace.onDidChangeWorkspaceFolders(soon),
    vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration('reviewmap') && refresh()),
  );
  for (const f of vscode.workspace.workspaceFolders ?? []) {
    const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(f, '.git/{HEAD,index,refs/heads/**}'));
    w.onDidChange(soon);
    w.onDidCreate(soon);
    ctx.subscriptions.push(w);
  }

  refresh();
}

export function deactivate(): void {}
