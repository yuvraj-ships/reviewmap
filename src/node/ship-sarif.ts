/**
 * The launch check as SARIF 2.1.0, so problems show up in GitHub's Security tab (code scanning),
 * next to the other scanners a team already uses.
 */
import { createHash } from 'node:crypto';
import { SEVERITY_ORDER, findingKey, type ShipReport, type ShipSeverity } from '../core/ship/index.js';
import { SITE } from '../core/summary.js';

const LEVEL: Record<ShipSeverity, 'error' | 'warning' | 'note'> = { critical: 'error', high: 'error', medium: 'warning', low: 'note' };
/** GitHub reads this number to show Critical / High / Medium / Low in the Security tab. */
const SECURITY_SEVERITY: Record<ShipSeverity, string> = { critical: '9.5', high: '7.5', medium: '5.0', low: '2.0' };

export function formatShipSarif(r: ShipReport, version: string): string {
  const ids = [...new Set(r.findings.map((f) => f.check))];
  const worst = (id: string) => SEVERITY_ORDER.find((s) => r.findings.some((f) => f.check === id && f.severity === s)) ?? 'low';
  const rules = ids.map((id) => {
    const check = r.checks.find((c) => c.id === id);
    const sev = worst(id);
    return {
      id: `launch/${id}`,
      name: id.replace(/(^|-)(\w)/g, (_, __, c: string) => c.toUpperCase()),
      shortDescription: { text: check?.name ?? id },
      fullDescription: { text: check ? `Passing means: ${check.passed}` : id },
      helpUri: `${SITE}#/ship`,
      defaultConfiguration: { level: LEVEL[sev] },
      properties: { tags: ['security'], 'security-severity': SECURITY_SEVERITY[sev] },
    };
  });
  const results = r.findings.map((f) => ({
    ruleId: `launch/${f.check}`,
    ruleIndex: ids.indexOf(f.check),
    level: LEVEL[f.severity],
    message: { text: `${f.title.replace(/`/g, '')}. ${f.what}\n\nFix: ${f.fix.join(' ')}\n\nPrompt for an AI coding tool: ${f.prompt}` },
    locations: f.path ? [{ physicalLocation: { artifactLocation: { uri: f.path }, ...(f.line ? { region: { startLine: f.line } } : {}) } }] : [],
    partialFingerprints: { 'reviewmapFinding/v1': createHash('sha256').update(findingKey(f)).digest('hex').slice(0, 32) },
    properties: { severity: f.severity, 'security-severity': SECURITY_SEVERITY[f.severity], ...(f.confidence ? { confidence: f.confidence } : {}) },
  }));
  return (
    JSON.stringify(
      {
        $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
        version: '2.1.0',
        runs: [{ tool: { driver: { name: 'Review Map launch check', version, informationUri: SITE, rules } }, automationDetails: { id: 'reviewmap/launch-check/' }, results }],
      },
      null,
      2,
    ) + '\n'
  );
}
